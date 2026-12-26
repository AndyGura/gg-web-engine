import {
  BitMask,
  CharacterController3dOptions,
  CollisionGroup,
  DebugBody3DSettings,
  Frame3d,
  ICharacterController3dComponent,
  IEntity,
  Pnt3,
  Point3,
  Point4,
  Qtrn,
  warnOnce,
} from '@gg-web-engine/core';
import {
  ActiveCollisionTypes,
  ActiveEvents,
  Collider,
  InteractionGroups,
  KinematicCharacterController,
  QueryFilterFlags,
  Quaternion,
  RigidBody,
  RigidBodyDesc,
  Vector3,
} from '@dimforge/rapier3d-compat';
import { Rapier3dWorldComponent } from './rapier-3d-world.component';
import { Rapier3dRigidBodyComponent } from './rapier-3d-rigid-body.component';
import { Rapier3dGgWorld, Rapier3dPhysicsTypeDocRepo } from '../types';

/**
 * A capsule-shaped kinematic character controller backed by Rapier's own `KinematicCharacterController`
 * (`world.createCharacterController`). `move()` is made fully synchronous (see
 * `ICharacterController3dComponent`'s doc for why this matters) by never relying on
 * `setNextKinematicTranslation` + a later `world.step()` to actually reposition the body - the plain
 * (non-"next") `RigidBody.setTranslation`/`setRotation` is used instead, immediately followed by
 * `World.propagateModifiedBodyPositionsToColliders` so the capsule's new position is visible to
 * Rapier's collider state (and thus to the *next* `move()` call, or to any raycast) without needing a
 * simulation step in between. `setNextKinematicTranslation`/`setNextKinematicRotation` are
 * additionally set to the same target so that dynamic bodies pushed by the character still get a
 * reasonable velocity estimate on whatever `world.step()` happens to run afterwards - this is a
 * nice-to-have, not load-bearing for the synchronous contract.
 *
 * Note: a collider only enters Rapier's broad-phase as part of a `World.step()` - a level's static
 * geometry (or this character itself) created and never stepped even once is invisible to `move()`'s
 * sweep test, exactly as it would be to `world.raycast()`. This is a pre-existing engine property, not
 * specific to this component; a normal per-frame game loop that calls `physicsWorld.simulate()`
 * every tick already satisfies it after the first tick.
 *
 * Note: this component's native body handle *is* registered in
 * `Rapier3dWorldComponent.handleIdEntityMap` (see `addToWorld`/`removeFromWorld` below), alongside
 * ordinary `Rapier3dRigidBodyComponent`/`Rapier3dTriggerComponent` handles - this is what lets a
 * `Trigger3dEntity`'s `onEntityEntered`/`onEntityLeft` fire for a player walking through it, not just
 * for ordinary rigid bodies/vehicle chassis (`Rapier3dWorldComponent.collectCollisionEvents` resolves
 * a sensor-overlap pair's components through this same map). `world.raycast()` deliberately still does
 * *not* resolve a hit against a character controller back to this component (filtered out in
 * `raycast()` itself) - widening that too would mean widening the public `raycast()` return-type
 * generic repo-wide for a case outside `IPhysicsWorldComponent.raycast`'s own documented contract
 * (`PTypeDoc['rigidBody'] | PTypeDoc['trigger']`), so it's left resolving to `hitBody: undefined`
 * there, same as before.
 */
export class Rapier3dCharacterControllerComponent implements ICharacterController3dComponent<Rapier3dPhysicsTypeDocRepo> {
  public entity: IEntity | null = null;
  public name: string = '';

  public readonly radius: number;
  public readonly centersDistance: number;

  private _up: Point3;

  public get up(): Point3 {
    return this._up;
  }

  public set up(value: Point3) {
    this._up = Pnt3.norm(value);
    this._nativeController?.setUp(new Vector3(this._up.x, this._up.y, this._up.z));
  }

  private _isGrounded: boolean = false;

  public get isGrounded(): boolean {
    return this._isGrounded;
  }

  private _groundNormal: Point3 | null = null;

  public get groundNormal(): Point3 | null {
    return this._groundNormal;
  }

