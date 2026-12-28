import { Pnt3, Point3, Point4, Qtrn } from '../../../base';
import { IRigidBody3dComponent } from './i-rigid-body-3d.component';
import { PhysicsTypeDocRepo3D } from '../../gg-3d-world';

/**
 * Suspension of one raycast-vehicle wheel, given to `IRaycastVehicleComponent.addWheel`. The
 * fields map onto the raycast-vehicle model both 3D adapters share (Bullet's `btRaycastVehicle`,
 * which Rapier's vehicle controller follows), so the same values give a similar, but not identical,
 * ride on each.
 */
export type SuspensionOptions = {
  /**
   * Spring stiffness. As in Bullet, the spring force is `stiffness × compression length × chassis
   * mass`, so the value is per kilogram of chassis and keeps its feel when the mass changes.
   */
  stiffness: number;
  /** Damping while the suspension extends (Bullet's `wheelsDampingRelaxation`). */
  damping: number;
  /** Damping while the suspension compresses (Bullet's `wheelsDampingCompression`). */
  compression: number;
  /**
   * Length of the unloaded suspension, in meters: how far below its connection point
   * (`WheelOptions.position`) the wheel's center rests with no load on it. The wheel's ray reaches
   * `restLength + tyreRadius` below the connection point.
   */
  restLength: number;
};

/**
 * One wheel of a raycast vehicle, given to `IRaycastVehicleComponent.addWheel`. In the chassis'
 * local space (the car faces `+Y`, `+Z` is up), the wheel's ray points along `-Z` and its axle
 * along `+X`.
 */
export type WheelOptions = {
  /**
   * Which side the wheel is on. The physics adapters don't read it; `RaycastVehicle3dEntity` uses
   * it to name the wheel's entity and to mirror its mesh (see `WheelDisplayOptions
   * .wheelObjectDirection`), and its `wheelBase` layout marks the wheels on the chassis' `+X` side
   * as left.
   */
  isLeft: boolean;
  /**
   * Whether the wheel is on the front axle: `RaycastVehicle3dEntity` steers the front wheels and
   * drives and brakes each axle on its own (`GgCarEntity` splits its drive force between them by
   * `tractionBias`).
   */
  isFront: boolean;
  /**
   * Width of the tyre, in meters. A raycast wheel has no width, so the physics adapters ignore it;
   * `RaycastVehicle3dEntity` sizes the wheel's mesh with it (`autoScaleMesh`).
   */
  tyreWidth: number;
  /**
   * Radius of the tyre, in meters: the wheel rolls on a circle of this radius, and its ray reaches
   * `SuspensionOptions.restLength + tyreRadius` below the connection point.
   */
  tyreRadius: number;
  /**
   * Connection point of the wheel's suspension, in the chassis' local coordinates (meters). The
   * wheel's center hangs below it along the chassis' `-Z`, by the current suspension length.
   */
  position: Point3;
  /**
   * Tyre friction coefficient with the road (μ): the most sideways force a wheel holds is about
   * `frictionSlip` × the load on that wheel, so on flat ground the car corners at up to about
   * `frictionSlip` g before sliding. Street tyres are around 1.0-1.2; values far above that make
   * the car stick to the road like a train on rails.
   */
  frictionSlip: number;
  /**
   * Bullet's roll influence: the share (0..1) of the wheel's sideways force applied at the contact
   * point rather than at the chassis' centre of mass, so lower values make the car lean and roll
   * over less in a turn. Physics engines without this knob (Rapier) ignore it.
   */
  rollInfluence: number;
  /**
   * Multiplier on the tyre's sideways grip (default 1): below 1 the car slides out of turns
   * earlier, above 1 it holds the line harder. Physics engines without this knob (Ammo, whose side
   * grip follows `frictionSlip` alone) ignore it.
   */
  sideFrictionStiffness?: number;
  /**
   * How far the wheel can move up from its rest position, in meters (from `restLength` toward
   * the connection point `position`). A value above `SuspensionOptions.restLength` lets the wheel
   * center rise above its connection point, into the car body.
   */
  maxTravel: number;
  /**
   * The most force one wheel's suspension can push the chassis with, in Newtons. Beyond it the
   * spring stops getting stiffer, the suspension compresses to its travel limit, and the chassis
   * box hits the road. Defaults to {@link defaultMaxSuspensionForce} of the chassis mass.
   */
  maxSuspensionForce?: number;
};

