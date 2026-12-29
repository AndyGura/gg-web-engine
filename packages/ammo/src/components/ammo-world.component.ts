import {
  BitMask,
  CollisionEvent,
  CollisionGroup,
  Frame3d,
  IPhysicsWorld3dComponent,
  notInitializedError,
  Pnt3,
  Point3,
  Qtrn,
  RaycastOptions,
  RaycastResult,
} from '@gg-web-engine/core';
import { Subject } from 'rxjs';
import Ammo from '../ammo.js/ammo';
import { AmmoFactory } from '../ammo-factory';
import { AmmoLoader } from '../ammo-loader';
import { AmmoPhysicsTypeDocRepo } from '../types';
import { AmmoRigidBodyComponent } from './ammo-rigid-body.component';
import { AmmoTriggerComponent, isAmmoTrigger } from './ammo-trigger.component';
import { AmmoBodyComponent } from './ammo-body.component';
import type { AmmoRaycastVehicleComponent } from './ammo-raycast-vehicle.component';
import type { AmmoCharacterControllerComponent } from './ammo-character-controller.component';

/** What `raycast()` reports as `hitBody`: a rigid body (a vehicle chassis included) or a character. */
type AmmoRaycastHit = AmmoRigidBodyComponent | AmmoCharacterControllerComponent;

const AMMO_ASYNC_INIT = 'Ammo loads its WASM module asynchronously, so `init()` has to be awaited, not just called';

/**
 * The 3D physics world backed by Bullet (ammo.js): pass a new one as `physicsWorld` of a
 * `Gg3dWorld`; `world.init()` initializes the bundled ammo.js build (Bullet compiled to
 * WebAssembly, inlined in the package's JavaScript). Behaves differently from
 * `Rapier3dWorldComponent` behind the same API: the character controller is the adapter's own
 * capsule sweep, CCD sweeps an approximating sphere, and `kinematic_vel` bodies are moved by the
 * adapter once per tick - retune after switching.
 *
 * @example
 * ```ts
 * import { Gg3dWorld, TypedGg3dWorld } from '@gg-web-engine/core';
 * import { ThreeGgWorld, ThreeSceneComponent } from '@gg-web-engine/three';
 * import { AmmoGgWorld, AmmoWorldComponent } from '@gg-web-engine/ammo';
 *
 * const world: TypedGg3dWorld<ThreeGgWorld, AmmoGgWorld> = new Gg3dWorld({
 *   visualScene: new ThreeSceneComponent(),
 *   physicsWorld: new AmmoWorldComponent(),
 * });
 * await world.init();
 * world.physicsWorld.gravity = { x: 0, y: 0, z: -9.82 }; // Z-up: gravity pulls along -Z
 * const native = world.physicsWorld.dynamicAmmoWorld; // the btDiscreteDynamicsWorld itself
 * ```
 */
export class AmmoWorldComponent implements IPhysicsWorld3dComponent<AmmoPhysicsTypeDocRepo> {
  public readonly backendName: string = 'ammo';

  private _factory: AmmoFactory | null = null;
  public get factory(): AmmoFactory {
    if (!this._factory) {
      throw notInitializedError(
        'AmmoWorldComponent',
        'physicsWorld',
        'creating bodies (physicsWorld.factory)',
        AMMO_ASYNC_INIT,
      );
    }
    return this._factory;
  }

  /**
   * Emits at the end of every `simulate()` call, after the step and the collision events (also for a
   * call with a zero `delta`, which steps nothing). Completes on `dispose()`.
   */
  public readonly afterTick$: Subject<void> = new Subject<void>();
  public readonly added$: Subject<AmmoRigidBodyComponent | AmmoTriggerComponent> = new Subject();
  public readonly removed$: Subject<AmmoRigidBodyComponent | AmmoTriggerComponent> = new Subject();
  public readonly children: (AmmoRigidBodyComponent | AmmoTriggerComponent)[] = [];

  /**
   * Every currently-in-world `kinematic_vel` body - see `simulate()`'s own integration step.
   * Bullet has no native velocity-driven kinematic body (unlike Rapier's
   * `kinematicVelocityBased`): a `CF_KINEMATIC_OBJECT` body's transform is only ever read from
   * this adapter's own `position`/`rotation` writes, never integrated from `linearVelocity`/
   * `angularVelocity` by the dynamics solver the way a `dynamic` body's is. Maintained by
   * `AmmoRigidBodyComponent.addToWorld`/`removeFromWorld` - not meant to be written to directly.
   */
  public readonly kinematicVelBodies: Set<AmmoRigidBodyComponent> = new Set();

  /**
   * Every currently-in-world raycast vehicle, which `simulate()` prepares before stepping: brake
   * forces into Bullet's per-substep brake impulses, and the steering the step uses (see
   * `AmmoRaycastVehicleComponent.prepareStep()`). Maintained by
   * `AmmoRaycastVehicleComponent.addToWorld`/`removeFromWorld` - not meant to be written to directly.
   */
  public readonly raycastVehicles: Set<AmmoRaycastVehicleComponent> = new Set();

  /** Adds `body` to `kinematicVelBodies`; called by `AmmoRigidBodyComponent.addToWorld`. */
  registerKinematicVelBody(body: AmmoRigidBodyComponent): void {
    this.kinematicVelBodies.add(body);
  }

  /** Removes `body` from `kinematicVelBodies`; called by `AmmoRigidBodyComponent.removeFromWorld`. */
  unregisterKinematicVelBody(body: AmmoRigidBodyComponent): void {
    this.kinematicVelBodies.delete(body);
  }

  private _loader: AmmoLoader | null = null;
  public get loader(): AmmoLoader {
    if (!this._loader) {
      throw notInitializedError(
        'AmmoWorldComponent',
        'physicsWorld',
        'loading bodies (physicsWorld.loader)',
        AMMO_ASYNC_INIT,
      );
    }
    return this._loader;
  }

  private _gravity: Point3 = { x: 0, y: 0, z: -9.82 };
  public get gravity(): Point3 {
    return this._gravity;
  }