  /** See `ICharacterController3dComponent.ignoredBodies`'s doc. Consulted fresh every `move()` call
   * via `computeColliderMovement`'s own `filterPredicate` - unlike `AmmoCharacterControllerComponent`
   * (which has to fake this by temporarily pulling ignored bodies out of the collision world),
   * Rapier's character controller supports excluding specific colliders from a single query
   * natively, so no such trick is needed here. */
  public readonly ignoredBodies: Set<Rapier3dRigidBodyComponent> = new Set();

  protected _nativeBody: RigidBody | null = null;
  protected _nativeCollider: Collider | null = null;
  protected _nativeController: KinematicCharacterController | null = null;

  /**
   * The character's kinematic position-based Rapier `RigidBody`; `null` while the controller is not
   * in a world (`addToWorld` creates it, `removeFromWorld` frees it).
   */
  public get nativeBody(): RigidBody | null {
    return this._nativeBody;
  }

  /** The character's capsule `Collider` (along `Z`) on `nativeBody`; `null` while not in a world. */
  public get nativeCollider(): Collider | null {
    return this._nativeCollider;
  }

  /**
   * The Rapier `KinematicCharacterController` that sweeps the capsule in `move()`; `null` while not
   * in a world. `move()` turns its snap-to-ground and autostep on or off on every call.
   */
  public get nativeController(): KinematicCharacterController | null {
    return this._nativeController;
  }

  public readonly debugBodySettings: DebugBody3DSettings;

  public get position(): Point3 {
    return Pnt3.clone(this._nativeBody ? this._nativeBody.translation() : this._bodyDescr.translation);
  }

  public set position(value: Point3) {
    if (this._nativeBody) {
      const v = new Vector3(value.x, value.y, value.z);
      this._nativeBody.setTranslation(v, true);
      this._nativeBody.setNextKinematicTranslation(v);
      this.syncColliderTransform();
    } else {
      this._bodyDescr.setTranslation(value.x, value.y, value.z);
    }
  }

  public get rotation(): Point4 {
    return Qtrn.clone(this._nativeBody ? this._nativeBody.rotation() : this._bodyDescr.rotation);
  }

  public set rotation(value: Point4) {
    if (this._nativeBody) {
      const q = new Quaternion(value.x, value.y, value.z, value.w);
      this._nativeBody.setRotation(q, true);
      this._nativeBody.setNextKinematicRotation(q);
      this.syncColliderTransform();
    } else {
      this._bodyDescr.setRotation(new Quaternion(value.x, value.y, value.z, value.w));
    }
  }

  protected collisionGroups: InteractionGroups = BitMask.full(32);

  public get interactWithCollisionGroups(): ReadonlyArray<CollisionGroup> {
    return BitMask.unpack(this.collisionGroups, 16);
  }

  public set interactWithCollisionGroups(value: ReadonlyArray<CollisionGroup> | 'all') {
    let mask = value === 'all' ? BitMask.full(16) : BitMask.pack(value, 16);
    mask = mask | (this.collisionGroups & (BitMask.full(16) << 16));
    if (mask === this.collisionGroups) {
      return;
    }
    this.collisionGroups = mask;
    this._nativeCollider?.setCollisionGroups(this.collisionGroups);
  }

  public get ownCollisionGroups(): ReadonlyArray<CollisionGroup> {
    return BitMask.unpack(this.collisionGroups >> 16, 16);
  }

  public set ownCollisionGroups(value: ReadonlyArray<CollisionGroup> | 'all') {
    let mask = value === 'all' ? BitMask.full(16) : BitMask.pack(value, 16);
    mask = (mask << 16) | (this.collisionGroups & BitMask.full(16));
    if (mask === this.collisionGroups) {
      return;
    }
    this.collisionGroups = mask;
    this._nativeCollider?.setCollisionGroups(this.collisionGroups);
  }

  constructor(
    protected readonly world: Rapier3dWorldComponent,
    protected readonly options: Required<CharacterController3dOptions>,
    protected _bodyDescr: RigidBodyDesc,
  ) {
    this.radius = options.radius;
    this.centersDistance = options.centersDistance;
    this._up = Pnt3.norm(options.up);
    this.debugBodySettings = new DebugBody3DSettings(
      { type: 'RIGID_DYNAMIC', sleeping: () => false },
      { shape: 'CAPSULE', radius: this.radius, centersDistance: this.centersDistance },
    );
    this.ownCollisionGroups = options.ownCollisionGroups;
    this.interactWithCollisionGroups = options.interactWithCollisionGroups;
  }

