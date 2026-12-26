import { CollisionGroup, Pnt3, Point3 } from '../../base';
import { Entity3d } from './entity-3d';
import { Gg3dWorldTypeDocRepo } from '../gg-3d-world';
import { Frame3d } from '../models/frame-3d';

/**
 * Tuning for a `Grabbable3dEntity`'s hold behavior - how it's driven towards the carrier's hold
 * point while held, and when it gives up rather than fighting geometry it got squeezed into.
 */
export type Grabbable3dEntityOptions = {
  /**
   * How strongly (per second) the held object's velocity is driven towards the target hold
   * point - effectively a spring constant. Higher snaps to the hold point faster/stiffer, lower
   * feels heavier/springier. Default 12.
   */
  followStrength: number;
  /** Hard cap on the linear speed used to chase the hold point, in m/s. Default 20. */
  maxFollowSpeed: number;
  /**
   * Cap on how fast the held object's *commanded* velocity is allowed to change per second, in
   * m/s² - but **only while `updateHold()` detects the previous tick's commanded velocity wasn't
   * actually achieved** (see this class's own doc for why: pushed hard against a wall, the object's
   * actual velocity gets stopped/bounced back by the solver each tick, but with no cap the very next
   * tick immediately re-commands the *same* full-speed push straight back into the wall, over and
   * over - depending on the physics engine this either reads as visible jitter or, worse, eventually
   * breaks through entirely once repeated small residual penetrations add up enough that most
   * engines' CCD/TOI sweep can no longer find a valid time-of-impact from an already-overlapping
   * start).
   *
   * Applying this cap *unconditionally* (every tick, blocked or not) was tried first and reverted -
   * a real, reported regression, not a hypothetical: an unobstructed carry needs to swing its
   * commanded velocity by up to `2 × maxFollowSpeed` in a single tick on an ordinary fast turn (the
   * target point can reverse direction almost outright - see `maxHoldDistance`'s own doc on how far
   * it can jump), and an unconditional cap throttles that exactly as hard as it throttles a genuinely
   * blocked push, adding a sluggish, unintended "inertia" to every turn instead of just the
   * once-in-a-while wall-pinned case. Gating the cap on "was last tick's command actually achieved"
   * tells these two cases apart: a free turn's new command gets achieved essentially in full the very
   * next tick (nothing resists it), so the cap never engages; a wall-pinned push keeps failing to be
   * achieved tick after tick, so the cap stays engaged for as long as that persists. Default 60 -
   * only needs to be low enough to stop the creep once blocked is actually detected (confirmed safe
   * well below the ~700-800 m/s² point where a standalone wall-push repro at this class's own
   * default spring constants started tunnelling again), not to feel snappy on its own, since once
   * blocked is detected it's no longer trying to feel snappy - it's trying to stop.
   */
  maxAcceleration: number;
  /**
   * How strongly the held object's own angular velocity is damped back towards zero: the fraction
   * of it removed per 1/60 s (scaled by each tick's real length, so the damping is the same at any
   * frame rate) - `0` leaves it entirely alone (spins freely off whatever momentum it had when
   * grabbed), `1` zeroes it outright every tick (rigid, non-spinning while carried, closest to
   * Source's physcannon feel). Default 1.
   */
  angularDamping: number;
  /**
   * If the hold target ever ends up farther than this from the object's actual position (e.g. it
   * got squeezed into a wall/corner it can't be dragged through), it is force-`release()`d instead
   * of being fought back out with an ever-growing spring velocity. In meters. Default 8.
   *
   * Set this comfortably larger than twice whatever `holdDistance` the driving controller uses
   * (e.g. `ObjectGrabController.holdDistance`) - the hold point itself can jump by up to `2 ×
   * holdDistance` from an ordinary, deliberate fast look-around alone (the camera spinning in
   * place, not moving), even with nothing wrong or stuck: a target hold point directly in front of
   * the camera traces a sphere of that radius around the camera position as it turns, so a ~180°
   * flick moves the target by that full diameter in one or two ticks. `maxHoldDistance` set too
   * close to `2 × holdDistance` (e.g. equal to it) force-releases the object on an ordinary fast
   * turn, not just when it's genuinely stuck - reserve this threshold for the latter.
   */
  maxHoldDistance: number;
};

