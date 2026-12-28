import {
  BodyOptions,
  GgCarEntity,
  GgCarProperties,
  IRaycastVehicleComponent,
  RaycastVehicle3dEntity,
  RVEntityProperties,
  RVEntityTractionBias,
  Shape3DDescriptor,
  WheelContact,
} from '../../src';
import { mock3DObject } from './object.mock';
import { mock3DBody } from './body.mock';

export const mockRaycastVehicleEntity: () => RaycastVehicle3dEntity = () =>
  new RaycastVehicle3dEntity(mockCarProperties(), mock3DObject(), mockRaycastVehicle());
export const mockGgCarEntity: () => GgCarEntity = () =>
  new GgCarEntity(mockCarProperties(), mock3DObject(), mockRaycastVehicle());

/**
 * A `mockRaycastVehicle()` is `IRaycastVehicleComponent extends IRigidBody3dComponent`, so it's
 * built on `mock3DBody()` (same optional `shape`/`bodyOptions` params, defaulting to a chassis-sized
 * box) plus the handful of vehicle-only methods - this is what lets `GgCarEntity.serializeSettings`
 * (and any other code reading a vehicle's live `debugBodySettings.shape`/`bodyOptions`) be exercised
 * against this mock the same way `mock3DBody` already supports for a plain rigid body.
 */
export const mockRaycastVehicle = (
  shape: Shape3DDescriptor = { shape: 'BOX', dimensions: { x: 1.8, y: 4, z: 0.6 } },
  bodyOptions?: BodyOptions,
): IRaycastVehicleComponent => {
  return {
    ...mock3DBody(shape, bodyOptions),
    wheelSpeed: 0,
    addWheel: () => {},
    setSteering: () => {},
    applyEngineForce: () => {},
    applyBrake: () => {},
    isWheelTouchesGround: () => true,
    // every wheel is on the ground (`isWheelTouchesGround`), standing still on flat ground
    getWheelContact: (): WheelContact => ({
      point: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 0, z: 1 },
      axle: { x: 1, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      sideSlipSpeed: 0,
      suspensionForce: 0,
      skid: 1,
    }),
    setWheelFrictionSlip: () => {},
    getWheelFrictionSlip: () => 1,
    setWheelGroundOffset: jest.fn(),
    getWheelGroundOffset: () => 0,
    getWheelTransform: () => ({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
    resetSuspension: () => {},
    clone: () => mockRaycastVehicle(shape, bodyOptions),
  } as unknown as IRaycastVehicleComponent;
};

export const mockCarProperties: () => GgCarProperties & RVEntityProperties = () => ({
  mpsToRpmFactor: 104,
  wheelBase: {
    shared: {
      tyreWidth: 1,
      tyreRadius: 1,
      frictionSlip: 0, // friction with road
      rollInfluence: 0,
      maxTravel: 0,
      display: { displayObject: mock3DObject() },
    },
    front: {
      halfAxleWidth: 1,
      axleHeight: 0,
      axlePosition: 1,
    },
    rear: {
      halfAxleWidth: 1,
      axleHeight: 0,
      axlePosition: -1,
    },
  },
  tractionBias: RVEntityTractionBias.FWD,
  engine: {
    minRpm: 700,
    maxRpm: 7240,
    maxRpmIncreasePerSecond: 8000,
    maxRpmDecreasePerSecond: 8000,
    torques: [
      { rpm: 1000, torque: 270 },
      { rpm: 1200, torque: 290 },
      { rpm: 1400, torque: 320 },
      { rpm: 1600, torque: 340 },
      { rpm: 1800, torque: 357 },
      { rpm: 2000, torque: 365 },
      { rpm: 2200, torque: 370 },
      { rpm: 2400, torque: 377 },
      { rpm: 2600, torque: 382 },
      { rpm: 2800, torque: 385 },
      { rpm: 3000, torque: 390 },
      { rpm: 3200, torque: 392 },
      { rpm: 3400, torque: 395 },
      { rpm: 3600, torque: 398 },
      { rpm: 3800, torque: 405 },
      { rpm: 4000, torque: 410 },
      { rpm: 4200, torque: 420 },
      { rpm: 4400, torque: 440 },
      { rpm: 4600, torque: 460 },
      { rpm: 4800, torque: 470 },
      { rpm: 5000, torque: 480 },
      { rpm: 5200, torque: 485 },
      { rpm: 5400, torque: 490 },
      { rpm: 5600, torque: 490 },
      { rpm: 5800, torque: 487 },
      { rpm: 6000, torque: 485 },
      { rpm: 6200, torque: 470 },
      { rpm: 6400, torque: 460 },
      { rpm: 6600, torque: 450 },
      { rpm: 6800, torque: 440 },
      { rpm: 7000, torque: 430 },
      { rpm: 7200, torque: 420 },
      { rpm: 7400, torque: 410 },
      { rpm: 7600, torque: 400 },
      { rpm: 7800, torque: 390 },
      { rpm: 8000, torque: 380 },
      { rpm: 8200, torque: 370 },
      { rpm: 8400, torque: 360 },
      { rpm: 8600, torque: 350 },
      { rpm: 8800, torque: 340 },
      { rpm: 9000, torque: 330 },
      { rpm: 9200, torque: 320 },
      { rpm: 9400, torque: 300 },
      { rpm: 9600, torque: 280 },
      { rpm: 9800, torque: 260 },
      { rpm: 10000, torque: 240 },
      { rpm: 10200, torque: 220 },
      { rpm: 10400, torque: 200 },
      { rpm: 10600, torque: 180 },
      { rpm: 10800, torque: 160 },
      { rpm: 11000, torque: 140 },
    ],
  },
  transmission: {
    isAuto: true,
    drivelineEfficiency: 0.85,
    finalDriveRatio: 3.21,
    reverseGearRatio: -2.33,
    gearRatios: [2.92, 1.87, 1.42, 1.09, 0.81],
    upShifts: [7140, 7140, 7140, 7140, 2829625512],
    autoHold: true,
  },
  suspension: {
    stiffness: 20,
    damping: 2.3,
    compression: 4.4,
    restLength: 0.53,
  },
  brake: {
    frontAxleForce: 350,
    rearAxleForce: 300,
    handbrakeForce: 1500,
  },
  maxSteerAngle: 0.35,
});