  /**
   * Makes any position/rotation change applied directly to `_nativeBody` (outside of `move()`, e.g.
   * via the `position`/`rotation` setters) immediately visible to Rapier's collider state, without
   * requiring a `world.step()` - see the class doc for why this matters. The pinned
   * `@dimforge/rapier3d-compat` build only exposes `propagateModifiedBodyPositionsToColliders()` for
   * this (no separate `QueryPipeline`/`updateSceneQueries` object to rebuild - the character
   * controller queries `World`'s live `broadPhase`/`narrowPhase` directly), so that's the only call
   * needed here.
   */
  private syncColliderTransform(): void {
    this.world.nativeWorld.propagateModifiedBodyPositionsToColliders();
  }

  /**
   * Builds `computeColliderMovement`'s `filterPredicate` from `ignoredBodies` - `undefined` when
   * empty (the common case) rather than an always-true closure, so an empty `ignoredBodies` set costs
   * nothing extra per query. Compares by `RigidBody.handle` (a plain numeric id), not object
   * identity - `Collider.parent()` isn't guaranteed to return the same wrapper instance across calls
   * for the pinned `@dimforge/rapier3d-compat` build, only the same underlying native body.
   */
  private ignoredBodiesFilterPredicate(): ((collider: Collider) => boolean) | undefined {
    if (this.ignoredBodies.size === 0) {
      return undefined;
    }
    const ignoredHandles = new Set<number>();
    for (const body of this.ignoredBodies) {
      if (body.nativeBody) {
        ignoredHandles.add(body.nativeBody.handle);
      }
    }
    if (ignoredHandles.size === 0) {
      return undefined;
    }
    return (collider: Collider) => {
      const parent = collider.parent();
      return !parent || !ignoredHandles.has(parent.handle);
    };
  }

  /**
   * Frame switch (`Gg3dWorld.switchFrame`): teleports the kinematic body by `delta` (its next
   * kinematic target to the same pose, as the setters do, so the step after it reads no motion),
   * rotates `up` and the last ground normal, and re-syncs the collider so a sweep right after the
   * switch starts from the moved capsule. Nothing is woken. Out of the world, the stored descriptor
   * moves instead.
   */
  onFrameSwitch(delta: Frame3d): void {
    this.up = delta.toGlobalDirection(this._up);
    if (this._groundNormal) {
      this._groundNormal = delta.toGlobalDirection(this._groundNormal);
    }
    const body = this._nativeBody;
    if (!body) {
      const t = delta.toGlobalPoint(this._bodyDescr.translation);
      const r = delta.toGlobalRotation(this._bodyDescr.rotation);
      this._bodyDescr.setTranslation(t.x, t.y, t.z);
      this._bodyDescr.setRotation(new Quaternion(r.x, r.y, r.z, r.w));
      return;
    }
    const t = delta.toGlobalPoint(body.translation());
    const r = delta.toGlobalRotation(body.rotation());
    const v = new Vector3(t.x, t.y, t.z);
    const q = new Quaternion(r.x, r.y, r.z, r.w);
    body.setTranslation(v, false);
    body.setNextKinematicTranslation(v);
    body.setRotation(q, false);
    body.setNextKinematicRotation(q);
    this.syncColliderTransform();
  }