  public set gravity(value: Point3) {
    this._gravity = value;
    if (this.gravityVector) {
      this.gravityVector.setValue(value.x, value.y, value.z);
      this._dynamicAmmoWorld?.setGravity(this.gravityVector);
    }
  }

  readonly mainCollisionGroup: CollisionGroup = 0;

  /**
   * Hard ceiling on how many substeps `simulate()` will ever run for one call, regardless of how
   * large `delta` is - protects against a single huge catch-up call (a dropped/backgrounded tab)
   * grinding substep-by-substep through an enormous amount of simulated time. Below this cap,
   * `simulate()` always runs however many substeps keep each one no longer than `fixedTimeStep` -
   * see that field's own doc for why a *dynamically computed* substep count/size, not Bullet's own
   * built-in accumulator, is what actually gets used. `0`/`undefined` (default `100`) means no cap
   * at all - the cap only ever trades simulation *accuracy* (larger-than-`fixedTimeStep` substeps)
   * for guaranteeing `delta` is always fully consumed in one call, never deferred.
   */
  public maxSubSteps?: number = 100;
  /**
   * The largest a single internal substep is allowed to be, in seconds - smaller keeps the solver
   * (suspension springs, fast/thin shapes, etc.) accurate and stable, at the cost of more substeps
   * per call. Default `0.01` (10ms).
   *
   * `simulate(delta)` splits every call into `n = ceil(delta / fixedTimeStep)` substeps (clamped
   * by `maxSubSteps`) of exactly `delta / n` each, so the physics time simulated always equals
   * `delta`, with nothing carried over to the next call. The substep length therefore depends on
   * the frame rate: 8.3 ms at 30 and 60 FPS, 5.6 ms at 90, 10 ms at 100, 6.9 ms at 144.
   *
   * **Why not a constant substep with an accumulator** (Bullet's own `stepSimulation(delta,
   * maxSubSteps, fixedTimeStep)` mode): the simulated time of a call would then drift above and
   * below `delta` from call to call (a 60 FPS frame would simulate 10 ms, then 20 ms), and nothing
   * else in the tick loop follows that drift - a camera driven by
   * `CharacterController3dEntity.move()`'s real per-tick `dt`, for one. That showed up as
   * sign-flipping jitter between the camera and physics bodies: a `Grabbable3dEntity` held in
   * front of a moving camera, a fixed camera watching a moving raycast vehicle, a chase camera's
   * target against its chassis. Hiding the drift would take interpolating every rendered body
   * transform between the last two physics states, which costs up to one substep of display lag
   * against the camera and changes what `position` means for every consumer. Measured with this
   * package's own raycast vehicle at 30/60/90/100/144 FPS, the variable substep changes vehicle
   * behavior by under 2% (braking distance, cornering yaw, suspension travel on a landing) once
   * brakes are converted per substep (`AmmoRaycastVehicleComponent.prepareStep()`), which
   * doesn't justify that. An app that needs bit-identical physics across frame rates can use
   * `GgWorld`'s `fixedPhysicsStep` option, which calls `simulate()` with a constant `delta`.
   *
   * Bullet's accumulator is still involved inside one call, and it keeps time in `float`:
   * `delta / (delta / n)` can come out just below `n`, so Bullet ran `n - 1` substeps and carried
   * one into the next call (`n + 1` substeps, of that call's length) - about one call in a
   * thousand. `simulate()` passes half a substep more than `delta`, so the float division always
   * lands between `n` and `n + 1`, then discards the leftover half substep with a zero-length
   * step, which resets the accumulator.
   *
   * A first attempt at removing the accumulator drift (`maxSubSteps: 0`, Bullet's own single-step
   * "variable timestep" mode, one step per call) removed all substepping too, and broke this
   * package's own tests: a raycast vehicle's suspension (`ammo-raycast-vehicle.component.spec.ts`)
   * stopped settling and a trigger's exit event (`ammo-trigger.component.spec.ts`) stopped firing
   * at ordinary `simulate(60)` frames. Substeps no longer than `fixedTimeStep` are kept for every
   * call.
   */
  public fixedTimeStep?: number = 0.01;

  /**
   * Whether `simulate()` derives `IRigidBodyComponent.onCollisionStart`/`onCollisionEnd` at all.
   * Defaults to `true`. Set to `false` for an app that never subscribes to either - Ammo/Bullet has
   * no native "collision started/stopped" callback reachable from this embind build (unlike
   * Rapier/matter-js, whose adapters are driven by the native engine's own edge-triggered event
   * queue/callback and pay nothing for a continuing contact in the first place - see
   * `gg-engine-physics-adapter-ammo`), so this package derives them by walking every broad-phase
   * contact manifold in `processManifolds()`, once per `simulate()` call, unconditionally.
   * That walk is cheap per manifold (no per-contact-point/impulse extraction happens for a pair
   * already known to be touching - see that method's own doc) but still scales with the total
   * number of touching pairs in the world every single tick, whether or not anything is listening -
   * for a scene with a very large number of simultaneously-resting bodies (a big debris field, a
   * dense physics playground) and an app that has no use for these events at all, skipping the
   * collision-event bookkeeping removes that cost. Only `IRigidBody3dComponent.onCollisionStart`/
   * `onCollisionEnd` are affected - `ITrigger3dComponent.onEntityEntered`/`onEntityLeft` keep
   * working regardless of this setting: while the world has a trigger, the walk still runs after
   * every step to hand each trigger its pairs' contacts (see `processManifolds()` and
   * `AmmoTriggerComponent.checkOverlaps()`). No other physics adapter in this
   * engine needs an equivalent setting: Rapier2d/3d and matter-js all derive these same events from
   * a native start/stop event rather than polling, so they have no comparable always-on cost to opt
   * out of.
   */
  public enableCollisionEvents = true;

  /**
   * The underlying Bullet `btDiscreteDynamicsWorld`; `undefined` until `init()` has resolved and
   * after `dispose()`.
   */
  public get dynamicAmmoWorld(): Ammo.btDiscreteDynamicsWorld | undefined {
    return this._dynamicAmmoWorld;
  }

