import {
  BitMask,
  CollisionEvent,
  CollisionGroup,
  Frame3d,
  IPhysicsWorld3dComponent,
  Pnt3,
  Point3,
  Point4,
  Qtrn,
  RaycastOptions,
  RaycastResult,
  notInitializedError,
} from '@gg-web-engine/core';
import {
  Collider,
  EventQueue,
  init,
  QueryFilterFlags,
  RigidBody,
  RigidBodyType,
  Vector3,
  World,
} from '@dimforge/rapier3d-compat';
import { Rapier3dRigidBodyComponent } from './rapier-3d-rigid-body.component';
import { Rapier3dTriggerComponent } from './rapier-3d-trigger.component';
import { Rapier3dCharacterControllerComponent } from './rapier-3d-character-controller.component';
import { Rapier3dRaycastVehicleComponent } from './rapier-3d-raycast-vehicle.component';
import { Rapier3dFactory } from '../rapier-3d-factory';
import { Rapier3dLoader } from '../rapier-3d-loader';
import { Rapier3dPhysicsTypeDocRepo } from '../types';
import { Subject } from 'rxjs';

/**
 * Shortest-path rotation from `a` (t = 0) to `b` (t = 1): normalized lerp for nearly equal
 * rotations (a kinematic body turns only slightly per step), slerp otherwise.
 */
function interpolateRotation(a: Point4, b: Point4, t: number): Point4 {
  let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  if (dot < 0) {
    b = { x: -b.x, y: -b.y, z: -b.z, w: -b.w };
    dot = -dot;
  }
  if (dot > 0.9995) {
    const q = Qtrn.lerp(a, b, t);
    const len = Math.hypot(q.x, q.y, q.z, q.w);
    return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
  }
  return Qtrn.slerp(a, b, t);
}

// bodies that get pushed into `children`/`added$`/`removed$` - see Rapier3dWorldComponent's ctor.
type Rapier3dWorldChild = Rapier3dRigidBodyComponent | Rapier3dCharacterControllerComponent;

const RAPIER_ASYNC_INIT = 'Rapier loads its WASM module asynchronously, so `init()` has to be awaited, not just called';

/**
 * The 3D physics world backed by Rapier (`@dimforge/rapier3d-compat`): pass a new one as
 * `physicsWorld` of a `Gg3dWorld`; `world.init()` loads Rapier's WASM build. Behaves differently
 * from `AmmoWorldComponent` behind the same API: Rapier's own kinematic character controller,
 * shape-accurate CCD and native position- and velocity-based kinematic bodies - retune after
 * switching.
 *
 * @example
 * ```ts
 * import { Gg3dWorld, TypedGg3dWorld } from '@gg-web-engine/core';
 * import { ThreeGgWorld, ThreeSceneComponent } from '@gg-web-engine/three';
 * import { Rapier3dGgWorld, Rapier3dWorldComponent } from '@gg-web-engine/rapier3d';
 *
 * const world: TypedGg3dWorld<ThreeGgWorld, Rapier3dGgWorld> = new Gg3dWorld({
 *   visualScene: new ThreeSceneComponent(),
 *   physicsWorld: new Rapier3dWorldComponent(),
 * });
 * await world.init();
 * world.physicsWorld.gravity = { x: 0, y: 0, z: -9.82 }; // Z-up: gravity pulls along -Z
 * const native = world.physicsWorld.nativeWorld; // the RAPIER.World itself
 * ```
 */
export class Rapier3dWorldComponent implements IPhysicsWorld3dComponent<Rapier3dPhysicsTypeDocRepo> {
  public readonly backendName: string = 'rapier3d';

  private _factory: Rapier3dFactory | null = null;
  public get factory(): Rapier3dFactory {
    if (!this._factory) {
      throw notInitializedError(
        'Rapier3dWorldComponent',
        'physicsWorld',
        'creating bodies (physicsWorld.factory)',
        RAPIER_ASYNC_INIT,
      );
    }
    return this._factory;
  }

  private _loader: Rapier3dLoader | null = null;
  public get loader(): Rapier3dLoader {
    if (!this._loader) {
      throw notInitializedError(
        'Rapier3dWorldComponent',
        'physicsWorld',
        'loading bodies (physicsWorld.loader)',
        RAPIER_ASYNC_INIT,
      );
    }
    return this._loader;
  }