/**
 * How long (seconds) `updateHold()` must keep seeing the previous commanded velocity actually
 * achieved, tick after tick, before trusting the object is free again - see `_achievedStreakTime`'s
 * own doc. Time rather than a tick count, so it means the same at any frame rate (it was tuned as
 * 6 ticks at 60 FPS).
 * A single-tick check (this constant effectively `1`) was tried first and reverted: pinned against
 * a wall, a real physics body's per-tick contact response is noisy enough (a bounce, a settle, one
 * lucky mostly-unobstructed tick) to occasionally read as "achieved" for one tick in isolation even
 * while still genuinely pinned, which immediately re-armed a full-power push into the obstacle right
 * when the object was already close to it - confirmed via a live repro (the portal example's radio,
 * real compound collider, real gravity) to both jitter harder than an always-on cap (a repeating
 * full-power/damped-power alternation, worse than either extreme alone) and, on Rapier, still let it
 * squeeze through occasionally. Requiring several ticks in a row filters that single-tick noise out
 * without meaningfully affecting turn responsiveness (an unobstructed carry stays "achieved" for far
 * longer than a few ticks at a time, so the streak requirement is met almost immediately and stays
 * met).
 */
const UNBLOCK_STREAK_SECONDS = 0.1;

const DEFAULT_OPTIONS: Grabbable3dEntityOptions = {
  followStrength: 12,
  maxFollowSpeed: 20,
  maxAcceleration: 60,
  angularDamping: 1,
  maxHoldDistance: 8,
};

/**
 * A dynamic-body prop that can be picked up and carried, HL2/Portal-`+use`-key style - pair with
 * `ObjectGrabController` for the input side (raycasting to find one in reach, binding grab/throw/
 * drop to keys/mouse buttons), or drive it manually by calling `grab()`/`updateHold()`/`release()`/
 * `throw()` yourself.
 *
 * Carrying is implemented as a velocity spring, **not** a position teleport: `updateHold()` sets
 * `objectBody.linearVelocity` towards the target hold point every tick rather than overwriting
 * `position` directly, so the physics engine's own collision resolution still applies while
 * carried (the object gets stopped/deflected by geometry in the way, instead of tunnelling through
 * it and then exploding back out from deep penetration the instant it's released or bumps
 * something - the classic failure mode of teleport-style carrying). This does mean a carried
 * object can visibly lag behind the target hold point when pressed against an obstruction, and can
 * still be knocked around by other dynamic bodies while held (both deliberate - see
 * `ObjectGrabController`'s doc for why that's the desired feel, matching Source's own physgun
 * rather than a rigid attachment).
 *
 * There is deliberately no core-level "disable gravity for this body" primitive backing this
 * class (no physics adapter exposes one) - `updateHold()` instead compensates for gravity
 * algebraically, by subtracting one frame's worth of the world's gravity vector from the velocity
 * it sets. This only approximately cancels out: the physics engine's own `simulate()` call may run
 * several native substeps internally for one `updateHold()` call (this entity only gets to set
 * velocity once per frame, before `simulate()` runs), each re-integrating gravity on top of
 * whatever velocity was set, so a held object can sag very slightly between updates at high
 * substep counts - imperceptible in practice, and no worse an approximation than
 * `CharacterController3dEntity`'s own per-tick gravity integration.
 *
 * **`objectBody` should be created with `ccd: true`.** The hold spring can drive a body at up to
 * `maxFollowSpeed` (20 m/s by default) directly at whatever the camera is aimed through, including
 * thin static geometry - exactly the fast-moving-dynamic-body scenario `BodyOptions.ccd` exists
 * for (see its own doc), and without it a hard enough push can cross a wall's thickness within a
 * single physics step. A high `restitution` on `objectBody` is also worth avoiding for the same
 * underlying reason from the other direction: pinned against geometry it can't get through, the
 * spring re-asserts full into-the-obstacle velocity every tick regardless of what the solver did
 * the tick before, so a bouncy restitution fights that every contact tick and reads as a visible
 * jitter (how pronounced this looks is adapter-dependent - some engines' discrete collision
 * detection resolves the resulting shallow penetration into a visible bounce loop every tick,
 * where `ccd` alone doesn't help since the body was never moving fast enough per step to actually
 * tunnel) rather than the object settling flush against the surface.
 */