  private collisionConfiguration: Ammo.btDefaultCollisionConfiguration | undefined;
  private dispatcher: Ammo.btCollisionDispatcher | undefined;
  private ghostPairCallback: Ammo.btGhostPairCallback | undefined;
  private broadphase: Ammo.btBroadphaseInterface | undefined;
  private solver: Ammo.btSequentialImpulseConstraintSolver | undefined;
  private gravityVector: Ammo.btVector3 | undefined;
  protected _dynamicAmmoWorld: Ammo.btDiscreteDynamicsWorld | undefined;

  // The vendored Ammo.js is an Emscripten MODULARIZE factory: calling it instantiates a fresh WASM
  // heap and rebinds every class onto the shared `Ammo` object. Running it once per world (as init()
  // used to) re-instantiated the heap underneath every world created earlier, whose native handles
  // then pointed into the abandoned heap - their bodies silently stopped simulating. Initialize once
  // per process; every world shares the module. A failed initialization (e.g. a transient WASM fetch
  // error) is not kept: no world exists on that module, so the next init() simply tries again.
  private static ammoModuleReady: Promise<unknown> | null = null;

  private static initAmmoModule(): Promise<unknown> {
    if (!AmmoWorldComponent.ammoModuleReady) {
      const ready = Promise.resolve(Ammo.bind(Ammo)(Ammo));
      AmmoWorldComponent.ammoModuleReady = ready;
      ready.catch(() => {
        if (AmmoWorldComponent.ammoModuleReady === ready) {
          AmmoWorldComponent.ammoModuleReady = null;
        }
      });
    }
    return AmmoWorldComponent.ammoModuleReady;
  }

  constructor() {
    this.added$.subscribe(c => this.children.push(c));
    this.removed$.subscribe(c => this.children.splice(this.children.indexOf(c), 1));
  }

  async init(): Promise<void> {
    await AmmoWorldComponent.initAmmoModule();
    this.collisionConfiguration = new Ammo.btDefaultCollisionConfiguration();
    this.dispatcher = new Ammo.btCollisionDispatcher(this.collisionConfiguration);
    this.broadphase = new Ammo.btDbvtBroadphase();
    this.ghostPairCallback = new Ammo.btGhostPairCallback();
    this.solver = new Ammo.btSequentialImpulseConstraintSolver();
    this.gravityVector = new Ammo.btVector3(this._gravity.x, this._gravity.y, this._gravity.z);

    this._dynamicAmmoWorld = new Ammo.btDiscreteDynamicsWorld(
      this.dispatcher,
      this.broadphase!,
      this.solver,
      this.collisionConfiguration,
    );
    // fix the problem when dynamic objects clip in the static/kinematic objects, moved manually.
    // the problem is introduced in bullet here: https://github.com/bulletphysics/bullet3/commit/96c1ee42565d951347e515e40f41f71d0963d2d0
    this._dynamicAmmoWorld.getSolverInfo().set_m_erp2(0.8);
    this._dynamicAmmoWorld.getPairCache().setInternalGhostPairCallback(this.ghostPairCallback);
    this._dynamicAmmoWorld.setGravity(this.gravityVector);
    this._factory = new AmmoFactory(this);
    this._loader = new AmmoLoader(this);
  }

  /**
   * `IPhysicsWorld3dComponent.onFrameSwitch`, after every entity moved its bodies: the contact
   * manifolds are kept - Bullet warm-starts the solver from their impulses, and a pair still in
   * contact stays in contact (no `onCollisionEnd`/`onCollisionStart` from the switch) - with their
   * world-space contact points and normals moved by `delta`. Bullet recomputes the points from
   * their body-local ones in every step, but takes the normal of a point the narrowphase doesn't
   * regenerate from the manifold: left in the old frame, it would be off by the switch's yaw.
   */
  onFrameSwitch(delta: Frame3d): void {
    if (!this._dynamicAmmoWorld) {
      return;
    }
    const v = new Ammo.btVector3(0, 0, 0);
    const dispatcher = this._dynamicAmmoWorld.getDispatcher();
    for (let i = 0; i < dispatcher.getNumManifolds(); i++) {
      const manifold = dispatcher.getManifoldByIndexInternal(i);
      for (let j = 0; j < manifold.getNumContacts(); j++) {
        const cp = manifold.getContactPoint(j);
        const a = cp.get_m_positionWorldOnA();
        const pa = delta.toGlobalPoint({ x: a.x(), y: a.y(), z: a.z() });
        v.setValue(pa.x, pa.y, pa.z);
        cp.set_m_positionWorldOnA(v);
        const b = cp.get_m_positionWorldOnB();
        const pb = delta.toGlobalPoint({ x: b.x(), y: b.y(), z: b.z() });
        v.setValue(pb.x, pb.y, pb.z);
        cp.set_m_positionWorldOnB(v);
        const n = cp.get_m_normalWorldOnB();
        const nb = delta.toGlobalDirection({ x: n.x(), y: n.y(), z: n.z() });
        v.setValue(nb.x, nb.y, nb.z);
        cp.set_m_normalWorldOnB(v);
      }
    }
    Ammo.destroy(v);
  }

