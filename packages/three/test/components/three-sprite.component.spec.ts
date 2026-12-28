import {
  AdditiveBlending,
  BufferAttribute,
  OrthographicCamera,
  PerspectiveCamera,
  Texture,
  Vector2,
  Vector4,
} from 'three';
import { Entity3d, Gg3dWorld, Qtrn, Sprite3dEntity, SpriteBatch3dEntity, SpriteDrawView } from '@gg-web-engine/core';
import { ThreeFactory } from '../../src/three-factory';
import { ThreeSceneComponent } from '../../src/components/three-scene.component';
import { ThreeSpriteComponent } from '../../src/components/three-sprite.component';
import { ThreeSpriteBatchComponent } from '../../src/components/three-sprite-batch.component';
import { ThreeGgWorld } from '../../src/types';
import { THREE_PARTICLE_VERTEX_SHADER } from '../../src/components/three-sprite-shader';

// the image point the built-in vertex shader samples at a quad corner (`uv` 0..1, `y` up), read
// from its own `imageUv` line: a clamp or an `abs` there breaks these specs
const sampledImagePoint = (() => {
  const match = /vec2 imageUv = vec2\((.*), (.*)\);/.exec(THREE_PARTICLE_VERTEX_SHADER);
  if (!match) {
    throw new Error('imageUv line not found in the sprite shader');
  }
  const glsl = (expression: string) => expression.replace(/(\d)\.0\b/g, '$1');
  const x = new Function('particleUv', 'uv', `return ${glsl(match[1])};`);
  const y = new Function('particleUv', 'uv', `return ${glsl(match[2])};`);
  return (region: Vector4, corner: { x: number; y: number }) => ({ x: x(region, corner), y: y(region, corner) });
})();

// a renderer as far as the sprites use one: a canvas of `width` x `height` CSS pixels at `ratio`
// drawing-buffer pixels each, drawing into `viewport` (drawing-buffer pixels; default the whole canvas)
const fakeRenderer = (width = 800, height = 600, ratio = 1, viewport?: [number, number]) =>
  ({
    getSize: (target: Vector2) => target.set(width, height),
    getPixelRatio: () => ratio,
    getCurrentViewport: (target: Vector4) =>
      target.set(0, 0, viewport ? viewport[0] : width * ratio, viewport ? viewport[1] : height * ratio),
  }) as any;

// draws a single sprite for `camera` the way WebGLRenderer does: onBeforeRender, then onAfterRender
const draw = (
  sprite: ThreeSpriteComponent,
  camera: PerspectiveCamera | OrthographicCamera,
  renderer = fakeRenderer(),
) => {
  camera.updateMatrixWorld();
  sprite.nativeMesh.updateMatrixWorld();
  const mesh = sprite.nativeMesh;
  mesh.onBeforeRender(renderer, null as any, camera, mesh.geometry, mesh.material, null as any);
  const drawCount = mesh.geometry.drawRange.count;
  mesh.onAfterRender(renderer, null as any, camera, mesh.geometry, mesh.material, null as any);
  return drawCount;
};

const lookingAlongY = () => {
  // at the origin looking along +Y, Z up
  const camera = new PerspectiveCamera(90, 4 / 3, 0.1, 1000);
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 1, 0);
  return camera;
};