export class Grabbable3dEntity<TypeDoc extends Gg3dWorldTypeDocRepo = Gg3dWorldTypeDocRepo> extends Entity3d<TypeDoc> {
  static readonly entityTypeName: string = 'Grabbable3dEntity';
  /**
   * The hold tuning in use: the constructor's options over the defaults. Read by every
   * `updateHold()` call, so it can be changed while the object is carried.
   */
  public readonly grabOptions: Grabbable3dEntityOptions;

  private _isHeld: boolean = false;
  /**
   * Whether the object is being carried: `true` from `grab()` until `release()`/`throw()`, or until
   * `updateHold()` lets go of it beyond `maxHoldDistance` or the entity leaves its world.
   */
  public get isHeld(): boolean {
    return this._isHeld;
  }

  /** `objectBody.interactWithCollisionGroups` as it was just before `grab()`, restored by
   * `release()`/`throw()` - `null` while not held. */
  private _savedInteractWithCollisionGroups: ReadonlyArray<CollisionGroup> | null = null;

  /** The velocity `updateHold()` commanded last tick - compared against the object's actual
   * velocity at the top of the next `updateHold()` call to detect whether it's currently blocked
   * (see `grabOptions.maxAcceleration`'s own doc). `null` right after `grab()` so the very first
   * `updateHold()` call of a new hold is never mistaken for a blocked one. */
  private _lastCommandedVelocity: Point3 | null = null;

  /** How long (seconds) the previous ticks' commanded velocity has been achieved, tick after tick -
   * see `updateHold()`'s own doc for why this needs to be a *streak*, not a single-tick check: reset
   * to `0` the instant a tick isn't achieved, capped at (and reset back to, by `grab()`)
   * `UNBLOCK_STREAK_SECONDS` once achieved consistently again. `updateHold()` only trusts the object
   * is truly free once this reaches `UNBLOCK_STREAK_SECONDS`. */
  private _achievedStreakTime: number = UNBLOCK_STREAK_SECONDS;

  /**
   * @param options - The display object and the rigid body, as for `Entity3d`; the body should be
   * dynamic, with `ccd: true` (see the class description)
   * @param grabOptions - Overrides of the default hold tuning
   * @throws when `options.objectBody` is missing
   */
  constructor(
    options: {
      object3D?: TypeDoc['vTypeDoc']['displayObject'] | null;
      objectBody?: TypeDoc['pTypeDoc']['rigidBody'] | null;
    },
    grabOptions: Partial<Grabbable3dEntityOptions> = {},
  ) {
    super(options);
    if (!this.objectBody) {
      // this class's whole purpose (a velocity-driven hold spring) is meaningless without a
      // dynamic rigid body to drive - fail loudly here rather than silently no-op-ing every call
      // below for an entity that can never actually be carried.
      throw new Error('Grabbable3dEntity requires a physics body (objectBody) to be grabbable');
    }
    this.grabOptions = { ...DEFAULT_OPTIONS, ...grabOptions };
  }