  simulate(delta: number): void {
    const dt = delta / 1000;
    // `kinematic_vel` bodies have no native Bullet integration to lean on (see
    // `kinematicVelBodies`'s own doc) - advance each one's transform by its own velocity here,
    // once per `simulate()` call (not per substep below: `linearVelocity`/`angularVelocity` are
    // this whole call's rate, same as how a `dynamic` body's velocity is a per-second rate
    // regardless of how many substeps `stepSimulation` splits it into), before stepping so this
    // frame's move is visible to Bullet's own collision detection this same step.
    for (const body of this.kinematicVelBodies) {
      const linvel = body.linearVelocity;
      if (linvel.x || linvel.y || linvel.z) {
        body.position = Pnt3.add(body.position, Pnt3.scalarMult(linvel, dt));
      }
      const angvel = body.angularVelocity;
      const angSpeed = Pnt3.len(angvel);
      if (angSpeed > 1e-9) {
        body.rotation = Qtrn.rotAround(body.rotation, Pnt3.scalarMult(angvel, 1 / angSpeed), angSpeed * dt);
      }
    }
    // Our own substep count/size rather than Bullet's accumulator - see `fixedTimeStep`'s doc
    const maxStep = this.fixedTimeStep && this.fixedTimeStep > 0 ? this.fixedTimeStep : 1 / 60;
    let subSteps = Math.max(1, Math.ceil(dt / maxStep));
    if (this.maxSubSteps) {
      subSteps = Math.min(subSteps, this.maxSubSteps);
    }
    let stepped = false;
    if (dt > 0 && this._dynamicAmmoWorld) {
      const subStep = dt / subSteps;
      for (const vehicle of this.raycastVehicles) {
        vehicle.prepareStep(subStep);
      }
      // half a substep extra, so Bullet's float accumulator fits exactly `subSteps` substeps
      // (`dt / subStep` alone can round to just below `subSteps`)...
      this._dynamicAmmoWorld.stepSimulation(dt + subStep / 2, subSteps, subStep);
      // ...and a zero-length step in variable-timestep mode resets the accumulator, dropping that
      // half substep (it also syncs every motion state to its body's current transform)
      this._dynamicAmmoWorld.stepSimulation(0, 0);
      this._stepCount++;
      stepped = true;
    }
    // trigger routing needs a step: without one the manifolds are the previous step's, already routed
    const routeTriggers = stepped && this.triggersByPointer.size > 0;
    if (this.enableCollisionEvents || routeTriggers) {
      this.processManifolds(routeTriggers);
    }
    this.afterTick$.next();
  }

  /**
   * Pair of native pointers (sorted, joined as `"${lower}:${higher}"`) -> the two
   * `AmmoRigidBodyComponent`s last seen touching, one tick ago - the state `processManifolds`
   * diffs against every call to derive "started touching this frame"/"stopped touching this frame".
   * Deliberately keyed by native pointer rather than component identity so a stale entry naturally
   * drops out the tick after either side's native body is actually destroyed (a fresh allocation at
   * the same address is an accepted, pre-existing risk shared with `AmmoBodyComponent
   * .nativeBodyReverseMap` itself - nothing new introduced here).
   */
  private previousContactPairs: Map<string, [AmmoRigidBodyComponent, AmmoRigidBodyComponent]> = new Map();

  private _stepCount = 0;

  /**
   * How many `simulate()` calls have actually stepped this world. `AmmoTriggerComponent` compares
   * it with the step its manifold results came from, to know whether they describe the last step.
   */
  get stepCount(): number {
    return this._stepCount;
  }

  /** Every trigger in this world by its ghost object's pointer - see `processManifolds()`. */
  private readonly triggersByPointer: Map<number, AmmoTriggerComponent> = new Map();

  /** Called by `AmmoTriggerComponent.addToWorld()`. */
  registerTrigger(trigger: AmmoTriggerComponent): void {
    this.triggersByPointer.set(Ammo.getPointer(trigger.nativeBody), trigger);
  }

  /** Called by `AmmoTriggerComponent.removeFromWorld()`/`dispose()`. */
  unregisterTrigger(trigger: AmmoTriggerComponent): void {
    const pointer = Ammo.getPointer(trigger.nativeBody);
    if (this.triggersByPointer.get(pointer) === trigger) {
      this.triggersByPointer.delete(pointer);
    }
  }