  public readonly added$: Subject<Rapier3dWorldChild> = new Subject();
  public readonly removed$: Subject<Rapier3dWorldChild> = new Subject();
  public readonly children: Rapier3dWorldChild[] = [];

  private _gravity: Point3 = { x: 0, y: 0, z: -9.82 };
  public get gravity(): Point3 {
    return this._gravity;
  }

  public set gravity(value: Point3) {
    this._gravity = value;
    if (this._nativeWorld) {
      this.nativeWorld.gravity.x = value.x;
      this.nativeWorld.gravity.y = value.y;
      this.nativeWorld.gravity.z = value.z;
    }
  }

  readonly mainCollisionGroup: CollisionGroup = 0;

  protected _nativeWorld: World | null = null;
  /** The underlying Rapier `World`. Throws until `init()` has resolved. */
  public get nativeWorld(): World {
    if (!this._nativeWorld) {
      throw notInitializedError(
        'Rapier3dWorldComponent',
        'physicsWorld',
        'accessing the native Rapier world (nativeWorld)',
        RAPIER_ASYNC_INIT,
      );
    }
    return this._nativeWorld;
  }

  private _eventQueue: EventQueue | null = null;
  /**
   * The world's one Rapier `EventQueue` (created with `autoDrain`), which every step writes
   * collision and sensor events to. `simulate()` drains it after each substep and routes the events
   * to the bodies and triggers; don't drain it elsewhere, or they miss those events. Throws until
   * `init()` has resolved.
   */
  public get eventQueue(): EventQueue {
    if (!this._eventQueue) {
      throw notInitializedError(
        'Rapier3dWorldComponent',
        'physicsWorld',
        'reading collision events (eventQueue)',
        RAPIER_ASYNC_INIT,
      );
    }
    return this._eventQueue;
  }

  /**
   * Keyed by rigid-body handle. Includes `Rapier3dCharacterControllerComponent`s alongside ordinary
   * `Rapier3dRigidBodyComponent`s (triggers included, since `Rapier3dTriggerComponent extends
   * Rapier3dRigidBodyComponent`) - a character controller's kinematic body still gets a real Rapier
   * rigid-body handle on `addToWorld` (see that class), so it registers here the same way, letting
   * `collectCollisionEvents` resolve sensor-overlap pairs against it (so a `Trigger` fires for a
   * player walking through it, not just for ordinary rigid bodies/vehicle chassis) and letting
   * `raycast()` resolve a hit against it too. `collectCollisionEvents` still narrows to
   * `Rapier3dRigidBodyComponent` before treating a pair as a real (non-sensor) contact, since a
   * character controller has no `notifyCollisionStart`/`notifyCollisionEnd` to call - its physical
   * response comes from its own sweep-based `move()`, not Rapier's contact solver.
   */
  public readonly handleIdEntityMap: Map<number, Rapier3dRigidBodyComponent | Rapier3dCharacterControllerComponent> =
    new Map();

  /**
   * Every `Rapier3dRaycastVehicleComponent` currently in this world - unlike an ordinary rigid body
   * or `Rapier3dCharacterControllerComponent`, a vehicle needs an explicit per-tick
   * `updateVehicle()` call (see that class's own doc for why: nothing steps Rapier's vehicle
   * controller automatically as part of `World.step()`). `simulate()` drives every registered
   * vehicle from this set immediately before stepping the world, so the forces it just wrote into
   * the chassis's velocity get integrated by that same step.
   */
  public readonly raycastVehicles: Set<Rapier3dRaycastVehicleComponent> = new Set();

  /**
   * Every `kinematic_pos` body in this world, whose per-tick target `simulate()` spreads over its
   * substeps - see `fixedTimeStep`'s doc. Maintained from `added$`/`removed$`.
   */
  private readonly kinematicPosBodies: Set<Rapier3dRigidBodyComponent> = new Set();

  /**
   * Hard ceiling on how many substeps `simulate()` runs for one call, however large `delta` is - a
   * single huge catch-up call (a backgrounded tab) then runs longer substeps instead of grinding
   * through an enormous number of them. `0`/`undefined` means no cap. Default `100`.
   */
  public maxSubSteps?: number = 100;

