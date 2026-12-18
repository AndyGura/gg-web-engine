import { Gg3dWorld, ReflectionProbe3dEntity } from '@gg-web-engine/core';
import {
  Camera,
  CubeCamera,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Scene,
  Texture,
  WebGLRenderer,
} from 'three';
import {
  ThreeDisplayObjectComponent,
  ThreeFactory,
  ThreeGgWorld,
  ThreeReflectionProbeComponent,
  ThreeSceneComponent,
} from '../../src';

/** What a capture needs of a `WebGLRenderer`, recording every face it draws. */
function fakeRenderer() {
  const faces: { face: number; camera: Camera; visible: boolean[] }[] = [];
  let watched: Object3D[] = [];
  let target: unknown = null;
  let face = 0;
  const renderer = {
    domElement: document.createElement('canvas'),
    coordinateSystem: 2000,
    autoClear: true,
    xr: { enabled: false },
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => target,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => 0,
    setRenderTarget: jest.fn((t: unknown, f = 0) => {
      target = t;
      face = f;
    }),
    clear: jest.fn(),
    render: jest.fn((_scene: Scene, camera: Camera) => {
      faces.push({ face, camera, visible: watched.map(o => o.visible) });
      expect(renderer.shadowMap.autoUpdate).toBe(false);
    }),
  };
  return {
    renderer: renderer as unknown as WebGLRenderer & typeof renderer,
    faces,
    watch: (...objects: Object3D[]) => (watched = objects),
  };
}

const reflective = () =>
  new ThreeDisplayObjectComponent(
    new Mesh(undefined, [new MeshStandardMaterial({ envMapIntensity: 0.3 }), new MeshBasicMaterial()]),
  );
const materialsOf = (target: ThreeDisplayObjectComponent) =>
  (target.nativeMesh as Mesh).material as [MeshStandardMaterial, MeshBasicMaterial];