/**
 * How a raycast vehicle's wheel touches the ground after the last `simulate()` step: what tyre
 * marks, squeal, smoke, surface-dependent grip and arcade assists read. See
 * `IRaycastVehicleComponent.getWheelContact`.
 *
 * @example
 * // skid marks: a wheel leaves a mark while it slides sideways faster than 1.5 m/s
 * const contact = car.raycastVehicle.vehicleComponent.getWheelContact(i);
 * if (contact && Math.abs(contact.sideSlipSpeed) > 1.5) {
 *   marks.addPoint(contact.point, contact.normal);
 * }
 */
export type WheelContact = {
  /** Where the wheel's suspension ray hits the ground, in world coordinates. */
  point: Point3;
  /** The ground's unit normal at `point`, in world coordinates. */
  normal: Point3;
  /**
   * The wheel's axle as a unit vector in world coordinates, with the steering the last step used,
   * laid into the ground plane (perpendicular to `normal`): the direction the tyre's sideways grip
   * pushes along. It points to the car's right (`+X` of the chassis when the wheel is straight).
   */
  axle: Point3;
  /**
   * Velocity of the chassis at `point`, in m/s, from the chassis' linear and angular velocity (the
   * ground is taken as still). Its length is how fast the tyre's contact patch moves over the road,
   * for example the speed a locked wheel drags along at.
   */
  velocity: Point3;
  /**
   * `velocity` along `axle`, in m/s: how fast the wheel slides sideways over the ground, positive
   * toward the car's right - the sideways motion the engines' tyre friction pushes against. A
   * raycast vehicle's wheels always roll with the ground, so this is mostly the slide that
   * cornering beyond the grip, drifting or a side hit produce. The chassis bouncing on its springs
   * moves along `normal` and pitching moves the contact forward or back, so neither counts. Body
   * roll does: rolling at `ω` rad/s moves a contact `h` m below the centre of mass sideways at
   * `ω × h` m/s (about 0.15 m/s for a hard turn-in, 0.3 rad/s at 0.5 m), well under a sliding tyre.
   */
  sideSlipSpeed: number;
  /**
   * The force the wheel's suspension pushes the chassis up with, in Newtons: the wheel's share of
   * the car's weight plus whatever the bumps, braking and cornering add. The sum over all wheels
   * is about `mass × g` for a car standing still on flat ground (`bodyOptions.mass` is the mass),
   * and drops toward 0 as the car goes light over a crest. Never above the wheel's
   * `WheelOptions.maxSuspensionForce`: it is the force applied, after that limit.
   */
  suspensionForce: number;
  /**
   * The share of the grip the wheel needed that its friction gave in the last step: `1` while the
   * tyre holds, below `1` while it is over the grip and slides (Bullet's `m_skidInfo`). `null` on a
   * physics engine that does not report it (Rapier); use `sideSlipSpeed` there. The value comes
   * from the engine's own tyre model, so the same car slides at different values on different
   * engines.
   */
  skid: number | null;
};

/**
 * Default `WheelOptions.maxSuspensionForce` for a chassis of `chassisMass` kg: twice the full car
 * weight per wheel (2 × mass × 9.82 N), so it never limits a car on its wheels - braking,
 * cornering, dips and landings stay far below it - and only clamps a pathological spike. Physics
 * engines' own default of 6000 N per wheel holds a 1.5 t car only up to ~1.6 g.
 */
export const defaultMaxSuspensionForce = (chassisMass: number): number => 2 * chassisMass * 9.82;

