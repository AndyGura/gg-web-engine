import { Subject } from 'rxjs';
import { Gg3dWorld, IRigidBody3dComponent, Pnt3, SurfaceFollowingEntity } from '../../../src';
import { mock3DBody } from '../../mocks/body.mock';

describe('SurfaceFollowingEntity', () => {
  let world: Gg3dWorld;
  let physicsWorld: any;
  let removed$: Subject<any>;
  let nextGroup: number;

  const flatRoad = () => new SurfaceFollowingEntity(p => ({ position: { x: p.x, y: p.y, z: 0 }, normal: Pnt3.Z }));

  const collider = (own: number[], interact: number[]): IRigidBody3dComponent => {
    const body = mock3DBody();
    body.ownCollisionGroups = own;
    body.interactWithCollisionGroups = interact;
    return body;
  };

  beforeEach(async () => {
    nextGroup = 5;
    removed$ = new Subject();
    physicsWorld = {
      init: async () => {},
      simulate: () => {},
      dispose: () => {},
      gravity: { x: 0, y: 0, z: -9.82 },
      factory: { createRigidBody: jest.fn(() => mock3DBody({ shape: 'PLANE' })) },
      registerCollisionGroup: jest.fn(() => nextGroup++),
      deregisterCollisionGroup: jest.fn(),
      removed$,
    };
    world = new Gg3dWorld({
      visualScene: { init: async () => {}, dispose: () => {} } as any,
      physicsWorld,
    });
    await world.init();
  });

  it("adds the plane's group to the collider's own and interaction groups, keeping both lists", () => {
    const surface = flatRoad();
    world.addEntity(surface);
    const body = collider([0], [0, 1, 2]);
    surface.addCollider(body);
    expect(body.ownCollisionGroups).toEqual([0, 5]);
    expect(body.interactWithCollisionGroups).toEqual([0, 1, 2, 5]);
    // the plane is in that group only, and meets nothing else
    expect(physicsWorld.factory.createRigidBody).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          bodyType: 'static',
          ownCollisionGroups: [5],
          interactWithCollisionGroups: [5],
        }),
      }),
      expect.anything(),
    );
  });

  it('gives each collider a group of its own', () => {
    const surface = flatRoad();
    world.addEntity(surface);
    const a = collider([0], [0, 3]);
    const b = collider([3], [0, 3]);
    surface.addCollider(a);
    surface.addCollider(b);
    expect(a.ownCollisionGroups).toEqual([0, 5]);
    expect(a.interactWithCollisionGroups).toEqual([0, 3, 5]);
    expect(b.ownCollisionGroups).toEqual([3, 6]);
    expect(b.interactWithCollisionGroups).toEqual([0, 3, 6]);
  });

  it('sets up a collider added before the entity was spawned the same way', () => {
    const surface = flatRoad();
    const body = collider([0], [0, 1]);
    surface.addCollider(body);
    expect(body.interactWithCollisionGroups).toEqual([0, 1]);
    world.addEntity(surface);
    expect(body.ownCollisionGroups).toEqual([0, 5]);
    expect(body.interactWithCollisionGroups).toEqual([0, 1, 5]);
  });

  it("gives the collider back its own lists on removeCollider and frees the plane's group", () => {
    const surface = flatRoad();
    world.addEntity(surface);
    const body = collider([0], [0, 1, 2]);
    surface.addCollider(body);
    surface.removeCollider(body);
    expect(body.ownCollisionGroups).toEqual([0]);
    expect(body.interactWithCollisionGroups).toEqual([0, 1, 2]);
    expect(physicsWorld.deregisterCollisionGroup).toHaveBeenCalledWith(5);
  });

  it('gives the collider back its own lists when the entity leaves the world', () => {
    const surface = flatRoad();
    world.addEntity(surface);
    const body = collider([0], [0, 1, 2]);
    surface.addCollider(body);
    world.removeEntity(surface);
    expect(body.ownCollisionGroups).toEqual([0]);
    expect(body.interactWithCollisionGroups).toEqual([0, 1, 2]);
    expect(physicsWorld.deregisterCollisionGroup).toHaveBeenCalledWith(5);
  });

  it('gives the collider back its own lists when it leaves the physics world', () => {
    const surface = flatRoad();
    world.addEntity(surface);
    const body = collider([0], [0, 1, 2]);
    surface.addCollider(body);
    removed$.next(body);
    expect(body.ownCollisionGroups).toEqual([0]);
    expect(body.interactWithCollisionGroups).toEqual([0, 1, 2]);
  });

  it("leaves a collider in every group ('all') in every group, before and after its removal", () => {
    const surface = flatRoad();
    world.addEntity(surface);
    // what a backend's getters return for 'all'
    const every = Array.from({ length: 16 }, (_, i) => i);
    const body = collider(every, every);
    surface.addCollider(body);
    expect(body.ownCollisionGroups).toEqual(every);
    expect(body.interactWithCollisionGroups).toEqual(every);
    surface.removeCollider(body);
    expect(body.ownCollisionGroups).toEqual(every);
    expect(body.interactWithCollisionGroups).toEqual(every);
    expect(physicsWorld.deregisterCollisionGroup).toHaveBeenCalledWith(5);
  });
});