  /**
   * Derives `onCollisionStart`/`onCollisionEnd` for every `AmmoRigidBodyComponent` in this world,
   * once per `simulate()` call, from Bullet's own post-`stepSimulation` contact manifolds - Ammo/
   * Bullet has no native "collision started/ended" callback usable from this embind build (see
   * `gg-engine-physics-adapter-ammo`), so this is the standard `dispatcher.getNumManifolds()`
   * polling technique instead.
   *
   * A manifold existing is not the same as two bodies actually touching - Bullet keeps a manifold
   * alive for a broad-phase AABB overlap even with zero narrow-phase contact points, so only a
   * manifold with `getNumContacts() > 0` counts. Both `AmmoTriggerComponent` (a
   * `CF_NO_CONTACT_RESPONSE` ghost object) and `AmmoCharacterControllerComponent` (also a ghost
   * object) still generate ordinary manifolds/contact points against anything they overlap - that
   * flag only suppresses the *solver*'s contact response, not narrow-phase manifold generation - so
   * this only proceeds when **both** sides of a manifold resolve to an actual
   * `AmmoRigidBodyComponent` via the shared `AmmoBodyComponent.nativeBodyReverseMap`; that one
   * `instanceof` check is what keeps triggers/character controllers out of collision events
   * entirely, without needing to inspect collision flags directly.
   *
   * The same walk routes every manifold involving a trigger's ghost object to that trigger
   * (`routeTriggers`, once per actual step, whenever the world has a trigger - regardless of
   * `enableCollisionEvents`): `AmmoTriggerComponent.checkOverlaps()` then decides those pairs from
   * the step's own narrowphase result instead of running a second one. A manifold with no contacts
   * is routed too - it tells the trigger the pair was tested and isn't touching - so with triggers
   * present every manifold's bodies are read, not only those with contacts.
   */
  private processManifolds(routeTriggers: boolean): void {
    if (!this._dynamicAmmoWorld) {
      return;
    }
    const collisionEvents = this.enableCollisionEvents;
    if (routeTriggers) {
      for (const trigger of this.triggersByPointer.values()) {
        trigger.beginStepContacts(this._stepCount);
      }
    }
    const dispatcher = this._dynamicAmmoWorld.getDispatcher();
    const numManifolds = dispatcher.getNumManifolds();

    const currentPairs: Map<string, [AmmoRigidBodyComponent, AmmoRigidBodyComponent]> = new Map();
    const bestContacts: Map<
      string,
      { compA: AmmoRigidBodyComponent; compB: AmmoRigidBodyComponent; cp: Ammo.btManifoldPoint; impulse: number }
    > = new Map();

    for (let i = 0; i < numManifolds; i++) {
      const manifold = dispatcher.getManifoldByIndexInternal(i);
      const numContacts = manifold.getNumContacts();
      if (numContacts === 0 && !routeTriggers) {
        continue;
      }
      const body0 = manifold.getBody0();
      const body1 = manifold.getBody1();
      const ptr0 = Ammo.getPointer(body0);
      const ptr1 = Ammo.getPointer(body1);
      if (routeTriggers) {
        const trigger0 = this.triggersByPointer.get(ptr0);
        const trigger1 = this.triggersByPointer.get(ptr1);
        if (trigger0 || trigger1) {
          trigger0?.recordStepManifold(ptr1, manifold, numContacts);
          trigger1?.recordStepManifold(ptr0, manifold, numContacts);
          // a trigger never takes part in collision events
          continue;
        }
      }
      if (!collisionEvents || numContacts === 0) {
        continue;
      }
      const comp0 = AmmoBodyComponent.nativeBodyReverseMap.get(ptr0);
      const comp1 = AmmoBodyComponent.nativeBodyReverseMap.get(ptr1);
      if (!(comp0 instanceof AmmoRigidBodyComponent) || !(comp1 instanceof AmmoRigidBodyComponent)) {
        continue;
      }

      const key = ptr0 < ptr1 ? `${ptr0}:${ptr1}` : `${ptr1}:${ptr0}`;
      currentPairs.set(key, [comp0, comp1]);

      // `onCollisionStart` only fires for a pair transitioning from not-touching to touching (see
      // the emit loop below, which skips any key already present in `previousContactPairs`) - so
      // for a pair that was *already* touching last frame, the per-contact-point walk below would
      // just be computed and immediately discarded. Skipping it here matters: `getContactPoint`/
      // `getAppliedImpulse` each cross the embind/WASM boundary, and this is the dominant per-tick
      // cost of collision-event polling in a scene with many settled/resting bodies (stacked
      // crates, a car's wheels on the ground, static level geometry) - exactly the common
      // steady-state case, not just the rarer moment of a fresh impact.
      if (this.previousContactPairs.has(key)) {
        continue;
      }

      // A manifold can have several contact points (e.g. a box resting flush on a floor) - use
      // whichever one carried the largest solved impulse this step as "the" contact for the pair.
      let bestCp: Ammo.btManifoldPoint | null = null;
      let bestImpulse = -Infinity;
      for (let j = 0; j < numContacts; j++) {
        const cp = manifold.getContactPoint(j);
        const impulse = cp.getAppliedImpulse();
        if (impulse > bestImpulse) {
          bestImpulse = impulse;
          bestCp = cp;
        }
      }

      // A compound-shaped body pair can produce more than one manifold for the same two bodies
      // (one per overlapping child shape) - keep whichever manifold carried the larger impulse.
      const existing = bestContacts.get(key);
      if (!existing || bestImpulse > existing.impulse) {
        bestContacts.set(key, { compA: comp0, compB: comp1, cp: bestCp!, impulse: Math.max(bestImpulse, 0) });
      }
    }

    if (!collisionEvents) {
      return;
    }

    // Started touching this frame: a pair with contacts now that had none (or didn't exist) last
    // frame. Emitted reciprocally, once per side, each with its own frame-correct normal/position.
    // Every event is built before the first one is emitted: a subscriber may remove or dispose a
    // body, which frees its native body and the contact manifolds it is in, and the events still to
    // emit would then read freed WASM memory (which doesn't throw, it reads garbage).
    const startEvents: [AmmoRigidBodyComponent, CollisionEvent<Point3, AmmoRigidBodyComponent>][] = [];
    for (const [key, { compA, compB, cp, impulse }] of bestContacts) {
      if (this.previousContactPairs.has(key)) {
        continue;
      }
      startEvents.push([compA, this.buildCollisionStart(compA, compB, cp, impulse, true)]);
      startEvents.push([compB, this.buildCollisionStart(compB, compA, cp, impulse, false)]);
    }
    for (const [self, event] of startEvents) {
      self.emitCollisionStart(event);
    }

    // Stopped touching this frame: a pair that had contacts last frame but doesn't now. `null` is
    // reported instead of the other component whenever that other component is no longer tracked
    // in this world's `children` (removed via `removeFromWorld`, disposed or not) - best-effort
    // detection per `IRigidBodyComponent.onCollisionEnd`'s own doc.
    for (const [key, [compA, compB]] of this.previousContactPairs) {
      if (currentPairs.has(key)) {
        continue;
      }
      const aStillInWorld = this.children.includes(compA);
      const bStillInWorld = this.children.includes(compB);
      compA.emitCollisionEnd(bStillInWorld ? compB : null);
      compB.emitCollisionEnd(aStillInWorld ? compA : null);
    }

    this.previousContactPairs = currentPairs;
  }

