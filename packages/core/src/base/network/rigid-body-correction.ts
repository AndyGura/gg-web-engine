import { IRigidBodyComponent } from '../components/physics/i-rigid-body.component';
import {
  CorrectionOutcome,
  CorrectionTuning,
  DEFAULT_CORRECTION_TUNING,
  NetworkApplyContext,
  NetworkFrame,
} from '../interfaces/i-network-syncable';
import { Point3 } from '../models/points';
import {
  avClone,
  avLerp,
  avQuantize,
  avToGlobal,
  avToLocal,
  NET_POSITION_STEP,
  NET_VELOCITY_STEP,
  rNormalize,
  rQuantize,
  vQuantize,
  extrapolationSeconds,
  gainFactor,
  integrateRotation,
  isCoasting,
  NetRot,
  NetVec,
  rotationError,
  rotationLerp,
  vAdd,
  vClone,
  vLen,
  vLerp,
  vScale,
  vSub,
  vZero,
} from './net-math';

/**
 * Networked snapshot of one rigid body: position, rotation, linear velocity, angular velocity
 * (scalar in 2D, world-space axis*rate vector in 3D) and the sleep flag. Short keys keep the JSON
 * small - it is sent many times per second per entity.
 */
export interface RigidBodyNetState<D = unknown, R = unknown> {
  /** Position. */
  p: D;
  /** Rotation: radians in 2D, a quaternion in 3D. */
  r: R;
  /** Linear velocity, m/s. */
  lv: D;
  /** Angular velocity: rad/s in 2D, a world-space axis * rate vector (rad/s) in 3D. */
  av: R | D;
  /** Whether the body is asleep. */
  s: boolean;
}

/**
 * Replica correction for rigid bodies, shared by every entity class whose networked state is (or
 * contains) a rigid body: one algorithm, applied per body kind.
 *
 * 1. The snapshot is extrapolated to "now" along its velocities, capped at `extrapolateMaxMs`. A
 *    dynamic replica of a moving target whose snapshot arrived longer ago than that
 *    (`ctx.sinceReceivedMs`), up to `coastMaxMs`, is left alone (`'coast'`): the stream stalled, and
 *    its own simulation is the better guess. A snapshot that is old only because the link is slow
 *    is corrected to as usual.
 * 2. Error below the deadzone: nothing is written (and an awake replica of a sleeping target is put
 *    to sleep).
 * 3. Error above `snapDistance`, or `ctx.snap`: the extrapolated state is written outright.
 * 4. Otherwise blend:
 *    - dynamic body: velocity is steered toward `targetVelocity + error * velocityGain` at
 *      `positionGain` per second (a velocity bias does not fight momentum the way a position lerp
 *      does), rotation slerped at `rotationGain`, angular velocity lerped. A sleeping target instead
 *      gets a gentle position/rotation lerp with zero velocity, so the replica comes to rest where
 *      the owner's body rests;
 *    - kinematic body (`kinematic_pos`/`kinematic_vel`): position/rotation lerp only, through the
 *      setters - kinematic bodies don't integrate a written velocity on every adapter;
 *    - static body: never corrected.
 *
 * The helper never reads a value back after writing it within one call (a position-based kinematic
 * write is deferred to the next physics step on some adapters), and gains are per-second, scaled by
 * `ctx.dt`.
 */
export class RigidBodyCorrection {
  /**
   * Owner side: snapshot `body` as plain JSON, quantised for the wire (positions to 1 mm,
   * velocities to 1 mm/s, quaternion components to 5 decimals - see `quantizeNetPosition`).
   * @param body - the owner's local body
   * @param frame - the world's frame (`Gg3dWorld.frame`): the snapshot is converted to global
   * coordinates through it. Omitted (2D, or an identity frame), the snapshot is in world coordinates.
   */
  static capture<D, R>(body: IRigidBodyComponent<D, R>, frame?: NetworkFrame<D, R> | null): RigidBodyNetState<D, R> {
    const state: RigidBodyNetState<D, R> = {
      p: body.position,
      r: body.rotation,
      lv: body.linearVelocity,
      av: body.angularVelocity,
      s: body.isSleeping,
    };
    const global = frame ? RigidBodyCorrection.toGlobal(state, frame) : state;
    return {
      p: vQuantize(global.p as unknown as NetVec, NET_POSITION_STEP) as unknown as D,
      r: rQuantize(global.r as unknown as NetRot) as unknown as R,
      lv: vQuantize(global.lv as unknown as NetVec, NET_VELOCITY_STEP) as unknown as D,
      av: avQuantize(global.av as unknown as number | Point3) as unknown as R | D,
      s: global.s,
    };
  }

  /**
   * `state` (local) converted to global coordinates through `frame`: position as a point, rotation
   * as an orientation, both velocities as directions. Every other field of `state` is kept as is, so
   * it works on a payload that extends `RigidBodyNetState`.
   */
  static toGlobal<D, R, S extends RigidBodyNetState<D, R>>(state: S, frame: NetworkFrame<D, R>): S {
    return {
      ...state,
      p: frame.toGlobalPoint(state.p),
      r: frame.toGlobalRotation(state.r),
      lv: frame.toGlobalDirection(state.lv),
      av: avToGlobal(state.av as unknown as number | Point3, frame) as unknown as R | D,
    };
  }

  /** `state` (global) converted to the local coordinates of `frame` - the inverse of {@link toGlobal}. */
  static toLocal<D, R, S extends RigidBodyNetState<D, R>>(state: S, frame: NetworkFrame<D, R>): S {
    return {
      ...state,
      p: frame.toLocalPoint(state.p),
      r: frame.toLocalRotation(state.r),
      lv: frame.toLocalDirection(state.lv),
      av: avToLocal(state.av as unknown as number | Point3, frame) as unknown as R | D,
    };
  }