/**
 * Builds a `WheelContact` from what a physics engine reports for one wheel. Every adapter's
 * `IRaycastVehicleComponent.getWheelContact` goes through it, so the fields derived here mean the
 * same on every engine. Every vector is in world coordinates and every input must describe the
 * chassis at one moment (an engine that casts the wheel rays before moving the chassis has to move
 * `point` along with the chassis first).
 *
 * - `axle`: chassis `+X` turned by `steering` (radians) about the chassis' up axis, rotated by
 *   `chassisRotation`, and projected onto the plane perpendicular to `normal` (the direction the
 *   engines' own tyre models apply the side grip along). When that axle is along `normal`, the
 *   wheel's forward axis × `normal` instead, so `axle` is always perpendicular to `normal`.
 * - `velocity`: `linearVelocity + angularVelocity × (point - centerOfMass)`.
 * - `suspensionForce`: clamped to `[0, maxSuspensionForce]`, as the engines do before applying it.
 */
export const buildWheelContact = (wheel: {
  point: Point3;
  normal: Point3;
  steering: number;
  chassisRotation: Point4;
  linearVelocity: Point3;
  angularVelocity: Point3;
  centerOfMass: Point3;
  suspensionForce: number;
  maxSuspensionForce: number;
  skid: number | null;
}): WheelContact => {
  const steerRotation = Qtrn.combineRotations(wheel.chassisRotation, Qtrn.rotAround(Qtrn.O, Pnt3.Z, wheel.steering));
  const steeredAxle = Pnt3.rot(Pnt3.X, steerRotation);
  const inGroundPlane = Pnt3.sub(steeredAxle, Pnt3.scalarMult(wheel.normal, Pnt3.dot(steeredAxle, wheel.normal)));
  // an axle along the normal (a car on its side, the wheel's ray hitting a wall) has no
  // ground-plane direction: the wheel's forward axis is then in the ground plane, and forward ×
  // normal is a ground-plane axle pointing right, as forward × up does for a car on its wheels
  const axle =
    Pnt3.len(inGroundPlane) > 1e-6
      ? Pnt3.norm(inGroundPlane)
      : Pnt3.norm(Pnt3.cross(Pnt3.rot(Pnt3.Y, steerRotation), wheel.normal));
  const velocity = Pnt3.add(
    wheel.linearVelocity,
    Pnt3.cross(wheel.angularVelocity, Pnt3.sub(wheel.point, wheel.centerOfMass)),
  );
  return {
    point: wheel.point,
    normal: wheel.normal,
    axle,
    velocity,
    sideSlipSpeed: Pnt3.dot(velocity, axle),
    suspensionForce: Math.min(Math.max(wheel.suspensionForce, 0), wheel.maxSuspensionForce),
    skid: wheel.skid,
  };
};

/**
 * A raycast vehicle: a chassis rigid body held up by wheels that are rays cast down from their
 * connection points, each with its own suspension, steering, drive force and brake - the physics
 * adapter's native vehicle controller (Bullet's `btRaycastVehicle` in `packages/ammo`, Rapier's
 * `DynamicRayCastVehicleController` in `packages/rapier3d`), created by
 * `IPhysicsBody3dComponentFactory.createRaycastVehicle` from a chassis body. The rigid-body members
 * (pose, velocities, forces, collision events) are the chassis'. Usually driven through
 * `RaycastVehicle3dEntity` or `GgCarEntity` rather than directly.
 *
 * The chassis faces its local `+Y` with `+Z` up. Each engine runs its own tyre model, so the same
 * settings drive differently on each backend.
 */
export interface IRaycastVehicleComponent<
  PTypeDoc extends PhysicsTypeDocRepo3D = PhysicsTypeDocRepo3D,