describe('ThreeSpriteComponent', () => {
  const factory = new ThreeFactory();

  it('is one quad mesh whose look lives in uniforms, never culled, without shadows', () => {
    const sprite = factory.createSprite({
      size: { x: 2, y: 1 },
      anchor: { x: 0.5, y: 1 },
      region: { x: 0.5, y: 0, width: 0.5, height: 0.25 },
      color: 0xff8000,
      opacity: 0.5,
      angle: 1,
      depthBias: 0.75,
    });
    expect(sprite).toBeInstanceOf(ThreeSpriteComponent);
    expect(sprite.nativeMesh.frustumCulled).toBe(false);
    sprite.castShadow = true;
    expect(sprite.castShadow).toBe(false);
    expect(sprite.nativeMesh.castShadow).toBe(false);
    const { defines, uniforms } = sprite.nativeMaterial;
    expect(defines).toHaveProperty('GG_SINGLE_SPRITE');
    expect(defines).toHaveProperty('GG_DEPTH_BIAS');
    expect(defines).not.toHaveProperty('GG_SCREEN_SIZE');
    expect(uniforms.particleSize.value.toArray()).toEqual([2, 1]);
    expect(uniforms.particleAnchor.value.toArray()).toEqual([0.5, 1]);
    expect(uniforms.particleUv.value.toArray()).toEqual([0.5, 0, 0.5, 0.25]);
    expect(uniforms.particleColor.value.x).toBeCloseTo(1);
    expect(uniforms.particleColor.value.y).toBeCloseTo(128 / 255);
    expect(uniforms.particleColor.value.w).toBeCloseTo(0.5);
    expect(uniforms.particleRotation.value).toBe(1);
    expect(uniforms.particleDepthBias.value).toBe(0.75);
  });

  it('maps the drawing options onto the material', () => {
    const sprite = factory.createSprite({
      blending: 'additive',
      depthTest: false,
      depthWrite: true,
      alphaTest: 0.5,
      fog: false,
      renderOrder: 7,
      textureAlpha: 'brightness',
      billboard: 'vertical',
    });
    const material = sprite.nativeMaterial;
    expect(material.blending).toBe(AdditiveBlending);
    expect(material.depthTest).toBe(false);
    expect(material.depthWrite).toBe(true);
    expect(material.fog).toBe(false);
    expect(material.uniforms.uAlphaTest.value).toBe(0.5);
    expect(material.defines).toHaveProperty('GG_TEXTURE_ALPHA_BRIGHTNESS');
    expect(material.defines).toHaveProperty('GG_BILLBOARD_VERTICAL');
    expect(sprite.nativeMesh.renderOrder).toBe(7);
  });

  it('sizes a screen sprite in canvas pixels, always facing the camera, and snaps it on demand', () => {
    const sprite = factory.createSprite({ sizeMode: 'screen', billboard: 'vertical', size: 24 });
    const material = sprite.nativeMaterial;
    expect(material.defines).toHaveProperty('GG_SCREEN_SIZE');
    expect(material.defines).not.toHaveProperty('GG_BILLBOARD_VERTICAL');
    expect(material.defines).not.toHaveProperty('GG_PIXEL_SNAP');
    sprite.pixelSnap = true;
    expect(material.defines).toHaveProperty('GG_PIXEL_SNAP');
    draw(sprite, lookingAlongY(), fakeRenderer(320, 200));
    expect(material.uniforms.uViewport.value.toArray()).toEqual([320, 200]);
    expect(material.uniforms.uPixelRatio.value).toBe(1);
    sprite.pixelSnap = false;
    expect(material.defines).not.toHaveProperty('GG_PIXEL_SNAP');
  });

  it('measures the drawing buffer of the viewport being drawn, sizes staying in CSS pixels', () => {
    const sprite = factory.createSprite({ sizeMode: 'screen', size: 24, pixelSnap: true });
    let viewportSize = { x: 0, y: 0 };
    sprite.onBeforeDraw = view => {
      viewportSize = { x: view.viewportSize.x, y: view.viewportSize.y };
    };
    const { uniforms } = sprite.nativeMaterial;
    // a pixel ratio of 1.5: snapping goes by the 480 x 300 drawing buffer
    draw(sprite, lookingAlongY(), fakeRenderer(320, 200, 1.5));
    expect(uniforms.uViewport.value.toArray()).toEqual([480, 300]);
    expect(uniforms.uPixelRatio.value).toBe(1.5);
    expect(viewportSize).toEqual({ x: 320, y: 200 });
    expect(uniforms.particleSize.value.toArray()).toEqual([24, 24]);
    // a corner of the canvas (a minimap, a render target): that region, not the canvas
    draw(sprite, lookingAlongY(), fakeRenderer(800, 600, 2, [256, 128]));
    expect(uniforms.uViewport.value.toArray()).toEqual([256, 128]);
    expect(viewportSize).toEqual({ x: 128, y: 64 });
  });

  it("hands the shader the camera's near plane, which a depth bias never pulls the sprite past", () => {
    const sprite = factory.createSprite({ depthBias: 5 });
    const camera = lookingAlongY();
    camera.near = 0.25;
    draw(sprite, camera);
    expect(sprite.nativeMaterial.uniforms.uCameraNear.value).toBe(0.25);
    expect(sprite.nativeMaterial.vertexShader).toContain('min(depth, nearest)');
  });

  it('swaps the texture and its define', () => {
    const sprite = factory.createSprite();
    expect(sprite.nativeMaterial.defines).not.toHaveProperty('GG_USE_MAP');
    const texture = new Texture();
    sprite.texture = texture;
    expect(sprite.texture).toBe(texture);
    expect(sprite.nativeMaterial.uniforms.map.value).toBe(texture);
    expect(sprite.nativeMaterial.defines).toHaveProperty('GG_USE_MAP');
    sprite.texture = null;
    expect(sprite.nativeMaterial.defines).not.toHaveProperty('GG_USE_MAP');
  });

  it('mirrors the image within its quad for a region with a negative width or height', () => {
    // pixelSnap reads the size and the anchor, never the region: a negative size passes through
    const sprite = factory.createSprite({ sizeMode: 'screen', pixelSnap: true, size: 16 });
    sprite.region = { x: 1, y: 0, width: -1, height: 1 };
    draw(sprite, lookingAlongY());
    const uv = sprite.nativeMaterial.uniforms.particleUv.value as Vector4;
    expect(uv.toArray()).toEqual([1, 0, -1, 1]);
    // the quad's left edge shows the image's right edge, and the other way round; up stays up
    expect(sampledImagePoint(uv, { x: 0, y: 1 })).toEqual({ x: 1, y: 0 });
    expect(sampledImagePoint(uv, { x: 1, y: 0 })).toEqual({ x: 0, y: 1 });
    // upside down, within an atlas frame: the frame's bottom edge at the quad's top
    sprite.region = { x: 0.5, y: 0.75, width: 0.25, height: -0.25 };
    draw(sprite, lookingAlongY());
    expect(sampledImagePoint(uv, { x: 0, y: 1 })).toEqual({ x: 0.5, y: 0.75 });
    expect(sampledImagePoint(uv, { x: 1, y: 0 })).toEqual({ x: 0.75, y: 0.5 });
    expect(sprite.region).toEqual({ x: 0.5, y: 0.75, width: 0.25, height: -0.25 });
  });

  it('writes what was set since into the uniforms when drawn', () => {
    const sprite = factory.createSprite();
    sprite.size = { x: 3, y: 4 };
    sprite.opacity = 0.25;
    sprite.angle = -1;
    sprite.anchor = { x: 0, y: 0 };
    draw(sprite, lookingAlongY());
    const { uniforms } = sprite.nativeMaterial;
    expect(uniforms.particleSize.value.toArray()).toEqual([3, 4]);
    expect(uniforms.particleColor.value.w).toBe(0.25);
    expect(uniforms.particleRotation.value).toBe(-1);
    expect(uniforms.particleAnchor.value.toArray()).toEqual([0, 0]);
  });

  it('hands the draw hook the camera and the sprite, and applies what it returns to that draw only', () => {
    const sprite = factory.createSprite({ size: 1, opacity: 1 });
    sprite.position = { x: 3, y: 4, z: 0 };
    let seen: Partial<SpriteDrawView> = {};
    sprite.onBeforeDraw = view => {
      seen = {
        distance: view.distance,
        depth: view.depth,
        toCamera: { ...view.toCamera },
        position: { ...view.position },
        perspective: view.perspective,
        viewportSize: { x: view.viewportSize.x, y: view.viewportSize.y },
      };
      return { opacity: 0.5, size: { x: 2, y: 2 }, depthBias: view.metersPerPixel(view.depth) };
    };
    draw(sprite, lookingAlongY());
    expect(seen.distance).toBeCloseTo(5);
    expect(seen.depth).toBeCloseTo(4);
    expect(seen.toCamera!.x).toBeCloseTo(-0.6);
    expect(seen.toCamera!.y).toBeCloseTo(-0.8);
    expect(seen.position).toEqual({ x: 3, y: 4, z: 0 });
    expect(seen.perspective).toBe(true);
    expect(seen.viewportSize).toEqual({ x: 800, y: 600 });
    const { uniforms } = sprite.nativeMaterial;
    expect(uniforms.particleColor.value.w).toBe(0.5);
    expect(uniforms.particleSize.value.toArray()).toEqual([2, 2]);
    // fov 90: the view is 2 * depth meters tall over 600 pixels
    expect(uniforms.particleDepthBias.value).toBeCloseTo((2 * 4) / 600);
    // the sprite's own values stay
    expect(sprite.opacity).toBe(1);
    expect(sprite.size).toEqual({ x: 1, y: 1 });
  });

  it('measures pixels the same at any depth for an orthographic camera', () => {
    const sprite = factory.createSprite();
    sprite.position = { x: 0, y: 10, z: 0 };
    let perPixel = [0, 0];
    let perspective = true;
    sprite.onBeforeDraw = view => {
      perPixel = [view.metersPerPixel(1), view.metersPerPixel(100)];
      perspective = view.perspective;
    };
    const camera = new OrthographicCamera(-4, 4, 3, -3, 0.1, 100);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 1, 0);
    draw(sprite, camera);
    expect(perspective).toBe(false);
    expect(perPixel[0]).toBeCloseTo(6 / 600);
    expect(perPixel[1]).toBeCloseTo(6 / 600);
  });

  it('draws nothing for a camera its hook leaves it out of, and draws again afterwards', () => {
    const sprite = factory.createSprite();
    sprite.onBeforeDraw = () => false;
    expect(draw(sprite, lookingAlongY())).toBe(0);
    expect(sprite.nativeMesh.geometry.drawRange.count).toBe(Infinity);
    sprite.onBeforeDraw = null;
    expect(draw(sprite, lookingAlongY())).toBe(Infinity);
  });

  it('clones into an independent sprite with the same look and hook', () => {
    const sprite = factory.createSprite({
      sizeMode: 'screen',
      size: { x: 10, y: 20 },
      color: 0x00ff00,
      pixelSnap: true,
    });
    const hook = () => {};
    sprite.onBeforeDraw = hook;
    sprite.position = { x: 1, y: 2, z: 3 };
    const copy = sprite.clone();
    expect(copy).not.toBe(sprite);
    expect(copy.nativeMaterial).not.toBe(sprite.nativeMaterial);
    expect(copy.spriteOptions.sizeMode).toBe('screen');
    expect(copy.size).toEqual({ x: 10, y: 20 });
    expect(copy.color).toBe(0x00ff00);
    expect(copy.pixelSnap).toBe(true);
    expect(copy.onBeforeDraw).toBe(hook);
    expect(copy.position).toEqual({ x: 1, y: 2, z: 3 });
    copy.size = { x: 1, y: 1 };
    expect(sprite.size).toEqual({ x: 10, y: 20 });
  });

  it('follows the entity it is attached to, at an offset in its frame', async () => {
    const scene = new ThreeSceneComponent();
    const world: ThreeGgWorld = new Gg3dWorld({ visualScene: scene });
    await world.init();
    const car = new Entity3d({});
    world.addEntity(car);
    const marker = world.addSprite({ size: 0.75 }, { attachTo: car, offset: { x: 1, y: 0, z: 2 } });
    expect(marker).toBeInstanceOf(Sprite3dEntity);
    expect(scene.nativeScene!.children).toContain(marker.sprite.nativeMesh);
    car.position = { x: 10, y: 0, z: 0 };
    car.rotation = Qtrn.fromEuler({ x: 0, y: 0, z: Math.PI / 2 });
    marker.tick$.next([0, 16]);
    expect(marker.position.x).toBeCloseTo(10);
    expect(marker.position.y).toBeCloseTo(1);
    expect(marker.position.z).toBeCloseTo(2);
    expect(marker.sprite.nativeMesh.position.y).toBeCloseTo(1);
    // ignored while attached
    marker.position = { x: 0, y: 0, z: 0 };
    expect(marker.position.x).toBeCloseTo(10);
    marker.detach();
    marker.position = { x: 0, y: 0, z: 0 };
    expect(marker.sprite.position).toEqual({ x: 0, y: 0, z: 0 });
    // shown and hidden with its parent, removed and disposed with it
    car.addChildren(marker);
    car.visible = false;
    expect(marker.sprite.visible).toBe(false);
    world.removeEntity(car, true);
    expect(scene.nativeScene!.children).not.toContain(marker.sprite.nativeMesh);
    expect(marker.disposed).toBe(true);
    world.dispose();
  });
});

