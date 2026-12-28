import { SuspensionOptions, WheelOptions } from '@gg-web-engine/core';
import { AmmoFactory, AmmoRaycastVehicleComponent, AmmoRigidBodyComponent, AmmoWorldComponent } from '../../src';
import Ammo from '../../src/ammo.js/ammo';

// Shared suspension/wheel setup mirroring examples/3d/raycast-vehicle, known to produce a
// stable, quickly-settling vehicle - see that example for the full car setup.
const suspension: SuspensionOptions = {
  compression: 4.4,
  damping: 2.3,
  restLength: 0.6,
  stiffness: 20,
};

const wheelOptions = (isFront: boolean, isLeft: boolean): WheelOptions => ({
  isFront,
  isLeft,
  tyreRadius: isFront ? 0.35 : 0.4,
  tyreWidth: isFront ? 0.2 : 0.3,
  frictionSlip: 1000,
  rollInfluence: 0.2,
  maxTravel: 5,
  position: {
    x: isLeft ? 1 : -1,
    y: isFront ? 1.7 : -1,
    z: 0.3,
  },
});

const addWheels = (vehicle: AmmoRaycastVehicleComponent) => {
  for (const isFront of [true, false]) {
    for (const isLeft of [true, false]) {
      vehicle.addWheel(wheelOptions(isFront, isLeft), suspension);
    }
  }
};

const createFloor = (factory: AmmoFactory, topZ: number): AmmoRigidBodyComponent =>
  factory.createRigidBody(
    {
      shape: { shape: 'BOX', dimensions: { x: 75, y: 75, z: 1 } },
      body: { bodyType: 'static', mass: 0 },
    },
    { position: { x: 0, y: 0, z: topZ - 0.5 } },
  );

const createVehicle = (
  world: AmmoWorldComponent,
  factory: AmmoFactory,
  position: { x: number; y: number; z: number },
): AmmoRaycastVehicleComponent => {
  const chassis = factory.createRigidBody(
    { shape: { shape: 'BOX', dimensions: { x: 1.8, y: 4, z: 0.6 } }, body: { bodyType: 'dynamic', mass: 800 } },
    { position },
  );
  const vehicle = factory.createRaycastVehicle(chassis);
  addWheels(vehicle);
  return vehicle;
};