> extends IRigidBody3dComponent<PTypeDoc> {
  /**
   * Speed of the chassis in m/s, as the native vehicle controller reports it (which should be shown
   * on the speedometer): the length of its velocity, negative while it moves against its forward
   * `+Y`. It is not derived from the wheels' rotation.
   */
  get wheelSpeed(): number;

  /**
   * Adds a wheel. Wheels are numbered in the order they are added: that number is the
   * `wheelIndex` every other wheel method takes.
   */
  addWheel(options: WheelOptions, suspensionOptions: SuspensionOptions): void;

  /** Set steering value for wheel. The unit of steering is radian */
  setSteering(wheelIndex: number, steering: number): void;

  /**
   * Drive force of the wheel, in Newtons, pushing the chassis forward (negative: backward) at
   * the wheel's contact point. It stays applied until changed. The same value accelerates the car
   * equally at any frame rate.
   */
  applyEngineForce(wheelIndex: number, force: number): void;

  /**
   * Brake force of the wheel, in Newtons: the most force the wheel's braking can oppose its
   * rolling with (it holds a car still rather than pushing it backward). It stays applied until
   * changed, and it has no effect while the wheel's engine force isn't `0`. The same value
   * decelerates the car equally at any frame rate: physics engines take a brake as the impulse of
   * one internal step, so the adapter converts the force with the length of every step it runs.
   */
  applyBrake(wheelIndex: number, force: number): void;

  /**
   * Changes a wheel's `WheelOptions.frictionSlip` (tyre friction coefficient) on the live vehicle -
   * a handbrake that lets the rear tyres slide, a car crossing onto gravel or ice, a tyre
   * compound change. Takes effect from the next `simulate()` step on.
   */
  setWheelFrictionSlip(wheelIndex: number, frictionSlip: number): void;

  /** The wheel's current `WheelOptions.frictionSlip` (see `setWheelFrictionSlip`). */
  getWheelFrictionSlip(wheelIndex: number): number;

  /**
   * Moves the ground under a wheel by `meters` along the wheel's suspension axis (the chassis' up):
   * the wheel meets the ground as if it were that much higher, or lower for a negative value - road
   * bumps and surface noise, which can change every tick and differ per wheel. The suspension
   * length, compression, spring and damper forces, grip and skid follow, the wheel can gain or lose
   * contact through the offset (`isWheelTouchesGround`), `getWheelContact`'s point moves with it
   * (its normal doesn't), and `getWheelTransform` draws the wheel riding the bump. A wheel in the
   * air hangs as it would without an offset.
   *
   * Takes effect from the next `simulate()` step and stays until changed, through
   * `resetSuspension()`; `clone()` copies it. `0` by default, and `0` leaves the wheel exactly as a
   * wheel never given an offset. Both adapters move the wheel's ray along the suspension axis, so
   * the engine applies the wheel's forces where the ray meets the real ground, `meters` from the
   * point it reports: for offsets of centimeters this changes the chassis' pitch and roll torque
   * negligibly. Keep the offset within the wheel's reach (`restLength + tyreRadius`): a ground
   * raised above the wheel's connection point is out of range.
   */
  setWheelGroundOffset(wheelIndex: number, meters: number): void;

  /** The wheel's ground offset as last set by `setWheelGroundOffset`, in meters; `0` by default. */
  getWheelGroundOffset(wheelIndex: number): number;

  /**
   * Whether the wheel's ray hit the ground in the last `simulate()` step. Like `getWheelContact`,
   * `false` from `resetSuspension()` until the next step and while the vehicle is out of a world.
   */
  isWheelTouchesGround(wheelIndex: number): boolean;

  /**
   * Where and how the wheel touches the ground after the last `simulate()` step, or `null` while
   * it does not (it is in the air, or `wheelIndex` is not a wheel). See `WheelContact`.
   *
   * `null`, like `isWheelTouchesGround`, from `resetSuspension()` (which `resetMotion()` and
   * `RaycastVehicle3dEntity.resetTo` call) until the next step, and while the vehicle is out of a
   * world or after it is added until the next step: those contacts are of a pose the chassis has
   * left. Moving the chassis through `position`/`rotation` alone does not clear them.
   */
  getWheelContact(wheelIndex: number): WheelContact | null;

  /**
   * The wheel's pose in world coordinates: its center (below the connection point by the current
   * suspension length) and its rotation, which includes the steering and the wheel's spin about
   * its axle. What a wheel mesh is placed with (see `RaycastVehicle3dEntity`).
   */
  getWheelTransform(wheelIndex: number): {
    position: Point3;
    rotation: Point4;
  };

  /**
   * After a teleport: settles the suspension for the new pose as far as the engine allows, and
   * drops the wheels' contacts until the next step (see `getWheelContact`).
   */
  resetSuspension(): void;

  /**
   * A new vehicle on a clone of the chassis body, with the same wheels (each with its current
   * `frictionSlip` and ground offset) and collision groups, not added to any world.
   */
  clone(): IRaycastVehicleComponent;
}