describe('ThreeSpriteBatchComponent', () => {
  const factory = new ThreeFactory();
  const camera = new PerspectiveCamera();

  const centers = (batch: ThreeSpriteBatchComponent): number[] => {
    const attr = batch.nativeGeometry.getAttribute('particleCenter');
    const result: number[] = [];
    for (let i = 0; i < batch.nativeGeometry.instanceCount; i++) {
      result.push(attr.getX(i));
    }
    return result;
  };

  it('writes its sprites into the instance attributes, depth bias included', () => {
    const batch = factory.createSpriteBatch({ capacity: 4, sort: false, sizeMode: 'screen' });
    expect(batch).toBeInstanceOf(ThreeSpriteBatchComponent);
    expect(batch.nativeMaterial.defines).toHaveProperty('GG_DEPTH_BIAS');
    expect(batch.nativeMaterial.defines).toHaveProperty('GG_SCREEN_SIZE');
    batch.setSprites([
      { position: { x: 1, y: 0, z: 0 }, size: 8, depthBias: 0.5, color: 0xff0000, opacity: 0.25 },
      { position: { x: 2, y: 0, z: 0 }, size: { x: 2, y: 3 }, region: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } },
    ]);
    batch.prepareForCamera(camera, fakeRenderer(100, 50));
    expect(batch.nativeGeometry.instanceCount).toBe(2);
    expect(centers(batch)).toEqual([1, 2]);
    const g = batch.nativeGeometry;
    expect(g.getAttribute('particleDepthBias').getX(0)).toBe(0.5);
    expect(g.getAttribute('particleSize').getX(1)).toBe(2);
    expect(g.getAttribute('particleSize').getY(1)).toBe(3);
    expect(g.getAttribute('particleColor').getW(0)).toBe(0.25);
    expect(g.getAttribute('particleColor').getX(1)).toBe(1);
    expect(g.getAttribute('particleUv').getX(1)).toBe(0.5);
    expect(g.getAttribute('particleAnchor').getX(0)).toBe(0.5);
    expect(batch.nativeMaterial.uniforms.uViewport.value.toArray()).toEqual([100, 50]);
  });

  it('mirrors a sprite whose region has a negative width or height', () => {
    const batch = factory.createSpriteBatch({ capacity: 2, sort: false });
    batch.setSprites([
      { position: { x: 0, y: 0, z: 0 }, region: { x: 0.5, y: 0, width: 0.5, height: 0.5 } },
      { position: { x: 1, y: 0, z: 0 }, region: { x: 1, y: 0, width: -0.5, height: 0.5 } },
    ]);
    batch.prepareForCamera(camera, fakeRenderer());
    const attr = batch.nativeGeometry.getAttribute('particleUv');
    const uv = (i: number) => new Vector4(attr.getX(i), attr.getY(i), attr.getZ(i), attr.getW(i));
    expect(uv(1).toArray()).toEqual([1, 0, -0.5, 0.5]);
    // the second sprite shows the first one's half of the image, left and right swapped
    expect(sampledImagePoint(uv(1), { x: 0, y: 1 })).toEqual(sampledImagePoint(uv(0), { x: 1, y: 1 }));
    expect(sampledImagePoint(uv(1), { x: 1, y: 1 })).toEqual(sampledImagePoint(uv(0), { x: 0, y: 1 }));
  });

  it('keeps at most its capacity', () => {
    const batch = factory.createSpriteBatch({ capacity: 2 });
    batch.setSprites([0, 1, 2].map(x => ({ position: { x, y: 0, z: 0 } })));
    expect(batch.sprites.count).toBe(2);
  });

  it('sorts back to front for the camera unless told not to', () => {
    const batch = factory.createSpriteBatch({ capacity: 3 });
    batch.setSprites([0, 1, 2].map(x => ({ position: { x: 0, y: 0, z: -x } })));
    // PerspectiveCamera looks along -Z from the origin: the farthest is z -2
    batch.prepareForCamera(camera);
    const attr = batch.nativeGeometry.getAttribute('particleCenter');
    expect([0, 1, 2].map(i => attr.getZ(i))).toEqual([-2, -1, -0]);
  });

  it('sorts and uploads again only when its sprites changed or the camera moved', () => {
    const batch = factory.createSpriteBatch({ capacity: 3 });
    batch.setSprites([0, 1, 2].map(x => ({ position: { x: 0, y: 0, z: -x } })));
    const cam = new PerspectiveCamera();
    cam.updateMatrixWorld();
    const attr = batch.nativeGeometry.getAttribute('particleCenter') as BufferAttribute;
    batch.prepareForCamera(cam);
    const uploaded = attr.version;
    batch.prepareForCamera(cam);
    batch.prepareForCamera(cam);
    expect(attr.version).toBe(uploaded);
    // looking the other way: the nearest is now drawn first
    cam.rotation.y = Math.PI;
    cam.updateMatrixWorld();
    batch.prepareForCamera(cam);
    expect(attr.version).toBeGreaterThan(uploaded);
    expect([0, 1, 2].map(i => attr.getZ(i))).toEqual([-0, -1, -2]);
    const turned = attr.version;
    batch.sprites.position[2] = -5;
    batch.changed();
    batch.prepareForCamera(cam);
    expect(attr.version).toBeGreaterThan(turned);
    expect(attr.getZ(2)).toBe(-5);
  });

  it("gives its draw hook meters per pixel for depths in a scaled batch's own units", () => {
    const batch = factory.createSpriteBatch({ capacity: 1, sort: false });
    batch.setSprites([{ position: { x: 0, y: 0, z: -10 } }]);
    batch.scale = { x: 0.5, y: 0.5, z: 0.5 };
    batch.nativeMesh.updateMatrixWorld();
    // fov 90: the view is 2 * depth meters tall over 600 pixels
    const cam = new PerspectiveCamera(90, 4 / 3, 0.1, 100);
    cam.updateMatrixWorld();
    let depth = 0;
    let perPixel = 0;
    batch.onBeforeDraw = (view, sprites) => {
      // the sprite's depth along the view, in the batch's own space
      const [x, y, z] = sprites.position;
      const c = view.cameraPosition;
      const d = view.cameraDirection;
      depth = (x - c.x) * d.x + (y - c.y) * d.y + (z - c.z) * d.z;
      perPixel = view.metersPerPixel(depth);
    };
    batch.prepareForCamera(cam, fakeRenderer(800, 600));
    // 10 units of the batch are 5 m away
    expect(depth).toBeCloseTo(10);
    expect(perPixel).toBeCloseTo((2 * 5) / 600);
  });

  it('hands the draw hook the camera in its own space and draws what it writes', () => {
    const batch = factory.createSpriteBatch({ capacity: 2, sort: false });
    batch.setSprites([{ position: { x: 0, y: 0, z: -5 } }, { position: { x: 0, y: 0, z: -10 } }]);
    batch.position = { x: 100, y: 0, z: 0 };
    batch.nativeMesh.updateMatrixWorld();
    const cam = new PerspectiveCamera(90, 1, 0.1, 100);
    cam.updateMatrixWorld();
    let cameraPosition = { x: 0, y: 0, z: 0 };
    batch.onBeforeDraw = (view, sprites) => {
      cameraPosition = { ...view.cameraPosition };
      // fade by distance, drop the far one for this camera
      sprites.color[3] = 0.5;
      sprites.count = 1;
    };
    batch.prepareForCamera(cam, fakeRenderer());
    expect(cameraPosition.x).toBeCloseTo(-100);
    expect(batch.nativeGeometry.instanceCount).toBe(1);
    expect(batch.nativeGeometry.getAttribute('particleColor').getW(0)).toBe(0.5);
  });

  it('is filled through the scene hook in a world and leaves it on removal', async () => {
    const scene = new ThreeSceneComponent();
    const world: ThreeGgWorld = new Gg3dWorld({ visualScene: scene });
    await world.init();
    const glows = world.addSpriteBatch({ capacity: 4, blending: 'additive', sort: false });
    expect(glows).toBeInstanceOf(SpriteBatch3dEntity);
    expect(scene.nativeScene!.children).toContain(glows.batch.nativeMesh);
    glows.batch.setSprites([{ position: { x: 0, y: 0, z: 0 } }]);
    scene.nativeScene!.onBeforeRender(
      fakeRenderer(),
      scene.nativeScene!,
      camera,
      null as any,
      null as any,
      null as any,
    );
    expect(glows.batch.nativeGeometry.instanceCount).toBe(1);
    glows.visible = false;
    expect(glows.batch.visible).toBe(false);
    world.removeEntity(glows, true);
    expect(scene.beforeRenderHooks.size).toBe(0);
    world.dispose();
  });

  it('clones with its sprites, independently', () => {
    const batch = factory.createSpriteBatch({ capacity: 2, texture: new Texture() });
    batch.setSprites([{ position: { x: 7, y: 0, z: 0 } }]);
    const copy = batch.clone();
    expect(copy.sprites).not.toBe(batch.sprites);
    expect(copy.sprites.count).toBe(1);
    expect(copy.sprites.position[0]).toBe(7);
    expect(copy.texture).toBe(batch.texture);
    copy.sprites.position[0] = 1;
    expect(batch.sprites.position[0]).toBe(7);
  });
});