describe('ThreeReflectionProbeComponent', () => {
  it('is created by the factory with its settings', () => {
    const probe = new ThreeFactory().createReflectionProbe({ resolution: 64, far: 50 });
    expect(probe).toBeInstanceOf(ThreeReflectionProbeComponent);
    expect(probe.probeOptions).toEqual({ resolution: 64, near: 0.5, far: 50, facesPerFrame: 6, intensity: 1 });
  });

  it('draws all six faces at first, then facesPerFrame in turn, from its world position, with its targets hidden', () => {
    const probe = new ThreeReflectionProbeComponent({ resolution: 16, facesPerFrame: 2 });
    const target = reflective();
    const scene = new Scene();
    scene.add(probe.nativeMesh, target.nativeMesh);
    probe.position = { x: 1, y: 2, z: 3 };
    probe.addTarget(target);
    const { renderer, faces, watch } = fakeRenderer();
    watch(target.nativeMesh);
    probe.capture(renderer, scene);
    expect(faces.map(f => f.face)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(faces.every(f => f.visible[0] === false)).toBe(true);
    expect(target.nativeMesh.visible).toBe(true);
    const cubeCamera = faces[0].camera.parent as CubeCamera;
    expect(cubeCamera.position.toArray()).toEqual([1, 2, 3]);
    expect(renderer.shadowMap.autoUpdate).toBe(true);
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(null, 0, 0);
    faces.length = 0;
    probe.capture(renderer, scene);
    probe.capture(renderer, scene);
    expect(faces.map(f => f.face)).toEqual([0, 1, 2, 3]);
  });

  it('asks for the cube to be prefiltered again only once all six faces are new', () => {
    const probe = new ThreeReflectionProbeComponent({ resolution: 16, facesPerFrame: 2 });
    probe.addTarget(reflective());
    const { renderer } = fakeRenderer();
    const scene = new Scene();
    probe.capture(renderer, scene);
    const cube = materialsOf(probe.targets[0] as ThreeDisplayObjectComponent)[0].envMap!;
    const versions = [cube.pmremVersion];
    for (let i = 0; i < 6; i++) {
      probe.capture(renderer, scene);
      versions.push(cube.pmremVersion);
    }
    // all six faces at first, then two per frame: a new prefilter every third frame
    expect(versions).toEqual([1, 1, 1, 2, 2, 2, 3]);
  });

  it('points the PBR materials of its targets at the capture, and gives them back what they had', () => {
    const probe = new ThreeReflectionProbeComponent({ resolution: 16, intensity: 2 });
    const target = reflective();
    const [standard, basic] = materialsOf(target);
    const before = new Texture();
    standard.envMap = before;
    probe.addTarget(target);
    probe.addTarget(target);
    expect(probe.targets).toEqual([target]);
    const { renderer } = fakeRenderer();
    probe.capture(renderer, new Scene());
    expect(standard.envMap).toBeTruthy();
    expect(standard.envMap).not.toBe(before);
    expect((standard.envMap as Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture).toBe(true);
    expect(standard.envMapIntensity).toBe(2);
    expect(basic.envMap).toBeNull();
    probe.intensity = 1.5;
    expect(standard.envMapIntensity).toBe(1.5);
    probe.removeTarget(target);
    expect(probe.targets).toEqual([]);
    expect(standard.envMap).toBe(before);
    expect(standard.envMapIntensity).toBe(0.3);
  });

  it('captures nothing while hidden, and follows a target whose materials were replaced', () => {
    const probe = new ThreeReflectionProbeComponent({ resolution: 16 });
    const target = reflective();
    probe.addTarget(target);
    const { renderer, faces } = fakeRenderer();
    probe.visible = false;
    probe.capture(renderer, new Scene());
    expect(faces).toEqual([]);
    probe.visible = true;
    probe.capture(renderer, new Scene());
    const [old] = materialsOf(target);
    const cube = old.envMap;
    const replacement = new MeshStandardMaterial();
    (target.nativeMesh as Mesh).material = replacement;
    probe.capture(renderer, new Scene());
    expect(replacement.envMap).toBe(cube);
    expect(old.envMap).toBeNull();
  });

  it('is captured by its scene before each frame, and gives the materials back when it leaves the world', async () => {
    const scene = new ThreeSceneComponent();
    const world: ThreeGgWorld = new Gg3dWorld({ visualScene: scene });
    await world.init();
    const target = reflective();
    const [standard] = materialsOf(target);
    const entity = world.addReflectionProbe({ resolution: 16 });
    expect(entity).toBeInstanceOf(ReflectionProbe3dEntity);
    entity.probe.addTarget(target);
    const { renderer, faces } = fakeRenderer();
    scene.prepareFrame(renderer);
    expect(faces).toHaveLength(6);
    expect(standard.envMap).toBeTruthy();
    world.removeEntity(entity);
    expect(standard.envMap).toBeNull();
    scene.prepareFrame(renderer);
    expect(faces).toHaveLength(6);
    world.dispose();
  });

  it('frees the capture of a renderer that left, and draws all six faces again after a restored context', async () => {
    const scene = new ThreeSceneComponent();
    const world: ThreeGgWorld = new Gg3dWorld({ visualScene: scene });
    await world.init();
    const entity = world.addReflectionProbe({ resolution: 16, facesPerFrame: 1 });
    const { renderer, faces } = fakeRenderer();
    scene.prepareFrame(renderer);
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    faces.length = 0;
    scene.prepareFrame(renderer);
    expect(faces).toHaveLength(6);
    const removeListener = jest.spyOn(renderer.domElement, 'removeEventListener');
    scene.releaseRenderer(renderer);
    expect(removeListener).toHaveBeenCalledWith('webglcontextrestored', expect.any(Function));
    faces.length = 0;
    scene.prepareFrame(renderer);
    expect(faces).toHaveLength(6);
    entity.probe.near = 1;
    entity.probe.far = 20;
    const camera = faces[0].camera as Camera & { near: number; far: number };
    expect([camera.near, camera.far]).toEqual([1, 20]);
    world.dispose();
  });

  it('clones with the same settings and transform, without targets', () => {
    const probe = new ThreeReflectionProbeComponent({ resolution: 32, far: 40 });
    probe.position = { x: 1, y: 0, z: 2 };
    probe.addTarget(reflective());
    const copy = probe.clone();
    expect(copy.probeOptions).toEqual(probe.probeOptions);
    expect(copy.position).toEqual({ x: 1, y: 0, z: 2 });
    expect(copy.targets).toEqual([]);
  });
});
