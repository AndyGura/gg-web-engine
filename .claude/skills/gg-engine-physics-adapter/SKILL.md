---
name: gg-engine-physics-adapter
description: Create or modify a physics-engine adapter package for gg-web-engine (packages/ammo, packages/rapier2d, packages/rapier3d, packages/matter, or a new one such as box2d/jolt/planck). Use when the task is to implement core's physics-world interfaces against a specific physics library.
---

# Building a physics adapter package

A physics adapter package makes a third-party physics library satisfy `@gg-web-engine/core`'s 2D
or 3D physics interfaces so it can plug into `Gg2dWorld`/`Gg3dWorld` as `physicsWorld`. Read
`gg-engine-core-development`'s "TypeDocRepo" section first — every type here plugs into that
generic pattern.

## Decide dimensionality first

Implement either the `3d/components/physics/*` interfaces (see `packages/ammo`, `packages/
rapier3d`) or the `2d/components/physics/*` ones (see `packages/matter`, `packages/rapier2d`) from
`packages/core/src`.

The 2D and 3D interfaces are strict counterparts (see `gg-engine-core-development`'s "2D is a
strict counterpart of 3D" section): a 2D adapter implements the same members with the same
semantics and the same units as a 3D one - meters, kg, seconds, m/s², N - differing only in
`Point2` vs `Point3` and a scalar angle vs a quaternion. A native engine that is not meter-native
(matter-js solves best with bodies tens of units across) converts at the adapter boundary with one
private constant, on every quantity crossing it (sizes, positions, velocities, forces, torques,
raycasts, character-controller tuning), and never exposes its native unit through the interface -
see `packages/matter` for the pattern.

## File layout (mirror the closest existing adapter)

```
packages/<lib>/
  src/
    index.ts                            # barrel export
    types.ts                            # concrete PhysicsTypeDocRepo(2D|3D) for this lib
    <lib>-factory.ts                    # implements IPhysicsBody(2d|3d)ComponentFactory
    components/
      <lib>-world.component.ts          # implements IPhysicsWorld(2d|3d)Component
      <lib>-body.component.ts           # optional shared base for rigid body + trigger
                                         #   (transform sync, native-pointer reverse map — see ammo)
      <lib>-rigid-body.component.ts     # implements IRigidBody(2d|3d)Component
      <lib>-trigger.component.ts        # implements ITrigger(2d|3d)Component
      <lib>-raycast-vehicle.component.ts  # 3D only: implements IRaycastVehicleComponent
      <lib>-character-controller.component.ts  # 3D only: implements ICharacterController3dComponent
```

## The TypeDocRepo you must define

```typescript
export type <Lib>PhysicsTypeDocRepo = {
  factory: <Lib>Factory;
  rigidBody: <Lib>RigidBodyComponent;
  trigger: <Lib>TriggerComponent;
  // 3D only:
  raycastVehicle?: <Lib>RaycastVehicleComponent;
  characterController?: <Lib>CharacterControllerComponent;
};
```

## World component — the core of the adapter

`IPhysicsWorldComponent<D, R, PTypeDoc>` requires:

- `readonly backendName` — a short, stable library name (`'ammo'`, `'rapier3d'`, `'rapier2d'`,
  `'matter'`), one constant per adapter; the dev console's `worlds`/`world` commands show it.
- `readonly factory` — throw core's `notInitializedError(component, 'physicsWorld', action, reason?)`
  from the getter if accessed before `init()` completes (see `AmmoWorldComponent.factory`); it
  tells the app to `await world.init()`, and `reason` says why init is asynchronous (a WASM module).
  Any other native-handle getter (`nativeWorld`, `eventQueue`) and any `addToWorld` that would hand
  a not-yet-created native world to the library (`MatterWorldComponent.requireMatterWorld`) throws
  the same error instead of a `TypeError` from inside the native library.
- `gravity` — plain `Point2`/`Point3` getter/setter in m/s² (default `{x: 0, y: 9.82}` in 2D,
  screen Y down; `{x: 0, y: 0, z: -9.82}` in 3D), translated to the native representation on write.
  The getter returns exactly what was set - never scale it on the way in or out: core's
  `CharacterController(2d|3d)Entity` integrates `physicsWorld.gravity` itself, in the same unit as
  the positions it moves. Settable before `init()`: store it and apply it when the native world is
  created - the setter checks the private native field (`this._nativeWorld`), never a getter that
  throws before init. Core reads `gravity` to tell a 2D physics world from a 3D one (a `z`
  component), so a 3D world's gravity always has `z` and a 2D world's never does.
- `added$` / `removed$` (RxJS `Subject`) and a `children` array kept in sync by subscribing to your
  own `added$`/`removed$` in the constructor:
  ```typescript
  constructor() {
    this.added$.subscribe(c => this.children.push(c));
    this.removed$.subscribe(c => this.children.splice(this.children.indexOf(c), 1));
  }
  ```
- `mainCollisionGroup` — the default group every body gets.
- `async init()` — do **all** async/native setup here (WASM module loading for Ammo/Rapier,
  world/dispatcher/broadphase/solver construction), not in the constructor. This is where
  `this._factory` and any loader get instantiated.
- `simulate(delta: number)` — `delta` arrives in **milliseconds**; most native engines step in
  seconds, so convert (`delta / 1000`) before calling the native step function. Whatever the
  adapter hands the native engine per step must give the same result at any frame rate: a value
  the engine applies once per step (or per internal substep) as an *impulse* has to be converted
  from the force the core API speaks in with that step's length, every step. The raycast vehicle
  is where this bites: `IRaycastVehicleComponent.applyEngineForce`/`applyBrake` are both Newtons
  per wheel, but Bullet's `btRaycastVehicle` and every port of it (Rapier's
  `DynamicRayCastVehicleController`) take the engine force as a force and the **brake as the
  maximum impulse of one step** (`updateFriction` clamps the wheel's rolling impulse to it). Store
  the brake force in the component and set the native brake to `force × step length` right before
  each native step - `AmmoWorldComponent.simulate()` calls
  `AmmoRaycastVehicleComponent.prepareStep(subStep)` before `stepSimulation`,
  `Rapier3dRaycastVehicleComponent.stepVehicleController(dt)` does it before `updateVehicle`. Passed
  through unconverted, the same brake value braked 3.4 g at 50 FPS and 5 g at 144 FPS on Ammo, and
  in direct proportion to the frame rate on Rapier. A wheel's suspension force cap
  (`WheelOptions.maxSuspensionForce`, default `defaultMaxSuspensionForce(chassisMass)` from core)
  must be set on the native wheel too - Bullet's and Rapier's own 6000 N per wheel bottoms a
  1.5 t car out at ~1.6 g.

  Step the native world in substeps no longer than ~10 ms (`n = ceil(dt / maxStep)` steps of
  `dt / n`, nothing carried over to the next call - see `AmmoWorldComponent.fixedTimeStep`'s doc
  for why not an accumulator): one native step per frame makes every explicit per-step model
  (suspension springs, tyre friction, contact correction) depend on the frame rate. Anything set
  once per tick then has to hold for every substep: per-step impulses converted with the substep
  length, a native event queue that clears itself before each step read after every step (deliver
  the events after the last one), and a position-driven kinematic body's per-tick target spread over
  the substeps (see `gg-engine-physics-adapter-rapier`'s substep notes for both).
- `registerCollisionGroup()` / `deregisterCollisionGroup(group)` — maintain a pool of group IDs;
  respect any hard limit the engine imposes (Ammo's bitmask caps at 16 groups — see
  `AmmoWorldComponent.registerCollisionGroup`, which throws once exhausted) and throw a clear error
  on exhaustion rather than silently reusing IDs.
- `raycast(options: RaycastOptions<D>): RaycastResult<D, PTypeDoc['rigidBody'] | PTypeDoc['characterController']>`
  — run the native raycast, skip triggers, resolve the native hit handle back to your rigid body or
  character controller component via a reverse map (native pointer/handle → component instance),
  and populate `hitPoint`/`hitNormal`/`hitDistance`. With neither filter given the ray hits bodies of
  every group (Bullet's default ray filter is group 0 only, so Ammo sets the full mask itself).
  Bodies and triggers created without groups own and interact with the main group only, and
  `'all'` means all 16 groups; the shared contract suite checks all of this.
  Return `{ hasHit: false }` cleanly if the world isn't initialized or nothing was hit.
  `RaycastOptions` only ever supports **group/mask filtering** (`collisionFilterGroups`/
  `collisionFilterMask`, both `CollisionGroup[]` - plain numeric bit-indices, no `'all'` sentinel
  the way `IBodyComponent`'s own group setters have one) - there is no identity-based "exclude this
  exact body" parameter anywhere in the interface, even on engines whose native raycast API does
  support one (confirmed for Rapier: `castRay` accepts `filterExcludeCollider`/
  `filterExcludeRigidBody`, but the wrapper here only ever threads the group bitmask through). Left
  unfiltered, a raycast hits *everything* registered in the world, including the very body that
  issued it if that body happens to sit on/near the ray's own path - this bit a caller two ways
  already, not just adapter code: `AmmoCharacterControllerComponent`'s own internal sweep self-hits
  (see `gg-engine-physics-adapter-ammo`) and, at the app level, `PlayerCharacterController`'s third-person
  camera raycast starting from a point on the player's own capsule centerline and immediately
  self-hitting at ~0 distance (collapsing the camera onto the character - regression, found live in
  the rapier3d example). The general-purpose fix used at the app level (no interface change) was
  geometric, not group-based: nudge the ray's start point outward past the character's own radius
  along its direction first, then add that offset back onto the reported hit distance - the same
  "start just outside my own shape" trick `CharacterController3dEntity.tryStandUp`'s self-raycast
  already used. Keep this in mind before adding any new raycast call that might originate on or near
  a body already in the world.

  That same "start just outside my own shape" trick has its own sharp edge, found via `tryStandUp`
  itself: the small margin it adds only stays *outside* every other body too as long as the position
  it's measured from is settled/at rest. A thin ray probe checked every tick against a position that's
  still actively moving (e.g. a character rising through a jump) can, on the one tick its natural,
  entirely legitimate approach happens to land within that same tiny margin of a nearby obstacle -
  *before* `move()`'s own sweep has even engaged to block it - have its start point already inside
  that obstacle, and a ray beginning inside a shape never registers an entry hit against it. This
  produced a real, live bug: jumping while crouched under a ceiling too low to stand under stood the
  character up mid-jump and clipped it into the ceiling, on backends whose per-tick movement happened
  to land in that exact window. Swapping which end of the ray is the "safe" one doesn't generally fix
  this either - a sufficiently thick obstacle can just as easily embed the *other* end instead (a
  ceiling several times thicker than the probe's own range will contain both candidate endpoints at
  once for a wide band of positions, not just right at contact). The fix that actually held: never run
  a check like this against a position that might still be mid-flight - `tryStandUp` is now only
  attempted while `isGrounded`, retrying automatically once grounded again rather than against an
  airborne, actively-changing position. Worth remembering for any future self-raycast check driven off
  a kinematic character's live position while it's mid-`move()`, not just this one.
- `dispose()` — explicitly destroy every native handle (solver, broadphase, dispatcher, collision
  configuration, the world itself). WASM-backed engines (Ammo, Rapier) do **not** garbage-collect
  native memory automatically — leaving this out leaks.

## Rigid body / trigger components

Both must implement `IPositionable(2d|3d)` (position/rotation proxied to the native body) plus
`IRigidBodyComponent`/`ITriggerComponent`. Shared transform-sync and native-handle bookkeeping
(e.g. a `nativeBodyReverseMap` from native pointer to component instance, used by `raycast`) is
worth factoring into a common base component — see `AmmoBodyComponent` shared by
`AmmoRigidBodyComponent` and `AmmoTriggerComponent`.

A rigid body component (not a trigger — `mass`/`friction`/`restitution`/`ccd` aren't meaningful for
a sensor-only trigger) must also implement `get bodyOptions(): Readonly<BodyOptions>` — the exact
`BodyOptions` (`bodyType`/`mass`/`restitution`/`friction`/`ccd`, plus the already-live
`ownCollisionGroups`/`interactWithCollisionGroups`) this body was actually constructed with, read
back regardless of how the body was built. Since this engine's public API never lets any of
`bodyType`/`mass`/`restitution`/`friction`/`ccd` change after construction (no setter exists for
any of the five, here or on any concrete component), it's correct to read `mass`/`friction`/
`restitution` live off the native body when the native engine exposes a getter for them (more
accurate than echoing the request, since a native engine's own defaults may differ from an unset
option — see Ammo's/Matter's `bodyOptions` in `gg-engine-core-development`'s own section on this
getter) and to fall back to a plain stored constructor field for anything the native engine has no
live query for at all (Ammo's/Matter's `bodyType`/`ccd`, since Bullet's CCD setup is a derived
swept-sphere radius rather than a boolean, and matter-js has no kinematic/CCD concept whatsoever —
see that same section for the concrete pattern each existing adapter follows). This getter exists
so `LevelLoader.serializeEntity`'s live serializers (`gg-engine-level-json`) can reconstruct a
`"Primitive"`/`"Trigger"` `EntityJson` from any live entity, not just one built through the level
loader itself — see that skill's own section on this.

**A dynamic body's `position`/`rotation`/`linearVelocity`/`angularVelocity` setters must wake a
sleeping body.** Every native engine deactivates ("sleeps") a dynamic body that's been at rest for a
while, as a performance optimization - and every native engine's own simulation step skips a sleeping
body's island entirely regardless of what raw transform/velocity values sit in its memory, so a
setter that writes the new value straight through without also forcing reactivation has that write
silently never take effect until something else (e.g. a collision) wakes the body up first. Confirmed
in both `packages/ammo` (`nativeBody.activate(true)`, missing entirely - Bullet's
`setLinearVelocity`/`setWorldTransform` etc. don't imply activation on their own) and
`packages/rapier3d` (`setLinvel`/`setTranslation`/etc. take an explicit trailing `wakeUp: boolean`
argument, which this adapter had wired to `false`) - found live via `Grabbable3dEntity` (core): a
prop resting on a pedestal long enough to fall asleep completely ignored every per-tick
`updateHold()` velocity write and stayed frozen in place, even though the component's own
`linearVelocity` getter correctly read back whatever was just set - until something else physically
bumped it awake first, after which it worked normally. Any new adapter's rigid-body setters must
force-wake the native body on every write, not just at creation; write a regression test that lets a
body actually fall asleep (simulate at rest, with gravity zeroed, until the native "is
active"/"is sleeping" query flips) before asserting a subsequent `linearVelocity`/`position` write
actually moves it - a test that never lets the body sleep in the first place cannot catch this.
Checked empirically and found *not* to apply to `packages/matter`: `matter-js`'s `Engine.create()`
defaults `enableSleeping` to `false` and this adapter never overrides it, so a body never actually
enters a sleeping state *on its own* under the current setup, regardless of how long it rests - see
`gg-engine-physics-adapter-matter` for the one-line pointer on what changes if a future change ever
turns that flag on.

**`IRigidBodyComponent` also exposes an explicit `get isSleeping(): boolean`/`wakeUp(): void`/
`sleep(): void` trio**, independent of the automatic-wake-on-write behavior above. `isSleeping`
always reports `false` for a static body, and `wakeUp()`/`sleep()` are no-ops on one - sleeping is
only ever a dynamic-body concept. Map these onto whatever native activation-state/sleep query and
mutators the engine already exposes for exactly this purpose (Bullet's `isActive()`/`activate(true)`/
`setActivationState`/`forceActivationState`; Rapier's `RigidBody.isSleeping()`/`.wakeUp()`/`.sleep()`;
matter-js's `body.isSleeping`/`Matter.Sleeping.set(body, flag)`) rather than trying to derive them
from anything else. A body's own debug-view `sleeping()` closure (part of
`DebugBody(2D|3D)Settings`'s `RIGID_DYNAMIC` variant) should read this same `isSleeping` getter
rather than querying the native engine a second, separate way, so there is exactly one source of
truth for "is this body asleep" inside a given adapter.

Every adapter's `sleep()` forces the native body to sleep immediately, regardless of whether that
engine's own automatic/inactivity-driven sleeping is currently enabled at all (confirmed for Rapier
and for matter-js's `Sleeping.set` specifically - an explicit call writes the sleep flag directly and
the engine's own per-body step-skip check reads that flag unconditionally, not gated behind whatever
setting controls *automatic* sleep-from-rest). This is what makes `sleep()`/`wakeUp()`/`isSleeping`
independently testable without ever needing a body to actually go idle long enough to fall asleep on
its own - a regression test can call `sleep()` directly and assert `isSleeping` flips, rather than
simulating at rest for many ticks the way the automatic-wake-on-write regression test above has to.

The one adapter-specific asymmetry worth knowing before relying on this: every adapter's existing
`position`/`rotation`/`linearVelocity`/`angularVelocity` setters wake a sleeping dynamic body on
write (per the automatic-wake behavior described above) **except `packages/matter`'s**, whose
setters preserve whatever sleep state the body was already in - not a bug, just a consequence of
matter-js's plain-field writes (`Body.setPosition`, etc.) never touching the sleep flag the way
Bullet's `activate(true)`/Rapier's `wakeUp: boolean` argument do. A caller that must write one of
those four members on a body without waking it should call `sleep()` again right after the write, on
every adapter - harmless on the three adapters where the write already wakes the body (it just
re-sleeps it), and load-bearing on `packages/matter` (where the write never woke it in the first
place, but calling `sleep()` afterward keeps the intent explicit and adapter-agnostic rather than
relying on which adapter happens to be active).

**Forces and impulses.** A rigid body component implements `applyForce(force, worldPoint?)`,
`applyImpulse(impulse, worldPoint?)`, `applyTorque(torque)` and `applyTorqueImpulse(torqueImpulse)`
(Newtons, N·s, N·m, N·m·s - a torque is a `Point3` in 3D, a signed scalar in 2D). The contract every
adapter upholds, tested the same way in each (`*-rigid-body-forces.spec.ts`: a 10 N force on a 2 kg
sphere re-applied for 60 ticks of 1/60 s gives 5 m/s; a force applied once changes nothing after the
second `simulate()`; an impulse of 4 N·s gives 2 m/s at once; a torque over one second equals the
same torque impulse; a force at a point off the centre spins the body; a static body ignores all
four; a force wakes a sleeping body):

- A force/torque acts during the **next `simulate()` call only, for every substep of it**, then is
  gone - a continuous force is re-applied every tick by the caller. Bullet and matter-js already
  work this way (both accumulate and clear after their step); Rapier keeps an added force until
  `resetForces`/`resetTorques`, so the Rapier adapters register the body in the world's
  `forcedBodies` set and reset it after the last substep of `simulate()`. Whatever the engine does,
  a force must not be re-added per substep (it would stack) and must not survive the call.
- An impulse changes the velocity at once (`J / m`, `L / I`), with no `simulate()` in between. An
  engine with no impulse call (matter-js) writes the velocity delta directly.
- A `worldPoint` is in world coordinates. Bullet's `applyForce(force, rel_pos)` takes the point
  relative to the centre of mass (and has no `applyCentralForce` in this embind build - a zero
  `rel_pos` does the same); Rapier's `addForceAtPoint`/`applyImpulseAtPoint` and matter-js's
  `Body.applyForce(body, position, force)` take the world point.
- All four wake a sleeping body and are no-ops on a static/kinematic body or one not in a world.
- An engine with its own units (matter-js integrates `force / mass * dt²` with `dt` in
  milliseconds) converts - see `gg-engine-physics-adapter-matter`.

**Triggers** are sensor colliders with no collision response that emit enter/exit events; wire the
native engine's collision-event mechanism into an RxJS-based interface matching
`ITriggerComponent`, enabling the native "collision events" flag on the collider at creation time
(see `Rapier2dFactory.createTrigger` calling `colliderDescr.setActiveEvents(ActiveEvents.
COLLISION_EVENTS)`). Two requirements a native mechanism may not meet on its own:

- **Overlap means the shapes overlap** (touching or one fully inside the other), not their
  bounding boxes. A broadphase pair list (AABB overlaps) is only a candidate list: a box trigger
  rotated 45 degrees must not fire for a body in its bounding box's corners, nor a two-box
  L-shaped `COMPOUND` for one in the empty quadrant of its bounding box. If the engine only hands
  out broadphase pairs, run a narrowphase test on each. A `MESH` shape is a surface with no inside,
  so a `MESH` trigger reports only bodies crossing its triangles; `createTrigger` calls core's
  `warnIfMeshTrigger(descriptor)` to say so.
- **One enter and one leave per body**, however many parts touch. An engine reporting events per
  collider pair reports a `COMPOUND` trigger (or body) once per touching part; count touching pairs
  per body and emit on 0 -> 1 and 1 -> 0, the way a rigid body's `onCollisionStart`/`onCollisionEnd`
  already must.

Specs for both belong in `<lib>-trigger.component.spec.ts` (a rotated box, an L-shaped compound, a
body crossing from one compound part into the other).

### Collision events

A rigid body component exposes `onCollisionStart: Observable<CollisionEvent<D, RigidBody>>` and
`onCollisionEnd: Observable<RigidBody | null>`, fired for a real (non-sensor) contact only - a
trigger overlap never reaches these, only `ITriggerComponent.onEntityEntered`/`onEntityLeft` (see
the **Triggers** paragraph above). `CollisionEvent` carries `otherBody`, `position` (world-space
contact point), `normal` (pointing away from *this* body towards `otherBody`), `relativeVelocity`
(`otherBody`'s velocity relative to this one), and `impulse` (see `CollisionEvent`'s own doc in
`packages/core` for exactly what each field guarantees across adapters and what it doesn't).

Every adapter must uphold the same invariants regardless of how the native engine itself reports a
pair:

- **Reciprocal, not one-sided.** Both bodies in a pair get their own `onCollisionStart`/
  `onCollisionEnd` event for the same contact, oriented from their own side (`normal`/
  `relativeVelocity` negated between the two, `position`/`impulse` identical). A native engine that
  only reports a pair once per step (matter-js's single `collisionStart` engine event, e.g.) must
  still synthesize both sides' events from that one report - see `MatterWorldComponent.
  handleCollisionStart` for the pattern (and its doc comment for a worked-out normal-direction
  gotcha specific to matter-js's own convention).
- **One start and one end per body pair, not per collider pair.** An engine that reports contacts
  per collider (a `COMPOUND` body flattened into one collider per part) reports a body touching
  another with two parts as two starts, and a stop whenever one part lets go while the other still
  touches. Count the touching collider pairs per partner and emit `onCollisionStart` only on 0 → 1
  and `onCollisionEnd` only on → 0 (see `Rapier3dRigidBodyComponent.collidingWith`); never drop a
  native start (fall back to approximate geometry when the engine has no manifold for it), or the
  count goes out of step with the stops. Core's `RaycastVehicle3dEntity.impact$` relies on this to
  fire once per hit. The 3D contract suite drops a two-box compound onto a floor and checks starts
  and ends alternate.
- **One component per native body.** A component built on another one's native body (a raycast
  vehicle on its chassis) adds and removes that body itself and never adds the component it was
  built from: both in the world would put two components for one body in `children` and
  `added$`/`removed$`, and a trigger reacting to `removed$` would report the one without an entity.
  The 3D contract suite's `raycast vehicle` block checks `added$`/`removed$` name only the vehicle
  and that collision events on both sides name the vehicle.
- **Deliver collision events after the step, and count both sides before emitting to either.**
  Subscribers remove and re-add bodies (a pickup removing what it caught), which must not happen
  while the native engine is still inside its step: collect the step's events (reading contact
  data right away) and run the notifications once `simulate()`'s native step has returned, each
  checking both bodies are still in the world under the native body they were reported with -
  right before *each* side's emission, since the first side's subscriber may remove the second.
  Update both sides' contact bookkeeping before either subscriber runs, so a body removed from
  inside the first side's callback already knows the pair and `removeFromWorld` gives the
  survivor its `onCollisionEnd(null)`. Every shipped adapter does this (`pendingCollisionEvents` in
  `packages/matter`, `collectCollisionEvents(out)` in the rapier packages, with
  `trackCollisionStart`/`emitCollisionStart` and `trackCollisionEnd`/`emitCollisionEnd` on the
  bodies).
- **Self-collision guard.** A compound body's own sub-colliders can resolve to the *same* component
  on both sides of a reported pair - that must never reach `onCollisionStart`/`onCollisionEnd`, or
  a body would appear to collide with itself. Skip the pair whenever both sides resolve to the same
  component instance (see `Rapier3dWorldComponent.collectCollisionEvents`'s `comp1 === comp2`
  check, mirrored in `packages/rapier2d`).
- **`onCollisionEnd(null)` means "removed mid-contact", and only the survivor hears it.** When a
  body is removed from the world while still touching others, the native engine typically never
  emits a native collision-stop event for a collider that's simply gone - so `removeFromWorld` must
  walk that body's own still-active-contacts bookkeeping and explicitly call the *other* body's
  `onCollisionEnd` with `null` (not a dangling reference to the now-gone body). Critically, this
  only ever fires on the **surviving** partner's stream - the body being removed must never also
  emit its own `onCollisionEnd` for that same separation, since it isn't "this body's contact
  ending", it's "this body vanishing out from under its partner". See `Rapier3dRigidBodyComponent.
  removeFromWorld`/`MatterRigidBodyComponent.removeFromWorld` for the pattern, and
  `gg-engine-physics-adapter-rapier` for a bug this exact asymmetry caught in `packages/rapier2d`.
- **Complete the Subjects on dispose.** `onCollisionStart$`/`onCollisionEnd$` (and a trigger's own
  `onEnter$`/`onLeft$`) are ordinary RxJS `Subject`s owned by the component - `dispose()` must call
  `.complete()` on all of them, the same as any other RxJS-based component in this engine. A
  trigger's `dispose()` must complete its own `onEnter$`/`onLeft$` *and* still call `super.dispose()`
  for the inherited collision subjects - forgetting either half leaves an app-side subscriber
  waiting forever for a `complete` that never comes.

For the exact per-library recipe (which native event/query API to hook, how contact
geometry/impulse is actually extracted, ordering quirks), see the already-implemented adapters'
own skills: `gg-engine-physics-adapter-ammo`, `gg-engine-physics-adapter-rapier`,
`gg-engine-physics-adapter-matter`.

## Raycast vehicle component (3D only): live wheel grip

`IRaycastVehicleComponent.setWheelFrictionSlip(wheelIndex, frictionSlip)`/`getWheelFrictionSlip`
change a wheel's `WheelOptions.frictionSlip` on the live vehicle (Bullet: `getWheelInfo(i)
.set_m_frictionSlip`, Rapier: `setWheelFrictionSlip`). An adapter that rebuilds its native vehicle
on re-add from stored wheel options (Rapier) updates the stored options too, so the value survives
`removeFromWorld`/`addToWorld`. `GgCarEntity` relies on this for a handbrake that lets the rear
tyres slide and for surface changes, instead of reaching into the backend.

## Raycast vehicle component (3D only): wheel ground offset

`setWheelGroundOffset(wheelIndex, meters)`/`getWheelGroundOffset` make a wheel meet the ground as if
it were `meters` higher along the suspension axis. Neither shipped engine can change a ray's hit
distance, so both adapters lower the wheel's native chassis connection point by the offset instead
(Bullet `set_m_chassisConnectionPointCS`, Rapier `setWheelChassisConnectionPointCs`). The ray keeps
its length and direction, so it hits the same ground point `meters` sooner. The suspension length,
spring and damper forces, travel limits and contact all follow the raised ground.

World-space results are then moved back up by the offset along the chassis' up axis:

- `getWheelContact`'s point (the normal stays as it is);
- the wheel centre in `getWheelTransform`, where it is derived from the shifted connection point.
  Ammo does this; Rapier builds the centre from the unshifted connection point and the native
  suspension length, which already lands on the raised ground.

Store the requested offset and apply it to the native wheel right before the native step
(`prepareStep`/`stepVehicleController`), so the corrections always use the offset of the last cast.
Don't touch the native wheel while the requested and applied values are equal: an offset of `0` must
leave the vehicle exactly as it was. The contract suite checks this by running the same car in two
worlds, one given `0` every tick, and comparing poses exactly. A wheel added to a rebuilt native
vehicle starts at an applied offset of `0`. The forces stay at the ray's real hit point, as the
interface doc says.

Test with a twist rather than a full bump. One raised wheel on a car with four equal springs
compresses that spring and its diagonal by a quarter of the offset and extends the other two by a
quarter (both engines agree), while the drawn wheel and the contact point rise by the full offset.

## Raycast vehicle component (3D only): wheel contact

`IRaycastVehicleComponent.getWheelContact(wheelIndex)` returns a `WheelContact` (contact point,
ground normal, steered world axle in the ground plane, chassis velocity at the contact point, its
component along the axle as `sideSlipSpeed`, suspension force in Newtons, `skid`) for a wheel
touching the ground after the last `simulate()`, and `null` in the air, for an index that is not a
wheel, or while the vehicle is out of the world. Read the contact point, normal, suspension force,
the wheel's maximum suspension force and `skid` from the native wheel and pass them, with the
steering the last step used, the chassis rotation, velocities and world centre of mass, to core's
`buildWheelContact`, which
derives the rest the same way for every adapter (axle projected onto the contact plane, velocity
lever arm, suspension force clamped to `[0, max]` - engines store the spring force before they
clamp it). Every input must describe the chassis at the same moment, the step that produced the
contact: record each wheel's steering right before the native step (the app may steer again before
it reads the contact), and an engine whose vehicle update casts the wheel rays before the step moves
the chassis has stored world-space points from the old pose. Rebuild the wheel's ray from the
chassis' current pose and the wheel's chassis-space connection point and direction instead: its
hard point places the wheel for `getWheelTransform`, and the contact point is where that ray meets
the ground plane the cast found (the ground doesn't move with the chassis; carrying the stored point
rigidly and projecting it straight onto the plane is only right while the ray is parallel to the
normal). Read the chassis pose from the native body on every call rather than
caching it between steps: a cache misses any pose write that bypasses the component's setters.
Wheel contact state must not outlive the pose it was cast from: a removed vehicle, a disposed one
(without touching freed native handles), a re-added one before its first step and one after
`resetSuspension()` (a teleport: `resetMotion()`/`RaycastVehicle3dEntity.resetTo`) before its next
step all report no contact, through `isWheelTouchesGround` too, and after `resetSuspension()`
`getWheelTransform` hangs every wheel at its suspension rest length. Every wheel-indexed method
ignores an index that is not a wheel (setters do nothing, `isWheelTouchesGround` is `false`): a
native library that doesn't check it reads or writes memory past its wheel array.
`skid` is the native "share of the needed grip the tyre gave" where the library reports one, `null`
where it does not; never invent it from other values. A wheel "on the ground" flag that some later
call resets (a wheel-transform update) can't be the contact test: entities read the wheel
transforms every tick after the step. The 3D contract suite (`raycast vehicle`) checks units and
axes: the loads of a resting car add up to its weight, a slide toward the car's right is positive,
the steered axle turns with the steering and stays perpendicular to the normal on a rolled chassis,
a low `maxSuspensionForce` caps the force the engine applies (the chassis bottoms out) and the
reported force, wheels and contact points stay under their chassis corners at 30 m/s, contact
points stay on the ground while the chassis drops onto its springs and on the wheel's ray while a
rolled chassis lands sliding sideways, steering set after the step leaves the axle alone, contacts
survive a `getWheelTransform` call, none are reported after removal, disposal, a re-add or a
`resetMotion()` teleport before the next step (whose wheels hang at rest length), and an index past
the wheels changes nothing and reports no ground.

## Character controller component (3D only)

`ICharacterController3dComponent` (`packages/core/src/3d/components/physics/i-character-controller-3d.component.ts`)
is a capsule-shaped kinematic "move and collide" primitive, parallel to `IRaycastVehicleComponent`.
Its defining constraint: **`move(desiredTranslation)` must be fully synchronous** — `position`,
`rotation`, `isGrounded` and `groundNormal` must already reflect the result by the time `move()`
returns, with no dependency on a later `IPhysicsWorld3dComponent.simulate()` call. All gravity/jump/
speed integration lives once, backend-agnostically, in core's `CharacterController3dEntity`, which
calls `move()` once per tick with the full desired displacement already computed (including any
vertical/jump/gravity component) — the adapter component must not apply any gravity of its own.

For a WASM/native engine whose usual character-controller pattern is "stage a kinematic move, then
resolve it as part of the next `world.step()`" (Rapier, and likely others), reconcile that with the
synchronous contract like this (see `Rapier3dCharacterControllerComponent`):

- Build the character from an actual kinematic rigid body (`RigidBodyDesc.kinematicPositionBased()`
  or equivalent) with the shape collider attached — reuse the adapter's existing `CAPSULE` mapping
  from `createColliderDescr` rather than duplicating it.
- Inside `move()`, run the engine's own sweep/collision-resolution call (Rapier:
  `KinematicCharacterController.computeColliderMovement` → `computedMovement()`/
  `computedGrounded()`), then apply the resulting position with an **immediate** transform setter
  (Rapier: `RigidBody.setTranslation(next, true)`, not `setNextKinematicTranslation` alone — the
  "next kinematic" family of setters only takes effect once a subsequent `world.step()` integrates
  it, which would violate the synchronous contract). Call both if the engine offers it: the
  immediate setter for correctness right now, and the "next kinematic" one too so dynamic bodies the
  character pushes still get a reasonable velocity estimate whenever the next real `world.step()`
  does run — this is a nice-to-have, not load-bearing.
- After moving the body directly (in `move()`, and in any `position`/`rotation` setter), explicitly
  propagate that change to the collider/broad-phase state the engine's sweep query reads, without
  running a full simulation step. Check the exact API name at the pinned version — see
  `gg-engine-physics-adapter-rapier` for the Rapier-specific case, since it has changed across
  releases and easy-to-find example code may reference a newer/older name than what's actually
  pinned.
- Ground normal: most engines' character controllers don't expose a single "the ground normal" —
  only a list of per-obstacle collisions from the last sweep, each with its own contact normal.
  Best-effort approach: scan those collisions for one whose normal points roughly along `up` (i.e. a
  floor, not a wall) and use that; fall back to plain `up` if grounded with no such collision on
  record (e.g. snapped to ground without an explicit sweep hit that tick), or `null` if not grounded.
  Document this as a known limitation rather than chasing exactness. Precision here matters more than
  it might look: `CharacterController3dEntity` re-derives its own "is this actually stable footing"
  decision from `groundNormal` every tick (comparing its angle against `maxSlopeClimbAngleRad` itself,
  regardless of what this component's own `isGrounded` says) and integrates gravity as a **full 3D
  vector** rather than just its component along `up` - so reporting `isGrounded: true` with a
  `groundNormal` steeper than the configured limit doesn't get a character stuck floating in place,
  but it does mean an adapter that reports a wrong-but-walkable-looking normal there will make the
  entity treat a too-steep surface as stable footing instead of sliding off it.
- `up`/`maxStepHeight`+`minStepWidth`/`maxSlopeClimbAngleRad`/`snapToGroundDistance` map directly onto
  whatever setup calls the native controller exposes (Rapier: `setUp`, `enableAutostep(maxHeight,
  minWidth, includeDynamicBodies)`, `setMaxSlopeClimbAngle`, `enableSnapToGround(distance)` — skip
  the autostep/snap-to-ground calls entirely when the corresponding option is `0`/falsy rather than
  passing a zero value through, since "enabled with distance 0" and "disabled" are not obviously the
  same thing to every engine).
- Rotation: verify (don't assume) whether the native engine's sweep test is orientation-sensitive for
  this shape. A capsule aligned with `up` has an identical collision footprint at any yaw, so setting
  the body's own rotation is purely so a debug view / anything reading the native transform directly
  stays in sync with a caller-driven yaw (e.g. camera-driven) — it should have zero effect on
  `move()`'s sweep results. Confirm this holds for the specific engine rather than taking it on faith.
- `children`/`added$`/`removed$` on the world component: this new component is a different class from
  the existing `rigidBody`, so keeping "children stays in sync" (see the World component section
  above) requires widening those three members' element type to a union including the new component
  class — safe to do (see the circular-import note two sections up: rigid body ↔ world component
  already import each other by class for the same reason). Register the character's native handle
  in the raycast reverse-map too: `world.raycast()` must report a ray reaching the capsule with the
  character as `hitBody` (the contract suite checks it). An engine that keeps the capsule out of its
  world, as `packages/matter` does, adds the world's characters to the ray's candidates by hand.
- **`ignoredBodies: Set<PTypeDoc['rigidBody']>`** — a mutable set of rigid bodies this character's own
  `move()` must treat as genuinely absent from the world (not merely non-colliding) for the duration
  of its own sweeps/overlap-recovery, consulted fresh every call since membership changes between
  ticks (e.g. `ObjectGrabController` adding/removing a currently-held `Grabbable3dEntity`'s
  `objectBody` on grab/release). This exists because `ownCollisionGroups`/`interactWithCollisionGroups`
  **cannot** express "exclude just this one pair" when both sides must keep colliding with some
  shared group for ordinary world collision (almost always true) — see
  `gg-engine-core-development`'s "Collision groups can't express..." note for the full argument, and
  this interface member's own doc for the concrete bug (a held prop blocking/launching its own
  holder) that motivated it. Two very different implementation strategies work, prefer whichever your
  engine actually supports:
  - A native per-query exclusion predicate/collider-list, if the engine's own sweep call takes one
    (Rapier's `KinematicCharacterController.computeColliderMovement(collider, delta, filterFlags?,
    filterGroups?, filterPredicate?)` does — build a `Set` of native body handles from `ignoredBodies`
    once per `move()` call and return `false` from the predicate for a collider whose `.parent()`
    handle is in it; compare by handle, not object identity, since a wrapper's `.parent()` isn't
    guaranteed to return the same JS instance across calls).
  - If the engine's sweep query has no such native hook, temporarily remove each ignored body from
    the collision world's broadphase for the duration of every query that could see it, then restore
    it immediately after — the exact same trick a hand-rolled mover already needs anyway to exclude
    the character's *own* shape from its own sweep (see `AmmoCharacterControllerComponent.sweep`'s
    doc). Every one of the mover's own collision queries needs this, not just the main movement sweep
    — a hand-rolled mover's own overlap-recovery/penetration-correction step, if it has one (see
    `gg-engine-physics-adapter-ammo`'s `recoverFromPenetration` for a concrete example), must ignore
    these bodies too, or excluding a body from movement sweeps alone still leaves the
    character's own recovery step reacting to it overlapping and shoving the character around based
    on that overlap - exactly the bug this feature exists to prevent, just relocated to a different
    method. Give the rigid-body component itself a small pair of public methods for this
    (`detachFromBroadphaseTemporarily()` returning whether it actually did anything /
    `reattachToBroadphase()`) rather than reaching into its internals from the character controller
    class - the two are typically siblings under a shared base class with the group/mask bitmasks as
    `protected` fields, not visible to each other directly.
  - Whichever strategy: a component-swap operation that creates a *replacement* character-controller
    instance for the same logical character (e.g. a stand/crouch capsule-resize implemented as
    "create new, dispose old" rather than resizing in place) must copy `ignoredBodies`' contents into
    the replacement itself - it doesn't happen automatically, and dropping it silently re-enables
    collision with whatever was being held/ignored the instant such a swap occurs.

### The `removeFromWorld(dispose)` contract

`IWorldComponent.removeFromWorld(world, dispose?)` (`packages/core/src/base/components/i-world-component.ts`,
inherited by every component interface including `ICharacterController3dComponent` via
`IBodyComponent`) documents that `dispose: true` requires the implementation to free any
native/backend resource the component owns (shape, body/ghost-object handle, GPU buffer, ...) as
part of that same call, not merely stop tracking it in `world`. This is exactly what
`CharacterController3dEntity.recreateCapsule` relies on: every crouch/stand transition creates a
brand-new character-controller component at a different `centersDistance` and swaps it in via
`this.removeComponents([old], true)`, dropping its only reference to `old` immediately afterward -
nothing else will ever call `dispose()` on that discarded instance, so if `removeFromWorld` doesn't
honor `dispose` there, the native object leaks on every single crouch/stand transition.

Every `removeFromWorld` override in every physics/rendering adapter now accepts and honors this
parameter - the general pattern: accept `dispose?: boolean`, thread it through to
`super.removeFromWorld(world, dispose)` when the component subclasses another `IWorldComponent`, and
at the point where this component's own native handles are known (usually the base of a class
hierarchy, e.g. `AmmoBodyComponent`/`MatterRigidBodyComponent`) call `this.dispose()` when `dispose`
is `true`. WASM-backed engines (Ammo, Rapier) are where getting this wrong actually leaks memory;
a pure-JS engine (Matter) mostly just needs the parameter threaded through for interface conformance.
See `gg-engine-physics-adapter-ammo`/`-rapier`/`-matter` for exactly what each of those packages had
to fix here, and any leaks that were found and consciously left as known gaps.

## Frame switch (3D only): `onFrameSwitch` on components and the world

`Gg3dWorld.switchFrame` (see `gg-engine-core-development`) moves every entity by a rigid
transform `delta` (translation plus yaw about `+Z`) between two ticks. Each entity hands its
physics component to `switchBodyFrame`, which calls the component's optional
`onFrameSwitch(delta)` and otherwise writes the `position`/`rotation`/velocity/`up` setters - a
fallback that wakes sleeping bodies and, in most engines, leaves native state behind. A 3D adapter
implements the hook on its rigid body, trigger, character controller and raycast vehicle components,
plus `IPhysicsWorld3dComponent.onFrameSwitch` for world-level state; the world's runs after every
body's. What the hooks must achieve, whatever the engine:

- The pose moves without waking anything and without changing the activation/sleep state; linear
  and angular velocities rotate (`delta.toGlobalDirection`), and so do a force and a torque applied
  since the last step and still waiting for the next one.
- Anything the engine derives from the previous pose moves too, or the next step reads the switch as
  motion: interpolation transforms, kinematic targets, cached world-space contact points and normals.
- Broad-phase bounds are current right after the switch: a raycast, a character sweep or a
  vehicle's wheel cast made before the next step must find the moved colliders, and triggers must
  keep their overlaps (no leave/enter).
- A vehicle's suspension lengths, wheel spin, steering, rpm and gear stay; its wheels are placed from
  the moved chassis on the switch's own tick.
- An identity switch should change nothing at all; check it first when chasing a trajectory
  difference.

**Every 3D adapter runs `packages/core/test/contract/frame-switch.contract.ts`**
(`describeFrameSwitchContract(name, createWorld, options)` from
`test/contract/<lib>-frame-switch.spec.ts`). It drives a car 30 s with fixed inputs, once without and
once with two switches, and compares the runs in global coordinates (position < 1 cm, heading
< 0.1°, speed < 1 cm/s, wheel positions and contact points < 1 cm) in two scenarios: `recentred`
(the new frame under the car, as an open world uses it) always at those thresholds; `far` (the
specified deltas leave the car 15-21 km from the local origin). A single-precision engine cannot
hold the thresholds that far out - its coordinates there have a 1-2 mm step - so it passes
`farBounds` set to its measured drift with margin, and its spec says why and how the drift was shown
to be the precision and not the switch (the same switches on the first two ticks, a car at rest, give
the same drift). Then triggers keep their overlaps, a sleeping body stays asleep, a raycast right
after the switch finds a moved static body, a force and a torque applied just before a switch push in
the same global direction, and a falling body keeps its velocity without a streak.
`options.ground` replaces the default static `PLANE` for an engine without one; `options.report`
receives the measured deviations.

## Known per-library pitfall notes

`gg-engine-physics-adapter-ammo`, `gg-engine-physics-adapter-rapier`, and
`gg-engine-physics-adapter-matter` each hold a library-specific history of real, already-solved bugs
for that one package - native-engine feature interactions, WASM/embind quirks, build/typing gotchas.
Load the one matching whichever package you're actually touching before starting; none of it is
needed to build a *new* adapter from scratch (that's what the rest of this file is for), but all of
it is worth reading before touching an existing one, so you don't re-derive a fix that's already on
record. In particular, the character-controller section below draws on lessons from both Ammo and
Rapier's implementations - if you're building a new `ICharacterController3dComponent` for another
engine, skim both of those skills too, since a from-scratch kinematic mover reliably hits the same
handful of failure modes (self-collision during its own sweep/query, jump takeoff getting cancelled
by a ground-snap/step-assist feature, broad-phase registration lag) regardless of which native engine
it's built on.

### Pitfall: a freshly-created collider may be invisible to sweeps/raycasts until the world steps once

Many native engines (confirmed for both this repo's pinned Ammo.js and `@dimforge/rapier3d-compat`
builds) don't register a newly-created collider into the broad-phase until the world has run at least
one step - a sweep/raycast issued the same tick a collider was created can silently find nothing
there at all. Check whether your engine has this behavior; if so, a normal per-frame game loop already
satisfies it (physics has already ticked at least once before gameplay code runs), but any
synthetic same-tick setup (most test suites) needs an explicit `physicsWorld.simulate(0)` - a
zero-length timestep, safe to call, moves nothing - after creating geometry/the character and before
the first `move()`/`raycast()` that depends on seeing it. See `gg-engine-physics-adapter-rapier` for
the full investigation (including the exact API to re-sync a kinematic body's transform without a full
step) and a `settleWorld()` test-helper pattern to copy.

### Pitfall: a from-scratch sweep/query-based character mover reliably hits the same few failure modes

If your engine's native character-controller class turns out unusable (as Bullet's
`btKinematicCharacterController` did here - see `gg-engine-physics-adapter-ammo` for specifics) and you
end up implementing the mover as a sequence of raw sweep/cast calls instead, expect to hit (and should
proactively test for) all of the following, in roughly this order of discovery difficulty:

- **Self-collision**: a sweep/cast query issued from the character's own shape will report the
  character's own collider as the closest hit unless you explicitly exclude it for the duration of the
  call (most engines have no "don't hit me" identity concept on a raw sweep query the way a purpose-built
  character controller class does internally). Symptom is subtle and easy to misdiagnose: movement capped
  to some fraction of intended speed, inconsistently by direction, on a perfectly flat, empty floor.
- **One-sided/GJK-style casts can go permanently blind to a body once even slightly penetrating it** -
  a well-documented limitation of conservative-advancement casts generally, not one engine's bug. If your
  engine's sweep is this kind of cast, run a discrete overlap-based "recover from penetration" step at
  the top of every `move()`, before the sweep, so the character is never allowed to start a cast already
  embedded in something.
- **A hand-rolled ground-snap fallback (or a native snap-to-ground/autostep feature left enabled
  unconditionally) will cancel a jump's takeoff** unless explicitly disabled whenever this tick's desired
  vertical movement is upward - a jump's first tick or two rises only a few centimeters, well within any
  reasonable snap/step distance.
- **A step-up assist needs a "does the raised position actually land somewhere walkable" check, not just
  "did it clear more horizontal distance"** - otherwise a smooth curved or vertical surface can look like
  a climbable ledge from curvature/contact-point drift alone, letting the character incrementally
  "climb" something unclimbable.
- **The vertical (gravity/fall) sweep leg needs the same obstacle-slide-along-tangent handling the
  horizontal leg needs**, or a character sliding down a too-steep slope gets stuck re-blocked at the same
  point every tick instead of actually sliding.
- **A native "push dynamic bodies on contact" feature, if the engine has one, is worth being suspicious
  of before relying on it** - see `gg-engine-physics-adapter-ammo`'s note on Bullet's mass-blind,
  non-rotating native ghost-object contact response, and `gg-engine-physics-adapter-rapier`'s note on
  Rapier's kinematic-character impulse feature exploding outright. The `pushMass` contract in this
  engine's `ICharacterController3dComponent` is deliberately simple to hand-roll instead (an inelastic
  collision against a virtual mass: `bodySpeedAlongPush = characterSpeed * pushMass / (pushMass +
  bodyMass)`, only ever adding velocity along the push direction) - both existing adapters that implement
  pushing ended up doing exactly this by hand rather than trusting a native equivalent.

See `gg-engine-physics-adapter-ammo` for the full, empirically-worked-out narrative behind each of these
(including the embind-specific plumbing needed to wire up a discrete penetration-recovery query in
Ammo.js), and `gg-engine-physics-adapter-rapier` for the native-feature-interaction version of the
ground-snap/jump and push pitfalls.

## Factory — shape and body-options mapping

`IPhysicsBody(2d|3d)ComponentFactory.createRigidBody(descriptor, transform?)` and `createTrigger
(descriptor, transform?)` are the two required methods. The canonical mapping pattern (see
`Rapier2dFactory`):

1. `createColliderDescr(shapeDescriptor)` — `switch` over the shape discriminant
   (`Shape2DDescriptor`: `BOX`/`CIRCLE`/`CAPSULE`/`CONVEX_HULL`/`POLYGON`/`COMPOUND`;
   `Shape3DDescriptor`: `PLANE`/`BOX`/`CONE`/`CYLINDER`/`CAPSULE`/`SPHERE`/`COMPOUND`/
   `CONVEX_HULL`/`MESH` — see `packages/core/src/{2d,3d}/models/shapes.ts`) and build the native
   collider shape(s). Read a `MESH` through core's `meshShapeArrays`. Its geometry comes either as
   `Point3`s and index triples or as a `Float32Array` and a `Uint32Array`; the helper returns typed
   arrays in both cases (the typed form uncopied) and rejects an index past the vertices before it
   reaches native code. Build from the indices as given, with no welding and no per-triangle copies,
   since a level mesh has tens of thousands of vertices. Refuse a `MESH` with no faces with an error
   (the 3D contract suite checks it). Throw `Shape "<x>" not implemented for <Lib>` for anything
   unsupported instead of guessing. `COMPOUND`'s `children` are `{ position?, rotation?, shape }` - a 2D
   `rotation` is a plain radians scalar (added to a child's own accumulated rotation when
   composing), unlike 3D's `Point4` quaternion. If the native library has no way to nest a compound
   shape natively as one collider (matter-js; Rapier's `ColliderDesc` is likewise always flat), the
   adapter must flatten `COMPOUND` (recursively, for nested `COMPOUND`s) into the underlying
   flat list of leaf colliders/parts, combining each level's own `position`/`rotation` into its
   children as it flattens outward - see `packages/rapier2d/src/rapier-2d-factory.ts`'s
   `createColliderDescr` and `packages/matter/src/matter-rigid-body-builder.ts`'s `createShapeParts` for two
   different concrete shapes this takes (an array of already-offset `ColliderDesc`s sharing one
   rigid body vs. matter's own `Body.create({ parts })`). Only a library with genuine native nested
   compound shapes (Bullet/Ammo's `btCompoundShape`) can skip flattening and recurse by nesting
   instead - see `gg-engine-physics-adapter-ammo`.
2. `createRigidBodyDescr(bodyOptions, transform?)` — map `Partial<Body(2D|3D)Options>` (`mass`,
   `bodyType`, `ccd`, friction, restitution, collision groups — see `packages/core/src/base/models/
   body-options.ts`) onto the native rigid-body descriptor. `bodyType: BodyType` (`'dynamic' |
   'static' | 'kinematic_pos' | 'kinematic_vel'`) is the one field every adapter's descriptor-mapping
   switches on (`options.bodyType ?? (options.mass ? 'dynamic' : 'static')` is the established
   fallback for a caller that only ever set `mass`, from before `bodyType` existed) — a body is
   static/fixed for `'static'`, and dynamic (with the given `mass`, defaulting to `1`) otherwise.
   A `0` is a value: test `friction`, `restitution` and the like with `!== undefined`, not for
   truthiness (`friction: 0` is a frictionless body, not the engine's default), and read the options
   without writing into them (a caller may pass a frozen or shared object). The contract suites
   check both, and the 1 kg default.
   `canSleep: false` must keep a *dynamic* body out of the engine's inactivity-driven sleep for
   good (Bullet: `setActivationState(DISABLE_DEACTIVATION)`; Rapier: `RigidBodyDesc.setCanSleep
   (false)`; matter-js: `body.sleepThreshold = Infinity`, which only matters once an app turns on
   `engine.enableSleeping`), make that body's `sleep()` a no-op, survive `clone()`, and read back
   through `bodyOptions.canSleep`. Static and kinematic bodies ignore it.
   In 3D a dynamic body's centre of mass is its origin, whatever its shape (`BodyOptions.mass`'
   doc). An engine that derives the centre of mass from its colliders (Rapier, PhysX, Jolt) has to
   move it back to the origin, inertia included - see `gg-engine-physics-adapter-rapier`'s note on
   `applyMassProperties`; Bullet's compound shape already behaves this way.
3. Merge in engine-reasonable defaults (e.g. `friction: 0.5, restitution: 0.1,
   ownCollisionGroups: [world.mainCollisionGroup], interactWithCollisionGroups:
   [world.mainCollisionGroup]`) before applying the caller's overrides, so bodies work out of the
   box without every caller specifying materials.

### `kinematic_pos`/`kinematic_vel` and `ccd` — native where the engine has it, warn-and-fallback where it doesn't

These three `BodyOptions` fields are real, common physics-engine concepts (present in Bullet/Ammo,
Rapier, PhysX, Jolt, Box2D — not something specific to one backend), but not every engine can back
all of them, so the contract is "implement natively wherever the engine actually supports the
concept; warn once and fall back to the closest native approximation where it can't" — never throw
for one of these three alone, since a caller (or a level JSON authored against a different adapter)
shouldn't have its whole scene fail to load over a body-motion nuance the current engine can't
express as precisely.

- **`kinematic_pos`** (position-driven, infinite mass, still pushes/wakes dynamic bodies it moves
  into): if the engine has a real kinematic body type (Rapier's `kinematicPositionBased`, Bullet's
  `CF_KINEMATIC_OBJECT` flag), create that. Critically, **the component's `position`/`rotation`
  setters must branch on it** — an immediate teleport (Rapier's `setTranslation`, a bare
  `setWorldTransform` with no supporting collision flag) either skips the engine's own "derive this
  step's effective velocity from the transform change" bookkeeping (Rapier) or doesn't get treated as
  a moving kinematic body at all (Bullet, where the write path is fine but the missing
  `CF_KINEMATIC_OBJECT` flag is what actually matters). See `gg-engine-physics-adapter-rapier`'s
  `setNextKinematicTranslation`/`setNextKinematicRotation` note and `gg-engine-physics-adapter-ammo`'s
  `CF_KINEMATIC_OBJECT`/`DISABLE_DEACTIVATION` note for the two concrete per-engine mechanisms. An
  engine with no kinematic concept at all (matter-js) falls back to the same representation as
  `'static'`, with the caveats that implies for anything resting on it (see
  `gg-engine-physics-adapter-matter`).
- **`kinematic_vel`** (velocity-driven — an app sets `linearVelocity`/`angularVelocity` once and the
  body keeps moving under its own steam, e.g. a rotating platform): a native equivalent exists where
  the engine's kinematic body type is itself split into position-based and velocity-based variants
  (Rapier's `kinematicVelocityBased`) — nothing more to do there, the existing `linearVelocity`/
  `angularVelocity` setters already work unchanged. An engine with no such variant (Bullet: kinematic
  bodies are always transform-driven, there is no velocity-integrated kinematic mode) has to be
  emulated by the *adapter itself* integrating `position += linearVelocity · dt` (and the equivalent
  quaternion integration for `angularVelocity`, see `Qtrn.rotAround`) once per `simulate()` call,
  before stepping the native engine — see `AmmoWorldComponent.simulate()`'s own
  `kinematicVelBodies` loop for a worked example, including why it has to run once per whole `dt`
  and not once per internal substep.
- **`ccd`** (continuous collision detection — sweep a fast dynamic body's motion across a step
  instead of only checking its start/end position, so it can't tunnel through thin geometry): only
  ever meaningful for a `'dynamic'` body specifically (a fixed/kinematic body is never the one moving
  too fast to be detected). A single boolean flag on the native descriptor if the engine exposes CCD
  that way (Rapier's `setCcdEnabled`); a derived motion-threshold/swept-sphere-radius pair if it
  doesn't (Bullet's `setCcdMotionThreshold`/`setCcdSweptSphereRadius`, both reasonably derived from
  the body's own AABB — see `gg-engine-physics-adapter-ammo`'s note for the exact formula). An engine
  with no CCD concept at all (matter-js) just warns and leaves the flag as a no-op.

Whichever fields a given adapter can't back natively, warn through a small **warn-once-per-distinct-
message** helper (a module-level `Set<string>` of already-warned messages, or equivalent) — never
once per body/per tick. An app spawning many kinematic props, or requesting `ccd` on many fast bodies,
would otherwise flood the console with an identical warning per instance, which trains a developer to
ignore the console rather than fix the one call site that actually needs attention. See
`transformOptions` in `packages/matter/src/matter-rigid-body-builder.ts` for the reference implementation of this pattern.

## Collision groups implementation detail

Groups are exposed to callers as opaque small integers (`CollisionGroup`) but must be packed into
whatever bitmask/group-and-mask representation the native engine uses — see `BitMask.pack` in
`packages/core/src/base/data-structures/bitmask.ts`, used by `AmmoWorldComponent.raycast` to build
`collisionFilterGroup`/`collisionFilterMask` from an array of `CollisionGroup`s.

## package.json conventions

Copy `packages/rapier2d/package.json` or `packages/matter/package.json` as a template:

- `name`: `@gg-web-engine/<lib>`, version kept in lockstep with `@gg-web-engine/core`.
- The native physics library (and its `@types/*` package, if typings ship separately) goes in
  `dependencies`, so an app installs the adapter alone and never lists the library itself.
  `@gg-web-engine/core` and `rxjs` stay in `devDependencies` + `peerDependencies` (the app shares one
  copy of each across every package). Pin the library to an exact version/build (e.g. `@dimforge/rapier3d-compat` is pinned to a specific compat build
  hash, matching what `rapier2d` uses for the 2D counterpart — keep sibling packages' native
  dependency versions aligned when they share an upstream project).
- `"sideEffects"`: `false`, unless a module of the package does something on import that another
  module relies on - then list exactly those files (`dist/...`). It lets an app's bundler leave out
  every module of the package the app doesn't use; a module listed nowhere and whose exports go
  unused is dropped together with whatever it does on import. `packages/matter` lists
  `./dist/matter-rigid-body-builder.js` (it registers `poly-decomp` with matter-js at load),
  `packages/ammo` its vendored `./dist/ammo.js/*.js` glue (a UMD build that writes globals).
- Scripts: `"build": "tsc"` (or `"rm -rf ./dist/ && tsc"` if the lib ships non-JS assets to copy,
  as `ammo` does with its `ammo.js` WASM glue), `"test": "jest"`, `"prepublish"` cleaning `dist/`
  first.
- `tsconfig.json`: copy an existing adapter's (e.g. `packages/rapier2d/tsconfig.json`) rather than
  writing one from scratch — it must set `baseUrl`/`outDir`/`rootDir` all to `./src/`/`./dist/` and
  `tsBuildInfoFile: "./dist/tsconfig.tsbuildinfo"` explicitly (composite-project build orchestration
  is on repo-wide via `tsconfig.base.json`; leaving these to their defaults silently nests emitted
  output under a stray `dist/src/`, or drops `dist/index.js` entirely — see
  `gg-engine-core-development`'s local dev section for why), and `"references": [{ "path":
  "../core" }]` so root `npm run build:watch` (`tsc -b --watch`) picks up your package.

## Testing — write real tests, not mocks, against the native engine

Unlike rendering adapters, physics adapters in this repo **do** get jest test suites, because the
logic (shape/body-option mapping, collision groups, gravity, triggers) is meaningfully testable
against the real native engine headlessly.

**Every physics adapter runs the shared contract suite.** `packages/core/test/contract/
physics-3d.contract.ts` and `physics-2d.contract.ts` export `describePhysics3dContract` /
`describePhysics2dContract`; an adapter calls one from `test/contract/<lib>-contract.spec.ts`:

```ts
import { describePhysics3dContract } from '../../../core/test/contract/physics-3d.contract';
import { JoltWorldComponent } from '../../src';

describePhysics3dContract('jolt', () => new JoltWorldComponent(), { unsupportedShapes: ['PLANE'] });
```

It checks the API contract every adapter of that dimension shares: default gravity (−Z in 3D, +Y
in 2D, 9.82 m/s²), `simulate()` in milliseconds, lengths in meters in both dimensions, velocity,
impulse, force and torque units (m/s, N·s, N, N·m with kg), every shape, `children`/`added$`/`removed$`,
collision events and groups, triggers (polled with `checkOverlaps()` every step, as
`Trigger(2d|3d)Entity` does), raycasts, sleep/wake, clone (the copy keeps every setting the
interface can read back - body options, collision groups set before or after creation, a vehicle's
wheels and their current grip, a character's `pushMass`), and the character controller's axes,
grounding and wall blocking. It never compares trajectories between backends, so its tolerances are
wide. A shape the native engine can't build goes in `unsupportedShapes`, and the suite then requires
creating it to throw; list the same gap in the README FAQ. When a contract test fails, fix the
adapter (or, if the contract itself is wrong for every backend, the suite) - never loosen a
tolerance to let one backend through. The suite lives under `core/test`, which is not published, and
reaches core through the adapter's own `moduleNameMapper`, so nothing else is needed to wire it.

Beyond the contract, mirror `packages/rapier2d/test/components/` or
`packages/matter/test/components/` for adapter-specific behavior:

- `<lib>-world.component.spec.ts` — init, simulate, gravity get/set, collision group
  register/deregister/exhaustion.
- `<lib>-trigger.component.spec.ts` — trigger creation and enter/exit event emission.
- For a 3D adapter that implements `IRaycastVehicleComponent`, also add
  `<lib>-raycast-vehicle.component.spec.ts` (see `packages/ammo/test/components/`): a basic
  vehicle-settles-on-a-floor sanity test, plus a collision-group regression test that spawns two
  vehicles with different collision groups over two stacked floors sharing those same two groups
  and simulates gravity — each vehicle must fall through the floor with the *other* group and come
  to rest only on the one sharing its own group. This exercises a failure mode that's easy to get
  wrong and easy to miss otherwise: collision-group filtering applied to the rigid body's own
  broadphase collision (which most engines give you for free) is not the same as collision-group
  filtering applied to the vehicle's own wheel/suspension raycasts (which the underlying engine may
  not filter at all unless the adapter explicitly threads the vehicle's groups into the raycast
  call, as `AmmoRaycastVehicleComponent` does via its own patched Bullet build - see
  `packages/ammo/build_gg_ammo/README.md`). A test that only drops a single vehicle onto a single
  matching-group floor cannot catch a raycast that silently ignores collision groups.
- For a raycast vehicle, a frame-rate test too: brake a car from speed with a fixed brake force,
  and accelerate one with a fixed engine force, at 30, 60 and 144 FPS (and, for an adapter that
  substeps, at frame rates that give different substep counts/lengths, e.g. 50/90/100 FPS with a
  10 ms max substep) - the deceleration must match `sum of forces / mass` within a few % at every
  one (see `ammo-frame-rate-independence.spec.ts`, `rapier-3d-raycast-vehicle-frame-rate.spec.ts`).
  Use a `PLANE` (or a small box) for the road, not a box hundreds of meters long: Bullet's ray test
  against a very long box misses now and then, the wheels lose contact at random, and the test
  measures that instead.
- A shape/body-option factory test (`<lib>-factory.spec.ts` or similar) that creates a rigid body
  and a trigger for every `Shape(2D|3D)Descriptor` variant the adapter implements is worth adding
  too — it catches a shape mapping that throws or silently no-ops without needing a physically
  meaningful scenario for each one (see `packages/ammo/test/ammo-factory.spec.ts`).
- For a 3D adapter that implements `ICharacterController3dComponent`, also add
  `<lib>-character-controller.component.spec.ts` (see
  `packages/rapier3d/test/components/rapier-3d-character-controller.component.spec.ts`): settling
  onto a flat floor with a correct grounded state/ground normal, sliding to a stop against a wall
  instead of passing through it, stepping up a ledge shorter than `maxStepHeight`, and — the most
  important one, since it's a regression test for the interface's core contract — asserting
  `position`/`isGrounded` are already fully resolved right after a `move()` call with **no**
  `world.simulate()` call anywhere near it. Remember the broad-phase-registration pitfall above:
  call `world.simulate(0)` once after creating geometry/the character and before the first `move()`
  in each test (representing "the world was already running"), but never in between/after `move()`
  calls, or the synchronous-contract regression test stops actually testing anything.

Use `jest` + `jest-environment-jsdom` (see any adapter's `package.json` devDependencies) — WASM
engines run fine in that environment.

## Wiring a new adapter into the repo

1. Add a `build`/`test` step to `.github/workflows/pull_request_build.yml` (note CI runs a plain
   `npm install` at the repo root first, which — since `packages/*` is an npm workspace — is enough
   to link every adapter against the local core; PR changes to core are exercised by every
   adapter's real test suite, not a pinned npm version of core).
2. Add `{ "path": "../<lib>" }` to the root `tsconfig.json`'s `references` array (so `npm run
   build:watch` picks it up) and the package name to the `libs` array in
   `etc/publish_new_version.sh` (so releases include it) — see `gg-engine-release`. You do **not**
   need to register it anywhere for local dev linking: a new directory under `packages/` joins the
   workspace automatically on the next `npm install`.
3. Add at least one example under `examples/` (see `gg-engine-examples`), ideally reusing an
   existing visual package so the example isolates your new physics backend.
4. Add the package to the root `README.md` "Integrations" list and give it its own
   `packages/<lib>/README.md`.
5. Use `npm install` at the repo root to develop against a local (unpublished)
   `@gg-web-engine/core`, plus `npm run build:watch` for the live-reload loop — see
   `gg-engine-core-development`'s local dev workflow section.

## Don't import a WASM-bindgen native library's internal file paths

Only import what a native/WASM-bindgen dependency's own root barrel/`exports` map actually
re-exports - never a deep subpath into its internal file layout, even if it happens to resolve today.
A subpath outside the declared `exports` map can keep working under `moduleResolution: "node"`
(classic resolution ignores `exports` and does a raw filesystem lookup) for a long time purely because
a stale copy of an old package layout lingers in `node_modules` across repeated `npm install` runs -
then break, confusingly, only once a fully fresh install replaces it, well after a version bump's own
build/test pass was already signed off as green. Re-check this specifically after every version bump
of such a dependency. See `gg-engine-physics-adapter-rapier` for the concrete incident this rule comes
from (`@dimforge/rapier3d-compat`'s `InteractionGroups` export moving between releases).

## WASM-bindgen adapters under Jest/jsdom

If a WASM-bindgen-generated dependency's glue code calls `TextEncoder`/`TextDecoder` at module load
time, recent `jest-environment-jsdom` versions don't expose those as globals inside the jsdom sandbox,
so merely importing the adapter package inside a jsdom test throws before any test body runs. Fix: a
`setupFiles` entry that copies `TextEncoder`/`TextDecoder` from Node's `util` module onto `globalThis`
before anything requires the WASM glue - see `gg-engine-physics-adapter-rapier` for the exact setup
this repo uses. Any wasm-bindgen-based dependency (not just Rapier) is liable to hit this the same way.
For engine-specific event-queue/trigger-timing test gotchas and typed-options version-bump pitfalls,
see `gg-engine-physics-adapter-rapier`/`-matter` respectively.

## Keep this skill current

This file is read by future agents *building a new* physics adapter, not by end users of the engine,
and not primarily by agents fixing/extending an already-existing one (`ammo`/`rapier2d`/`rapier3d`/
`matter`) - those have their own sibling skills (`gg-engine-physics-adapter-ammo`/`-rapier`/`-matter`).
If a native engine's API fights the *general* mapping/contract described here in a way any future
adapter would hit (a pattern in `IPhysicsWorldComponent`/`ICharacterController3dComponent` that's
awkward to satisfy regardless of which library you're wrapping), or something general written here
turns out wrong or incomplete, update this file. If instead you hit something specific to one of the
four already-implemented libraries - an API quirk, a version-bump break, a build/typing gotcha, a
leak found and fixed - fold that lesson into that library's own sibling skill file instead of here,
so this file stays a lean "how to build a new adapter" guide rather than re-accumulating
per-library archaeology. Either way: a short note (what went wrong, why, the fix), folded into the
relevant section rather than left as a loose log entry.
