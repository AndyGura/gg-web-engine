import {
  AnimationFunction,
  lerpAngle,
  Camera3dAnimationArgs,
  IPositionable3d,
  Pnt3,
  Point3,
} from '@gg-web-engine/core';

const elasticAngle: (inertia: number, easing?: (x: number) => number) => (value: number, deltaMs: number) => number = (
  inertia: number,
  easing: (x: number) => number = x => x,
) => {
  let latestValue: number | null = null;
  return (value, deltaMs) => {
    if (latestValue !== null) {
      let newFactor = easing(deltaMs / inertia);
      if (newFactor < 1) {
        value = lerpAngle(latestValue, value, newFactor);
      }
    }
    latestValue = value;
    return value;
  };
};

/** A camera function of a car, looking ahead or (`lookBack`, the B key) back: see `CarCamera`. */
export type CarCamera = (
  car: IPositionable3d,
  type: 'lambo' | 'truck' | 'car',
  lookBack: boolean,
) => AnimationFunction<Camera3dAnimationArgs>;

/** Swaps front and back of a point in the car's frame (the car faces `+Y`): what looking back sees. */
const mirrored = (point: Point3, lookBack: boolean): Point3 => (lookBack ? { ...point, y: -point.y } : point);

const elasticCarCameraControlFunction: (
  car: IPositionable3d,
  vectorLength: number,
  vectorAngle: number,
  fov: number,
  lookBack: boolean,
) => AnimationFunction<Camera3dAnimationArgs> = (
  car: IPositionable3d,
  vectorLength: number,
  vectorAngle: number,
  fov: number,
  lookBack: boolean,
) => {
  const elasticZAngle = elasticAngle(250, x => Math.pow(x, 0.75));
  return (elapsed, delta) => {
    const objectPosition = car.position;
    const carVector = Pnt3.rot(Pnt3.Y, car.rotation);
    // FIXME jitters when turning during FPS drop, but elasticZAngle calculation is correct
    const zAngle = elasticZAngle(Math.atan2(carVector.y, carVector.x) - Math.PI / 2, delta);
    // behind the car and above it; looking back, the same distance in front of it
    const cameraVector = Pnt3.rotAround(
      mirrored(Pnt3.rotAround({ x: 0, y: -vectorLength, z: 0 }, Pnt3.X, -vectorAngle), lookBack),
      Pnt3.Z,
      zAngle,
    );
    let cameraTargetVector = { x: 0, y: 0, z: vectorLength * Math.sin(vectorAngle) };
    return {
      position: Pnt3.add(objectPosition, cameraVector),
      target: Pnt3.add(objectPosition, cameraTargetVector),
      up: Pnt3.norm(cameraTargetVector),
      fov,
    };
  };
};

const lockedCameraControlFunction: (
  car: IPositionable3d,
  cameraPosition: Point3,
  targetPosition: Point3,
  fov: number,
  lookBack: boolean,
) => AnimationFunction<Camera3dAnimationArgs> = (
  car: IPositionable3d,
  cameraPosition: Point3,
  targetPosition: Point3,
  fov: number,
  lookBack: boolean,
) => {
  return () => {
    const objectPosition = car.position;
    const rotation = car.rotation;
    const cameraVector = Pnt3.rot(mirrored(cameraPosition, lookBack), rotation);
    const cameraTargetVector = Pnt3.rot(mirrored(targetPosition, lookBack), rotation);
    return {
      position: Pnt3.add(objectPosition, cameraVector),
      target: Pnt3.add(objectPosition, cameraTargetVector),
      up: Pnt3.rot(Pnt3.Z, rotation),
      fov,
    };
  };
};

export const farCamera: CarCamera = (car, type, lookBack) => {
  if (type === 'lambo') {
    return elasticCarCameraControlFunction(car, 6.5, 0.3948, 65, lookBack);
  } else if (type === 'car') {
    return elasticCarCameraControlFunction(car, 9, 0.3948, 65, lookBack);
  } else {
    return elasticCarCameraControlFunction(car, 22, 0.4448, 65, lookBack);
  }
};

export const nearCamera: CarCamera = (car, type, lookBack) => {
  if (type === 'lambo') {
    return elasticCarCameraControlFunction(car, 4.09, 0.376, 80, lookBack);
  } else if (type === 'car') {
    return elasticCarCameraControlFunction(car, 6, 0.476, 80, lookBack);
  } else {
    return elasticCarCameraControlFunction(car, 9, 0.576, 80, lookBack);
  }
};

export const bumperCamera: CarCamera = (car, type, lookBack) => {
  if (type === 'lambo') {
    return lockedCameraControlFunction(car, { x: 0, y: 1, z: 0.7 }, { x: 0, y: 2, z: 0.7 }, 70, lookBack);
  } else if (type === 'car') {
    return lockedCameraControlFunction(car, { x: 0, y: 1, z: 1.2 }, { x: 0, y: 2, z: 1.2 }, 70, lookBack);
  } else {
    return lockedCameraControlFunction(car, { x: 0, y: 1.3, z: 2.5 }, { x: 0, y: 2, z: 2.5 }, 70, lookBack);
  }
};
