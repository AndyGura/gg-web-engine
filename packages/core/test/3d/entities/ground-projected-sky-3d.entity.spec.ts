import {
  assertGroundProjectedSkyShape,
  Backdrop3dEntity,
  Entity3d,
  Frame3d,
  Gg3dLevelLoader,
  Gg3dWorld,
  GroundProjectedSky3dEntity,
  IGroundProjectedSky3dComponent,
  LevelJson,
  Qtrn,
  resolveGroundProjectedSky3dOptions,
} from '../../../src';
import { mock3DObject } from '../../mocks/object.mock';

const mockSky = (): IGroundProjectedSky3dComponent =>
  ({ ...mock3DObject() }) as unknown as IGroundProjectedSky3dComponent;

async function makeWorld() {
  const visualScene = {
    init: async () => {},
    dispose: () => {},
    factory: { createGroundProjectedSky: jest.fn(() => mockSky()) },
  };
  const world = new Gg3dWorld({ visualScene: visualScene as any });
  await world.init();
  return { world, factory: visualScene.factory };
}

describe('resolveGroundProjectedSky3dOptions', () => {
  it('fills in the radius and resolution', () => {
    expect(resolveGroundProjectedSky3dOptions({ texture: 't', height: 1.7 })).toEqual({
      texture: 't',
      height: 1.7,
      radius: 100,
      resolution: 128,
    });
    expect(resolveGroundProjectedSky3dOptions({ texture: 't', height: 2, radius: 50, resolution: 32 })).toEqual({
      texture: 't',
      height: 2,
      radius: 50,
      resolution: 32,
    });
  });

  it.each([
    ['height', { height: 0 }],
    ['height', { height: -1 }],
    ['height', { height: NaN }],
    ['radius', { height: 1, radius: 0 }],
    ['radius', { height: 1, radius: Infinity }],
    ['resolution', { height: 1, resolution: -4 }],
  ])('refuses a %s that is not a positive number', (key, options) => {
    expect(() => resolveGroundProjectedSky3dOptions({ texture: 't', ...(options as { height: number }) })).toThrow(
      `"${key}" must be a positive number`,
    );
  });

  it('refuses a radius that is not more than 1.5 times the height, which leaves the sphere no ground', () => {
    expect(() => resolveGroundProjectedSky3dOptions({ texture: 't', height: 10, radius: 15 })).toThrow(
      '"radius" (15) must be more than 1.5 * "height" (10)',
    );
    expect(() => resolveGroundProjectedSky3dOptions({ texture: 't', height: 70 })).toThrow('"radius" (100)');
    expect(resolveGroundProjectedSky3dOptions({ texture: 't', height: 10, radius: 15.01 }).radius).toBe(15.01);
  });
});

describe('assertGroundProjectedSkyShape', () => {
  it('checks a radius against the height as it stands, for setters', () => {
    expect(() => assertGroundProjectedSkyShape(1.7, 100)).not.toThrow();
    expect(() => assertGroundProjectedSkyShape(1.7, 2.55)).toThrow('must be more than 1.5');
    expect(() => assertGroundProjectedSkyShape(1.7, NaN)).toThrow('must be more than 1.5');
  });
});