  /** `IFrameSwitchable`: `Entity3d`'s, plus the hold spring's last commanded velocity, rotated. */
  public onFrameSwitch(delta: Frame3d): void {
    super.onFrameSwitch(delta);
    if (this._lastCommandedVelocity) {
      this._lastCommandedVelocity = delta.toGlobalDirection(this._lastCommandedVelocity);
    }
  }

  /**
   * Starts carrying this object: temporarily removes `ignoreCollisionGroups` from
   * `objectBody.interactWithCollisionGroups` (restored by `release()`/`throw()`), and zeroes the
   * object's current velocity so `updateHold()`'s spring starts clean instead of fighting whatever
   * motion it had the instant before being grabbed. A no-op if already held.
   *
   * `ignoreCollisionGroups` is a generic, low-level knob - whatever groups it names are simply
   * removed from this object's own mask for as long as it's held, for any reason an app might want
   * that. It is **not** how to stop this object from colliding with whoever is holding it: excluding
   * a specific holder this way only works if the object and the holder don't otherwise share a group
   * both need for ordinary world collision, which in practice they almost always do (both usually
   * need to keep colliding with the level's static geometry) - see
   * `ICharacterController3dComponent.ignoredBodies`'s doc for the actual mechanism that handles that
   * case (already wired up automatically by `ObjectGrabController` when constructed with a `holder`).
   * Passing every group the intended holder's own `ownCollisionGroups` happens to report (e.g. a
   * character controller left at its default `ownCollisionGroups: 'all'`, which reports *every*
   * registered group, not just "this character's own") filters all of them out of
   * `interactWithCollisionGroups`, leaving this object colliding with nothing at all - not just the
   * intended target - for as long as it's held.
   */
  grab(ignoreCollisionGroups: ReadonlyArray<CollisionGroup> = []): void {
    if (this._isHeld || !this.objectBody) {
      return;
    }
    this._isHeld = true;
    this._savedInteractWithCollisionGroups = this.objectBody.interactWithCollisionGroups;
    if (ignoreCollisionGroups.length > 0) {
      this.objectBody.interactWithCollisionGroups = this._savedInteractWithCollisionGroups.filter(
        group => !ignoreCollisionGroups.includes(group),
      );
    }
    this.objectBody.linearVelocity = Pnt3.O;
    this.objectBody.angularVelocity = Pnt3.O;
    this._lastCommandedVelocity = null;
    this._achievedStreakTime = UNBLOCK_STREAK_SECONDS;
  }

  /**
   * Stops carrying this object, restoring the collision groups `grab()` removed. Leaves whatever
   * velocity `updateHold()` last set on it (a gentle "let go in place") - use `throw()` instead to
   * impart a deliberate outward velocity on release. A no-op if not currently held.
   */
  release(): void {
    if (!this._isHeld) {
      return;
    }
    this._isHeld = false;
    if (this._savedInteractWithCollisionGroups && this.objectBody) {
      this.objectBody.interactWithCollisionGroups = this._savedInteractWithCollisionGroups;
    }
    this._savedInteractWithCollisionGroups = null;
  }

  /**
   * Stops carrying this object (same bookkeeping as `release()`) and immediately imparts
   * `velocity` to it - used for a forward "punt" instead of a gentle drop.
   */
  throw(velocity: Point3): void {
    this.release();
    if (this.objectBody) {
      this.objectBody.linearVelocity = velocity;
    }
  }