  /**
   * Builds one body's own `CollisionEvent` for a just-started contact - `selfIsBody0`
   * says which side of the manifold `self` is on (Bullet decides this internally per pair, not by
   * creation/call order), which is what `position`/`normal` need to be expressed correctly in
   * `self`'s own frame.
   */
  private buildCollisionStart(
    self: AmmoRigidBodyComponent,
    other: AmmoRigidBodyComponent,
    cp: Ammo.btManifoldPoint,
    impulse: number,
    selfIsBody0: boolean,
  ): CollisionEvent<Point3, AmmoRigidBodyComponent> {
    const n = cp.get_m_normalWorldOnB();
    const rawNormal: Point3 = { x: n.x(), y: n.y(), z: n.z() };
    // `m_normalWorldOnB` always points from the manifold's body1 ("B") towards its body0 ("A") -
    // the same convention already relied on in `solidRayFallback` above. Orient it to point away
    // from `self` towards `other`, per `CollisionEvent.normal`'s own contract, regardless of which
    // side of the manifold `self` happens to be.
    const normal: Point3 = selfIsBody0 ? { x: -rawNormal.x, y: -rawNormal.y, z: -rawNormal.z } : rawNormal;
    const posAmmo = selfIsBody0 ? cp.getPositionWorldOnA() : cp.getPositionWorldOnB();
    const position: Point3 = { x: posAmmo.x(), y: posAmmo.y(), z: posAmmo.z() };
    // Read post-`stepSimulation` velocities as an approximation of "at the moment contact began" -
    // Bullet resolves contact response within the same `stepSimulation` call that first generates
    // the manifold's contact points, so this is already post-response rather than the true
    // pre-collision approach vector; there's no native embind hook here for a pre-solve velocity
    // snapshot. Symmetric by construction regardless (self/other are always exact negations of one
    // another), which is what the reciprocal-event contract actually requires.
    const selfVel = self.linearVelocity;
    const otherVel = other.linearVelocity;
    const relativeVelocity: Point3 = {
      x: otherVel.x - selfVel.x,
      y: otherVel.y - selfVel.y,
      z: otherVel.z - selfVel.z,
    };
    const event: CollisionEvent<Point3, AmmoRigidBodyComponent> = {
      otherBody: other,
      position,
      normal,
      relativeVelocity,
      impulse,
    };
    return event;
  }

  protected lockedCollisionGroups: number[] = [];

  registerCollisionGroup(): CollisionGroup {
    for (let i = 1; i < 16; i++) {
      if (!this.lockedCollisionGroups.includes(i)) {
        this.lockedCollisionGroups.push(i);
        return i;
      }
    }
    throw new Error('App tries to register 17th collision group, but ammo.js supports only 16');
  }

  deregisterCollisionGroup(group: CollisionGroup): void {
    this.lockedCollisionGroups = this.lockedCollisionGroups.filter(x => x !== group);
  }

  /**
   * Temporarily removes every currently-in-world trigger from the broadphase, for the duration of a
   * query that must never resolve a hit against one - mirrors
   * `AmmoTriggerComponent.detachFromBroadphaseTemporarily()`/`reattachToBroadphase()`'s own doc:
   * a `Trigger` is a sensor with no collision response by definition (`ITrigger3dComponent`), so it
   * was never meant to be a solid obstacle to *any* query, character-owned or not.
   *
   * Neither `raycast()` nor `solidRayFallback()` uses this (both exclude triggers with a JS-side
   * post-filter instead - see `raycast()`'s own doc for why), and neither does
   * `AmmoCharacterControllerComponent.recoverFromPenetration()`/`trySnapToGround()` (the former
   * JS-filters its own `contactTest` results the same way `solidRayFallback` does; the latter calls
   * `raycast()` itself, which already excludes triggers on its own). Only
   * `AmmoCharacterControllerComponent.sweep()` still calls this: its `convexSweepTest` is driven by
   * `Ammo.ClosestConvexResultCallback`, which this Ammo.js build never exposes an overridable
   * `addSingleResult` on (unlike `ConcreteContactResultCallback`, used by the JS-filtered paths
   * above) - there is no JS-side hook to reject a trigger candidate mid-query for a convex sweep, so
   * physically excluding every trigger from the broadphase for the sweep's duration is the only
   * option available. Call `reattachTriggers()` with the returned array once the query is done, in a
   * `finally` so a throwing query still reattaches them.
   */
  detachTriggers(): AmmoTriggerComponent[] {
    const detached: AmmoTriggerComponent[] = [];
    for (const child of this.children) {
      if (child instanceof AmmoTriggerComponent && child.detachFromBroadphaseTemporarily()) {
        detached.push(child);
      }
    }
    return detached;
  }

  /** Undoes `detachTriggers()` for exactly the triggers it returned. */
  reattachTriggers(detached: AmmoTriggerComponent[]): void {
    for (const trigger of detached) {
      trigger.reattachToBroadphase();
    }
  }

  /**
   * Never resolves a hit against a `Trigger`: a raycast is a query like any other, and a trigger
   * is a sensor with no collision response by definition (`ITrigger3dComponent`), so it was never
   * meant to obstruct one.
   *
   * Uses `Ammo.AllHitsRayResultCallback` (every hit along the ray, unsorted) rather than
   * `ClosestRayResultCallback`, and picks the closest hit whose resolved body is *not* an
   * `AmmoTriggerComponent` itself, entirely in JS (`m_hitFractions` - smaller is closer) -
   * deliberately **not** `detachTriggers()`/`reattachTriggers()` - neither does `solidRayFallback()`
   * just below it (its own `ConcreteContactResultCallback` JS-filters out a trigger candidate the
   * same way this method does), nor `AmmoCharacterControllerComponent.recoverFromPenetration()`/
   * `trySnapToGround()` (the latter calls this method directly, so it excludes triggers for free).
   * An earlier version of this fix used the detach/reattach pair every call, mirroring
   * `AmmoCharacterControllerComponent`'s own sweeps - correct, but a real, measured regression: this
   * world-enclosing example's own map-bounds trigger (`Trigger3dEntity` around the whole playable
   * area) forced Bullet to regenerate that trigger's broadphase pairs - and re-run narrow-phase
   * collision detection against every one of the hundreds of real (non-box, triangle-mesh) static
   * bodies it overlaps - on every single reinsertion, not just an O(1) broadphase bookkeeping cost.
   * With `PlayerCharacterController`'s third-person camera-collision raycast calling `raycast()`
   * every tick, this repeated full pair regeneration measured at 300+ ms per simulated frame once a
   * player character existed - confirmed via isolated timing around `stepSimulation` itself, and
   * confirmed *not* proportional to detach/reattach call count against a synthetic scene of simple
   * box shapes (only real, complex mesh geometry reproduces it) - i.e. an inherent cost of repeatedly
   * reinserting a huge AABB against many real triangle-mesh bodies, not a bug in the detach/reattach
   * bookkeeping itself. The same reinsertion cost, paid many times per tick by every character's own
   * `recoverFromPenetration()`/`trySnapToGround()` calls (regardless of whether the camera raycast
   * above ever runs), is what made this worth fixing at every calling layer rather than just here -
   * see `detachTriggers()`'s own doc for the one remaining caller (`sweep()`) that still has to pay
   * it, for lack of a JS-filterable convex-sweep callback in this Ammo.js build. The post-filter
   * approach here touches the broadphase not at all, at the cost of Bullet reporting every hit along
   * the ray instead of just the closest (negligible - a ray typically crosses only a handful of
   * shapes).
   */
  raycast(options: RaycastOptions<Point3>): RaycastResult<Point3, AmmoRaycastHit> {
    if (!this._dynamicAmmoWorld) {
      return { hasHit: false };
    }
    const from = new Ammo.btVector3(options.from.x, options.from.y, options.from.z);
    const to = new Ammo.btVector3(options.to.x, options.to.y, options.to.z);

    const rayCallback = new Ammo.AllHitsRayResultCallback(from, to);

    // without groups the ray is in all of them, so it hits bodies of every group: Bullet's default
    // (group 0 only) would miss a body that doesn't interact with the main group
    rayCallback.set_m_collisionFilterGroup(
      options.collisionFilterGroups ? BitMask.pack(options.collisionFilterGroups, 16) : BitMask.full(16),
    );
    if (options.collisionFilterMask !== undefined) {
      rayCallback.set_m_collisionFilterMask(BitMask.pack(options.collisionFilterMask, 16));
    }
    this._dynamicAmmoWorld.rayTest(from, to, rayCallback);

    const result = this.closestNonTriggerHit(rayCallback, options.from);

    Ammo.destroy(from);
    Ammo.destroy(to);
    Ammo.destroy(rayCallback);

    if (!result.hasHit) {
      const solidHit = this.solidRayFallback(options);
      if (solidHit) {
        return solidHit;
      }
    }

    return result;
  }