  /**
   * The longest a single native step may be, in seconds. Default `0.01` (10 ms).
   *
   * `simulate(delta)` splits every call into `n = ceil(delta / fixedTimeStep)` steps (clamped by
   * `maxSubSteps`) of exactly `delta / n` each, so the simulated time always equals `delta` and
   * nothing is carried over to the next call (see `AmmoWorldComponent.fixedTimeStep` in
   * `@gg-web-engine/ammo` for why a carried-over accumulator jitters against the camera). A single
   * step of the whole frame made the solver depend on the frame rate: a raycast vehicle cornering at
   * 20 m/s for 3 s kept 16.2 m/s at 30 FPS but 19.0 m/s at 144 FPS (suspension and tyre friction are
   * explicit per-step models, accurate only for short steps); with steps of at most 10 ms it keeps
   * the same speed at any frame rate.
   *
   * Everything driven once per call is spread over the steps: each raycast vehicle's
   * `updateVehicle` runs before every step (with its brake impulse for that step's length), and a
   * `kinematic_pos` body's target (`setNextKinematicTranslation`/`Rotation`, set by its `position`/
   * `rotation` setters during the tick) is reached in equal parts, one per step. Left to Rapier, a
   * kinematic body would reach its whole target in the first step - moving `n` times too fast - and
   * stand still for the rest, so whatever rides on it would get kicked forward and dragged back.
   */
  public fixedTimeStep?: number = 0.01;

  constructor() {
    this.added$.subscribe(c => {
      this.children.push(c);
      // the native body exists by now (added$ fires from addToWorld)
      if (
        c instanceof Rapier3dRigidBodyComponent &&
        c.nativeBody?.bodyType() === RigidBodyType.KinematicPositionBased
      ) {
        this.kinematicPosBodies.add(c);
      }
    });
    this.removed$.subscribe(c => {
      this.children.splice(this.children.indexOf(c), 1);
      if (c instanceof Rapier3dRigidBodyComponent) {
        this.kinematicPosBodies.delete(c);
      }
    });
  }

  async init(): Promise<void> {
    await init();
    this._eventQueue = new EventQueue(true);
    this._nativeWorld = new World(new Vector3(this._gravity.x, this._gravity.y, this._gravity.z));
    this._factory = new Rapier3dFactory(this);
    this._loader = new Rapier3dLoader(this);
  }

  /**
   * Bodies with a force/torque applied this tick (`IRigidBodyComponent.applyForce`/`applyTorque`),
   * reset after the last substep of `simulate()` - Rapier otherwise keeps an added force forever.
   */
  public readonly forcedBodies: Set<Rapier3dRigidBodyComponent> = new Set();

  simulate(delta: number): void {
    const world = this._nativeWorld;
    if (!world) {
      return;
    }
    const dt = delta / 1000;
    // see `fixedTimeStep`'s doc
    const maxStep = this.fixedTimeStep && this.fixedTimeStep > 0 ? this.fixedTimeStep : 1 / 60;
    let subSteps = Math.max(1, Math.ceil(dt / maxStep));
    if (this.maxSubSteps) {
      subSteps = Math.min(subSteps, this.maxSubSteps);
    }
    const subStep = dt / subSteps;
    // this tick's kinematic moves, to split into one part per step
    const kinematicMoves: { body: RigidBody; from: Point3; to: Point3; fromRot: Point4; toRot: Point4 }[] = [];
    if (subSteps > 1) {
      for (const component of this.kinematicPosBodies) {
        const body = component.nativeBody;
        if (!body) {
          continue;
        }
        const from = Pnt3.clone(body.translation());
        const to = Pnt3.clone(body.nextTranslation());
        const fromRot = Qtrn.clone(body.rotation());
        const toRot = Qtrn.clone(body.nextRotation());
        if (
          Pnt3.dist(from, to) > 0 ||
          fromRot.x !== toRot.x ||
          fromRot.y !== toRot.y ||
          fromRot.z !== toRot.z ||
          fromRot.w !== toRot.w
        ) {
          kinematicMoves.push({ body, from, to, fromRot, toRot });
        }
      }
    }
    // delivered only after the last step, so no subscriber runs (and changes the world) between steps
    const pendingEvents: (() => void)[] = [];
    world.timestep = subStep;
    for (let i = 0; i < subSteps; i++) {
      if (i < subSteps - 1) {
        const t = (i + 1) / subSteps;
        for (const move of kinematicMoves) {
          move.body.setNextKinematicTranslation(Pnt3.lerp(move.from, move.to, t));
          move.body.setNextKinematicRotation(interpolateRotation(move.fromRot, move.toRot, t));
        }
      } else {
        for (const move of kinematicMoves) {
          move.body.setNextKinematicTranslation(move.to);
          move.body.setNextKinematicRotation(move.toRot);
        }
      }
      // must run *before* `World.step()` - `updateVehicle` directly writes each vehicle's chassis
      // velocity from this step's suspension/engine/brake forces, which `step()` then integrates
      // like any other dynamic body's velocity (see `Rapier3dRaycastVehicleComponent`'s own doc).
      for (const vehicle of this.raycastVehicles) {
        vehicle.stepVehicleController(subStep);
      }
      world.step(this.eventQueue);
      // the queue auto-drains before every step, so each step's events are read right after it
      this.collectCollisionEvents(pendingEvents);
    }
    for (const body of this.forcedBodies) {
      body.resetAppliedForces();
    }
    this.forcedBodies.clear();
    for (const notify of pendingEvents) {
      notify();
    }
  }

