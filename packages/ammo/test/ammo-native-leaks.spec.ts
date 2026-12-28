import { BodyShape3DDescriptor, Shape3DDescriptor } from '@gg-web-engine/core';
import Ammo from '../src/ammo.js/ammo';
import { AmmoWorldComponent } from '../src';

// Every native object the adapter makes with `new Ammo.X(...)` has to be freed with `Ammo.destroy`
// by the time what it was made for is disposed: Bullet never frees what JS allocated. Wraps every
// destroyable Ammo class and `Ammo.destroy`, and keeps what was made and not yet freed by pointer
// (a destroy may come through another wrapper of the same object, e.g. from `getMotionState()`).
let live: Map<number, string>;
let restore: (() => void)[] = [];

const watchAllocations = () => {
  live = new Map();
  for (const name of Object.getOwnPropertyNames(Ammo)) {
    const Original = (Ammo as any)[name];
    if (typeof Original !== 'function' || !Original.prototype?.__destroy__) {
      continue;
    }
    function Wrapped(...args: any[]) {
      const obj = new Original(...args);
      live.set(Ammo.getPointer(obj), name);
      return obj;
    }
    // the same prototype and statics (`__cache__`): wrapPointer/castObject keep working
    Wrapped.prototype = Original.prototype;
    Object.assign(Wrapped, Original);
    (Ammo as any)[name] = Wrapped;
    restore.push(() => ((Ammo as any)[name] = Original));
  }
  const original = (Ammo as any).destroy;
  const destroy = jest.spyOn(Ammo as any, 'destroy').mockImplementation((obj: any) => {
    const pointer = Ammo.getPointer(obj);
    original(obj);
    live.delete(pointer);
  });
  restore.push(() => destroy.mockRestore());
};

const leftovers = () => [...live.values()].sort();

describe('Ammo native memory', () => {
  let world: AmmoWorldComponent;
  const ggWorld = () => ({ physicsWorld: world }) as any;

  beforeAll(async () => {
    world = new AmmoWorldComponent();
    await world.init();
  });

  afterAll(() => {
    world.dispose();
  });

  afterEach(() => {
    restore.forEach(r => r());
    restore = [];
  });

  /** Runs `scenario` once unwatched (lazily made module-wide objects), then expects it to free all it makes. */
  const expectNoLeak = (scenario: () => void) => {
    scenario();
    watchAllocations();
    scenario();
    expect(leftovers()).toEqual([]);
  };

  const shapes: Shape3DDescriptor[] = [
    { shape: 'PLANE' },
    { shape: 'BOX', dimensions: { x: 1, y: 2, z: 3 } },
    { shape: 'SPHERE', radius: 1 },
    { shape: 'CAPSULE', radius: 0.5, centersDistance: 1 },
    { shape: 'CYLINDER', radius: 0.5, height: 1 },
    { shape: 'CONE', radius: 0.5, height: 1 },
    {
      shape: 'COMPOUND',
      children: [
        { shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } }, position: { x: 0, y: 0, z: 1 } },
        { shape: { shape: 'SPHERE', radius: 0.5 }, rotation: { x: 0, y: 0, z: 1, w: 0 } },
      ],
    },
    {
      shape: 'CONVEX_HULL',
      vertices: [
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        { x: 0, y: 0, z: 1 },
      ],
    },
    {
      shape: 'MESH',
      vertices: [
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
      ],
      faces: [[0, 1, 2]],
    },
  ];

  describe.each(shapes.map(shape => ({ name: shape.shape, shape })))('$name', ({ shape }) => {
    it('frees everything a rigid body and its clone made, once both are disposed', () => {
      const dynamic = shape.shape !== 'PLANE' && shape.shape !== 'MESH';
      const descriptor: BodyShape3DDescriptor = {
        shape,
        body: dynamic ? { bodyType: 'dynamic', mass: 2, friction: 0.3, ccd: true } : { bodyType: 'static' },
      };
      expectNoLeak(() => {
        const body = world.factory.createRigidBody(descriptor, {
          position: { x: 1, y: 2, z: 3 },
          rotation: { x: 0, y: 0, z: 1, w: 0 },
        });
        const copy = body.clone();
        body.addToWorld(ggWorld());
        world.simulate(16);
        body.removeFromWorld(ggWorld(), true);
        copy.dispose();
      });
    });

    it('frees everything a trigger and its clone made, once both are disposed', () => {
      expectNoLeak(() => {
        const trigger = world.factory.createTrigger(shape, { position: { x: 1, y: 2, z: 3 } });
        const copy = trigger.clone();
        trigger.addToWorld(ggWorld());
        world.simulate(16);
        trigger.checkOverlaps();
        trigger.removeFromWorld(ggWorld(), true);
        copy.dispose();
      });
    });
  });

  it('frees everything a character controller made', () => {
    expectNoLeak(() => {
      const character = world.factory.createCharacterController(
        { radius: 0.4, centersDistance: 1 },
        { position: { x: 0, y: 0, z: 5 }, rotation: { x: 0, y: 0, z: 1, w: 0 } },
      );
      character.addToWorld(ggWorld());
      world.simulate(16);
      character.removeFromWorld(ggWorld(), true);
    });
  });

  it('frees everything a raycast vehicle made, its chassis body included', () => {
    expectNoLeak(() => {
      const chassis = world.factory.createRigidBody({
        shape: { shape: 'BOX', dimensions: { x: 1.8, y: 4, z: 0.8 } },
        body: { bodyType: 'dynamic', mass: 800 },
      });
      const vehicle = world.factory.createRaycastVehicle(chassis);
      vehicle.addWheel(
        {
          position: { x: 0.8, y: 1.5, z: 0 },
          tyreRadius: 0.35,
          isFront: true,
          frictionSlip: 1,
          rollInfluence: 0.1,
          maxTravel: 0.3,
        } as any,
        { restLength: 0.4, stiffness: 20, damping: 2, compression: 4 },
      );
      vehicle.addToWorld(ggWorld());
      world.simulate(16);
      vehicle.removeFromWorld(ggWorld(), true);
    });
  });
});