  /**
   * Scans an `AllHitsRayResultCallback`'s collected hits (unsorted) for the closest one whose
   * resolved body is not an `AmmoTriggerComponent` - see `raycast()`'s own doc for why this replaces
   * a broadphase-level trigger exclusion. `m_hitFractions` is the ray parameter `t` (0 at `from`, 1
   * at `to`) for each parallel entry in `m_collisionObjects`/`m_hitPointWorld`/`m_hitNormalWorld` -
   * smaller is closer, and comparing fractions instead of recomputing distance per candidate avoids
   * doing that work for hits that turn out not to be the closest anyway.
   */
  private closestNonTriggerHit(
    rayCallback: Ammo.AllHitsRayResultCallback,
    from: Point3,
  ): RaycastResult<Point3, AmmoRaycastHit> {
    const objects = rayCallback.get_m_collisionObjects();
    const fractions = rayCallback.get_m_hitFractions();
    const count = objects.size();
    let bestIndex = -1;
    let bestFraction = Infinity;
    let bestBody: AmmoRaycastHit | undefined;
    for (let i = 0; i < count; i++) {
      const body = AmmoBodyComponent.nativeBodyReverseMap.get(Ammo.getPointer(objects.at(i))) as
        AmmoRaycastHit | AmmoTriggerComponent | undefined;
      if (isAmmoTrigger(body)) {
        continue;
      }
      const fraction = fractions.at(i);
      if (fraction < bestFraction) {
        bestFraction = fraction;
        bestIndex = i;
        bestBody = body;
      }
    }
    if (bestIndex === -1) {
      return { hasHit: false };
    }
    const hitPointAmmo = rayCallback.get_m_hitPointWorld().at(bestIndex);
    const hitNormalAmmo = rayCallback.get_m_hitNormalWorld().at(bestIndex);
    const hitPoint = { x: hitPointAmmo.x(), y: hitPointAmmo.y(), z: hitPointAmmo.z() };
    const hitNormal = { x: hitNormalAmmo.x(), y: hitNormalAmmo.y(), z: hitNormalAmmo.z() };
    const dx = hitPoint.x - from.x;
    const dy = hitPoint.y - from.y;
    const dz = hitPoint.z - from.z;
    return {
      hasHit: true,
      hitBody: bestBody,
      hitPoint,
      hitNormal,
      hitDistance: Math.sqrt(dx * dx + dy * dy + dz * dz),
    };
  }

