import {
  CharacterController3dEntity,
  Gg3dWorld,
  MAIN_RENDER_LAYER,
  Pnt3,
  Point3,
  Qtrn,
  SELF_VIEW_HIDDEN_RENDER_LAYER,
} from '../../../src';
import { mockCharacterController } from '../../mocks/character-controller.mock';
import { mock3DObject } from '../../mocks/object.mock';

const expectCloseVector = (actual: Point3, expected: Point3) => {
  expect(actual.x).toBeCloseTo(expected.x);
  expect(actual.y).toBeCloseTo(expected.y);
  expect(actual.z).toBeCloseTo(expected.z);
};

describe('CharacterController3dEntity', () => {
  describe('constructor', () => {
    it('pulls position and rotation from the character controller immediately', () => {
      const cc = mockCharacterController();
      cc.position = { x: 1, y: 2, z: 3 };
      cc.rotation = { x: 0, y: 0, z: 1, w: 0 };
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1 }, null, cc);
      expect(entity.position).toEqual({ x: 1, y: 2, z: 3 });
      expect(entity.rotation).toEqual({ x: 0, y: 0, z: 1, w: 0 });
    });

    it('defaults crouchCentersDistance to 60% of the standing centersDistance', () => {
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1 },
        null,
        mockCharacterController(),
      );
      expect(entity.options.crouchCentersDistance).toBeCloseTo(0.6);
    });
  });

  describe('movement', () => {
    it('rotates local moveDirection by yaw and scales it by walkSpeed', () => {
      const cc = mockCharacterController();
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1, walkSpeed: 4 }, null, cc);
      entity.onSpawned({} as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.moveDirection = { x: 1, y: 0, z: 0 }; // local right (+X), identity rotation
      entity.tick$.next([1000, 1000]); // 1 second
      expectCloseVector(moveSpy.mock.calls[0][0], { x: 4, y: 0, z: 0 });
    });

    it('moves once per tick after being removed from the world and spawned again', () => {
      const cc = mockCharacterController();
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1 }, null, cc);
      entity.onSpawned({} as any);
      entity.onRemoved();
      entity.onSpawned({} as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([16, 16]);
      expect(moveSpy).toHaveBeenCalledTimes(1);
    });

    it('respects yaw rotation when computing world-space movement', () => {
      const cc = mockCharacterController();
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1, walkSpeed: 2 }, null, cc);
      entity.rotation = Qtrn.fromAngle(Pnt3.Z, Math.PI / 2); // yaw 90° around the up axis
      entity.onSpawned({} as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.moveDirection = { x: 1, y: 0, z: 0 }; // local right (+X) - horizontal, not on the rotation axis
      entity.tick$.next([1000, 1000]);
      const applied = moveSpy.mock.calls[0][0];
      expect(applied.z).toBeCloseTo(0); // stays horizontal
      expect(Pnt3.len(applied)).toBeCloseTo(2); // magnitude (speed * dt) preserved
      expect(applied.y).not.toBeCloseTo(0); // rotated away from the unrotated {x:2,y:0,z:0}
    });

    it('scales speed by runSpeedMultiplier while running', () => {
      const cc = mockCharacterController();
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1, walkSpeed: 4, runSpeedMultiplier: 2 },
        null,
        cc,
      );
      entity.onSpawned({} as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.moveDirection = { x: 1, y: 0, z: 0 };
      entity.isRunning = true;
      entity.tick$.next([1000, 1000]);
      expectCloseVector(moveSpy.mock.calls[0][0], { x: 8, y: 0, z: 0 });
    });

    it("carries the ground launch speed through the whole jump/fall arc, instead of throttling it once airborne (regression: used to collapse to walkSpeed * airControlFactor on every airborne tick, discarding a running takeoff's speed almost entirely)", () => {
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: false }),
      });
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1, walkSpeed: 4, airControlFactor: 0.25, gravity: 0 },
        null,
        cc,
      );
      entity.onSpawned({} as any);
      entity.moveDirection = { x: 1, y: 0, z: 0 };
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]); // takeoff tick: full ground speed, not yet throttled
      expect(moveSpy.mock.calls[0][0].x).toBeCloseTo(4);
      entity.tick$.next([2000, 1000]); // now airborne (from previous move's result) - same input, so momentum persists unchanged
      expect(moveSpy.mock.calls[1][0].x).toBeCloseTo(4);
    });

    it('limits how fast airControlFactor can redirect airborne velocity towards new input, rather than snapping to it', () => {
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: false }),
      });
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1, walkSpeed: 4, airControlFactor: 0.25, gravity: 0 },
        null,
        cc,
      );
      entity.onSpawned({} as any);
      entity.moveDirection = { x: 1, y: 0, z: 0 };
      entity.tick$.next([1000, 1000]); // still grounded this tick (mock's initial isGrounded), direct control
      entity.tick$.next([2000, 1000]); // now airborne (from previous move's result): seeds carried velocity to {4, 0, 0}
      entity.moveDirection = { x: 0, y: 1, z: 0 }; // steer towards a new (perpendicular) direction while airborne
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([3000, 1000]); // 1s tick: max steering delta = airControlFactor * speed * dt = 0.25 * 4 * 1 = 1
      const applied = moveSpy.mock.calls[0][0];
      // nudged from {4,0,0} towards {0,4,0} by exactly 1 unit of velocity, not snapped to the new direction
      expect(applied.x).toBeCloseTo(4 - 1 / Math.SQRT2);
      expect(applied.y).toBeCloseTo(1 / Math.SQRT2);
    });

    it('integrates gravity into vertical velocity while airborne', () => {
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: false }),
      });
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1, gravity: 10 }, null, cc);
      entity.onSpawned({} as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]); // 1s tick, starts grounded (stale) so gravity not applied yet this tick
      expect(moveSpy.mock.calls[0][0].z).toBeCloseTo(0);
      entity.tick$.next([2000, 1000]); // now airborne (from previous move's result) - gravity applies
      // a 1 s fall from rest: the velocity reaches g, the displacement is the exact ½·g·t²
      expect(moveSpy.mock.calls[1][0].z).toBeCloseTo(-5);
    });

    it('follows physicsWorld.gravity when no `gravity` option is set, instead of a fixed downward pull', () => {
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: false }),
      });
      // no `gravity` option here - must be derived live from the world every tick
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1 }, null, cc);
      entity.onSpawned({ physicsWorld: { gravity: { x: 0, y: 0, z: -20 } } } as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]); // starts grounded (stale) so gravity not applied yet this tick
      expect(moveSpy.mock.calls[0][0].z).toBeCloseTo(0);
      entity.tick$.next([2000, 1000]); // now airborne - gravity applies, matching the world's -20, not a hardcoded 9.82
      expect(moveSpy.mock.calls[1][0].z).toBeCloseTo(-10);
    });

    it('falls upward, not downward, when physicsWorld.gravity itself points along +up (regression: used to always fall -Z regardless of the world gravity vector)', () => {
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: false }),
      });
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1 }, null, cc);
      entity.onSpawned({ physicsWorld: { gravity: { x: 0, y: 0, z: 9.82 } } } as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]);
      entity.tick$.next([2000, 1000]); // now airborne - should accelerate along +Z, following the world
      expect(moveSpy.mock.calls[1][0].z).toBeGreaterThan(0);
    });

    it('keeps integrating gravity even while nominally grounded, if gravity flips to pull away from the surface underfoot (regression: got stuck floating in place against the floor instead of falling away from it)', () => {
      // this mock stays reported `isGrounded: true` no matter what - simulating a character resting
      // on a floor whose contact never breaks on its own (matching the real adapters: a sweep would
      // only reports newly-ungrounded once actually moved off the surface)
      const cc = mockCharacterController();
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1 }, null, cc);
      entity.onSpawned({ physicsWorld: { gravity: { x: 0, y: 0, z: 9.82 } } } as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]);
      expect(moveSpy.mock.calls[0][0].z).toBeGreaterThan(0); // must start accelerating away immediately, not stay parked at 0
    });

    it('an explicit `gravity` option still overrides physicsWorld.gravity', () => {
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: false }),
      });
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1, gravity: 5 }, null, cc);
      entity.onSpawned({ physicsWorld: { gravity: { x: 0, y: 0, z: -999 } } } as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]);
      entity.tick$.next([2000, 1000]);
      expect(moveSpy.mock.calls[1][0].z).toBeCloseTo(-2.5);
    });

    it('drags the character along a horizontal gravity component too, not just its component along `up` (regression: only the Z component of a tilted gravity vector was ever applied)', () => {
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: false }),
      });
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1 }, null, cc);
      entity.onSpawned({ physicsWorld: { gravity: { x: 6, y: 0, z: -20 } } } as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]);
      entity.tick$.next([2000, 1000]); // now airborne - both components of gravity must integrate
      expect(moveSpy.mock.calls[1][0].z).toBeCloseTo(-10);
      expect(moveSpy.mock.calls[1][0].x).toBeCloseTo(3);
    });

    it('slides down (keeps integrating gravity) instead of resting, when grounded against a surface steeper than maxSlopeClimbAngleRad', () => {
      // reports grounded with a near-horizontal ground normal - far steeper than the default
      // ~50deg limit - simulating a character balanced at the silhouette edge of a curved surface
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: true, groundNormal: { x: 1, y: 0, z: 0.05 } }),
      });
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1 }, null, cc);
      entity.onSpawned({ physicsWorld: { gravity: { x: 0, y: 0, z: -10 } } } as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]);
      entity.tick$.next([2000, 1000]); // still "isGrounded", but the surface is unwalkably steep
      expect(moveSpy.mock.calls[1][0].z).toBeLessThan(0);
    });

    it('does not slide while grounded on an ordinary walkable surface, even one tilted within maxSlopeClimbAngleRad', () => {
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({ appliedTranslation: d, isGrounded: true, groundNormal: Pnt3.Z }),
      });
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1 }, null, cc);
      entity.onSpawned({ physicsWorld: { gravity: { x: 0, y: 0, z: -10 } } } as any);
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 1000]);
      entity.tick$.next([2000, 1000]);
      expect(moveSpy.mock.calls[1][0].z).toBeCloseTo(0);
    });
  });

  describe('jump', () => {
    it('sets vertical velocity only while grounded', () => {
      const cc = mockCharacterController(0.4, 1, {}, true);
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1, jumpSpeed: 5 }, null, cc);
      entity.onSpawned({} as any);
      entity.jump();
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 100]); // 0.1s
      expect(moveSpy.mock.calls[0][0].z).toBeCloseTo(0.5); // 5 m/s * 0.1s
    });

    it("cancels upward velocity immediately on hitting a ceiling, instead of coasting through the rest of an unobstructed jump arc before falling (regression: a jump interrupted by a ceiling looked glued to it for as long as a free jump's whole rise phase, since _fallVelocity kept decelerating on gravity's own time schedule regardless of the character's actual, blocked position)", () => {
      // simulates a ceiling: any upward desired translation is fully blocked (z capped at 0),
      // horizontal movement still applies, never reports grounded
      const cc = mockCharacterController(0.4, 1, {
        resolveMove: d => ({
          appliedTranslation: { x: d.x, y: d.y, z: d.z > 0 ? 0 : d.z },
          isGrounded: false,
          groundNormal: null,
        }),
      });
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1, jumpSpeed: 5, gravity: 10 },
        null,
        cc,
      );
      entity.onSpawned({} as any);
      entity.jump(); // grounded (mock's initial isGrounded), takes off
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([1000, 100]); // 0.1s: rises, then immediately hits the ceiling, fully blocked
      expect(moveSpy.mock.calls[0][0].z).toBeCloseTo(0.45); // desired takeoff translation: 5 m/s * 0.1 s - ½ * 10 m/s² * (0.1 s)²
      entity.tick$.next([2000, 100]); // next tick: with the upward velocity cancelled, gravity alone should now pull down
      expect(moveSpy.mock.calls[1][0].z).toBeLessThan(0); // falling already, not still coasting upward
    });

    it('reaches the same jump height at 30, 60 and 144 FPS (regression: moving by the end-of-tick velocity lowered a jump by ~jumpSpeed * dt / 2)', () => {
      for (const fps of [30, 60, 144]) {
        // a floor at z = 0
        const cc = mockCharacterController(0.4, 1, {
          resolveMove: (d, current) =>
            current.position.z + d.z <= 0
              ? { appliedTranslation: { ...d, z: -current.position.z }, isGrounded: true, groundNormal: Pnt3.Z }
              : { appliedTranslation: d, isGrounded: false, groundNormal: null },
        });
        const entity = new CharacterController3dEntity(
          { radius: 0.4, centersDistance: 1, jumpSpeed: 5, gravity: 10 },
          null,
          cc,
        );
        entity.onSpawned({} as any);
        entity.jump();
        let apex = 0;
        for (let i = 0; i < fps; i++) {
          entity.tick$.next([(i * 1000) / fps, 1000 / fps]);
          apex = Math.max(apex, entity.position.z);
        }
        // v² / 2g; sampled at frame boundaries, the highest sample is at most g·dt²/8 below it
        expect(apex).toBeCloseTo(1.25, 2);
      }
    });

    it('is a no-op mid-air', () => {
      const cc = mockCharacterController(0.4, 1, { resolveMove: d => ({ appliedTranslation: d, isGrounded: false }) });
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1, jumpSpeed: 5, gravity: 0 },
        null,
        cc,
      );
      entity.onSpawned({} as any);
      entity.tick$.next([1000, 1000]); // becomes airborne
      entity.jump(); // should be ignored: character reports isGrounded === false now
      const moveSpy = jest.spyOn(cc, 'move');
      entity.tick$.next([2000, 100]);
      expect(moveSpy.mock.calls[0][0].z).toBeCloseTo(0);
    });
  });

  describe('object3D sync', () => {
    it('mirrors the resolved position/rotation onto the mesh after move()', () => {
      const cc = mockCharacterController();
      const mesh = mock3DObject();
      const entity = new CharacterController3dEntity({ radius: 0.4, centersDistance: 1, walkSpeed: 4 }, mesh, cc);
      entity.onSpawned({} as any);
      entity.moveDirection = { x: 1, y: 0, z: 0 };
      entity.tick$.next([1000, 1000]);
      expectCloseVector(mesh.position, entity.position);
    });
  });

  describe('hideMesh', () => {
    it('moves the mesh onto SELF_VIEW_HIDDEN_RENDER_LAYER instead of touching visible/worldVisible', () => {
      const mesh = mock3DObject();
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1 },
        mesh,
        mockCharacterController(),
      );
      // Starts on the same default layer as any other display object - hideMesh hasn't touched
      // anything yet.
      expect(mesh.isRenderLayerEnabled(MAIN_RENDER_LAYER)).toBe(true);
      expect(mesh.isRenderLayerEnabled(SELF_VIEW_HIDDEN_RENDER_LAYER)).toBe(false);

      entity.hideMesh = true;
      expect(mesh.isRenderLayerEnabled(MAIN_RENDER_LAYER)).toBe(false);
      expect(mesh.isRenderLayerEnabled(SELF_VIEW_HIDDEN_RENDER_LAYER)).toBe(true);
      // Not a blanket hide (see this property's own doc) - `visible` itself is left alone, still
      // driven purely by `worldVisible`.
      expect(mesh.visible).toBe(true);

      entity.hideMesh = false;
      expect(mesh.isRenderLayerEnabled(MAIN_RENDER_LAYER)).toBe(true);
      expect(mesh.isRenderLayerEnabled(SELF_VIEW_HIDDEN_RENDER_LAYER)).toBe(false);
    });
  });

  describe('momentum accessors', () => {
    it('exposes fallVelocity/airHorizontalVelocity as independent read/write properties, and velocity as their read-only sum', () => {
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1 },
        null,
        mockCharacterController(),
      );
      expect(entity.velocity).toEqual(Pnt3.O);

      entity.fallVelocity = { x: 0, y: 0, z: -5 };
      expect(entity.fallVelocity).toEqual({ x: 0, y: 0, z: -5 });
      expect(entity.airHorizontalVelocity).toEqual(Pnt3.O);
      expect(entity.velocity).toEqual({ x: 0, y: 0, z: -5 });

      entity.airHorizontalVelocity = { x: 2, y: 0, z: 0 };
      expect(entity.fallVelocity).toEqual({ x: 0, y: 0, z: -5 });
      expect(entity.velocity).toEqual({ x: 2, y: 0, z: -5 });
    });
  });

  describe('crouch', () => {
    const setupSpawnedEntity = (options: { pushMass?: number } = {}, crouchedAtSpawn = false) => {
      const visualScene = { factory: { createCapsule: jest.fn(() => mock3DObject()) }, dispose: () => {} };
      const createdControllers: ReturnType<typeof mockCharacterController>[] = [];
      const physicsWorld = {
        factory: {
          createCharacterController: jest.fn((options: any, transform: any) => {
            const created = mockCharacterController(options.radius, options.centersDistance);
            created.position = transform.position;
            created.rotation = transform.rotation;
            createdControllers.push(created);
            return created;
          }),
        },
        raycast: jest.fn((): any => ({ hasHit: false })),
        dispose: () => {},
      };
      const world = new Gg3dWorld({ visualScene: visualScene as any, physicsWorld: physicsWorld as any });
      const initialCc = mockCharacterController(0.4, 1);
      initialCc.position = { x: 0, y: 0, z: 0.9 }; // feet at z=0 (radius 0.4 + centersDistance/2 0.5)
      const entity = new CharacterController3dEntity(
        { radius: 0.4, centersDistance: 1, crouchCentersDistance: 0.5, ...options },
        null,
        initialCc,
      );
      if (crouchedAtSpawn) {
        entity.isCrouching = true;
      }
      world.addEntity(entity);
      return { entity, physicsWorld, createdControllers };
    };

    it('crouching down recreates the capsule at a shorter height with feet held in place', () => {
      const { entity, physicsWorld } = setupSpawnedEntity();
      entity.isCrouching = true;
      expect(entity.isCrouching).toBe(true);
      expect(physicsWorld.factory.createCharacterController).toHaveBeenCalledTimes(1);
      const [, transform] = physicsWorld.factory.createCharacterController.mock.calls[0];
      // feet were at z=0; standing up with crouchCentersDistance=0.5 -> new center at radius+0.25=0.65
      expect(transform.position.z).toBeCloseTo(0.65);
    });

    it("rebuilds the capsule with the character's pushMass when it crouches and stands up", () => {
      const { entity, physicsWorld } = setupSpawnedEntity({ pushMass: 0 });
      entity.isCrouching = true;
      entity.isCrouching = false;
      const calls = physicsWorld.factory.createCharacterController.mock.calls;
      expect(calls.map(([options]: any[]) => options.pushMass)).toEqual([0, 0]);
    });

    it('rebuilds the capsule with the default pushMass when the character was given pushMass undefined', () => {
      const { entity, physicsWorld } = setupSpawnedEntity({ pushMass: undefined });
      expect(entity.options.pushMass).toBe(80);
      entity.isCrouching = true;
      const calls = physicsWorld.factory.createCharacterController.mock.calls;
      expect(calls.map(([options]: any[]) => options.pushMass)).toEqual([80]);
    });

    it("rebuilds the capsule of a character crouched before it spawns with the character's pushMass", () => {
      const { physicsWorld } = setupSpawnedEntity({ pushMass: 0 }, true);
      const calls = physicsWorld.factory.createCharacterController.mock.calls;
      expect(calls.map(([options]: any[]) => options.pushMass)).toEqual([0]);
    });

    it('standing up is blocked by a raycast hit and retried until clear', () => {
      const { entity, physicsWorld } = setupSpawnedEntity();
      entity.isCrouching = true;
      physicsWorld.raycast.mockReturnValue({ hasHit: true, hitDistance: 0.1 });

      entity.isCrouching = false;
      expect(entity.isCrouching).toBe(true); // still crouched, headroom blocked
      expect(physicsWorld.factory.createCharacterController).toHaveBeenCalledTimes(1); // no new capsule yet

      physicsWorld.raycast.mockReturnValue({ hasHit: false });
      entity.tick$.next([1000, 16]); // retried automatically on tick
      expect(entity.isCrouching).toBe(false);
      expect(physicsWorld.factory.createCharacterController).toHaveBeenCalledTimes(2);
    });
  });
});