  move(desiredTranslation: Point3, dt?: number): void {
    if (!this._nativeBody || !this._nativeCollider || !this._nativeController) {
      // not yet added to the world - nothing to sweep against (matches
      // `AmmoCharacterControllerComponent.move`'s no-op contract, see `ICharacterController3dComponent`)
      return;
    }
    // make sure collider positions reflect any obstacle moved (by anything) since the last
    // world.step()/propagate call, so the upcoming sweep test is accurate
    this.syncColliderTransform();

    // Rapier's own snap-to-ground, left enabled unconditionally, would otherwise undo a jump
    // takeoff the very next tick: `computeColliderMovement` treats a character within
    // `snapToGroundDistance` of the floor it just left as still grounded and pulls it right back
    // down onto it, and a jump's own per-tick rise (`jumpSpeed * dt`) starts out far smaller than
    // the default 0.3 snap distance - so every jump was silently cancelled before it ever left the
    // ground. This is the exact same failure mode `AmmoCharacterControllerComponent`'s own
    // hand-rolled mover hit and fixed (see that class's `move()` doc's `movingUp` guard); toggling
    // snap-to-ground off for ticks that are actively rising, back on otherwise, mirrors it here.
    //
    // Autostep needs the identical guard, for a related but distinct reason: it only misbehaves
    // while jumping *and* simultaneously blocked horizontally by something taller than
    // `maxStepHeight` (e.g. running at a barrier and jumping right as you reach it, rather than
    // jumping in open space) - confirmed empirically, a jump that looked perfect in the open turned
    // into a small up-then-snap-back-down "flick" the instant the same jump was attempted pressed
    // up against such an obstacle, the rise stopping right around `maxStepHeight` itself before
    // reverting to standing height. Autostep's own "raise up to maxStepHeight, retry the blocked
    // horizontal move, keep the raise only if that retry actually clears" evaluation runs as part of
    // the very same `computeColliderMovement` call handling the jump's vertical component - when the
    // retry still doesn't clear (barrier taller than the raise), whatever it does to "give back" the
    // failed step attempt isn't scoped to just the horizontal axis, so it cancels the deliberate
    // vertical rise sharing that same call too. There's no real reason to want auto-step-climbing
    // active while already deliberately jumping, so disable it under the same condition.
    const movingUp = Pnt3.dot(desiredTranslation, this._up) > 1e-9;
    if (movingUp) {
      this._nativeController.disableSnapToGround();
      this._nativeController.disableAutostep();
    } else {
      if (this.options.snapToGroundDistance > 0) {
        this._nativeController.enableSnapToGround(this.options.snapToGroundDistance);
      }
      if (this.options.maxStepHeight > 0) {
        this._nativeController.enableAutostep(this.options.maxStepHeight, this.options.minStepWidth, true);
      }
    }

    const desired = new Vector3(desiredTranslation.x, desiredTranslation.y, desiredTranslation.z);
    this._nativeController.computeColliderMovement(
      this._nativeCollider,
      desired,
      // `computeColliderMovement`'s own default (no `filterFlags`) treats a sensor collider as a
      // solid obstacle, exactly like any real one - confirmed empirically (a character walking
      // straight at a `Trigger`'s volume physically stopped dead at its boundary instead of walking
      // through it, well before Rapier's own `KINEMATIC_FIXED` intersection event ever had a chance
      // to fire - see `Rapier3dWorldComponent.handleIdEntityMap`'s doc for that separate, now also
      // fixed, half of this). `EXCLUDE_SENSORS` is required so a character can walk into/through a
      // trigger's volume at all, matching what "trigger" means everywhere else in this engine (a
      // sensor with no collision response, see `ITrigger3dComponent`) and what `AmmoCharacterControllerComponent`'s
      // own sweep-based mover already does (Ammo's `CF_NO_CONTACT_RESPONSE` ghost trigger was never a
      // solid obstacle to begin with).
      QueryFilterFlags.EXCLUDE_SENSORS,
      undefined,
      this.ignoredBodiesFilterPredicate(),
    );
    const computed = this._nativeController.computedMovement();
    const current = this._nativeBody.translation();
    const next = new Vector3(current.x + computed.x, current.y + computed.y, current.z + computed.z);

    this._nativeBody.setTranslation(next, true);
    this._nativeBody.setNextKinematicTranslation(next);
    this.syncColliderTransform();

    this._isGrounded = this._nativeController.computedGrounded();
    this._groundNormal = this.computeGroundNormal();

    this.pushDynamicBodies(desiredTranslation, dt);
  }

