import { Pnt3, Qtrn } from '@gg-web-engine/core';
import { Rapier3dFactory, Rapier3dWorldComponent } from '../src';

describe('Rapier3dFactory', () => {
  let world: Rapier3dWorldComponent;
  let factory: Rapier3dFactory;

  beforeEach(async () => {
    if (world) {
      world.dispose();
    }
    world = new Rapier3dWorldComponent();
    factory = new Rapier3dFactory(world);
    await world.init();
    world.gravity = Pnt3.O;
  });

  afterAll(() => {
    world.dispose();
  });

  describe('createColliderDescr', () => {
    it('creates a circular cylinder collider that can be added to the world', () => {
      const body = factory.createRigidBody(
        { shape: { shape: 'CYLINDER', radius: 0.5, height: 1 }, body: { bodyType: 'static', mass: 0 } },
        { position: { x: 0, y: 0, z: 0 } },
      );
      body.addToWorld({ physicsWorld: world } as any);
      world.simulate(16);
    });

    it('falls back to a convex-hull approximation for an elliptical cylinder', () => {
      const body = factory.createRigidBody(
        { shape: { shape: 'CYLINDER', radiusX: 0.5, radiusY: 1, height: 1 }, body: { bodyType: 'static', mass: 0 } },
        { position: { x: 0, y: 0, z: 0 } },
      );
      body.addToWorld({ physicsWorld: world } as any);
      world.simulate(16);
    });

    it("creates a PLANE as a half-space facing the body's +Z, at the body's position", () => {
      const tilt = Qtrn.fromTo(Pnt3.Z, Pnt3.norm({ x: 1, y: 0, z: 1 }));
      const body = factory.createRigidBody(
        { shape: { shape: 'PLANE' }, body: { bodyType: 'static', mass: 0 } },
        { position: { x: 0, y: 0, z: 2 }, rotation: tilt },
      );
      body.addToWorld({ physicsWorld: world } as any);
      world.simulate(0);
      const result = world.raycast({ from: { x: 0, y: 0, z: 10 }, to: { x: 0, y: 0, z: -10 } });
      expect(result.hasHit).toBe(true);
      expect(result.hitBody).toBe(body);
      // a 45-degree slope through (0, 0, 2): the vertical ray meets it there
      expect(result.hitPoint!.z).toBeCloseTo(2);
      expect(result.hitNormal!.x).toBeCloseTo(Math.SQRT1_2);
      expect(result.hitNormal!.z).toBeCloseTo(Math.SQRT1_2);
    });

    it("turns a nested COMPOUND child's offset with its parent's rotation", () => {
      const yaw90 = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
      const [collider] = factory.createColliderDescr({
        shape: 'COMPOUND',
        children: [
          {
            position: { x: 0, y: 0, z: 1 },
            rotation: yaw90,
            shape: {
              shape: 'COMPOUND',
              children: [{ position: { x: 2, y: 0, z: 0 }, shape: { shape: 'SPHERE', radius: 0.5 } }],
            },
          },
        ],
      });
      expect(collider.translation.x).toBeCloseTo(0);
      expect(collider.translation.y).toBeCloseTo(2);
      expect(collider.translation.z).toBeCloseTo(1);
    });
  });

  describe('createCharacterController', () => {
    it('should produce a component usable without any extra setup', () => {
      const character = factory.createCharacterController(
        { radius: 0.4, centersDistance: 1.0 },
        { position: { x: 0, y: 0, z: 5 } },
      );
      expect(character.radius).toBe(0.4);
      expect(character.centersDistance).toBe(1.0);
      expect(character.position).toEqual({ x: 0, y: 0, z: 5 });
      expect(character.ownCollisionGroups).toEqual([world.mainCollisionGroup]);
      expect(character.interactWithCollisionGroups).toEqual(Array.from({ length: 16 }, (_, i) => i)); // 'all' default

      character.addToWorld({ physicsWorld: world } as any);
      expect(character.nativeBody).not.toBeNull();
      expect(character.nativeCollider).not.toBeNull();
      expect(character.nativeController).not.toBeNull();

      // works: a downward move against a floor grounds it, fully synchronously
      const floor = factory.createRigidBody(
        { shape: { shape: 'BOX', dimensions: { x: 20, y: 20, z: 1 } }, body: { bodyType: 'static', mass: 0 } },
        { position: { x: 0, y: 0, z: -0.5 } },
      );
      floor.addToWorld({ physicsWorld: world } as any);
      // a freshly-created static collider only enters Rapier's broad-phase as part of a world step;
      // a zero-length step registers it without moving anything (see the character-controller spec
      // for the full explanation)
      world.simulate(0);
      character.move({ x: 0, y: 0, z: -10 });
      expect(character.isGrounded).toBe(true);

      character.removeFromWorld({ physicsWorld: world } as any);
      expect(character.nativeBody).toBeNull();
    });

    it('should respect explicit collision group overrides', () => {
      const group = world.registerCollisionGroup();
      const character = factory.createCharacterController({
        radius: 0.4,
        centersDistance: 1.0,
        ownCollisionGroups: [group],
        interactWithCollisionGroups: [group],
      });
      expect(character.ownCollisionGroups).toEqual([group]);
      expect(character.interactWithCollisionGroups).toEqual([group]);
    });
  });
});
