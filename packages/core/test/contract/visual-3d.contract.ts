// Shared contract suite for 3D rendering adapters, run from each adapter's test folder:
//
//   import { describeVisual3dContract } from '../../../core/test/contract/visual-3d.contract';
//   describeVisual3dContract('three', () => new ThreeFactory());
//
// It checks what an app relies on when it swaps renderers: the factory builds every primitive,
// lengths are in meters and Z is up (a cylinder's height runs along Z), transforms read back as
// set, and clones are independent. It needs no GPU, so it does not check pixels, materials or
// lighting, which stay renderer-specific.
import {
  IDisplayObject3dComponent,
  IDisplayObject3dComponentFactory,
  Point3,
  Qtrn,
  Shape3DMeshDescriptor,
} from '@gg-web-engine/core';

const size = (o: IDisplayObject3dComponent): Point3 => {
  const { min, max } = o.getBoundings();
  return { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
};

export type Visual3dContractOptions = {
  /** Primitive shapes the renderer cannot draw; asking for one must fail with an error. */
  unsupportedShapes?: Shape3DMeshDescriptor['shape'][];
};

export function describeVisual3dContract(
  backend: string,
  createFactory: () => IDisplayObject3dComponentFactory,
  options: Visual3dContractOptions = {},
): void {
  const unsupported = new Set(options.unsupportedShapes ?? []);
  describe(`3D visual contract: ${backend}`, () => {
    let factory: IDisplayObject3dComponentFactory;

    beforeEach(() => {
      factory = createFactory();
    });

    const sized: [Shape3DMeshDescriptor, Point3][] = [
      [
        { shape: 'BOX', dimensions: { x: 1, y: 2, z: 3 } },
        { x: 1, y: 2, z: 3 },
      ],
      [
        { shape: 'SPHERE', radius: 0.5 },
        { x: 1, y: 1, z: 1 },
      ],
      [
        { shape: 'CYLINDER', radius: 0.5, height: 3 },
        { x: 1, y: 1, z: 3 },
      ],
      [
        { shape: 'CONE', radius: 0.5, height: 3 },
        { x: 1, y: 1, z: 3 },
      ],
      [
        { shape: 'CAPSULE', radius: 0.5, centersDistance: 2 },
        { x: 1, y: 1, z: 3 },
      ],
    ];
    for (const [descriptor, expected] of sized) {
      it(`builds a ${descriptor.shape} sized in meters, its long axis along Z`, () => {
        const s = size(factory.createPrimitive(descriptor));
        expect(s.x).toBeCloseTo(expected.x, 1);
        expect(s.y).toBeCloseTo(expected.y, 1);
        expect(s.z).toBeCloseTo(expected.z, 1);
      });
    }

    it('builds a PLANE lying in the XY ground plane (flat along Z)', () => {
      const s = size(factory.createPrimitive({ shape: 'PLANE', dimensions: { x: 4, y: 2 } }));
      expect(s.x).toBeCloseTo(4, 1);
      expect(s.y).toBeCloseTo(2, 1);
      expect(s.z).toBeCloseTo(0, 1);
    });

    it('builds a COMPOUND primitive from positioned children', () => {
      const compound = factory.createPrimitive({
        shape: 'COMPOUND',
        children: [
          { position: { x: -1, y: 0, z: 0 }, shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } } },
          { position: { x: 1, y: 0, z: 0 }, shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } } },
        ],
      });
      expect(size(compound).x).toBeCloseTo(3, 1);
    });

    const vertices = [
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
    ];
    const vertexShapes: Shape3DMeshDescriptor[] = [
      { shape: 'CONVEX_HULL', vertices },
      {
        shape: 'MESH',
        vertices,
        faces: [
          [0, 1, 2],
          [0, 1, 3],
          [0, 2, 3],
          [1, 2, 3],
        ],
      },
    ];
    for (const descriptor of vertexShapes) {
      if (unsupported.has(descriptor.shape)) {
        it(`refuses a ${descriptor.shape} primitive with an error`, () => {
          expect(() => factory.createPrimitive(descriptor)).toThrow();
        });
      } else {
        it(`builds a ${descriptor.shape} primitive spanning its vertices`, () => {
          const s = size(factory.createPrimitive(descriptor));
          expect(s.x).toBeCloseTo(1, 1);
          expect(s.y).toBeCloseTo(1, 1);
          expect(s.z).toBeCloseTo(1, 1);
        });
      }
    }

    if (!unsupported.has('MESH')) {
      it('builds a MESH primitive from typed arrays spanning its vertices', () => {
        const s = size(
          factory.createPrimitive({
            shape: 'MESH',
            vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
            faces: new Uint32Array([0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3]),
          }),
        );
        expect(s.x).toBeCloseTo(1, 1);
        expect(s.y).toBeCloseTo(1, 1);
        expect(s.z).toBeCloseTo(1, 1);
      });
    }

    it('reads position, rotation, scale and visibility back as set', () => {
      const box = factory.createBox({ x: 1, y: 1, z: 1 });
      const rotation = Qtrn.fromEuler({ x: 0.1, y: 0.2, z: 0.3 });
      box.position = { x: 1, y: 2, z: 3 };
      box.rotation = rotation;
      box.scale = { x: 2, y: 3, z: 4 };
      box.visible = false;
      expect(box.position).toEqual({ x: expect.closeTo(1), y: expect.closeTo(2), z: expect.closeTo(3) });
      expect(box.rotation).toEqual({
        x: expect.closeTo(rotation.x),
        y: expect.closeTo(rotation.y),
        z: expect.closeTo(rotation.z),
        w: expect.closeTo(rotation.w),
      });
      expect(box.scale).toEqual({ x: expect.closeTo(2), y: expect.closeTo(3), z: expect.closeTo(4) });
      expect(box.visible).toBe(false);
    });

    it('applies scale to its boundings', () => {
      const box = factory.createBox({ x: 1, y: 1, z: 1 });
      box.scale = { x: 2, y: 3, z: 4 };
      const s = size(box);
      expect(s.x).toBeCloseTo(2, 1);
      expect(s.y).toBeCloseTo(3, 1);
      expect(s.z).toBeCloseTo(4, 1);
    });

    it('measures local boundings in its own frame, whatever its transform', () => {
      const box = factory.createBox({ x: 1, y: 2, z: 3 });
      box.position = { x: 10, y: -5, z: 2 };
      box.rotation = Qtrn.fromEuler({ x: 0.4, y: 0.3, z: Math.PI / 4 });
      box.scale = { x: 2, y: 2, z: 2 };
      const { min, max } = box.getLocalBoundings();
      expect(min).toEqual({ x: expect.closeTo(-0.5), y: expect.closeTo(-1), z: expect.closeTo(-1.5) });
      expect(max).toEqual({ x: expect.closeTo(0.5), y: expect.closeTo(1), z: expect.closeTo(1.5) });
      // the world box of the turned object is bigger
      expect(size(box).x).toBeGreaterThan(2.5);
    });

    it('counts children of local boundings with their own transforms, leaving hidden ones out', () => {
      const parent = factory.createBox({ x: 1, y: 1, z: 1 });
      parent.position = { x: 3, y: 3, z: 3 };
      parent.rotation = Qtrn.fromAngle({ x: 0, y: 0, z: 1 }, 1);
      const child = factory.createBox({ x: 1, y: 1, z: 1 });
      child.position = { x: 0, y: 2, z: 0 };
      child.scale = { x: 1, y: 1, z: 2 };
      parent.addChild(child);
      const hidden = factory.createBox({ x: 1, y: 1, z: 1 });
      hidden.position = { x: 0, y: 0, z: 10 };
      hidden.visible = false;
      parent.addChild(hidden);
      const { min, max } = parent.getLocalBoundings();
      expect(min).toEqual({ x: expect.closeTo(-0.5), y: expect.closeTo(-0.5), z: expect.closeTo(-1) });
      expect(max).toEqual({ x: expect.closeTo(0.5), y: expect.closeTo(2.5), z: expect.closeTo(1) });
    });

    it('clones into an independent object with the same transform', () => {
      const box = factory.createBox({ x: 1, y: 2, z: 3 });
      box.position = { x: 1, y: 2, z: 3 };
      box.scale = { x: 2, y: 2, z: 2 };
      const copy = box.clone();
      expect(copy).not.toBe(box);
      expect(copy.position).toEqual({ x: expect.closeTo(1), y: expect.closeTo(2), z: expect.closeTo(3) });
      expect(copy.scale).toEqual({ x: expect.closeTo(2), y: expect.closeTo(2), z: expect.closeTo(2) });
      copy.position = { x: 9, y: 9, z: 9 };
      expect(box.position.x).toBeCloseTo(1);
      expect(size(copy).z).toBeCloseTo(6, 1);
    });

    it('makes a clone unique without changing its transform or size, any number of times', () => {
      const box = factory.createBox({ x: 1, y: 2, z: 3 });
      const copy = box.clone();
      copy.position = { x: 4, y: 5, z: 6 };
      copy.makeUnique();
      copy.makeUnique('meshes');
      copy.makeUnique('all');
      copy.makeUnique('materials');
      expect(copy.position).toEqual({ x: expect.closeTo(4), y: expect.closeTo(5), z: expect.closeTo(6) });
      expect(size(copy).z).toBeCloseTo(3, 1);
      copy.dispose();
      expect(size(box).z).toBeCloseTo(3, 1);
    });

    it('nests children by name: addChild, popChild, removeChild', () => {
      const parent = factory.createBox({ x: 1, y: 1, z: 1 });
      const child = factory.createSphere(0.5);
      child.name = 'wheel';
      parent.addChild(child);
      const popped = parent.popChild('wheel');
      expect(popped).not.toBeNull();
      expect(parent.popChild('wheel')).toBeNull();
      const other = factory.createSphere(0.5);
      parent.addChild(other);
      parent.removeChild(other);
    });

    it('toggles shadows', () => {
      const box = factory.createBox({ x: 1, y: 1, z: 1 });
      box.castShadow = true;
      box.receiveShadow = true;
      expect(box.castShadow).toBe(true);
      expect(box.receiveShadow).toBe(true);
    });

    it('creates a perspective camera and every kind of light', () => {
      expect(factory.createPerspectiveCamera({ fov: 60, aspectRatio: 1.5 })).toBeTruthy();
      for (const type of ['AMBIENT', 'HEMISPHERE', 'DIRECTIONAL', 'POINT', 'SPOT'] as const) {
        expect(factory.createLight({ type, color: 0xffffff, intensity: 1 })).toBeTruthy();
      }
    });

    it('creates a sprite whose look reads back as set, defaults filled in', () => {
      const sprite = factory.createSprite({
        sizeMode: 'screen',
        size: 24,
        anchor: { x: 0.5, y: 1 },
        blending: 'additive',
      });
      expect(sprite.spriteOptions.sizeMode).toBe('screen');
      expect(sprite.spriteOptions.blending).toBe('additive');
      expect(sprite.size).toEqual({ x: 24, y: 24 });
      expect(sprite.anchor).toEqual({ x: 0.5, y: 1 });
      expect(sprite.region).toEqual({ x: 0, y: 0, width: 1, height: 1 });
      expect(sprite.color).toBe(0xffffff);
      expect(sprite.opacity).toBe(1);
      expect(sprite.angle).toBe(0);
      expect(sprite.depthBias).toBe(0);
      expect(sprite.pixelSnap).toBe(false);
      expect(sprite.onBeforeDraw).toBeNull();
      sprite.opacity = 0.5;
      sprite.depthBias = 0.25;
      expect(sprite.opacity).toBe(0.5);
      expect(sprite.depthBias).toBe(0.25);
      sprite.castShadow = true;
      expect(sprite.castShadow).toBe(false);
    });

    it('clones a sprite into an independent one with the same look', () => {
      const sprite = factory.createSprite({ size: { x: 2, y: 1 }, color: 0xff0000 });
      sprite.position = { x: 1, y: 2, z: 3 };
      const copy = sprite.clone();
      expect(copy.size).toEqual({ x: 2, y: 1 });
      expect(copy.color).toBe(0xff0000);
      expect(copy.position).toEqual({ x: 1, y: 2, z: 3 });
      copy.color = 0x00ff00;
      expect(sprite.color).toBe(0xff0000);
    });

    it('creates a sprite batch holding at most its capacity, cloned with its sprites', () => {
      const batch = factory.createSpriteBatch({ capacity: 2 });
      expect(batch.capacity).toBe(2);
      expect(batch.sprites.capacity).toBe(2);
      batch.setSprites([0, 1, 2].map(x => ({ position: { x, y: 0, z: 0 } })));
      expect(batch.sprites.count).toBe(2);
      const copy = batch.clone();
      expect(copy.sprites).not.toBe(batch.sprites);
      expect(copy.sprites.count).toBe(2);
      expect(copy.sprites.position[3]).toBe(1);
    });

    describe('ground-projected sky', () => {
      const panorama = () =>
        factory.createTextureFromCanvas(document.createElement('canvas'), { mapping: 'equirectangular' });

      it('reads its settings back, defaults filled in, and refuses a size that is not positive', () => {
        const texture = panorama();
        const sky = factory.createGroundProjectedSky({ texture, height: 1.7 });
        expect(sky.skyOptions).toEqual({ texture, height: 1.7, radius: 100, resolution: 128 });
        sky.height = 2;
        sky.radius = 50;
        const other = panorama();
        sky.texture = other;
        expect(sky.skyOptions).toEqual({ texture: other, height: 2, radius: 50, resolution: 128 });
        expect(() => (sky.height = 0)).toThrow();
        expect(() => (sky.radius = -1)).toThrow();
        expect(() => factory.createGroundProjectedSky({ texture, height: -1 })).toThrow();
        sky.castShadow = true;
        sky.receiveShadow = true;
        expect(sky.castShadow).toBe(false);
        expect(sky.receiveShadow).toBe(false);
      });

      it('lays its ground flat at its position, its sphere around the camera height, Z up', () => {
        const sky = factory.createGroundProjectedSky({ texture: panorama(), height: 2, radius: 10, resolution: 16 });
        sky.position = { x: 5, y: -3, z: 1 };
        const { min, max } = sky.getBoundings();
        expect(min.z).toBeCloseTo(1);
        expect(max.z).toBeCloseTo(1 + 2 + 10);
        expect(min.x).toBeCloseTo(5 - 10);
        expect(max.x).toBeCloseTo(5 + 10);
        expect(min.y).toBeCloseTo(-3 - 10);
        expect(max.y).toBeCloseTo(-3 + 10);
        sky.height = 4;
        expect(sky.getBoundings().max.z).toBeCloseTo(1 + 4 + 10);
      });

      it('clones into an independent sky with the same settings and transform', () => {
        const sky = factory.createGroundProjectedSky({ texture: panorama(), height: 1.7, radius: 30 });
        sky.position = { x: 1, y: 2, z: 3 };
        const copy = sky.clone();
        expect(copy.skyOptions).toEqual(sky.skyOptions);
        expect(copy.position).toEqual({ x: 1, y: 2, z: 3 });
        copy.height = 3;
        expect(sky.height).toBe(1.7);
        copy.dispose();
        sky.dispose();
      });
    });

    describe('reflection probe', () => {
      it('reads its settings back, defaults filled in, and refuses settings it cannot draw', () => {
        const probe = factory.createReflectionProbe({ far: 60 });
        expect(probe.probeOptions).toEqual({ resolution: 128, near: 0.5, far: 60, facesPerFrame: 6, intensity: 1 });
        probe.near = 1;
        probe.far = 40;
        probe.facesPerFrame = 2;
        probe.intensity = 0.5;
        expect(probe.probeOptions).toEqual({ resolution: 128, near: 1, far: 40, facesPerFrame: 2, intensity: 0.5 });
        expect(() => (probe.far = 0.5)).toThrow();
        expect(() => (probe.facesPerFrame = 0)).toThrow();
        expect(() => (probe.intensity = -1)).toThrow();
        expect(() => factory.createReflectionProbe({ resolution: 0 })).toThrow();
        probe.dispose();
      });

      it('adds and removes targets, each once, and clones without them', () => {
        const probe = factory.createReflectionProbe({ resolution: 16 });
        const target = factory.createPrimitive(
          { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } },
          { shading: 'standart' },
        );
        probe.addTarget(target);
        probe.addTarget(target);
        expect(probe.targets).toEqual([target]);
        probe.position = { x: 1, y: 2, z: 3 };
        const copy = probe.clone();
        expect(copy.targets).toEqual([]);
        expect(copy.probeOptions).toEqual(probe.probeOptions);
        expect(copy.position).toEqual({ x: 1, y: 2, z: 3 });
        probe.removeTarget(target);
        expect(probe.targets).toEqual([]);
        copy.dispose();
        probe.dispose();
        target.dispose();
      });
    });
  });
}