  /**
   * Frame switch (`Gg3dWorld.switchFrame`), called after every body's own `onFrameSwitch`: brings
   * the broad phase up to the moved colliders, so a raycast, a character sweep or a vehicle's wheel
   * cast right after the switch finds them where they are.
   *
   * Rapier refreshes its broad phase (the BVH every query walks) only inside `World.step()`, and
   * skips a step of length 0 altogether: `propagateModifiedBodyPositionsToColliders` moves the
   * colliders but leaves their BVH leaves where they were, and a query at the new place finds
   * nothing. So the switch runs one {@link FRAME_SWITCH_STEP}-long step: every `kinematic_pos` body
   * targets its current pose for it (its pending target restored afterwards), and every body that
   * slept before it is put back to sleep after it - Rapier wakes any body whose pose was written,
   * whatever `wakeUp` said. Its collision events are delivered as usual; a switch moves everything
   * together, so there are none. Vehicles are not updated for it.
   *
   * It is a full step, only short: gravity, applied forces and the contact solver run for 1 µs too.
   * Gravity and forces move a body by a negligible amount in that time, but the solver's
   * penetration correction does not scale with the step's length and can still nudge resting
   * contacts apart by a fraction of their penetration: a sub-millimetre settle per switch. Rapier
   * has no narrower call that refreshes the broad phase alone.
   */
  onFrameSwitch(_delta: Frame3d): void {
    const world = this._nativeWorld;
    if (!world) {
      return;
    }
    const kinematic: { body: RigidBody; to: Point3; toRot: Point4 }[] = [];
    for (const component of this.kinematicPosBodies) {
      const body = component.nativeBody;
      if (body) {
        kinematic.push({ body, to: Pnt3.clone(body.nextTranslation()), toRot: Qtrn.clone(body.nextRotation()) });
        body.setNextKinematicTranslation(body.translation());
        body.setNextKinematicRotation(body.rotation());
      }
    }
    const sleeping: RigidBody[] = [];
    world.forEachRigidBody(body => {
      if (body.isSleeping()) {
        sleeping.push(body);
      }
    });
    const timestep = world.timestep;
    world.timestep = Rapier3dWorldComponent.FRAME_SWITCH_STEP;
    try {
      world.step(this.eventQueue);
    } finally {
      world.timestep = timestep;
    }
    const pendingEvents: (() => void)[] = [];
    this.collectCollisionEvents(pendingEvents);
    for (const body of sleeping) {
      body.sleep();
    }
    for (const move of kinematic) {
      move.body.setNextKinematicTranslation(move.to);
      move.body.setNextKinematicRotation(move.toRot);
    }
    for (const notify of pendingEvents) {
      notify();
    }
  }

  /** Length (seconds) of the step a frame switch runs to refresh the broad phase - see `onFrameSwitch`. */
  public static readonly FRAME_SWITCH_STEP = 1e-6;