describe('GroundProjectedSky3dEntity', () => {
  it('moves and turns its sky', () => {
    const entity = new GroundProjectedSky3dEntity(mockSky());
    const yaw = Qtrn.fromEuler({ x: 0, y: 0, z: 1 });
    entity.position = { x: 1, y: 2, z: 3 };
    entity.rotation = yaw;
    expect(entity.sky.position).toEqual({ x: 1, y: 2, z: 3 });
    expect(entity.sky.rotation).toEqual(yaw);
  });

  it('starts where its sky already is, and a frame switch moves it from there', () => {
    const sky = mockSky();
    const yaw = Qtrn.fromEuler({ x: 0, y: 0, z: 1 });
    sky.position = { x: 50, y: 0, z: 0 };
    sky.rotation = yaw;
    const entity = new GroundProjectedSky3dEntity(sky);
    expect(entity.position).toEqual({ x: 50, y: 0, z: 0 });
    expect(entity.rotation).toEqual(yaw);
    entity.onFrameSwitch(new Frame3d({ x: -50, y: 0, z: 0 }, 0));
    expect(entity.position.x).toBeCloseTo(0);
    expect(entity.sky.position).toEqual(entity.position);
  });

  it('keeps its global place and facing over a frame switch', () => {
    const entity = new GroundProjectedSky3dEntity(mockSky());
    entity.position = { x: 5, y: 0, z: 0 };
    const delta = new Frame3d({ x: -5, y: 0, z: 0 }, Math.PI / 2);
    entity.onFrameSwitch(delta);
    expect(entity.position.x).toBeCloseTo(-5);
    expect(entity.position.y).toBeCloseTo(5);
    expect(entity.sky.position).toEqual(entity.position);
    expect(entity.rotation).toEqual(delta.toGlobalRotation(Qtrn.O));
    expect(entity.sky.rotation).toEqual(entity.rotation);
  });

  it('is shown and hidden with its parent', async () => {
    const { world } = await makeWorld();
    const parent = new Entity3d({});
    const entity = new GroundProjectedSky3dEntity(mockSky());
    parent.addChildren(entity);
    world.addEntity(parent);
    parent.visible = false;
    expect(entity.sky.visible).toBe(false);
    parent.visible = true;
    expect(entity.sky.visible).toBe(true);
  });

  it('is created and added by Gg3dWorld.addGroundProjectedSky, standing at the given point', async () => {
    const { world, factory } = await makeWorld();
    const entity = world.addGroundProjectedSky({ texture: 'pano', height: 1.7, radius: 200 }, { x: 1, y: 2, z: 0 });
    expect(factory.createGroundProjectedSky).toHaveBeenCalledWith({ texture: 'pano', height: 1.7, radius: 200 });
    expect(entity).toBeInstanceOf(GroundProjectedSky3dEntity);
    expect(entity.world).toBe(world);
    expect(entity.position).toEqual({ x: 1, y: 2, z: 0 });
    expect(world.addGroundProjectedSky({ texture: 'pano', height: 1 }).position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('throws from Gg3dWorld.addGroundProjectedSky without a visual scene', () => {
    const world = new Gg3dWorld({});
    expect(() => world.addGroundProjectedSky({ texture: 'pano', height: 1 })).toThrow('without a visual scene');
  });

  it('can be a child of a backdrop', () => {
    const backdrop = new Backdrop3dEntity({} as any);
    const entity = new GroundProjectedSky3dEntity(mockSky());
    expect(() => backdrop.addChildren(entity)).not.toThrow();
    expect(entity.parent).toBe(backdrop);
  });
});

describe('"GroundProjectedSky" level class', () => {
  const skyScene = () => ({
    factory: { createGroundProjectedSky: jest.fn(() => mockSky()) },
    loader: { loadTexture: jest.fn(async () => 'pano-texture'), disposeTexture: jest.fn() },
    dispose: () => {},
  });

  it('loads its panorama as an equirectangular texture and creates the sky where it stands', async () => {
    const visualScene = skyScene();
    const world = { visualScene, addEntity: jest.fn(), removeEntity: jest.fn() } as unknown as Gg3dWorld;
    const loader = new Gg3dLevelLoader(world);
    const yaw = Qtrn.fromEuler({ x: 0, y: 0, z: Math.PI / 2 });
    const level: LevelJson = {
      entities: [
        {
          class: 'GroundProjectedSky',
          name: 'City',
          position: { x: 1, y: 2, z: 0 },
          rotation: yaw,
          config: { texture: 'city.jpg', height: 1.7, radius: 300 },
        },
      ],
    };
    const group = await loader.loadLevel(level, 'L');
    expect(visualScene.loader.loadTexture).toHaveBeenCalledWith('city.jpg', { mapping: 'equirectangular' });
    expect(visualScene.factory.createGroundProjectedSky).toHaveBeenCalledWith({
      texture: 'pano-texture',
      height: 1.7,
      radius: 300,
    });
    const sky = group.getChildEntityByName<GroundProjectedSky3dEntity>('City');
    expect(sky).toBeInstanceOf(GroundProjectedSky3dEntity);
    expect(sky.position).toEqual({ x: 1, y: 2, z: 0 });
    expect(sky.rotation).toEqual(yaw);
    const json = loader.serializeEntity(sky)!;
    expect(json.class).toBe('GroundProjectedSky');
    expect(json.config).toMatchObject({ texture: 'city.jpg', height: 1.7, radius: 300 });
  });

  it('shares its texture with an "Environment" using the same panorama', async () => {
    const visualScene = { ...skyScene(), setEnvironment: jest.fn(), environment: {} };
    const world = { visualScene, addEntity: jest.fn(), removeEntity: jest.fn() } as unknown as Gg3dWorld;
    const loader = new Gg3dLevelLoader(world);
    await loader.loadLevel(
      {
        entities: [
          { class: 'Environment', config: { environmentMap: { equirectangular: 'city.jpg' } } },
          { class: 'GroundProjectedSky', config: { texture: 'city.jpg', height: 1.7 } },
        ],
      },
      'L',
    );
    expect(visualScene.loader.loadTexture).toHaveBeenCalledTimes(1);
  });

  it('requires a texture, and is a no-op without a visual scene', async () => {
    const loader = new Gg3dLevelLoader({ visualScene: skyScene(), addEntity: jest.fn() } as unknown as Gg3dWorld);
    await expect(loader.createEntity({ class: 'GroundProjectedSky', config: { height: 1 } })).rejects.toThrow(
      '"texture" is required',
    );
    const bare = new Gg3dLevelLoader({ addEntity: jest.fn() } as unknown as Gg3dWorld);
    expect(await bare.createEntity({ class: 'GroundProjectedSky', config: { texture: 'a.jpg', height: 1 } })).toBe(
      undefined,
    );
  });
});