  /**
   * Shoves any dynamic body this tick's sweep bumped into - see `addToWorld`'s doc for why this is
   * hand-rolled rather than Rapier's own `setApplyImpulsesToDynamicBodies`. Mirrors
   * `AmmoCharacterControllerComponent.pushDynamicBody` exactly: models the contact as a simple
   * inelastic collision against a virtual body of mass `options.pushMass` moving at `characterSpeed`
   * (this tick's *horizontal* displacement - vertical/jump motion never pushes anything sideways -
   * converted to a real m/s via `dt`, not a raw per-tick distance), driving the hit body's velocity
   * along the push direction towards `characterSpeed * pushMass / (pushMass + bodyMass)` and only
   * ever adding forward velocity, never removing any (so a body already outrunning the character in
   * that direction is left alone). `computedCollision()` already has everything needed - populated
   * by the `computeColliderMovement` call above regardless of this method's own logic, so no extra
   * sweep/query is needed to reach it.
   */
  private pushDynamicBodies(desiredTranslation: Point3, dt: number | undefined): void {
    const pushMass = this.options.pushMass;
    if (pushMass <= 0 || !this._nativeController) {
      return;
    }
    const vertical = Pnt3.scalarMult(this._up, Pnt3.dot(desiredTranslation, this._up));
    const horizontal = Pnt3.sub(desiredTranslation, vertical);
    const horizLen = Pnt3.len(horizontal);
    if (horizLen <= 1e-9) {
      return;
    }
    // `dt` is required to recover a real m/s speed from `horizLen` (see
    // `ICharacterController3dComponent.move()`'s doc). Falling back to the raw per-tick
    // displacement as if it were already a speed would understate push force by roughly a factor of
    // `dt` - silently wrong, not just imprecise - so skip the push for this tick instead when `dt`
    // isn't available, same as `AmmoCharacterControllerComponent.pushDynamicBody`.
    if (!dt || dt <= 1e-9) {
      warnOnce(
        '[Rapier3dCharacterControllerComponent] move() was called without `dt` while `pushMass` > ' +
          '0 - skipping this dynamic-body push rather than approximating character speed from raw ' +
          'per-tick displacement (which would understate push force by roughly 1/dt). Pass the ' +
          'real tick delta (seconds) as the third argument to move() to enable pushing dynamic bodies.',
      );
      return;
    }
    const direction = Pnt3.scalarMult(horizontal, 1 / horizLen);
    const characterSpeed = horizLen / dt;

    const count = this._nativeController.numComputedCollisions();
    for (let i = 0; i < count; i++) {
      const collision = this._nativeController.computedCollision(i);
      const body = collision?.collider?.parent();
      if (!body || !body.isDynamic()) {
        continue;
      }
      const bodyMass = body.mass();
      if (bodyMass <= 0) {
        continue;
      }
      const pushSpeed = characterSpeed * (pushMass / (pushMass + bodyMass));
      const v = body.linvel();
      const currentAlong = v.x * direction.x + v.y * direction.y + v.z * direction.z;
      if (pushSpeed <= currentAlong) {
        continue;
      }
      const delta = pushSpeed - currentAlong;
      body.setLinvel(
        { x: v.x + direction.x * delta, y: v.y + direction.y * delta, z: v.z + direction.z * delta },
        true,
      );
    }
  }

  /**
   * Rapier's character controller doesn't expose a single "ground normal" directly - only a list of
   * per-obstacle collisions (`computedCollision`) from the last `computeColliderMovement` call, each
   * with its own contact normal. Best-effort approach: scan those collisions and return whichever
   * normal points *most* nearly along `up` (i.e. the most floor-like of the bunch, however steep it
   * actually is) - this deliberately does **not** discard a candidate merely for being steep (e.g.
   * balanced on the flank of a sphere/cylinder, far past `maxSlopeClimbAngleRad`): that judgment
   * belongs entirely to `CharacterController3dEntity.isWalkableGround` at the core level, which
   * needs the *real* contact normal to make it, not a value already pre-filtered down here. An
   * earlier version discarded any candidate with `dot(normal, up) <= 0.1` and fell back to the plain
   * `up` vector when nothing cleared that bar - which silently reported perfectly-flat ground for a
   * character resting against a normal steep enough to fail that same threshold, defeating
   * `isWalkableGround` entirely (confirmed empirically: a character run-and-jumped onto the flank of
   * a static sphere, landing on a contact whose true outward normal was ~70° off `up` - well past the
   * default ~50° `maxSlopeClimbAngleRad` - permanently reported `groundNormal: {0,0,1}` instead, so
   * the core entity kept treating it as resting on flat ground and it never slid off, visibly stuck
   * balanced on a sliver of the sphere even with every input released).
   *
   * `numComputedCollisions()` itself is frequently `0` on a call that is still genuinely grounded -
   * `computeColliderMovement` doesn't record an entry for a character caught by snap-to-ground alone
   * (no obstacle actually blocked the *desired* movement that call), which in practice is most idle
   * ticks: a character standing still (`desiredTranslation` exactly `{0,0,0}`, e.g. player released
   * every key) has nothing for the sweep to hit, so it settles into being grounded via snap alone,
   * over and over, tick after tick, without ever producing a fresh collision entry again. Guessing
   * flat `up` on every such tick is exactly the bug above, just via a different, far more common
   * path than "no collision was ever recorded" suggests - it's not a rare edge case, it's what happens
   * the very first idle tick after any landing (including this one, right after the collision that
   * *did* populate the true steep normal above). Fix: on a `0`-collision grounded call, reuse
   * whichever normal this same field already held **before** this call (the character's own contact
   * geometry hasn't changed just because this particular call didn't happen to re-sweep it) rather
   * than guessing - `move()` only overwrites `this._groundNormal` with this method's return value
   * *after* calling it, so reading the field here still sees the previous call's result. Only when
   * there is no prior normal to reuse either (the very first grounded call ever, landing exactly via
   * snap with nothing recorded yet) does this fall back to the plain `up` vector. Returns `null` if
   * not grounded at all - `_groundNormal` naturally clears itself the moment the character goes
   * airborne, so a later landing never reuses a stale value from a previous, unrelated surface.
   */
  private computeGroundNormal(): Point3 | null {
    if (!this._isGrounded || !this._nativeController) {
      return null;
    }
    const count = this._nativeController.numComputedCollisions();
    let best: Point3 | null = null;
    let bestDot = -Infinity;
    for (let i = 0; i < count; i++) {
      const collision = this._nativeController.computedCollision(i);
      if (!collision?.normal1) {
        continue;
      }
      const normal = Pnt3.clone(collision.normal1);
      const dot = Pnt3.dot(normal, this._up);
      if (dot > bestDot) {
        bestDot = dot;
        best = normal;
      }
    }
    return best ?? this._groundNormal ?? Pnt3.clone(this._up);
  }

