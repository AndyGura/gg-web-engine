import {
  Entity3d,
  Frame3d,
  Gg3dWorld,
  IReflectionProbe3dComponent,
  Qtrn,
  REFLECTION_PROBE_DEFAULTS,
  ReflectionProbe3dEntity,
  resolveReflectionProbe3dOptions,
} from '../../../src';
import { mock3DObject } from '../../mocks/object.mock';

const mockProbe = (): IReflectionProbe3dComponent =>
  ({ ...mock3DObject(), dispose: jest.fn() }) as unknown as IReflectionProbe3dComponent;

async function makeWorld() {
  const visualScene = {
    init: async () => {},
    dispose: () => {},
    factory: { createReflectionProbe: jest.fn(() => mockProbe()) },
  };
  const world = new Gg3dWorld({ visualScene: visualScene as any });
  await world.init();
  return { world, factory: visualScene.factory };
}

describe('ReflectionProbe3dEntity', () => {
  it('moves its probe where it is put, and keeps its global place over a frame switch', () => {
    const entity = new ReflectionProbe3dEntity(mockProbe());
    entity.position = { x: 5, y: 0, z: 1 };
    expect(entity.probe.position).toEqual({ x: 5, y: 0, z: 1 });
    entity.onFrameSwitch(new Frame3d({ x: -5, y: 0, z: 0 }, 0));
    expect(entity.position).toEqual({ x: 0, y: 0, z: 1 });
    expect(entity.probe.position).toEqual({ x: 0, y: 0, z: 1 });
  });

  it('follows its target at an offset turned by the target, on every tick', () => {
    const target = { position: { x: 10, y: 0, z: 0 }, rotation: Qtrn.O };
    const entity = new ReflectionProbe3dEntity(mockProbe(), { attachTo: target, offset: { x: 1, y: 0, z: 1 } });
    expect(entity.position).toEqual({ x: 11, y: 0, z: 1 });
    target.rotation = Qtrn.fromEuler({ x: 0, y: 0, z: Math.PI / 2 });
    target.position = { x: 0, y: 0, z: 0 };
    entity.tick$.next([0, 16]);
    expect(entity.position.x).toBeCloseTo(0);
    expect(entity.position.y).toBeCloseTo(1);
    expect(entity.probe.position.y).toBeCloseTo(1);
    entity.position = { x: 9, y: 9, z: 9 };
    expect(entity.position.z).toBeCloseTo(1);
    entity.detach();
    expect(entity.attachedTo).toBeNull();
    entity.position = { x: 9, y: 9, z: 9 };
    expect(entity.position).toEqual({ x: 9, y: 9, z: 9 });
  });

  it('stops capturing (hides its probe) while hidden or while the entity it follows is out of the world', async () => {
    const { world } = await makeWorld();
    const target = new Entity3d({});
    world.addEntity(target);
    const entity = world.addReflectionProbe({}, { attachTo: target });
    entity.tick$.next([0, 16]);
    expect(entity.probe.visible).toBe(true);
    entity.visible = false;
    expect(entity.probe.visible).toBe(false);
    entity.visible = true;
    world.removeEntity(target);
    entity.tick$.next([16, 16]);
    expect(entity.probe.visible).toBe(false);
    world.addEntity(target);
    entity.tick$.next([32, 16]);
    expect(entity.probe.visible).toBe(true);
  });

  it('is created and added by Gg3dWorld.addReflectionProbe, and removed and disposed with the entity it is a child of', async () => {
    const { world, factory } = await makeWorld();
    const target = new Entity3d({});
    target.position = { x: 3, y: 0, z: 0 };
    world.addEntity(target);
    const entity = world.addReflectionProbe({ far: 60 }, { attachTo: target, offset: { x: 0, y: 0, z: 1 } });
    expect(factory.createReflectionProbe).toHaveBeenCalledWith({ far: 60 });
    expect(entity.world).toBe(world);
    expect(entity.position).toEqual({ x: 3, y: 0, z: 1 });
    target.addChildren(entity);
    world.removeEntity(target, true);
    expect(entity.disposed).toBe(true);
    expect(entity.probe.dispose).toHaveBeenCalled();
    expect(ReflectionProbe3dEntity.entityTypeName).toBe('ReflectionProbe3dEntity');
  });
});

describe('resolveReflectionProbe3dOptions', () => {
  it('fills in the defaults, keeping a default for a field given as undefined', () => {
    expect(resolveReflectionProbe3dOptions()).toEqual(REFLECTION_PROBE_DEFAULTS);
    expect(resolveReflectionProbe3dOptions({ far: 60, near: undefined, facesPerFrame: 2 })).toEqual({
      ...REFLECTION_PROBE_DEFAULTS,
      far: 60,
      facesPerFrame: 2,
    });
  });

  it('refuses settings no adapter could draw', () => {
    expect(() => resolveReflectionProbe3dOptions({ resolution: 0 })).toThrow(/resolution/);
    expect(() => resolveReflectionProbe3dOptions({ resolution: 64.5 })).toThrow(/resolution/);
    expect(() => resolveReflectionProbe3dOptions({ facesPerFrame: 7 })).toThrow(/facesPerFrame/);
    expect(() => resolveReflectionProbe3dOptions({ facesPerFrame: 0 })).toThrow(/facesPerFrame/);
    expect(() => resolveReflectionProbe3dOptions({ near: 0 })).toThrow(/near/);
    expect(() => resolveReflectionProbe3dOptions({ near: 10, far: 5 })).toThrow(/far/);
    expect(() => resolveReflectionProbe3dOptions({ far: Infinity })).toThrow(/far/);
    expect(() => resolveReflectionProbe3dOptions({ intensity: -1 })).toThrow(/intensity/);
  });
});
