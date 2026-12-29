import {
  AudioSource3dEntity,
  Camera3dEntity,
  CharacterController3dEntity,
  Entity3d,
  EntityJson,
  Gg3dLevelLoader,
  Gg3dWorld,
  GgCarEntity,
  IEntity,
  LevelJson,
  Light3dEntity,
  MapGraph3dEntity,
  Pnt3,
  RVEntityTractionBias,
  TickOrder,
  Trigger3dEntity,
} from '../../src';
import { mock3DBody } from '../mocks/body.mock';
import { mock3DObject } from '../mocks/object.mock';
import { mockRaycastVehicle } from '../mocks/raycast-vehicle.mock';
import { mockCharacterController } from '../mocks/character-controller.mock';
import { mock3DAudioSource } from '../mocks/audio-source.mock';

const defaultBody = {
  bodyType: 'dynamic',
  mass: 1,
  restitution: 0.2,
  friction: 0.5,
  ccd: false,
  canSleep: true,
};

// A trivial concrete IEntity for tests that need a generator to return a real entity
class TestEntity extends IEntity {
  public readonly tickOrder = TickOrder.OBJECTS_BINDING;
}

describe('Gg3dLevelLoader', () => {
  let world: Gg3dWorld;
  let levelLoader: Gg3dLevelLoader;

  beforeEach(() => {
    // Create a mock world with necessary components
    world = {
      visualScene: {
        factory: {
          createPerspectiveCamera: jest.fn().mockReturnValue(mock3DObject()),
          createBox: jest.fn().mockReturnValue(mock3DObject()),
          createCylinder: jest.fn().mockReturnValue(mock3DObject()),
          createCapsule: jest.fn().mockReturnValue(mock3DObject()),
        },
      },
      physicsWorld: {
        factory: {
          createTrigger: jest.fn().mockReturnValue(mock3DBody()),
          createRigidBody: jest.fn().mockReturnValue(mock3DBody()),
          createRaycastVehicle: jest.fn().mockReturnValue(mockRaycastVehicle()),
          createCharacterController: jest.fn().mockReturnValue(mockCharacterController()),
        },
      },
      audioScene: {
        factory: {
          loadClip: jest.fn().mockResolvedValue('decoded-clip'),
          createSource: jest.fn().mockReturnValue(mock3DAudioSource()),
        },
      },
      addPrimitiveRigidBody: jest.fn().mockImplementation(() => new TestEntity()),
      addEntity: jest.fn(),
      removeEntity: jest.fn(),
    } as unknown as Gg3dWorld;

    // Create a level loader with the mock world
    levelLoader = new Gg3dLevelLoader(world);
  });

  describe('loadLevel', () => {
    it('leaves collision groups out of a Primitive that sets none, so the factory puts it in the main group', async () => {
      await levelLoader.loadLevel(
        { entities: [{ class: 'Primitive', shape: 'SPHERE', config: { radius: 1, body: { mass: 3 } } }] },
        'TestLevel',
      );
      const body = (world.addPrimitiveRigidBody as jest.Mock).mock.calls[0][0].body;
      expect(body.mass).toBe(3);
      expect('ownCollisionGroups' in body).toBe(false);
      expect('interactWithCollisionGroups' in body).toBe(false);
    });

    it('should load a level with box primitives', async () => {
      // Create a level JSON with a box primitive
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'Primitive',
            shape: 'BOX',
            position: { x: 1, y: 2, z: 3 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            name: 'TestBox',
            config: {
              dimensions: { x: 1, y: 1, z: 1 },
              material: {
                color: 0xff0000,
              },
            },
          },
        ],
      };

      // Load the level
      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      // Verify that the entity was created via the world's primitive helper, and reachable by name
      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        { shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } }, body: defaultBody },
        { x: 1, y: 2, z: 3 },
        { x: 0, y: 0, z: 0, w: 1 },
        { color: 0xff0000 },
      );
      expect(level.getChildEntityByName('TestBox')).toBeInstanceOf(TestEntity);
    });

    it('should throw when dimensions are missing for a Box primitive', async () => {
      const levelJson: LevelJson = { entities: [{ class: 'Primitive', shape: 'BOX' }] };
      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        'Dimensions are required for BOX primitive',
      );
    });

    it('should throw for an unknown primitive shape', async () => {
      const levelJson: LevelJson = { entities: [{ class: 'Primitive', shape: 'Torus' }] };
      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow('Unknown primitive shape "Torus"');
    });

    it('should load a level with sphere primitives', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'SPHERE', config: { radius: 0.5 } }],
      };

      await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        { shape: { shape: 'SPHERE', radius: 0.5 }, body: defaultBody },
        undefined,
        undefined,
        undefined,
      );
    });

    it('should load a level with plane primitives', async () => {
      const levelJson: LevelJson = { entities: [{ class: 'Primitive', shape: 'PLANE' }] };

      await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        { shape: { shape: 'PLANE' }, body: defaultBody },
        undefined,
        undefined,
        undefined,
      );
    });

    it('should load a level with capsule primitives', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'CAPSULE', config: { radius: 0.5, centersDistance: 1 } }],
      };

      await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        { shape: { shape: 'CAPSULE', radius: 0.5, centersDistance: 1 }, body: defaultBody },
        undefined,
        undefined,
        undefined,
      );
    });

    it('should load a level with cylinder primitives', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'CYLINDER', config: { radius: 0.5, height: 2 } }],
      };

      await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        { shape: { shape: 'CYLINDER', radius: 0.5, height: 2 }, body: defaultBody },
        undefined,
        undefined,
        undefined,
      );
    });

    it('should load a level with cone primitives', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'CONE', config: { radius: 0.5, height: 2 } }],
      };

      await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        { shape: { shape: 'CONE', radius: 0.5, height: 2 }, body: defaultBody },
        undefined,
        undefined,
        undefined,
      );
    });

    it('should load a level with convex hull primitives', async () => {
      const vertices = [
        { x: 0, y: 0, z: 1 },
        { x: 1, y: 0, z: -1 },
        { x: -1, y: 0, z: -1 },
        { x: 0, y: 1, z: -1 },
      ];
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'CONVEX_HULL', config: { vertices } }],
      };

      await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        { shape: { shape: 'CONVEX_HULL', vertices }, body: defaultBody },
        undefined,
        undefined,
        undefined,
      );
    });

    it('should throw when vertices are missing for a ConvexHull primitive', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'CONVEX_HULL' }],
      };

      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        'Vertices are required for CONVEX_HULL primitive',
      );
    });

    it('should load a level with mesh primitives', async () => {
      const vertices = [
        { x: 0, y: 0, z: 1 },
        { x: 1, y: 0, z: -1 },
        { x: -1, y: 0, z: -1 },
      ];
      const faces: [number, number, number][] = [[0, 1, 2]];
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'MESH', config: { vertices, faces } }],
      };

      await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        { shape: { shape: 'MESH', vertices, faces }, body: defaultBody },
        undefined,
        undefined,
        undefined,
      );
    });

    it('should throw when vertices are missing for a Mesh primitive', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'MESH' }],
      };

      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        'Vertices are required for MESH primitive',
      );
    });

    it('should throw when faces are missing for a Mesh primitive', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'MESH', config: { vertices: [{ x: 0, y: 0, z: 0 }] } }],
      };

      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        'Faces are required for MESH primitive',
      );
    });

    it('should load a level with compound primitives, recursively building nested children', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'Primitive',
            shape: 'COMPOUND',
            config: {
              children: [
                { position: { x: -1, y: 0, z: 0 }, shape: 'SPHERE', radius: 0.5 },
                {
                  position: { x: 1, y: 0, z: 0 },
                  rotation: { x: 0, y: 0, z: 0, w: 1 },
                  shape: 'COMPOUND',
                  children: [{ shape: 'BOX', dimensions: { x: 0.5, y: 0.5, z: 0.5 } }],
                },
              ],
            },
          },
        ],
      };

      await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.addPrimitiveRigidBody).toHaveBeenCalledWith(
        {
          shape: {
            shape: 'COMPOUND',
            children: [
              { position: { x: -1, y: 0, z: 0 }, rotation: undefined, shape: { shape: 'SPHERE', radius: 0.5 } },
              {
                position: { x: 1, y: 0, z: 0 },
                rotation: { x: 0, y: 0, z: 0, w: 1 },
                shape: {
                  shape: 'COMPOUND',
                  children: [
                    {
                      position: undefined,
                      rotation: undefined,
                      shape: { shape: 'BOX', dimensions: { x: 0.5, y: 0.5, z: 0.5 } },
                    },
                  ],
                },
              },
            ],
          },
          body: defaultBody,
        },
        undefined,
        undefined,
        undefined,
      );
    });

    it('should throw when children are missing for a Compound primitive', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Primitive', shape: 'COMPOUND' }],
      };

      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        'Children are required for COMPOUND primitive',
      );
    });

    it('should load a level with triggers, wrapped ready-to-use in a Trigger3dEntity', async () => {
      // Create a level JSON with a trigger
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'Trigger',
            position: { x: 1, y: 2, z: 3 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            name: 'TestTrigger',
            config: {
              dimensions: { x: 1, y: 1, z: 1 },
            },
          },
        ],
      };

      // Load the level
      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      // Verify that the trigger was created, and reachable by name as a positioned entity (not
      // just the raw physics trigger component)
      expect(world.physicsWorld?.factory.createTrigger).toHaveBeenCalledWith(
        { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } },
        { position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      );
      const trigger = level.getChildEntityByName<Trigger3dEntity>('TestTrigger');
      expect(trigger).toBeInstanceOf(Trigger3dEntity);
      expect(trigger.position).toEqual({ x: 1, y: 2, z: 3 });
      expect(trigger.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    });

    it('should build a trigger of any primitive shape, through the same shape fields as "Primitive"', async () => {
      await levelLoader.loadLevel(
        {
          entities: [
            { class: 'Trigger', shape: 'SPHERE', config: { radius: 2 } },
            { class: 'Trigger', shape: 'CYLINDER', config: { radius: 1, height: 3 } },
          ],
        },
        'TestLevel',
      );
      expect(world.physicsWorld?.factory.createTrigger).toHaveBeenCalledWith(
        { shape: 'SPHERE', radius: 2 },
        expect.anything(),
      );
      expect(world.physicsWorld?.factory.createTrigger).toHaveBeenCalledWith(
        { shape: 'CYLINDER', radius: 1, height: 3 },
        expect.anything(),
      );
    });

    it('should build a COMPOUND trigger, each child with its own position and rotation', async () => {
      const yaw90 = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
      await levelLoader.loadLevel(
        {
          entities: [
            {
              class: 'Trigger',
              shape: 'COMPOUND',
              config: {
                children: [
                  { shape: 'BOX', position: { x: 0, y: -2.5, z: 0 }, dimensions: { x: 10, y: 5, z: 5 } },
                  {
                    shape: 'BOX',
                    position: { x: -2.5, y: 2.5, z: 0 },
                    rotation: yaw90,
                    dimensions: { x: 5, y: 5, z: 5 },
                  },
                ],
              },
            },
          ],
        },
        'TestLevel',
      );
      expect(world.physicsWorld?.factory.createTrigger).toHaveBeenCalledWith(
        {
          shape: 'COMPOUND',
          children: [
            {
              position: { x: 0, y: -2.5, z: 0 },
              rotation: undefined,
              shape: { shape: 'BOX', dimensions: { x: 10, y: 5, z: 5 } },
            },
            {
              position: { x: -2.5, y: 2.5, z: 0 },
              rotation: yaw90,
              shape: { shape: 'BOX', dimensions: { x: 5, y: 5, z: 5 } },
            },
          ],
        },
        expect.anything(),
      );
    });

    it('should reject a BOX trigger (the default shape) without dimensions', async () => {
      await expect(
        levelLoader.loadLevel({ entities: [{ class: 'Trigger', config: {} }] }, 'TestLevel'),
      ).rejects.toThrow('Dimensions are required for BOX primitive');
    });

    it('should load a level with cameras, wrapped ready-to-use in a Camera3dEntity parented under the level', async () => {
      // Create a level JSON with a camera
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'Camera',
            position: { x: 1, y: 2, z: 3 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            name: 'TestCamera',
            config: {
              fov: 75,
              aspectRatio: 16 / 9,
              frustrum: { near: 0.1, far: 1000 },
            },
          },
        ],
      };

      // Load the level
      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      // Verify that the camera was created
      expect(world.visualScene?.factory.createPerspectiveCamera).toHaveBeenCalledWith({
        fov: 75,
        aspectRatio: 16 / 9,
        frustrum: { near: 0.1, far: 1000 },
      });

      // The camera entity is parented under the level's group entity, so it's torn down along
      // with the rest of the level.
      const cameraEntity = level.getChildEntityByName<Camera3dEntity>('TestCamera');
      expect(cameraEntity).toBeInstanceOf(Camera3dEntity);
      expect(cameraEntity.position).toEqual({ x: 1, y: 2, z: 3 });
      expect(cameraEntity.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    });

    it('should load a level with sounds, wrapped ready-to-use in an AudioSource3dEntity parented under the level', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'Sound',
            position: { x: 4, y: 0, z: 0.5 },
            name: 'Campfire',
            config: { path: 'assets/audio/campfire.mp3', volume: 0.6, refDistance: 2, spatial: false, bus: 'ambient' },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.audioScene?.factory.loadClip).toHaveBeenCalledWith('assets/audio/campfire.mp3');
      expect(world.audioScene?.factory.createSource).toHaveBeenCalledWith(
        expect.objectContaining({
          clip: 'decoded-clip',
          loop: true, // default
          volume: 0.6,
          spatial: false,
          bus: 'ambient',
        }),
      );

      const sound = level.getChildEntityByName<AudioSource3dEntity>('Campfire');
      expect(sound).toBeInstanceOf(AudioSource3dEntity);
      expect(sound.position).toEqual({ x: 4, y: 0, z: 0.5 });
      expect(sound.source.refDistance).toBe(2);
    });

    it('should no-op (not throw) for a "Sound" entity when the world has no audioScene', async () => {
      (world as any).audioScene = undefined;
      const levelJson: LevelJson = {
        entities: [{ class: 'Sound', name: 'Campfire', config: { path: 'assets/audio/campfire.mp3' } }],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(() => level.getChildEntityByName('Campfire')).toThrow();
    });

    it('should throw when a "Sound" entity has no path', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'Sound', name: 'Campfire', config: {} }],
      };

      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow('"path" is required for Sound class');
    });

    it('should load a level with a Player, wrapped ready-to-use in a CharacterController3dEntity parented under the level', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'Player',
            position: { x: 1, y: 2, z: 3 },
            name: 'TestPlayer',
            config: { radius: 0.4, centersDistance: 1.2, walkSpeed: 5 },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.physicsWorld?.factory.createCharacterController).toHaveBeenCalledWith(
        expect.objectContaining({ radius: 0.4, centersDistance: 1.2 }),
        { position: { x: 1, y: 2, z: 3 }, rotation: undefined },
      );
      expect(world.visualScene?.factory.createCapsule).toHaveBeenCalledWith(0.4, 1.2, undefined);

      const player = level.getChildEntityByName<CharacterController3dEntity>('TestPlayer');
      expect(player).toBeInstanceOf(CharacterController3dEntity);
      expect(player.position).toEqual({ x: 1, y: 2, z: 3 });
      expect(player.options.walkSpeed).toBe(5);
    });

    it('never forwards `offset`/`maxStepHeight`/`minStepWidth`/`maxSlopeClimbAngleRad`/`snapToGroundDistance` as explicit `undefined` when a Player config omits them (regression: an explicit-`undefined` key overwrote each adapter/entity default instead of falling back to it - e.g. an unset `maxSlopeClimbAngleRad` silently disabled all ground detection)', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'Player',
            position: { x: 0, y: 0, z: 0 },
            name: 'TestPlayer',
            config: { radius: 0.4, centersDistance: 1.2 },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      const [physicsOptions] = (world.physicsWorld?.factory.createCharacterController as jest.Mock).mock.calls[0];
      for (const key of ['offset', 'maxStepHeight', 'minStepWidth', 'maxSlopeClimbAngleRad', 'snapToGroundDistance']) {
        expect(physicsOptions).not.toHaveProperty(key);
      }

      const player = level.getChildEntityByName<CharacterController3dEntity>('TestPlayer');
      // the entity itself must have fallen back to CharacterController3dEntity's own defaults too
      expect(player.options.maxSlopeClimbAngleRad).toBeCloseTo((50 * Math.PI) / 180);
      expect(player.options.snapToGroundDistance).toBeCloseTo(0.3);
    });

    it("forwards a Player config's `up`/`ownCollisionGroups`/`interactWithCollisionGroups` to `factory.createCharacterController` as well as to the entity (regression: these fell into the loader's `...gameplay` bucket and only ever reached `CharacterController3dEntity`'s cosmetic options, never the physics factory call)", async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'Player',
            position: { x: 0, y: 0, z: 0 },
            name: 'TestPlayer',
            config: {
              radius: 0.4,
              centersDistance: 1.2,
              up: Pnt3.Y,
              ownCollisionGroups: [2],
              interactWithCollisionGroups: [3],
            },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      expect(world.physicsWorld?.factory.createCharacterController).toHaveBeenCalledWith(
        expect.objectContaining({
          up: Pnt3.Y,
          ownCollisionGroups: [2],
          interactWithCollisionGroups: [3],
        }),
        { position: { x: 0, y: 0, z: 0 }, rotation: undefined },
      );

      const player = level.getChildEntityByName<CharacterController3dEntity>('TestPlayer');
      expect(player.options.up).toEqual(Pnt3.Y);
      expect(player.options.ownCollisionGroups).toEqual([2]);
      expect(player.options.interactWithCollisionGroups).toEqual([3]);
    });

    // Common car fields shared by both wheelBase- and wheelOptions-based GgCar tests
    const carCommonConfig = {
      suspension: { stiffness: 20, damping: 2.3, compression: 4.4, restLength: 0.53 },
      tractionBias: RVEntityTractionBias.RWD,
      engine: {
        minRpm: 700,
        maxRpm: 7000,
        torques: [
          { rpm: 1000, torque: 270 },
          { rpm: 7000, torque: 430 },
        ],
        maxRpmIncreasePerSecond: 8000,
        maxRpmDecreasePerSecond: 8000,
      },
      brake: { frontAxleForce: 350, rearAxleForce: 300, handbrakeForce: 1500 },
      transmission: {
        isAuto: false,
        drivelineEfficiency: 0.85,
        finalDriveRatio: 3.21,
        reverseGearRatio: -2.33,
        gearRatios: [2.92, 1.87, 1.42, 1.09, 0.81],
        upShifts: [7140, 7140, 7140, 7140, 7140],
        autoHold: false,
      },
      maxSteerAngle: 0.35,
    };

    it('should load a level with a GgCar built from a wheelBase', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'GgCar',
            position: { x: 1, y: 2, z: 3 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            name: 'TestCar',
            config: {
              ...carCommonConfig,
              chassis: { dimensions: { x: 1.8, y: 4, z: 0.6 }, material: { color: 0x990000 }, body: { mass: 900 } },
              wheelBase: {
                shared: { frictionSlip: 1000, rollInfluence: 0.2, display: { wheelObjectDirection: 'z' } },
                front: { halfAxleWidth: 1, axlePosition: 1.7, axleHeight: 0.3, tyreRadius: 0.35, tyreWidth: 0.2 },
                rear: {
                  halfAxleWidth: 1,
                  axlePosition: -1,
                  axleHeight: 0.3,
                  tyreRadius: 0.4,
                  tyreWidth: 0.3,
                  display: { material: { color: 0x111111 } },
                },
              },
            },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      // Chassis rigid body created from the box shape, body options merged over the (heavier
      // than a default primitive's) car chassis defaults
      expect(world.physicsWorld?.factory.createRigidBody).toHaveBeenCalledWith({
        shape: { shape: 'BOX', dimensions: { x: 1.8, y: 4, z: 0.6 } },
        body: { ...defaultBody, mass: 900 },
      });
      // Chassis display box created to match
      expect(world.visualScene?.factory.createBox).toHaveBeenCalledWith({ x: 1.8, y: 4, z: 0.6 }, { color: 0x990000 });
      // The raycast vehicle wraps the chassis body that was just created
      expect(world.physicsWorld?.factory.createRaycastVehicle).toHaveBeenCalledWith(
        (world.physicsWorld?.factory.createRigidBody as jest.Mock).mock.results[0].value,
      );
      // Both wheels get a display - the front inherits "display" from "shared" (only overriding
      // its own tyre size/material), the rear overrides it with its own material
      expect(world.visualScene?.factory.createCylinder).toHaveBeenCalledTimes(2);
      expect(world.visualScene?.factory.createCylinder).toHaveBeenCalledWith(0.35, 0.2, {});
      expect(world.visualScene?.factory.createCylinder).toHaveBeenCalledWith(0.4, 0.3, { color: 0x111111 });

      const car = level.getChildEntityByName<GgCarEntity>('TestCar');
      expect(car).toBeInstanceOf(GgCarEntity);
      expect(car.position).toEqual({ x: 1, y: 2, z: 3 });
      expect(car.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
      expect(car.carProperties.maxSteerAngle).toBe(0.35);
      // regression: the entity's `name` (from the EntityJson, routed through `settings.name` by
      // `createEntity`) must never leak into `carProperties` via createGgCar's `...rest` spread -
      // `GgCarProperties` has no `name` field
      expect(car.carProperties).not.toHaveProperty('name');
    });

    it('should load a level with a GgCar built from wheelOptions', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'GgCar',
            name: 'TestCar2',
            config: {
              ...carCommonConfig,
              chassis: { dimensions: { x: 1.6, y: 3.6, z: 0.5 } },
              sharedWheelOptions: { tyreRadius: 0.3, tyreWidth: 0.25, display: { wheelObjectDirection: 'x' } },
              wheelOptions: [
                { isFront: true, isLeft: true, position: { x: 0.8, y: 1.5, z: 0.3 } },
                { isFront: true, isLeft: false, position: { x: -0.8, y: 1.5, z: 0.3 } },
                { isFront: false, isLeft: true, position: { x: 0.8, y: -1.5, z: 0.3 } },
                { isFront: false, isLeft: false, position: { x: -0.8, y: -1.5, z: 0.3 } },
              ],
            },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      // Every wheel inherits its display from sharedWheelOptions
      expect(world.visualScene?.factory.createCylinder).toHaveBeenCalledTimes(4);
      expect(world.visualScene?.factory.createCylinder).toHaveBeenCalledWith(0.3, 0.25, {});

      const car = level.getChildEntityByName<GgCarEntity>('TestCar2');
      expect(car).toBeInstanceOf(GgCarEntity);
    });

    it('frees the wheel meshes a GgCar was built with when the car is disposed', async () => {
      const templates: { dispose: jest.Mock }[] = [];
      (world.visualScene!.factory.createCylinder as jest.Mock).mockImplementation(() => {
        const template = { ...mock3DObject(), dispose: jest.fn() };
        templates.push(template);
        return template;
      });
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'GgCar',
            name: 'DisposedCar',
            config: {
              ...carCommonConfig,
              chassis: { dimensions: { x: 1.8, y: 4, z: 0.6 } },
              wheelBase: {
                shared: { display: {} },
                front: { halfAxleWidth: 1, axlePosition: 1.7, axleHeight: 0.3 },
                rear: { halfAxleWidth: 1, axlePosition: -1, axleHeight: 0.3 },
              },
            },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');
      expect(templates).toHaveLength(2);
      templates.forEach(template => expect(template.dispose).not.toHaveBeenCalled());

      const car = level.getChildEntityByName<GgCarEntity>('DisposedCar');
      // the shared component mocks have no dispose() of their own
      const stubDispose = (entity: any) => {
        for (const component of entity._components) {
          component.dispose = component.dispose ?? (() => {});
        }
        entity.children.forEach(stubDispose);
      };
      stubDispose(car);
      car.dispose();
      templates.forEach(template => expect(template.dispose).toHaveBeenCalledTimes(1));
    });

    it('applies an optional "state" block to a freshly-built GgCar', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'GgCar',
            name: 'StatefulCar',
            config: {
              ...carCommonConfig,
              chassis: { dimensions: { x: 1.8, y: 4, z: 0.6 } },
              wheelBase: {
                front: { halfAxleWidth: 1, axlePosition: 1.7, axleHeight: 0.3 },
                rear: { halfAxleWidth: 1, axlePosition: -1, axleHeight: 0.3 },
              },
              state: { gear: 3, acceleration: 0.6, brake: 0.2, handBrake: true, steeringFactor: -0.4 },
            },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');
      const car = level.getChildEntityByName<GgCarEntity>('StatefulCar');

      expect(car.gear).toBe(3);
      expect(car.acceleration).toBe(0.6);
      expect(car.brake).toBe(0.2);
      expect(car.handBrake).toBe(true);
      expect(car.steeringFactor).toBeCloseTo(-0.4);
    });

    it('serializes a GgCar built via loadLevel from its own serializeSettings, reflecting current driving state', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'GgCar',
            name: 'SerializedCar',
            config: {
              ...carCommonConfig,
              chassis: { dimensions: { x: 1.8, y: 4, z: 0.6 } },
              wheelBase: {
                front: { halfAxleWidth: 1, axlePosition: 1.7, axleHeight: 0.3 },
                rear: { halfAxleWidth: 1, axlePosition: -1, axleHeight: 0.3 },
              },
            },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');
      const car = level.getChildEntityByName<GgCarEntity>('SerializedCar');

      // Mutate runtime state after spawn - a spawn-record echo could never reflect this, only the
      // entity's own live serializeSettings can.
      car.gear = 2;
      car.acceleration = 0.9;

      const json = levelLoader.serializeEntity(car)!;
      expect(json.class).toBe('GgCar');
      expect(json.name).toBe('SerializedCar');
      expect(json.config.state).toEqual({
        gear: 2,
        acceleration: 0.9,
        brake: 0,
        handBrake: false,
        steeringFactor: 0,
      });
      // Recovered from the raycast vehicle's own live debugBodySettings.shape - the shared mock
      // world's createRaycastVehicle always returns a fresh default mockRaycastVehicle() regardless
      // of the chassis body it's actually called with, which is what this value reflects here.
      expect(json.config.chassis.dimensions).toEqual({ x: 1.8, y: 4, z: 0.6 });
    });

    it('should throw when GgCar chassis dimensions are missing', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'GgCar', config: { ...carCommonConfig, chassis: {}, wheelOptions: [] } }],
      };
      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        'Chassis dimensions are required for GgCar class',
      );
    });

    it('should throw when GgCar has neither wheelBase nor wheelOptions', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'GgCar', config: { ...carCommonConfig, chassis: { dimensions: { x: 1, y: 1, z: 1 } } } }],
      };
      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        'Either "wheelBase" or "wheelOptions" is required for GgCar class',
      );
    });

    it('should load a level with a MapGraph built from a flat node array', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'MapGraph',
            name: 'TestMapGraph',
            config: {
              graph: {
                nodes: [
                  { path: 'tiles/a', position: { x: 0, y: 0, z: 0 } },
                  { path: 'tiles/b', position: { x: 10, y: 0, z: 0 } },
                  { path: 'tiles/c', position: { x: 20, y: 0, z: 0 } },
                ],
              },
              loadDepth: 2,
              inertia: 1,
              maxNodesLoadingPerTick: 3,
              loadRateLimit: 5,
              retryNetworkFailures: false,
              retryDelay: 500,
              maxRetryDelay: 8000,
            },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      const mapGraph = level.getChildEntityByName<MapGraph3dEntity>('TestMapGraph');
      expect(mapGraph).toBeInstanceOf(MapGraph3dEntity);
      expect(mapGraph.mapGraph.nodes()).toHaveLength(3);
      expect(mapGraph.mapGraph.data).toEqual({
        path: 'tiles/a',
        position: { x: 0, y: 0, z: 0 },
        loadOptions: {},
      });
      expect(mapGraph.loadRateLimit).toBe(5);
      expect((mapGraph as any).options).toMatchObject({
        loadDepth: 2,
        inertia: 1,
        maxNodesLoadingPerTick: 3,
        retryNetworkFailures: false,
        retryDelay: 500,
        maxRetryDelay: 8000,
      });
    });

    it('should load a level with a MapGraph built from a square grid', async () => {
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'MapGraph',
            name: 'TestGridMapGraph',
            config: {
              graph: {
                type: 'grid',
                grid: [
                  [
                    { path: 'tiles/00', position: { x: 0, y: 0, z: 0 } },
                    { path: 'tiles/01', position: { x: 10, y: 0, z: 0 } },
                  ],
                  [
                    { path: 'tiles/10', position: { x: 0, y: 10, z: 0 } },
                    { path: 'tiles/11', position: { x: 10, y: 10, z: 0 } },
                  ],
                ],
              },
            },
          },
        ],
      };

      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      const mapGraph = level.getChildEntityByName<MapGraph3dEntity>('TestGridMapGraph');
      expect(mapGraph).toBeInstanceOf(MapGraph3dEntity);
      expect(mapGraph.mapGraph.nodes()).toHaveLength(4);
    });

    it('should link every chunk of a MapGraph grid with more columns than rows', async () => {
      const node = (row: number, col: number) => ({
        path: `tiles/${row}${col}`,
        position: { x: col * 10, y: row * 10, z: 0 },
      });
      const level = await levelLoader.loadLevel(
        {
          entities: [
            {
              class: 'MapGraph',
              name: 'WideGrid',
              config: { graph: { type: 'grid', grid: [0, 1].map(row => [0, 1, 2].map(col => node(row, col))) } },
            },
          ],
        },
        'TestLevel',
      );
      const mapGraph = level.getChildEntityByName<MapGraph3dEntity>('WideGrid');
      expect(mapGraph.mapGraph.nodes()).toHaveLength(6);
    });

    it('should throw when MapGraph "graph" is missing', async () => {
      const levelJson: LevelJson = { entities: [{ class: 'MapGraph', config: {} }] };
      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        '"graph" is required for MapGraph class',
      );
    });

    it('should throw when MapGraph array graph has no nodes', async () => {
      const levelJson: LevelJson = { entities: [{ class: 'MapGraph', config: { graph: { nodes: [] } } }] };
      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        '"graph.nodes" must be a non-empty array for MapGraph class',
      );
    });

    it('should throw when MapGraph grid graph is empty', async () => {
      const levelJson: LevelJson = {
        entities: [{ class: 'MapGraph', config: { graph: { type: 'grid', grid: [] } } }],
      };
      await expect(levelLoader.loadLevel(levelJson, 'TestLevel')).rejects.toThrow(
        '"graph.grid" must be a non-empty grid for MapGraph class',
      );
    });
  });

  describe('registerClass', () => {
    it('should register a custom entity generator', async () => {
      // Create a mock generator function returning a real entity
      const mockGenerator = jest.fn().mockImplementation(() => new TestEntity());

      // Register the generator
      levelLoader.registerClass('CustomEntity', mockGenerator);

      // Create a level JSON with a custom entity
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'CustomEntity',
            position: { x: 1, y: 2, z: 3 },
            name: 'TestCustomEntity',
            config: {
              customProperty: 'value',
            },
          },
        ],
      };

      // Load the level
      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      // Verify that the custom generator was called with the correct arguments, and reachable by name
      expect(mockGenerator).toHaveBeenCalledWith(
        world,
        {
          position: { x: 1, y: 2, z: 3 },
          name: 'TestCustomEntity',
          customProperty: 'value',
        },
        expect.anything(),
      );
      expect(level.getChildEntityByName('TestCustomEntity')).toBeInstanceOf(TestEntity);
    });

    it('should handle missing generators gracefully', async () => {
      // Create a level JSON with an unknown entity type
      const levelJson: LevelJson = {
        entities: [
          {
            class: 'UnknownEntity',
            position: { x: 1, y: 2, z: 3 },
            name: 'TestUnknownEntity',
            config: {
              customProperty: 'value',
            },
          },
        ],
      };

      // Mock console.warn to prevent output during test
      const originalWarn = console.warn;
      console.warn = jest.fn();

      // Load the level
      const level = await levelLoader.loadLevel(levelJson, 'TestLevel');

      // Verify that no entity was created and a warning was logged
      expect(() => level.getChildEntityByName('TestUnknownEntity')).toThrow(
        'No child entity named "TestUnknownEntity"',
      );
      expect(console.warn).toHaveBeenCalledWith('No generator registered for class alias "UnknownEntity"');

      // Restore console.warn
      console.warn = originalWarn;
    });
  });

  describe('live serializers', () => {
    it("serializes a Primitive entity built directly (not via createEntity/loadLevel at all) from its live body's shape/bodyOptions/velocity", () => {
      const body = mock3DBody(
        { shape: 'SPHERE', radius: 2 },
        {
          bodyType: 'dynamic',
          mass: 7,
          friction: 0.4,
          restitution: 0.6,
          ccd: true,
          canSleep: false,
          ownCollisionGroups: [2],
          interactWithCollisionGroups: [3],
        },
      );
      body.linearVelocity = { x: 1, y: 2, z: 3 };
      body.angularVelocity = { x: 0.1, y: 0.2, z: 0.3 };
      // Exactly what Gg3dWorld.addPrimitiveRigidBody itself constructs - not going through the
      // level loader at all.
      const entity = new Entity3d({ objectBody: body });
      entity.position = { x: 10, y: 20, z: 30 };
      entity.rotation = { x: 0, y: 0, z: 0, w: 1 };
      entity.name = 'DirectPrimitive';

      expect(levelLoader.serializeEntity(entity)).toEqual({
        class: 'Primitive',
        shape: 'SPHERE',
        name: 'DirectPrimitive',
        position: { x: 10, y: 20, z: 30 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        config: {
          radius: 2,
          body: body.bodyOptions,
          linearVelocity: { x: 1, y: 2, z: 3 },
          angularVelocity: { x: 0.1, y: 0.2, z: 0.3 },
        },
      });
    });

    it('serializes a COMPOUND Primitive, children and their offsets included', () => {
      const body = mock3DBody({
        shape: 'COMPOUND',
        children: [
          { position: { x: 1, y: 0, z: 0 }, shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } } },
          { rotation: { x: 0, y: 0, z: 1, w: 0 }, shape: { shape: 'SPHERE', radius: 0.5 } },
        ],
      });
      const entity = new Entity3d({ objectBody: body });
      entity.name = 'CompoundPrimitive';

      const json = levelLoader.serializeEntity(entity)!;
      expect(json.class).toBe('Primitive');
      expect(json.shape).toBe('COMPOUND');
      expect(json.config.children).toEqual([
        { position: { x: 1, y: 0, z: 0 }, shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } },
        { rotation: { x: 0, y: 0, z: 1, w: 0 }, shape: 'SPHERE', radius: 0.5 },
      ]);
    });

    it('serializes a MESH given as typed arrays as Point3s and index triples', () => {
      const body = mock3DBody({
        shape: 'MESH',
        vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0.5]),
        faces: new Uint32Array([0, 1, 2, 2, 1, 3]),
      });
      const entity = new Entity3d({ objectBody: body });
      entity.name = 'TypedMeshPrimitive';

      const json = levelLoader.serializeEntity(entity)!;
      expect(json.shape).toBe('MESH');
      expect(json.config.vertices).toEqual([
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        { x: 1, y: 1, z: 0.5 },
      ]);
      expect(json.config.faces).toEqual([
        [0, 1, 2],
        [2, 1, 3],
      ]);
      // and survives the trip through JSON as such
      expect(JSON.parse(JSON.stringify(json)).config.faces).toEqual(json.config.faces);
    });

    it('recovers material from object3D when it implements IMaterialReadable3dComponent', () => {
      const body = mock3DBody({ shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } });
      const object3D = { ...mock3DObject(), materialOptions: { color: 8947848, shading: 'phong' } };
      const entity = new Entity3d({ objectBody: body, object3D: object3D as any });
      entity.name = 'MaterialPrimitive';

      const json = levelLoader.serializeEntity(entity)!;
      expect(json.config.material).toEqual({ color: 8947848, shading: 'phong' });
    });

    it('omits material for a display object with no IMaterialReadable3dComponent capability', () => {
      const body = mock3DBody({ shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } });
      const entity = new Entity3d({ objectBody: body, object3D: mock3DObject() });
      entity.name = 'NoMaterialPrimitive';

      const json = levelLoader.serializeEntity(entity)!;
      expect(json.config.material).toBeUndefined();
    });

    it("reflects the body's current live state, not its spawn-time config, once it has moved/changed", async () => {
      const body = mock3DBody({ shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } });
      (world.addPrimitiveRigidBody as jest.Mock).mockImplementation(() => new Entity3d({ objectBody: body }));

      const level = await levelLoader.loadLevel(
        {
          entities: [
            {
              class: 'Primitive',
              shape: 'BOX',
              name: 'Moved',
              position: { x: 0, y: 0, z: 0 },
              config: { dimensions: { x: 1, y: 1, z: 1 }, body: { bodyType: 'dynamic', mass: 1 } },
            },
          ],
        },
        'LiveDriftLevel',
      );
      const entity = level.getChildEntityByName<Entity3d>('Moved');

      // Simulate physics having moved the body and changed its velocity since spawn - the live
      // serializer must reflect this, not the config it was originally spawned from.
      entity.position = { x: 99, y: 0, z: 0 };
      body.linearVelocity = { x: 5, y: 0, z: 0 };

      const json = levelLoader.serializeEntity(entity)!;
      expect(json.position).toEqual({ x: 99, y: 0, z: 0 });
      expect(json.config.linearVelocity).toEqual({ x: 5, y: 0, z: 0 });
    });

    it('serializes a Trigger entity from its live body, regardless of how it was built', () => {
      const trigger = new Trigger3dEntity(mock3DBody({ shape: 'BOX', dimensions: { x: 4, y: 5, z: 6 } }) as any);
      trigger.position = { x: 1, y: 2, z: 3 };
      trigger.rotation = { x: 0, y: 0, z: 0, w: 1 };
      trigger.name = 'DirectTrigger';

      expect(levelLoader.serializeEntity(trigger)).toEqual({
        class: 'Trigger',
        name: 'DirectTrigger',
        position: { x: 1, y: 2, z: 3 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        config: { dimensions: { x: 4, y: 5, z: 6 } },
      });
    });

    it('serializes the pose of a trigger the factory placed, with no pose set on the entity', () => {
      const body = mock3DBody({ shape: 'SPHERE', radius: 2 });
      body.position = { x: 5, y: 6, z: 7 };
      const trigger = new Trigger3dEntity(body as any);
      expect(levelLoader.serializeEntity(trigger)).toMatchObject({
        class: 'Trigger',
        position: { x: 5, y: 6, z: 7 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      });
    });

    it('round-trips a COMPOUND trigger through serializeEntity and createEntity', async () => {
      (world.physicsWorld!.factory.createTrigger as jest.Mock).mockImplementation((shape: any) => mock3DBody(shape));
      const yaw90 = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
      const json: EntityJson = {
        class: 'Trigger',
        shape: 'COMPOUND',
        name: 'LZone',
        position: { x: 1, y: 2, z: 3 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        config: {
          children: [
            { position: { x: 0, y: -2.5, z: 0 }, shape: 'BOX', dimensions: { x: 10, y: 5, z: 5 } },
            {
              position: { x: -2.5, y: 2.5, z: 0 },
              rotation: yaw90,
              shape: 'COMPOUND',
              children: [{ shape: 'SPHERE', radius: 1 }],
            },
          ],
        },
      };
      const trigger = (await levelLoader.createEntity(json)) as Trigger3dEntity;
      const serialized = levelLoader.serializeEntity(trigger)!;
      expect(serialized).toEqual(json);

      const rebuilt = (await levelLoader.createEntity(serialized)) as Trigger3dEntity;
      expect(rebuilt.objectBody.debugBodySettings.shape).toEqual(trigger.objectBody.debugBodySettings.shape);
    });

    it('does not mistake a richer Entity3d subclass for a plain Primitive', () => {
      class CustomEntity3d extends Entity3d {}
      const entity = new CustomEntity3d({ objectBody: mock3DBody() });
      entity.name = 'CustomSubclass';

      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      expect(levelLoader.serializeEntity(entity)).toBeUndefined();
      warnSpy.mockRestore();
    });

    it('serializes a Player built via createEntity with class "Player" (self-serialized, with a runtime state block)', async () => {
      const character = await levelLoader.createEntity({
        class: 'Player',
        name: 'DirectPlayer',
        position: { x: 3, y: 4, z: 5 },
        config: { radius: 0.4, centersDistance: 1.0 },
      });

      expect(character).toBeInstanceOf(CharacterController3dEntity);
      const json = levelLoader.serializeEntity(character!)!;
      expect(json).toEqual({
        class: 'Player',
        name: 'DirectPlayer',
        position: { x: 3, y: 4, z: 5 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        config: expect.objectContaining({
          radius: 0.4,
          centersDistance: 1.0,
          state: {
            isCrouching: false,
            isRunning: false,
            moveDirection: { x: 0, y: 0, z: 0 },
            fallVelocity: { x: 0, y: 0, z: 0 },
            airHorizontalVelocity: { x: 0, y: 0, z: 0 },
          },
        }),
      });
    });

    it("round-trips a Player's non-default options and runtime state through serializeEntity/createEntity", async () => {
      const character = (await levelLoader.createEntity({
        class: 'Player',
        name: 'StatefulPlayer',
        config: { radius: 0.5, centersDistance: 1.2, walkSpeed: 7 },
      })) as CharacterController3dEntity;
      character.isRunning = true;
      character.moveDirection = { x: 0, y: 1, z: 0 };
      character.fallVelocity = { x: 0, y: 0, z: 2 };
      character.airHorizontalVelocity = { x: 1.5, y: 0, z: 0 };

      const json = levelLoader.serializeEntity(character)!;
      expect(json.config.walkSpeed).toBe(7);
      expect(json.config).not.toHaveProperty('jumpSpeed'); // default values are omitted
      json.name = 'StatefulPlayerCopy';
      const copy = (await levelLoader.createEntity(json)) as CharacterController3dEntity;

      expect(copy.options.radius).toBe(0.5);
      expect(copy.options.centersDistance).toBe(1.2);
      expect(copy.options.walkSpeed).toBe(7);
      expect(copy.isRunning).toBe(true);
      expect(copy.moveDirection).toEqual({ x: 0, y: 1, z: 0 });
      expect(copy.fallVelocity).toEqual({ x: 0, y: 0, z: 2 });
      expect(copy.airHorizontalVelocity).toEqual({ x: 1.5, y: 0, z: 0 });
    });

    it('serializes an app class that builds a plain Entity3d, Trigger3dEntity or Light3dEntity as that class, not a built-in one', async () => {
      levelLoader.registerClass(
        'Rock',
        () =>
          new Entity3d({
            objectBody: mock3DBody({ shape: 'CONVEX_HULL', vertices: [{ x: 0, y: 0, z: 0 }] }),
          }),
      );
      levelLoader.registerClass(
        'KillZone',
        () => new Trigger3dEntity(mock3DBody({ shape: 'SPHERE', radius: 3 }) as any),
      );
      levelLoader.registerClass(
        'Torch',
        () =>
          new Light3dEntity({
            ...mock3DObject(),
            lightOptions: { type: 'POINT', color: 0xffaa00, intensity: 2 },
          } as any),
      );

      const rock = await levelLoader.createEntity({ class: 'Rock', name: 'RockOne', config: { model: 'rock.glb' } });
      const zone = await levelLoader.createEntity({ class: 'KillZone', name: 'ZoneOne', config: { damage: 5 } });
      const torch = await levelLoader.createEntity({ class: 'Torch', name: 'TorchOne', config: { flicker: true } });

      expect(levelLoader.serializeEntity(rock!)).toMatchObject({ class: 'Rock', config: { model: 'rock.glb' } });
      expect(levelLoader.serializeEntity(zone!)).toMatchObject({ class: 'KillZone', config: { damage: 5 } });
      expect(levelLoader.serializeEntity(torch!)).toMatchObject({ class: 'Torch', config: { flicker: true } });
    });

    it('falls through to the spawn-record echo for an entity the live serializers do not recognize', async () => {
      levelLoader.registerClass('Custom', () => new TestEntity());

      const level = await levelLoader.loadLevel(
        { entities: [{ class: 'Custom', name: 'CustomOne', config: { foo: 'bar' } }] },
        'FallbackLevel',
      );
      const entity = level.getChildEntityByName<TestEntity>('CustomOne');

      expect(levelLoader.serializeEntity(entity as any)).toEqual({
        class: 'Custom',
        name: 'CustomOne',
        config: { foo: 'bar' },
      });
    });
  });
});