  /**
   * Where a replica of `target` is steered to once the snapshot is `ageMs` old: its position
   * extrapolated along its linear velocity (not at all for a sleeping target), capped at
   * `extrapolateMaxMs`.
   */
  static targetPosition<D, R>(
    target: RigidBodyNetState<D, R>,
    ageMs: number,
    tuning: CorrectionTuning = DEFAULT_CORRECTION_TUNING,
  ): D {
    const ageS = target.s ? 0 : extrapolationSeconds(ageMs, tuning);
    return vAdd(target.p as unknown as NetVec, vScale(target.lv as unknown as NetVec, ageS)) as unknown as D;
  }

  /**
   * Replica side: reconcile `body` toward `target` - see the class doc for the algorithm.
   * @param body - the replica's local body
   * @param target - the owner's snapshot
   * @param ctx - age/silence/dt/snap/tuning of this application
   * @param tuning - overrides `ctx.tuning` when given (`undefined` for `ctx.tuning`)
   * @param frame - the world's frame, read now: `target` is global and gets converted to local
   * coordinates through it. Omitted (2D, or an identity frame), `target` is in world coordinates.
   */
  static correct<D, R>(
    body: IRigidBodyComponent<D, R>,
    target: RigidBodyNetState<D, R>,
    ctx: NetworkApplyContext,
    tuning: CorrectionTuning = ctx.tuning ?? DEFAULT_CORRECTION_TUNING,
    frame?: NetworkFrame<D, R> | null,
  ): CorrectionOutcome {
    if (frame) {
      target = RigidBodyCorrection.toLocal(target, frame);
    }
    // a quantised quaternion is a little off unit length
    target = { ...target, r: rNormalize(target.r as unknown as NetRot) as unknown as R };
    const bodyType = body.bodyOptions.bodyType;
    if (bodyType === 'static') {
      return 'none';
    }
    const isDynamic = bodyType === 'dynamic';
    if (!ctx.snap && isDynamic && !target.s && isCoasting(ctx.sinceReceivedMs, tuning)) {
      return 'coast';
    }
    const ageS = target.s ? 0 : extrapolationSeconds(ctx.ageMs, tuning);
    const tP = RigidBodyCorrection.targetPosition(target, ctx.ageMs, tuning) as unknown as NetVec;
    const tR = integrateRotation(target.r as unknown as NetRot, target.av as unknown as number | Point3, ageS);
    const lP = body.position as unknown as NetVec;
    const lR = body.rotation as unknown as NetRot;
    const error = vSub(tP, lP);
    const errLen = vLen(error);
    const rotErr = rotationError(lR, tR);

    if (ctx.snap || errLen > tuning.snapDistance) {
      body.position = tP as unknown as D;
      body.rotation = tR as unknown as R;
      if (isDynamic) {
        body.linearVelocity = vClone(target.lv as unknown as NetVec) as unknown as D;
        body.angularVelocity = avClone(target.av as unknown as number | Point3) as unknown as R | D;
        if (target.s) {
          body.sleep();
        } else {
          body.wakeUp();
        }
      }
      return 'snap';
    }

    if (errLen <= tuning.deadzone && rotErr <= tuning.rotationDeadzone) {
      if (isDynamic && target.s && !body.isSleeping) {
        body.linearVelocity = vZero(lP) as unknown as D;
        body.angularVelocity = (typeof lR === 'number' ? 0 : { x: 0, y: 0, z: 0 }) as unknown as R | D;
        body.sleep();
        return 'sleep';
      }
      return 'none';
    }

    const posK = gainFactor(tuning.positionGain, ctx.dt);
    const rotK = gainFactor(tuning.rotationGain, ctx.dt);

    if (!isDynamic) {
      // kinematic: a written velocity isn't integrated on every adapter, so lerp the transform
      if (errLen > tuning.deadzone) {
        body.position = vLerp(lP, tP, posK) as unknown as D;
      }
      if (rotErr > tuning.rotationDeadzone) {
        body.rotation = rotationLerp(lR, tR, rotK) as unknown as R;
      }
      return 'blend';
    }

    if (target.s) {
      // the owner's body rests: glide there without injecting velocity, then sleep in the deadzone
      if (errLen > tuning.deadzone) {
        body.position = vLerp(lP, tP, posK) as unknown as D;
      }
      if (rotErr > tuning.rotationDeadzone) {
        body.rotation = rotationLerp(lR, tR, rotK) as unknown as R;
      }
      body.linearVelocity = vZero(lP) as unknown as D;
      body.angularVelocity = (typeof lR === 'number' ? 0 : { x: 0, y: 0, z: 0 }) as unknown as R | D;
      return 'blend';
    }

    const desiredLv = vAdd(target.lv as unknown as NetVec, vScale(error, tuning.velocityGain));
    body.linearVelocity = vLerp(body.linearVelocity as unknown as NetVec, desiredLv, posK) as unknown as D;
    if (rotErr > tuning.rotationDeadzone) {
      body.rotation = rotationLerp(lR, tR, rotK) as unknown as R;
    }
    body.angularVelocity = avLerp(
      body.angularVelocity as unknown as number | Point3,
      target.av as unknown as number | Point3,
      posK,
    ) as unknown as R | D;
    if (body.isSleeping) {
      // not every adapter wakes a body on a velocity write (matter-js doesn't)
      body.wakeUp();
    }
    return 'blend';
  }
}

/** Function alias of {@link RigidBodyCorrection.capture}. */
export const captureRigidBody = RigidBodyCorrection.capture;

/** Function alias of {@link RigidBodyCorrection.correct}. */
export const correctRigidBody = RigidBodyCorrection.correct;