  /**
   * Drives the held object towards `targetPosition` this tick via a velocity spring (see this
   * class's own doc for why a velocity, not a position teleport) and damps its angular velocity
   * per `grabOptions.angularDamping`. Force-`release()`s instead if `targetPosition` is currently
   * farther than `grabOptions.maxHoldDistance` from the object - see that option's doc.
   *
   * **Never slows the object down below whatever speed it already has towards `targetPosition`** -
   * only ever raises its speed in that direction up to the spring's own value, never lowers it (the
   * spring's *perpendicular* component is still applied as normal, correcting sideways drift).
   * Mirrors `AmmoCharacterControllerComponent.pushDynamicBody`'s own "only ever adds, never removes"
   * rule: a body already moving *towards* the hold point faster than the spring would carry it - e.g.
   * bumped or shoved there by something else entirely (another dynamic body, not the holder - the
   * holder's own movement never contests a held object's position in the first place, see
   * `ObjectGrabController`'s `ignoredBodies` doc) - is left alone instead of having that speed
   * immediately overwritten with the spring's own, smaller one purely because the object happens to
   * already be close to `targetPosition`. It keeps that speed (redirected exactly at
   * `targetPosition`, not left along whatever direction it was originally pushed in) until it either
   * arrives or drifts past the target, at which point ordinary spring behavior resumes from the other
   * side.
   *
   * **From the first tick the previous tick's commanded velocity isn't achieved, until it has been
   * achieved for `UNBLOCK_STREAK_SECONDS` straight, this tick's commanded velocity is rate-limited to
   * `grabOptions.maxAcceleration`** - see that constant's and that option's own doc for why this is
   * conditional (an *unconditional* cap makes ordinary fast turns feel sluggish), why it's a streak
   * and not a single-tick check (a lone noisy "achieved" tick while still genuinely pinned against a
   * wall re-arms a full-power push right when the object is already close to it - worse than either
   * an always-on or a naive single-tick-gated cap), and why it exists at all (a real, reproduced
   * tunneling/jitter bug otherwise: a blocked object gets its full-speed into-the-obstacle command
   * re-issued outright every single tick regardless of what the solver did the tick before). Applied
   * last, after both the `maxFollowSpeed` clamp and the "never slows down" rule above.
   *
   * Must be called once per tick, **before** `IPhysicsWorld3dComponent.simulate()` runs that same
   * tick - i.e. from a driver with `tickOrder < TickOrder.PHYSICS_SIMULATION` (e.g.
   * `ObjectGrabController`, or your own equivalent) - for the velocity set here to actually be
   * integrated this frame. Deliberately **not** called from this entity's own `tick$`:
   * `Entity3d`'s inherited `tickOrder` (`OBJECTS_BINDING`) runs *after* physics simulation, to sync
   * the mesh from the just-simulated body - the opposite direction from what the hold spring
   * needs - so this class does not add a second, earlier `tick$` subscription of its own. A no-op
   * if not currently held, or if this entity hasn't been spawned into a world with a physics
   * world yet.
   */
  updateHold(targetPosition: Point3, dt: number): void {
    if (!this._isHeld || !this.objectBody) {
      return;
    }
    const toTarget = Pnt3.sub(targetPosition, this.objectBody.position);
    if (Pnt3.len(toTarget) > this.grabOptions.maxHoldDistance) {
      this.release();
      return;
    }
    const currentVelocity = this.objectBody.linearVelocity;
    let desiredVelocity = Pnt3.scalarMult(toTarget, this.grabOptions.followStrength);
    let speed = Pnt3.len(desiredVelocity);
    if (speed > this.grabOptions.maxFollowSpeed) {
      desiredVelocity = Pnt3.scalarMult(desiredVelocity, this.grabOptions.maxFollowSpeed / speed);
      speed = this.grabOptions.maxFollowSpeed;
    }
    if (speed > 1e-6) {
      // See this method's own doc for why: don't let the spring undo a push/bump that's already
      // carrying the object towards the target faster than the spring itself would.
      const towardsTarget = Pnt3.scalarMult(desiredVelocity, 1 / speed);
      const currentSpeedTowardsTarget = Pnt3.dot(currentVelocity, towardsTarget);
      if (currentSpeedTowardsTarget > speed) {
        desiredVelocity = Pnt3.scalarMult(towardsTarget, currentSpeedTowardsTarget);
      }
    }
    // See `grabOptions.maxAcceleration`'s own doc for why this only engages when blocked: how much
    // of *last* tick's RAW (pre-cap - see below) commanded velocity actually showed up in the
    // object's *current* velocity (read above, before this tick's own command overwrites it) tells
    // apart "free to move, a fresh command will just work" (achieved ~= commanded, e.g. an ordinary
    // turn) from "something's resisting the push" (achieved << commanded, e.g. pinned against a
    // wall) - a single large desired-velocity jump alone can't tell these apart, since a fast turn
    // produces one too. See `UNBLOCK_STREAK_SECONDS`'s own doc for why this is a multi-tick streak, not a
    // single-tick check.
    let achievedThisTick = true;
    if (this._lastCommandedVelocity) {
      const lastCommandedSpeed = Pnt3.len(this._lastCommandedVelocity);
      if (lastCommandedSpeed > 1e-6) {
        const lastCommandedDir = Pnt3.scalarMult(this._lastCommandedVelocity, 1 / lastCommandedSpeed);
        const achievedSpeed = Pnt3.dot(currentVelocity, lastCommandedDir);
        achievedThisTick = achievedSpeed >= lastCommandedSpeed * 0.5;
      }
    }
    this._achievedStreakTime = achievedThisTick ? Math.min(UNBLOCK_STREAK_SECONDS, this._achievedStreakTime + dt) : 0;
    // the epsilon absorbs the rounding of summed tick lengths (six 1/60 s ticks sum to 0.0999...)
    const blocked = this._achievedStreakTime < UNBLOCK_STREAK_SECONDS - 1e-9;
    // Recorded *before* the cap below touches `desiredVelocity` - deliberately what the spring
    // actually wanted this tick, not what it settled for once capped. Comparing next tick's
    // achievement against the *capped* value instead (tried first, reverted) is self-fulfilling:
    // a capped command is designed to be small enough to succeed, so it reads as "achieved" every
    // single tick even while the object is still genuinely pinned, which prematurely rebuilds the
    // unblock streak and lets a full-power push back into the obstacle slip through - confirmed via
    // the same live repro as a real, reproduced bug (a slow, sustained bounce-off-the-wall cycle,
    // worse to look at than the original tick-to-tick jitter it replaced).
    this._lastCommandedVelocity = desiredVelocity;
    if (blocked) {
      const velocityDelta = Pnt3.sub(desiredVelocity, currentVelocity);
      const velocityDeltaLen = Pnt3.len(velocityDelta);
      const maxVelocityDelta = this.grabOptions.maxAcceleration * dt;
      if (velocityDeltaLen > maxVelocityDelta && velocityDeltaLen > 1e-6) {
        desiredVelocity = Pnt3.add(
          currentVelocity,
          Pnt3.scalarMult(velocityDelta, maxVelocityDelta / velocityDeltaLen),
        );
      }
    }
    const gravity = this.world?.physicsWorld?.gravity ?? Pnt3.O;
    // Counter this frame's worth of gravity integration up front - see class doc on why this is
    // only an approximation, not an exact cancellation.
    this.objectBody.linearVelocity = Pnt3.sub(desiredVelocity, Pnt3.scalarMult(gravity, dt));
    if (this.grabOptions.angularDamping > 0) {
      this.objectBody.angularVelocity = Pnt3.scalarMult(
        this.objectBody.angularVelocity,
        Math.pow(1 - Math.min(1, this.grabOptions.angularDamping), dt * 60),
      );
    }
  }

  /** Lets go of the object first if it is held (restoring its collision groups), then leaves the world. */
  onRemoved(): void {
    // Being torn down (e.g. level unload) while still held - release first, so nothing holding a
    // reference to this entity as its "heldObject" (e.g. `ObjectGrabController`) is left pointing
    // at a since-removed entity with stale collision-group bookkeeping.
    if (this._isHeld) {
      this.release();
    }
    super.onRemoved();
  }
}