  /**
   * Drains `eventQueue` and routes each entry to whichever component(s) care, as a notification
   * pushed to `out` - `simulate()` calls it after every step (the queue is created with
   * `autoDrain`, so Rapier clears it before the next step) and runs the notifications once all
   * steps are done. Contact geometry and velocities are read here, right after the step the contact
   * started in. This is the *only* place `drainCollisionEvents` is called for the whole world (see
   * `Rapier3dTriggerComponent.notifyOverlap`'s doc for why a second/independent drain elsewhere
   * would silently steal events from this one). A collider pair with sensor
   * semantics (either side `isSensor()`) is routed as a trigger overlap; an ordinary pair is routed
   * as a real rigid-body collision.
   *
   * `EventQueue.drainCollisionEvents` reports *collider* handles, not rigid-body handles -
   * `handleIdEntityMap` is keyed by rigid-body handle (see `addToWorld`), so each handle is resolved
   * via `World.getCollider(handle)` then `Collider.parent()` to reach the owning `RigidBody` before
   * the map lookup. A removed collider's stop arrives at the next step under its old handle, and
   * `getCollider` looks a handle up by its arena index alone, ignoring the generation: once a new
   * collider has taken the freed slot, the old handle resolves to *that* collider (of whichever
   * body created it - possibly the same body re-added). Such an event is skipped unless the
   * resolved collider's own `handle` equals the reported one; an unoccupied slot gives `null`.
   *
   * `handleIdEntityMap` also holds `Rapier3dCharacterControllerComponent`s (see its own doc), so
   * `comp1`/`comp2` below can each be a character controller as well as a rigid body/trigger - the
   * sensor branch handles that directly (`notifyOverlap` accepts either), while the real-contact
   * branch narrows to `Rapier3dRigidBodyComponent` first, since a character controller has no
   * collision-event API to call into.
   */
  protected collectCollisionEvents(out: (() => void)[]): void {
    const nativeWorld = this._nativeWorld;
    if (!nativeWorld) {
      return;
    }
    this.eventQueue.drainCollisionEvents((h1, h2, started) => {
      const collider1 = nativeWorld.getCollider(h1);
      const collider2 = nativeWorld.getCollider(h2);
      // a stale handle of a removed collider resolves to whichever collider took its slot since
      if (!collider1 || !collider2 || collider1.handle !== h1 || collider2.handle !== h2) {
        return;
      }
      const body1 = collider1.parent();
      const body2 = collider2.parent();
      if (!body1 || !body2) {
        return;
      }
      const comp1 = this.handleIdEntityMap.get(body1.handle);
      const comp2 = this.handleIdEntityMap.get(body2.handle);
      if (!comp1 || !comp2 || comp1 === comp2) {
        return;
      }

      const handle1 = body1.handle;
      const handle2 = body2.handle;
      // An earlier notification's subscriber - or the first side's own subscriber, for the second
      // side - may have removed either side (a pickup removing the body it caught) or removed and
      // re-added it under a new native body: the event is then about a body no longer in the
      // world, whose stop `removeFromWorld` has already accounted for, so each side's notification
      // re-checks right before it runs.
      const current = () => comp1.nativeBody?.handle === handle1 && comp2.nativeBody?.handle === handle2;

      if (collider1.isSensor() || collider2.isSensor()) {
        out.push(() => {
          if (comp1 instanceof Rapier3dTriggerComponent && current()) {
            comp1.notifyOverlap(comp2, started);
          }
          if (comp2 instanceof Rapier3dTriggerComponent && current()) {
            comp2.notifyOverlap(comp1, started);
          }
        });
        return;
      }

      // A character controller has no real-contact API (`notifyCollisionStart`/`notifyCollisionEnd`)
      // to call into - its own sweep-based `move()` already handles physical response, so a non-sensor
      // pair involving one is simply not reported as a collision event. (Sensor pairs above are
      // unaffected by this - `notifyOverlap` accepts either component type.)
      if (!(comp1 instanceof Rapier3dRigidBodyComponent) || !(comp2 instanceof Rapier3dRigidBodyComponent)) {
        return;
      }

      if (started) {
        // a start is never dropped, even without a manifold: the bodies count their touching
        // collider pairs (see `Rapier3dRigidBodyComponent.collidingWith`), and the stop of this
        // pair will come either way
        const geometry =
          this.computeContactGeometry(collider1, collider2) ?? this.fallbackContactGeometry(body1, body2);
        const v1 = Pnt3.clone(body1.linvel());
        const v2 = Pnt3.clone(body2.linvel());
        out.push(() => {
          if (!current()) {
            return;
          }
          // both sides count the pair before either emits - see `trackCollisionStart`
          const first1 = comp1.trackCollisionStart(comp2);
          const first2 = comp2.trackCollisionStart(comp1);
          if (first1 && current()) {
            comp1.emitCollisionStart({
              otherBody: comp2,
              position: geometry.position,
              normal: geometry.normal,
              relativeVelocity: Pnt3.sub(v2, v1),
              impulse: geometry.impulse,
            });
          }
          if (first2 && current()) {
            comp2.emitCollisionStart({
              otherBody: comp1,
              position: geometry.position,
              normal: Pnt3.scalarMult(geometry.normal, -1),
              relativeVelocity: Pnt3.sub(v1, v2),
              impulse: geometry.impulse,
            });
          }
        });
      } else {
        out.push(() => {
          if (!current()) {
            return;
          }
          const last1 = comp1.trackCollisionEnd(comp2);
          const last2 = comp2.trackCollisionEnd(comp1);
          if (last1 && current()) {
            comp1.emitCollisionEnd(comp2);
          }
          if (last2 && current()) {
            comp2.emitCollisionEnd(comp1);
          }
        });
      }
    });
  }

