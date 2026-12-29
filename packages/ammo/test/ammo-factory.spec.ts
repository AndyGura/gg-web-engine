import { Shape3DDescriptor } from '@gg-web-engine/core';
import { AmmoFactory, AmmoWorldComponent } from '../src';

describe('AmmoFactory', () => {
  let world: AmmoWorldComponent;
  let factory: AmmoFactory;

  beforeEach(async () => {
    if (world) {
      world.dispose();
    }
    world = new AmmoWorldComponent();
    await world.init();
    factory = world.factory;
    world.gravity = { x: 0, y: 0, z: 0 };
  });

  afterAll(() => {
    world.dispose();
  });

  const shapes: { name: string; shape: Shape3DDescriptor }[] = [
    { name: 'PLANE', shape: { shape: 'PLANE' } },
    { name: 'BOX', shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } } },
    { name: 'SPHERE', shape: { shape: 'SPHERE', radius: 1 } },
    { name: 'CAPSULE', shape: { shape: 'CAPSULE', radius: 0.5, centersDistance: 1 } },
    { name: 'CYLINDER', shape: { shape: 'CYLINDER', radius: 0.5, height: 1 } },
    { name: 'ELLIPTICAL_CYLINDER', shape: { shape: 'CYLINDER', radiusX: 0.5, radiusY: 1, height: 1 } },
    { name: 'CONE', shape: { shape: 'CONE', radius: 0.5, height: 1 } },
    {
      name: 'COMPOUND',
      shape: {
        shape: 'COMPOUND',
        children: [
          { shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } }, position: { x: 0, y: 0, z: 0 } },
          { shape: { shape: 'SPHERE', radius: 0.5 }, position: { x: 0, y: 0, z: 1 } },
        ],
      },
    },
    {
      name: 'CONVEX_HULL',
      shape: {
        shape: 'CONVEX_HULL',
        vertices: [
          { x: -1, y: -1, z: -1 },
          { x: 1, y: -1, z: -1 },
          { x: 1, y: 1, z: -1 },
          { x: -1, y: 1, z: -1 },
          { x: 0, y: 0, z: 1 },
        ],
      },
    },
    {
      name: 'MESH',
      shape: {
        shape: 'MESH',
        vertices: [
          { x: -1, y: -1, z: 0 },
          { x: 1, y: -1, z: 0 },
          { x: 0, y: 1, z: 0 },
        ],
        faces: [[0, 1, 2]],
      },
    },
  ];

  describe.each(shapes)('$name shape', ({ shape }) => {
    it('should create a static rigid body without throwing', () => {
      const body = factory.createRigidBody({ shape, body: { bodyType: 'static', mass: 0 } }, { position: { x: 1, y: 2, z: 3 } });
      body.addToWorld({ physicsWorld: world } as any);
      expect(body.position).toEqual({ x: 1, y: 2, z: 3 });
      world.simulate(16);
    });

    it('should create a trigger without throwing', () => {
      const trigger = factory.createTrigger(shape, { position: { x: 0, y: 0, z: 0 } });
      trigger.addToWorld({ physicsWorld: world } as any);
      world.simulate(16);
      trigger.checkOverlaps();
    });
  });

  it('sets a collision margin of 0 when asked, and keeps Bullet\'s otherwise', () => {
    const margin = (collisionMargin?: number) =>
      factory
        .createRigidBody({ shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 }, collisionMargin }, body: { mass: 1 } })
        .nativeBody.getCollisionShape()
        .getMargin();
    expect(margin(0)).toBe(0);
    expect(margin(0.1)).toBeCloseTo(0.1);
    expect(margin()).toBeCloseTo(0.04);
  });

  it('places a body, a trigger and a COMPOUND child given a null position or rotation at the origin, unturned', () => {
    // level JSON can hold null where a position or rotation is left out
    const at = { position: null, rotation: null } as any;
    const box = { shape: 'BOX' as const, dimensions: { x: 1, y: 1, z: 1 } };
    const body = factory.createRigidBody({ shape: box, body: { mass: 1 } }, at);
    const trigger = factory.createTrigger(box, at);
    for (const placed of [body, trigger]) {
      expect(placed.position).toEqual({ x: 0, y: 0, z: 0 });
      expect(placed.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    }
    const compound = { shape: 'COMPOUND' as const, children: [{ shape: box, position: null, rotation: null } as any] };
    expect(() => factory.createRigidBody({ shape: compound, body: { mass: 1 } })).not.toThrow();
  });

  it('should throw a clear error for an unsupported shape', () => {
    expect(() => factory.createRigidBody({
      shape: { shape: 'NOT_A_SHAPE' } as any,
      body: { bodyType: 'static', mass: 0 },
    })).toThrow(/not implemented for Ammo\.js/);
  });

  describe('createCharacterController', () => {
    it('should create a working character controller that falls and settles on a floor', () => {
      const floor = factory.createRigidBody(
        { shape: { shape: 'BOX', dimensions: { x: 50, y: 50, z: 1 } }, body: { bodyType: 'static', mass: 0 } },
        { position: { x: 0, y: 0, z: -0.5 } },
      );
      floor.addToWorld({ physicsWorld: world } as any);

      const character = factory.createCharacterController(
        { radius: 0.4, centersDistance: 1.0 },
        { position: { x: 1, y: 2, z: 5 } },
      );
      character.addToWorld({ physicsWorld: world } as any);

      expect(character.position).toEqual({ x: 1, y: 2, z: 5 });
      expect(character.radius).toBe(0.4);
      expect(character.centersDistance).toBe(1.0);

      character.move({ x: 0, y: 0, z: -10 });

      expect(character.isGrounded).toBe(true);
      expect(character.position.x).toBeCloseTo(1);
      expect(character.position.y).toBeCloseTo(2);
      expect(character.position.z).toBeGreaterThan(0.85);
      expect(character.position.z).toBeLessThan(0.95);
    });
  });

  describe('bodyOptions', () => {
    it("reads back a dynamic body's mass/friction/restitution/ccd exactly as created", () => {
      const body = factory.createRigidBody(
        {
          shape: { shape: 'SPHERE', radius: 1 },
          body: { bodyType: 'dynamic', mass: 5, friction: 0.3, restitution: 0.7, ccd: true },
        },
        { position: { x: 0, y: 0, z: 0 } },
      );
      body.addToWorld({ physicsWorld: world } as any);

      // Bullet stores these as 32-bit floats internally, so the read-back value is only close to
      // (not bit-exact with) what was requested.
      expect(body.bodyOptions.bodyType).toBe('dynamic');
      expect(body.bodyOptions.mass).toBeCloseTo(5);
      expect(body.bodyOptions.friction).toBeCloseTo(0.3);
      expect(body.bodyOptions.restitution).toBeCloseTo(0.7);
      expect(body.bodyOptions.ccd).toBe(true);
    });

    it.each(['static', 'kinematic_pos', 'kinematic_vel'] as const)('reports bodyType "%s" correctly', bodyType => {
      const body = factory.createRigidBody(
        { shape: { shape: 'SPHERE', radius: 1 }, body: { bodyType, mass: 1 } },
        { position: { x: 0, y: 0, z: 0 } },
      );
      body.addToWorld({ physicsWorld: world } as any);

      expect(body.bodyOptions.bodyType).toBe(bodyType);
    });

    it('gives a body of another type than dynamic mass 0, whatever mass it was given', () => {
      const options = { bodyType: 'kinematic_pos' as const, mass: 5 };
      const body = factory.createRigidBody({ shape: { shape: 'SPHERE', radius: 1 }, body: options });
      expect(body.bodyOptions.mass).toBe(0);
      expect(options.mass).toBe(5);
    });

    it('reflects a mutated ownCollisionGroups/interactWithCollisionGroups live', () => {
      const body = factory.createRigidBody(
        { shape: { shape: 'SPHERE', radius: 1 }, body: { bodyType: 'static', mass: 0 } },
        { position: { x: 0, y: 0, z: 0 } },
      );
      body.addToWorld({ physicsWorld: world } as any);

      body.ownCollisionGroups = [3];
      body.interactWithCollisionGroups = [5, 6];

      expect(body.bodyOptions.ownCollisionGroups).toEqual([3]);
      expect(body.bodyOptions.interactWithCollisionGroups).toEqual([5, 6]);
    });
  });
});
