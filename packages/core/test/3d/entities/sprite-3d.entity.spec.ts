import {
  createSpriteBatchBuffers,
  Entity3d,
  Frame3d,
  Gg3dLevelLoader,
  Gg3dWorld,
  ISprite3dComponent,
  ISpriteBatch3dComponent,
  LevelJson,
  Qtrn,
  Sprite3dEntity,
  SpriteBatch3dEntity,
  writeBatchSprite,
} from '../../../src';
import { mock3DObject } from '../../mocks/object.mock';

const mockSprite = (): ISprite3dComponent =>
  ({ ...mock3DObject(), dispose: jest.fn() }) as unknown as ISprite3dComponent;
const mockBatch = (): ISpriteBatch3dComponent => ({ ...mock3DObject() }) as unknown as ISpriteBatch3dComponent;

async function makeWorld() {
  const visualScene = {
    init: async () => {},
    dispose: () => {},
    factory: { createSprite: jest.fn(() => mockSprite()), createSpriteBatch: jest.fn(() => mockBatch()) },
  };
  const world = new Gg3dWorld({ visualScene: visualScene as any });
  await world.init();
  return { world, factory: visualScene.factory };
}

describe('Sprite3dEntity', () => {
  it('moves its sprite where it is put', () => {
    const entity = new Sprite3dEntity(mockSprite());
    entity.position = { x: 1, y: 2, z: 3 };
    expect(entity.sprite.position).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('follows its target at an offset turned by the target, on every tick', () => {
    const target = { position: { x: 10, y: 0, z: 0 }, rotation: Qtrn.O };
    const entity = new Sprite3dEntity(mockSprite(), { attachTo: target, offset: { x: 1, y: 0, z: 2 } });
    expect(entity.position).toEqual({ x: 11, y: 0, z: 2 });
    target.rotation = Qtrn.fromEuler({ x: 0, y: 0, z: Math.PI / 2 });
    target.position = { x: 0, y: 0, z: 0 };
    entity.tick$.next([0, 16]);
    expect(entity.position.x).toBeCloseTo(0);
    expect(entity.position.y).toBeCloseTo(1);
    expect(entity.position.z).toBeCloseTo(2);
    expect(entity.sprite.position.y).toBeCloseTo(1);
    entity.offset = { x: 0, y: 0, z: 5 };
    expect(entity.position.z).toBeCloseTo(5);
    entity.position = { x: 9, y: 9, z: 9 };
    expect(entity.position.z).toBeCloseTo(5);
    entity.detach();
    expect(entity.attachedTo).toBeNull();
    entity.position = { x: 9, y: 9, z: 9 };
    expect(entity.position).toEqual({ x: 9, y: 9, z: 9 });
  });

  it('keeps its global place over a frame switch', () => {
    const entity = new Sprite3dEntity(mockSprite());
    entity.position = { x: 5, y: 0, z: 1 };
    entity.onFrameSwitch(new Frame3d({ x: -5, y: 0, z: 0 }, 0));
    expect(entity.position).toEqual({ x: 0, y: 0, z: 1 });
    expect(entity.sprite.position).toEqual({ x: 0, y: 0, z: 1 });
  });

  it('is shown and hidden with its parent', async () => {
    const { world } = await makeWorld();
    const parent = new Entity3d({});
    const entity = new Sprite3dEntity(mockSprite());
    parent.addChildren(entity);
    world.addEntity(parent);
    parent.visible = false;
    expect(entity.sprite.visible).toBe(false);
    parent.visible = true;
    expect(entity.sprite.visible).toBe(true);
  });

  it('is hidden while the entity it follows is out of the world, and follows it again when it is back', async () => {
    const { world } = await makeWorld();
    const target = new Entity3d({});
    world.addEntity(target);
    const entity = world.addSprite({}, { attachTo: target });
    entity.tick$.next([0, 16]);
    expect(entity.sprite.visible).toBe(true);
    world.removeEntity(target);
    target.position = { x: 5, y: 0, z: 0 };
    entity.tick$.next([16, 16]);
    expect(entity.sprite.visible).toBe(false);
    // a removed (maybe disposed) entity's pose is not read
    expect(entity.position).toEqual({ x: 0, y: 0, z: 0 });
    world.addEntity(target);
    entity.tick$.next([32, 16]);
    expect(entity.sprite.visible).toBe(true);
    expect(entity.position).toEqual({ x: 5, y: 0, z: 0 });
    // hidden with its parent all the same, and shown again by detaching from an absent target
    entity.visible = false;
    expect(entity.sprite.visible).toBe(false);
    entity.visible = true;
    world.removeEntity(target);
    entity.tick$.next([48, 16]);
    expect(entity.sprite.visible).toBe(false);
    entity.detach();
    expect(entity.sprite.visible).toBe(true);
  });

  it('is removed and disposed with the entity it follows when made its child', async () => {
    const { world } = await makeWorld();
    const target = new Entity3d({});
    world.addEntity(target);
    const entity = world.addSprite({}, { attachTo: target });
    target.addChildren(entity);
    expect(entity.world).toBe(world);
    world.removeEntity(target, true);
    expect(entity.world).toBeNull();
    expect(entity.disposed).toBe(true);
    expect(entity.sprite.dispose).toHaveBeenCalled();
  });

  it('is created and added by Gg3dWorld.addSprite', async () => {
    const { world, factory } = await makeWorld();
    const target = new Entity3d({});
    target.position = { x: 3, y: 0, z: 0 };
    world.addEntity(target);
    const entity = world.addSprite({ size: 2 }, { attachTo: target, offset: { x: 0, y: 0, z: 1 } });
    expect(factory.createSprite).toHaveBeenCalledWith({ size: 2 });
    expect(entity.world).toBe(world);
    expect(entity.position).toEqual({ x: 3, y: 0, z: 1 });
    expect(Sprite3dEntity.entityTypeName).toBe('Sprite3dEntity');
  });
});

describe('SpriteBatch3dEntity', () => {
  it('moves its batch and keeps it in place globally over a frame switch', () => {
    const entity = new SpriteBatch3dEntity(mockBatch());
    entity.position = { x: 1, y: 0, z: 0 };
    expect(entity.batch.position).toEqual({ x: 1, y: 0, z: 0 });
    entity.onFrameSwitch(new Frame3d({ x: -1, y: 0, z: 0 }, 0));
    expect(entity.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(entity.batch.position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('is created and added by Gg3dWorld.addSpriteBatch', async () => {
    const { world, factory } = await makeWorld();
    const entity = world.addSpriteBatch({ capacity: 8 });
    expect(factory.createSpriteBatch).toHaveBeenCalledWith({ capacity: 8 });
    expect(entity.world).toBe(world);
  });
});

describe('writeBatchSprite', () => {
  it('writes a sprite with the defaults of what it leaves out', () => {
    const buffers = createSpriteBatchBuffers(2);
    writeBatchSprite(buffers, 1, { position: { x: 1, y: 2, z: 3 } });
    expect(Array.from(buffers.position.subarray(3, 6))).toEqual([1, 2, 3]);
    expect(Array.from(buffers.size.subarray(2, 4))).toEqual([1, 1]);
    expect(Array.from(buffers.color.subarray(4, 8))).toEqual([1, 1, 1, 1]);
    expect(Array.from(buffers.uv.subarray(4, 8))).toEqual([0, 0, 1, 1]);
    expect(Array.from(buffers.anchor.subarray(2, 4))).toEqual([0.5, 0.5]);
    expect(buffers.rotation[1]).toBe(0);
    expect(buffers.depthBias[1]).toBe(0);
    expect(buffers.count).toBe(0);
  });

  it('writes every field given', () => {
    const buffers = createSpriteBatchBuffers(1);
    writeBatchSprite(buffers, 0, {
      position: { x: 0, y: 0, z: 0 },
      size: { x: 2, y: 3 },
      color: 0xff0080,
      opacity: 0.5,
      angle: 1,
      region: { x: 0.25, y: 0.5, width: 0.25, height: 0.5 },
      anchor: { x: 0, y: 1 },
      depthBias: 2,
    });
    expect(Array.from(buffers.size)).toEqual([2, 3]);
    expect(buffers.color[0]).toBe(1);
    expect(buffers.color[1]).toBe(0);
    expect(buffers.color[2]).toBeCloseTo(128 / 255);
    expect(buffers.color[3]).toBe(0.5);
    expect(buffers.rotation[0]).toBe(1);
    expect(Array.from(buffers.uv)).toEqual([0.25, 0.5, 0.25, 0.5]);
    expect(Array.from(buffers.anchor)).toEqual([0, 1]);
    expect(buffers.depthBias[0]).toBe(2);
  });
});

describe('"Sprite" level class', () => {
  const spriteScene = () => ({
    factory: { createSprite: jest.fn(() => mockSprite()) },
    loader: { loadTexture: jest.fn(async () => 'marker-texture'), disposeTexture: jest.fn() },
    dispose: () => {},
  });

  it('loads its texture and creates a sprite standing at its position, serializing back its config', async () => {
    const visualScene = spriteScene();
    const world = { visualScene, addEntity: jest.fn(), removeEntity: jest.fn() } as unknown as Gg3dWorld;
    const loader = new Gg3dLevelLoader(world);
    const level: LevelJson = {
      entities: [
        {
          class: 'Sprite',
          name: 'Marker',
          position: { x: 1, y: 2, z: 3 },
          config: { texture: 'marker.png', textureFilter: 'nearest', size: 0.75, alphaTest: 0.5, sizeMode: 'world' },
        },
      ],
    };
    const group = await loader.loadLevel(level, 'L');
    expect(visualScene.loader.loadTexture).toHaveBeenCalledWith('marker.png', { filter: 'nearest' });
    expect(visualScene.factory.createSprite).toHaveBeenCalledWith({
      texture: 'marker-texture',
      size: 0.75,
      alphaTest: 0.5,
      sizeMode: 'world',
    });
    const marker = group.getChildEntityByName<Sprite3dEntity>('Marker');
    expect(marker).toBeInstanceOf(Sprite3dEntity);
    expect(marker.position).toEqual({ x: 1, y: 2, z: 3 });
    const json = loader.serializeEntity(marker)!;
    expect(json.class).toBe('Sprite');
    expect(json.config).toMatchObject({ texture: 'marker.png', size: 0.75 });
  });

  it('is a plain white quad without a texture, and a no-op without a visual scene', async () => {
    const visualScene = spriteScene();
    const loader = new Gg3dLevelLoader({ visualScene, addEntity: jest.fn() } as unknown as Gg3dWorld);
    await loader.createEntity({ class: 'Sprite' });
    expect(visualScene.loader.loadTexture).not.toHaveBeenCalled();
    expect(visualScene.factory.createSprite).toHaveBeenCalledWith({ texture: null });
    const bare = new Gg3dLevelLoader({ addEntity: jest.fn() } as unknown as Gg3dWorld);
    expect(await bare.createEntity({ class: 'Sprite' })).toBeUndefined();
  });
});