  /**
   * Reads world-space contact position/normal/impulse for a just-started contact between two
   * non-sensor colliders via `World.contactPair`'s `TempContactManifold`. Returns `null` only if the
   * pair has no manifold at all (shouldn't normally happen for a pair `drainCollisionEvents` just
   * reported as newly touching, but guarded defensively). `World.contactPair`'s callback can in
   * principle be invoked once per manifold between the pair - for the compound/multi-collider shapes
   * this can matter for, each sub-collider pair already gets its own separate `drainCollisionEvents`
   * entry (and thus its own `computeContactGeometry` call) since collision events are per-*collider*,
   * not per-body, so in practice a single call here only ever sees one manifold; only the first
   * encountered is used regardless. `impulse` sums `contactImpulse(i)` across every contact point of
   * that manifold (an already-solved *impulse*, not a force estimate - the pinned
   * `@dimforge/rapier3d-compat` build's constraint solver runs within the same `World.step()` call
   * that produced this `started` event, so the manifold's impulses are already up to date by the time
   * this runs). `normal` is returned oriented "away from `collider1` towards `collider2`" - Rapier's
   * `contactPair(a, b, f)` reports whether its own internally-cached manifold order matches the
   * queried `(a, b)` order via the callback's `flipped` flag; when `flipped` is `true` the manifold's
   * `normal()` (always world-space, always pointing from the manifold's own shape1 to shape2) actually
   * points from `collider2` to `collider1` and must be negated to match this method's documented
   * orientation - verified empirically against a ball resting on a floor below it (see
   * `gg-engine-physics-adapter-rapier` for the exact reproduction).
   */
  protected computeContactGeometry(
    collider1: Collider,
    collider2: Collider,
  ): { position: Point3; normal: Point3; impulse: number } | null {
    const nativeWorld = this._nativeWorld;
    if (!nativeWorld) {
      return null;
    }
    let result: { position: Point3; normal: Point3; impulse: number } | null = null;
    nativeWorld.contactPair(collider1, collider2, (manifold, flipped) => {
      if (result) {
        // only the first manifold is used - see doc above.
        return;
      }
      const rawNormal = manifold.normal();
      const normal: Point3 = flipped
        ? { x: -rawNormal.x, y: -rawNormal.y, z: -rawNormal.z }
        : { x: rawNormal.x, y: rawNormal.y, z: rawNormal.z };

      const numSolverContacts = manifold.numSolverContacts();
      let position: Point3 = Pnt3.O;
      if (numSolverContacts > 0) {
        let sum = Pnt3.O;
        for (let i = 0; i < numSolverContacts; i++) {
          const p = manifold.solverContactPoint(i);
          if (p) {
            sum = Pnt3.add(sum, p);
          }
        }
        position = Pnt3.scalarMult(sum, 1 / numSolverContacts);
      }

      let impulse = 0;
      const numContacts = manifold.numContacts();
      for (let i = 0; i < numContacts; i++) {
        impulse += manifold.contactImpulse(i);
      }

      result = { position, normal, impulse };
    });
    return result;
  }