  /**
   * Bullet's own `rayTest` (used above) can only compute an entry point when the ray *starts*
   * outside its target - once `options.from` is already inside (or has passed all the way through)
   * a convex shape, it finds nothing for that shape at all, from any distance further along the
   * same direction, not just while still inside it (verified empirically: a box shape stops being
   * hittable the instant `from` crosses into it, and stays unhittable for every `from` further past
   * it too). `Rapier3dWorldComponent.raycast` doesn't have this gap - it calls `castRay` with
   * `solid: true`, Rapier's own explicit "report a hit at zero distance on whatever contains the
   * ray's origin" mode - so the exact same query silently behaves differently depending on which
   * physics adapter a world is built with.
   *
   * This came up as a real, reproducible gameplay bug: `ObjectGrabController.tryGrab()` (see its
   * own doc) deliberately starts its pick-up ray a fixed distance in front of the holder's camera
   * to dodge a self-hit on the holder's own capsule - but that same fixed offset can just as easily
   * land *inside* a small grabbable prop sitting closer than that offset, which then became
   * silently ungrabbable on Ammo specifically (working fine on Rapier) the moment the player stood
   * close enough to it - exactly this gap.
   *
   * Fixed by mirroring Rapier's `solid` behavior here too: whenever the plain `rayTest` above found
   * nothing, run one discrete point-overlap probe (`btCollisionWorld.contactTest`, the same
   * discrete-overlap primitive `AmmoCharacterControllerComponent.recoverFromPenetration` already
   * uses for an unrelated reason - see its doc) against a throwaway zero-size collision object
   * placed exactly at `options.from`, and report whatever it overlaps as a hit at distance 0.
   *
   * **`options.collisionFilterGroups`/`collisionFilterMask` are only ever honored here as an
   * *extra* narrowing on top of Bullet's own default pair filtering, never as a way to widen it** -
   * verified empirically, not by reading Bullet's C++ source: `ContactResultCallback`'s own
   * `m_collisionFilterGroup`/`m_collisionFilterMask` fields (which is what its internal
   * `needsCollision` actually checks a candidate's real broadphase proxy against) have no exposed
   * setter on `ConcreteContactResultCallback` in this Ammo.js build - `set_m_collisionFilterGroup`/
   * `set_m_collisionFilterMask` are simply `undefined` on a constructed instance, unlike the same
   * two setters on `ClosestRayResultCallback` (used by the plain `rayTest` above) which do exist.
   * Registering the probe itself with matching group/mask bits via `addCollisionObject` doesn't
   * help either (tried and measured no effect) - only the *candidate's* proxy is ever consulted,
   * against the callback's own fixed default fields (`DefaultFilter`/`AllFilter` in stock Bullet).
   * Net effect: a candidate whose own `interactWithCollisionGroups` excludes this world's
   * default/main group (`mainCollisionGroup`, always group `0`) never reaches this fallback at all,
   * no matter what `options` asks for - an unusual configuration in practice (most bodies keep
   * interacting with the default group even after adding custom ones), and not one the reported
   * bug (`ObjectGrabController.tryGrab()`, which passes no filter at all, against a body left at
   * its own engine-wide default `ownCollisionGroups`/`interactWithCollisionGroups: 'all'`) ever hits
   * - so the manual check below still meaningfully narrows *down* from whatever Bullet's own coarse
   * default let through, it just can't rescue a candidate Bullet's fixed default already excluded
   * before this callback ever ran.
   */
  private solidRayFallback(options: RaycastOptions<Point3>): RaycastResult<Point3, AmmoRaycastHit> | null {
    const collisionWorld = this._dynamicAmmoWorld!;
    const requestedMask =
      options.collisionFilterMask !== undefined ? BitMask.pack(options.collisionFilterMask, 16) : null;
    const requestedGroup = options.collisionFilterGroups ? BitMask.pack(options.collisionFilterGroups, 16) : null;

    const probeShape = new Ammo.btSphereShape(1e-4);
    // `btCollisionObject` itself has no public constructor in this Ammo.js build ("no constructor
    // in IDL") - `btGhostObject` is a plain collision object with one, and nothing about actually
    // being a ghost type matters here (it's never added to the world, so never registered with the
    // ghost-pair callback either).
    const probe = new Ammo.btGhostObject();
    probe.setCollisionShape(probeShape);
    const transform = new Ammo.btTransform();
    transform.setIdentity();
    const origin = new Ammo.btVector3(options.from.x, options.from.y, options.from.z);
    transform.setOrigin(origin);
    probe.setWorldTransform(transform);
    const probePtr = Ammo.getPointer(probe);

    let hitBody: AmmoRaycastHit | undefined;
    let hitNormal: Point3 = { x: 0, y: 0, z: 0 };
    const callback = new Ammo.ConcreteContactResultCallback();
    (callback as unknown as { addSingleResult: (...args: number[]) => number }).addSingleResult = (
      cpPtr: number,
      colObj0WrapPtr: number,
      _partId0: number,
      _index0: number,
      colObj1WrapPtr: number,
    ) => {
      if (hitBody) {
        return 0;
      }
      const AmmoWP = Ammo as unknown as { wrapPointer<T>(ptr: number, type: { new (...args: never[]): T }): T };
      const wrap0 = AmmoWP.wrapPointer(colObj0WrapPtr, Ammo.btCollisionObjectWrapper);
      const weAreObject0 = Ammo.getPointer(wrap0.getCollisionObject()) === probePtr;
      const otherWrapPtr = weAreObject0 ? colObj1WrapPtr : colObj0WrapPtr;
      const otherWrap = AmmoWP.wrapPointer(otherWrapPtr, Ammo.btCollisionObjectWrapper);
      const otherPtr = Ammo.getPointer(otherWrap.getCollisionObject());
      const candidate = AmmoBodyComponent.nativeBodyReverseMap.get(otherPtr) as
        AmmoRaycastHit | AmmoTriggerComponent | undefined;
      if (!candidate) {
        return 0;
      }
      if (isAmmoTrigger(candidate)) {
        return 0;
      }
      if (requestedMask !== null && (BitMask.pack(candidate.ownCollisionGroups, 16) & requestedMask) === 0) {
        return 0;
      }
      if (requestedGroup !== null && (BitMask.pack(candidate.interactWithCollisionGroups, 16) & requestedGroup) === 0) {
        return 0;
      }
      hitBody = candidate;
      const cp = AmmoWP.wrapPointer(cpPtr, Ammo.btManifoldPoint);
      const n = cp.get_m_normalWorldOnB();
      // `m_normalWorldOnB` always points from object B towards object A - orient it to point from
      // the probe towards the thing it's overlapping, same convention `rayTest`'s own
      // `m_hitNormalWorld` uses, regardless of which side Bullet happened to put the probe on.
      const sign = weAreObject0 ? -1 : 1;
      hitNormal = { x: n.x() * sign, y: n.y() * sign, z: n.z() * sign };
      return 0;
    };

    try {
      collisionWorld.contactTest(probe, callback);
    } finally {
      Ammo.destroy(callback);
      Ammo.destroy(origin);
      Ammo.destroy(transform);
      Ammo.destroy(probe);
      Ammo.destroy(probeShape);
    }

    if (!hitBody) {
      return null;
    }
    return {
      hasHit: true,
      hitBody,
      hitPoint: { ...options.from },
      hitNormal,
      hitDistance: 0,
    };
  }

  dispose(): void {
    this.afterTick$.complete();
    Ammo.destroy(this._dynamicAmmoWorld);
    Ammo.destroy(this.solver);
    Ammo.destroy(this.broadphase);
    Ammo.destroy(this.dispatcher);
    Ammo.destroy(this.collisionConfiguration);
    this._dynamicAmmoWorld = this.solver = this.broadphase = this.dispatcher = this.collisionConfiguration = undefined;
  }
}