  clone(): Rapier3dCharacterControllerComponent {
    // read the CURRENT position/rotation, not `_bodyDescr`'s construction-time values - once
    // `_nativeBody` exists, the `position`/`rotation` setters write straight to it and never touch
    // `_bodyDescr` again (see those setters above), so `_bodyDescr` alone would be stale for any
    // controller that has moved since being added to the world.
    const pos = this.position;
    const rot = this.rotation;
    const bd = RigidBodyDesc.kinematicPositionBased();
    bd.setTranslation(pos.x, pos.y, pos.z);
    bd.setRotation(new Quaternion(rot.x, rot.y, rot.z, rot.w));
    const comp = new Rapier3dCharacterControllerComponent(this.world, this.options, bd);
    // `this.options.up` is only ever read once, in the constructor - the live `up` setter (used by
    // any caller that rotates the character after construction) never writes back to it, so it goes
    // stale the moment `up` changes; copy the CURRENT value here instead, the same way
    // `collisionGroups` already does below.
    comp.up = this.up;
    comp.collisionGroups = this.collisionGroups;
    return comp;
  }

  addToWorld(world: Rapier3dGgWorld): void {
    if (world.physicsWorld != this.world) {
      throw new Error(
        "Rapier3D bodies cannot be shared between different worlds: this one was created by another world's factory. " +
          'Create it with the factory of the world it is added to (`world.physicsWorld.factory`).',
      );
    }
    const nativeWorld = this.world.nativeWorld;
    this._nativeBody = nativeWorld.createRigidBody(this._bodyDescr);
    const colliderDescr = this.world.factory.createColliderDescr({
      shape: 'CAPSULE',
      radius: this.radius,
      centersDistance: this.centersDistance,
    })[0];
    // Both needed for `Rapier3dWorldComponent.collectCollisionEvents` to ever see a pair involving
    // this character controller (sensor overlap *or* real contact):
    // - `ActiveCollisionTypes` gates which pairs even reach narrow-phase at all, gated by the two
    //   bodies' *rigid-body* types - Rapier's own default (`ActiveCollisionTypes.DEFAULT`) is only
    //   `DYNAMIC_DYNAMIC | DYNAMIC_FIXED | DYNAMIC_KINEMATIC`; this `kinematicPositionBased` body
    //   paired against a `static` trigger is `KINEMATIC_FIXED`, which `DEFAULT` excludes entirely -
    //   confirmed empirically (a character parked motionless inside a trigger's volume for a full
    //   second of simulated time never fired `onEntityEntered` until this was set). `.ALL` covers
    //   every other rigid-body-type combination this character could ever meet too (another
    //   kinematic character, a `Trigger` that's itself kinematic, etc.), not just this one pairing.
    // - `ActiveEvents.COLLISION_EVENTS` is the separate, per-*collider*, "actually emit an event for
    //   an allowed pair" flag - a trigger's own sensor collider already sets it (see
    //   `Rapier3dFactory.createTrigger`) and one side being enough is normally sufficient (see
    //   `Rapier3dFactory.createRigidBody`'s doc), but this collider sets it too regardless, so a real
    //   (non-sensor) contact against another kinematic body - which would have neither side pre-set -
    //   still produces events consistently.
    colliderDescr.setActiveCollisionTypes(ActiveCollisionTypes.ALL);
    colliderDescr.setActiveEvents(ActiveEvents.COLLISION_EVENTS);
    this._nativeCollider = nativeWorld.createCollider(colliderDescr, this._nativeBody);
    this._nativeCollider.setCollisionGroups(this.collisionGroups);

    this._nativeController = nativeWorld.createCharacterController(this.options.offset);
    this._nativeController.setUp(new Vector3(this._up.x, this._up.y, this._up.z));
    this._nativeController.setMaxSlopeClimbAngle(this.options.maxSlopeClimbAngleRad);
    if (this.options.maxStepHeight > 0) {
      this._nativeController.enableAutostep(this.options.maxStepHeight, this.options.minStepWidth, true);
    }
    if (this.options.snapToGroundDistance > 0) {
      this._nativeController.enableSnapToGround(this.options.snapToGroundDistance);
    }
    this.world.handleIdEntityMap.set(this._nativeBody.handle, this);
    // Rapier's own `KinematicCharacterController` has a built-in equivalent of `pushMass`
    // (`setApplyImpulsesToDynamicBodies(true)` + `setCharacterMass(...)`) that looked like the
    // obvious way to implement pushing here - no hand-rolled logic needed, unlike
    // `AmmoCharacterControllerComponent` (whose ghost-based mover has no native equivalent at all).
    // It was tried first, but is deliberately **not** used: confirmed empirically, enabling it on
    // this kinematic-position-based character body doesn't just get the push physics wrong (mass
    // ordering inverted - a *heavier* box ended up moving further than a lighter one at otherwise
    // identical settings) but genuinely explodes - a pushed box's position jumped by 5+ meters in a
    // single 16ms tick and kept climbing indefinitely tick after tick, not settling. Root cause not
    // fully identified (plausibly `characterMass`'s override interacting badly with this body's own
    // `mass()`, which a kinematic body reports as `0`, somewhere in Rapier's impulse resolution -
    // not something this package's pinned `@dimforge/rapier3d-compat` build exposes enough to debug
    // further from JS). `pushDynamicBodies` below is a hand-rolled equivalent instead, mirroring
    // `AmmoCharacterControllerComponent.pushDynamicBody`'s own formula and contract exactly (down to
    // the same `pushMass <= 0` "disable pushing" convention) - built on `computedCollision()`, which
    // `computeColliderMovement` already populates every `move()` call regardless of this native
    // feature being enabled, so no extra query is needed to reach it.

    this.world.added$.next(this);
  }