  /**
   * Contact geometry for a started pair `computeContactGeometry` found no manifold for: the midpoint
   * of the two bodies, the direction from `body1` to `body2` (`+Z` when they coincide), no impulse.
   */
  protected fallbackContactGeometry(
    body1: { translation(): Point3 },
    body2: { translation(): Point3 },
  ): { position: Point3; normal: Point3; impulse: number } {
    const p1 = Pnt3.clone(body1.translation());
    const p2 = Pnt3.clone(body2.translation());
    const between = Pnt3.sub(p2, p1);
    return {
      position: Pnt3.lerp(p1, p2, 0.5),
      normal: Pnt3.len(between) > 1e-9 ? Pnt3.norm(between) : Pnt3.Z,
      impulse: 0,
    };
  }

  protected lockedCollisionGroups: number[] = [];

  registerCollisionGroup(): CollisionGroup {
    for (let i = 1; i < 16; i++) {
      if (!this.lockedCollisionGroups.includes(i)) {
        this.lockedCollisionGroups.push(i);
        return i;
      }
    }
    throw new Error('App tries to register 17th collision group, but rapier 3D supports only 16');
  }

  deregisterCollisionGroup(group: CollisionGroup): void {
    this.lockedCollisionGroups = this.lockedCollisionGroups.filter(x => x !== group);
  }

  /**
   * `castRay`'s own default (no `filterFlags`) treats a sensor collider as a solid obstacle, exactly
   * like any real one - `QueryFilterFlags.EXCLUDE_SENSORS` is required so a raycast never reports a
   * hit against a `Trigger`'s own collider, matching what "trigger" means everywhere else in this
   * engine (a sensor with no collision response, see `ITrigger3dComponent`).
   */
  raycast(options: RaycastOptions<Point3>): RaycastResult<Point3, Rapier3dRigidBodyComponent> {
    if (!this._nativeWorld) {
      return { hasHit: false };
    }
    const origin = options.from;
    let direction = Pnt3.sub(options.to, options.from);
    const rayLength = Pnt3.len(direction);
    direction = Pnt3.norm(direction);
    const ray = {
      origin: new Vector3(...Pnt3.spr(origin)),
      dir: new Vector3(...Pnt3.spr(direction)),
      pointAt: (t: number) => {
        return new Vector3(origin.x + direction.x * t, origin.y + direction.y * t, origin.z + direction.z * t);
      },
    };
    const mask = (groups?: CollisionGroup[]) => {
      return groups ? BitMask.pack(groups, 16) : BitMask.full(16);
    };
    const hit = this._nativeWorld.castRay(
      ray,
      rayLength,
      true,
      QueryFilterFlags.EXCLUDE_SENSORS,
      (mask(options.collisionFilterGroups) << 16) | mask(options.collisionFilterMask),
    );
    if (!hit) {
      return { hasHit: false };
    }
    const result: RaycastResult<Point3, Rapier3dRigidBodyComponent> = {
      hasHit: true,
    };
    const collider = hit.collider;
    if (collider) {
      const rigidBody = collider.parent();
      if (!rigidBody) {
        return { hasHit: false };
      }
      // `handleIdEntityMap` also holds character controllers now (see its own doc) - raycast's
      // contract only promises `PTypeDoc['rigidBody'] | PTypeDoc['trigger']`, so a hit against one is
      // filtered out here rather than surfaced as `hitBody`, unlike a trigger's sensor-overlap
      // resolution which does report it. `ObjectGrabController`'s character-controller self-hit skip
      // (see `gg-engine-core-development`) is unaffected either way - it never relied on `hitBody`
      // resolving at all.
      const resolvedHitBody = this.handleIdEntityMap.get(rigidBody.handle);
      result.hitBody = resolvedHitBody instanceof Rapier3dRigidBodyComponent ? resolvedHitBody : undefined;
      result.hitDistance = hit.timeOfImpact;
      result.hitPoint = Pnt3.add(origin, Pnt3.scalarMult(direction, hit.timeOfImpact));

      const rayIntersection = hit.collider.castRayAndGetNormal(ray, hit.timeOfImpact, true);
      result.hitNormal = Pnt3.clone(rayIntersection?.normal || Pnt3.O);
    } else {
      result.hasHit = false;
    }
    return result;
  }

  dispose(): void {
    this._nativeWorld?.free();
  }
}