describe('AmmoRaycastVehicleComponent', () => {
  let world: AmmoWorldComponent;
  let factory: AmmoFactory;

  beforeEach(async () => {
    if (world) {
      world.dispose();
    }
    world = new AmmoWorldComponent();
    await world.init();
    factory = world.factory;
    // default earth-like gravity, so vehicles actually fall onto the floors below
    world.gravity = { x: 0, y: 0, z: -9.82 };
  });

  afterAll(() => {
    world.dispose();
  });

  it('should fall under gravity and come to rest on a floor below it', () => {
    const floor = createFloor(factory, 0);
    floor.addToWorld({ physicsWorld: world } as any);

    const vehicle = createVehicle(world, factory, { x: 0, y: 0, z: 4 });
    vehicle.addToWorld({ physicsWorld: world } as any);

    for (let i = 0; i < 100; i++) {
      world.simulate(60);
    }

    // chassis should have settled just above the floor surface (z = 0), not still falling
    // and not sunk through it
    expect(vehicle.position.z).toBeGreaterThan(-1);
    expect(vehicle.position.z).toBeLessThan(3);
    expect(vehicle.isWheelTouchesGround(0)).toBe(true);
  });

  it('should stay put while removed from the world, and rest on the floor again once added back', () => {
    const floor = createFloor(factory, 0);
    floor.addToWorld({ physicsWorld: world } as any);
    const vehicle = createVehicle(world, factory, { x: 0, y: 0, z: 4 });
    vehicle.addToWorld({ physicsWorld: world } as any);
    for (let i = 0; i < 100; i++) {
      world.simulate(60);
    }

    vehicle.removeFromWorld({ physicsWorld: world } as any, false);
    vehicle.position = { x: 10, y: 10, z: 6 };
    for (let i = 0; i < 20; i++) {
      world.simulate(60);
    }
    expect(vehicle.position.z).toBeCloseTo(6); // not simulated

    vehicle.addToWorld({ physicsWorld: world } as any);
    for (let i = 0; i < 100; i++) {
      world.simulate(60);
    }
    expect(vehicle.position.z).toBeGreaterThan(-1);
    expect(vehicle.position.z).toBeLessThan(3);
    expect(vehicle.isWheelTouchesGround(0)).toBe(true);
  });

  it(
    'should let each vehicle fall through a floor with a different collision group and rest ' +
      'only on the floor sharing its own collision group',
    () => {
      const groupA = world.registerCollisionGroup();
      const groupB = world.registerCollisionGroup();

      const floorA = createFloor(factory, 0);
      floorA.addToWorld({ physicsWorld: world } as any);
      floorA.ownCollisionGroups = floorA.interactWithCollisionGroups = [groupA];

      const floorB = createFloor(factory, -10);
      floorB.addToWorld({ physicsWorld: world } as any);
      floorB.ownCollisionGroups = floorB.interactWithCollisionGroups = [groupB];

      const vehicleA = createVehicle(world, factory, { x: 0, y: 0, z: 4 });
      vehicleA.addToWorld({ physicsWorld: world } as any);
      vehicleA.ownCollisionGroups = vehicleA.interactWithCollisionGroups = [groupA];

      const vehicleB = createVehicle(world, factory, { x: 20, y: 0, z: 4 });
      vehicleB.addToWorld({ physicsWorld: world } as any);
      vehicleB.ownCollisionGroups = vehicleB.interactWithCollisionGroups = [groupB];

      for (let i = 0; i < 100; i++) {
        world.simulate(60);
      }

      // vehicleA shares its collision group with floorA (z=0) - it should have landed there,
      // both via chassis-body collision and via the raycast vehicle's suspension.
      expect(vehicleA.position.z).toBeGreaterThan(-1);
      expect(vehicleA.position.z).toBeLessThan(3);
      expect(vehicleA.isWheelTouchesGround(0)).toBe(true);

      // vehicleB does not share a collision group with floorA, so it must fall straight through
      // it (this is what the custom btVehicleRaycaster collision-group patch fixes: without it,
      // the wheel raycast ignores collision groups entirely and would detect floorA as ground,
      // holding the vehicle up via suspension force even though its chassis passes through).
      // It should come to rest on floorB (z=-10) instead.
      expect(vehicleB.position.z).toBeGreaterThan(-11);
      expect(vehicleB.position.z).toBeLessThan(-7);
      expect(vehicleB.isWheelTouchesGround(0)).toBe(true);
    },
  );

  it("retunes a wheel's frictionSlip on the live vehicle", () => {
    const vehicle = createVehicle(world, factory, { x: 0, y: 0, z: 4 });
    vehicle.addToWorld({ physicsWorld: world } as any);
    vehicle.setWheelFrictionSlip(2, 0.3);
    expect(vehicle.getWheelFrictionSlip(2)).toBeCloseTo(0.3, 6);
    expect(vehicle.getWheelFrictionSlip(0)).not.toBeCloseTo(0.3, 6);
  });

  it("clones with every wheel's native settings, its current grip and its collision groups", () => {
    const vehicle = createVehicle(world, factory, { x: 0, y: 0, z: 3 });
    const g = world.registerCollisionGroup();
    vehicle.ownCollisionGroups = vehicle.interactWithCollisionGroups = [world.mainCollisionGroup, g];
    vehicle.setWheelFrictionSlip(3, 2.5);
    const copy = vehicle.clone();
    expect(copy.nativeVehicle.getNumWheels()).toBe(4);
    for (let i = 0; i < 4; i++) {
      const a = vehicle.nativeVehicle.getWheelInfo(i);
      const b = copy.nativeVehicle.getWheelInfo(i);
      expect(b.get_m_suspensionStiffness()).toBeCloseTo(a.get_m_suspensionStiffness());
      expect(b.get_m_wheelsDampingRelaxation()).toBeCloseTo(a.get_m_wheelsDampingRelaxation());
      expect(b.get_m_wheelsDampingCompression()).toBeCloseTo(a.get_m_wheelsDampingCompression());
      expect(b.get_m_wheelsRadius()).toBeCloseTo(a.get_m_wheelsRadius());
      expect(b.get_m_maxSuspensionTravelCm()).toBeCloseTo(a.get_m_maxSuspensionTravelCm());
      expect(b.get_m_maxSuspensionForce()).toBeCloseTo(a.get_m_maxSuspensionForce());
      expect(b.get_m_rollInfluence()).toBeCloseTo(a.get_m_rollInfluence());
      expect(b.get_m_frictionSlip()).toBeCloseTo(a.get_m_frictionSlip());
      expect(b.get_m_bIsFrontWheel()).toBe(a.get_m_bIsFrontWheel());
    }
    expect(copy.getWheelFrictionSlip(3)).toBeCloseTo(2.5);
    // the chassis the copy is built on carries the vehicle's groups too
    expect([...copy.chassisBody.interactWithCollisionGroups].sort()).toEqual([world.mainCollisionGroup, g].sort());
    expect([...copy.ownCollisionGroups].sort()).toEqual([world.mainCollisionGroup, g].sort());
    copy.dispose();
    vehicle.dispose();
  });

  it('ignores a wheel index past its wheels', () => {
    const floor = createFloor(factory, 0);
    floor.addToWorld({ physicsWorld: world } as any);
    const vehicle = createVehicle(world, factory, { x: 0, y: 0, z: 4 });
    vehicle.addToWorld({ physicsWorld: world } as any);
    for (let i = 0; i < 100; i++) {
      world.simulate(60);
    }
    for (const index of [4, -1]) {
      vehicle.setSteering(index, 0.3);
      vehicle.applyEngineForce(index, 1000);
      vehicle.setWheelFrictionSlip(index, 0.3);
      expect(vehicle.getWheelFrictionSlip(index)).toBe(0);
      expect(vehicle.isWheelTouchesGround(index)).toBe(false);
    }
    expect(vehicle.isWheelTouchesGround(0)).toBe(true);
  });

  it('reports no ground once disposed without a removal', () => {
    const floor = createFloor(factory, 0);
    floor.addToWorld({ physicsWorld: world } as any);
    const vehicle = createVehicle(world, factory, { x: 0, y: 0, z: 4 });
    vehicle.addToWorld({ physicsWorld: world } as any);
    for (let i = 0; i < 100; i++) {
      world.simulate(60);
    }
    expect(vehicle.isWheelTouchesGround(0)).toBe(true);
    // the native vehicle is freed: reading it would read freed WASM memory, which doesn't throw
    vehicle.dispose();
    expect(vehicle.isWheelTouchesGround(0)).toBe(false);
    expect(vehicle.getWheelContact(0)).toBeNull();
  });

  it('frees its native objects once when disposed twice', () => {
    // a second Ammo.destroy of an object doesn't throw, it runs the native destructor again
    const vehicle = createVehicle(world, factory, { x: 0, y: 0, z: 4 });
    vehicle.addToWorld({ physicsWorld: world } as any);
    const destroy = jest.spyOn(Ammo as any, 'destroy');
    try {
      vehicle.removeFromWorld({ physicsWorld: world } as any, true);
      const freed = destroy.mock.calls.length;
      expect(freed).toBeGreaterThan(0);
      expect(() => vehicle.dispose()).not.toThrow();
      expect(destroy.mock.calls.length).toBe(freed);
    } finally {
      destroy.mockRestore();
    }
  });
});