  removeFromWorld(world: Rapier3dGgWorld, dispose?: boolean): void {
    if (world.physicsWorld != this.world) {
      throw new Error(
        "Rapier3D bodies cannot be shared between different worlds: this one was created by another world's factory. " +
          'Create it with the factory of the world it is added to (`world.physicsWorld.factory`).',
      );
    }
    if (this._nativeController) {
      this.world.nativeWorld.removeCharacterController(this._nativeController);
      this._nativeController = null;
    }
    if (this._nativeBody) {
      // `addToWorld` rebuilds the body from `_bodyDescr`: keep the pose it has now
      const t = this._nativeBody.translation();
      const r = this._nativeBody.rotation();
      this._bodyDescr.setTranslation(t.x, t.y, t.z);
      this._bodyDescr.setRotation(new Quaternion(r.x, r.y, r.z, r.w));
      this.world.handleIdEntityMap.delete(this._nativeBody.handle);
      if (this._nativeCollider) {
        this.world.nativeWorld.removeCollider(this._nativeCollider, false);
        this._nativeCollider = null;
      }
      this.world.nativeWorld.removeRigidBody(this._nativeBody);
      this._nativeBody = null;
    }
    this.world.removed$.next(this);
  }

  dispose(): void {
    if (this._nativeBody) {
      this.removeFromWorld({ physicsWorld: this.world } as any as Rapier3dGgWorld, true);
    }
  }
}
