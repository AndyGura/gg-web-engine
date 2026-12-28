---
name: gg-engine-physics-adapter-ammo
description: Known, already-solved implementation pitfalls specific to packages/ammo (the Ammo/Bullet physics adapter) - character-controller sweep mechanics, native push/friction quirks, embind gotchas, removeFromWorld/dispose leaks. Use when fixing or extending packages/ammo itself, not when building a new physics adapter from scratch (see gg-engine-physics-adapter for the general contract every adapter implements).
---

# packages/ammo implementation notes

This file is Ammo/Bullet-specific history: real bugs hit and fixed while building `packages/ammo`,
kept here so nobody re-discovers them from scratch while touching that package again. Read
`gg-engine-physics-adapter` first for the general interface contract (`IPhysicsWorldComponent`,
`ICharacterController3dComponent`, the `removeFromWorld(dispose)` contract, etc.) - everything below
assumes that contract and only covers where Ammo's own native API/build made it non-obvious to
satisfy.

## The `removeFromWorld(dispose)` contract, Ammo specifics

Ammo is Bullet compiled by Emscripten with manually-tracked native handles (`Ammo.destroy(...)` per
allocation). The bundled `src/ammo.js/ammo.js` is WebAssembly with the binary inlined into the
glue code (`-s WASM=1 -s SINGLE_FILE=1`, see `build_gg_ammo/`): one file a consumer imports like any
module, no `.wasm` to serve, and jest runs it as it is. Its objects live in the WebAssembly memory
("WASM memory" below), which starts at 64 MB and grows on demand (`ALLOW_MEMORY_GROWTH=1`).

Don't build it as Emscripten's wasm2js JavaScript (`-s WASM=0`). Its physics steps are about 3x
slower (in Node, 3.1 ms against 0.9 ms for 1000 boxes falling onto a ground box; 2-4x in Chromium and
WebKit on example scenes), and the file is larger (660 KB gzipped against 516 KB). Emscripten 6's
`SINGLE_FILE` encodes the inlined binary more compactly than base64 by default.

`make copy` normalizes the regenerated typings: it rewrites `declare module Ammo`, which TypeScript 6
rejects for a namespace, and applies the repo's formatting over webidl2ts's own. An unchanged
`ammo.idl` therefore leaves `ammo.d.ts`/`ammo-ambient.d.ts` unchanged.

The leak `gg-engine-physics-adapter`'s general contract section warns about was real here:
`AmmoCharacterControllerComponent.removeFromWorld` only called `removeCollisionObject` and never
freed the ghost object or its capsule shape. Fixed by having `AmmoBodyComponent.removeFromWorld` call
`this.dispose()` when `dispose` is `true` (every Ammo body/trigger/character-controller subclass
already had a working `dispose()` for its own native body - it just was never wired to
`removeFromWorld`), and by giving `AmmoCharacterControllerComponent` its own `dispose()` override that
additionally frees `nativeShape` (the capsule shape `AmmoBodyComponent.dispose()` alone can't reach,
since Bullet shapes aren't owned by the collision object referencing them).
`AmmoRaycastVehicleComponent.dispose()` frees `nativeVehicle`/`raycaster`/`wheelDirectionCS0`/
`wheelAxleCS` and then, through `super.dispose()`, `nativeBody`. That `nativeBody` is shared with the
`chassisBody` passed into its constructor (same native handle, not a copy); only the vehicle's own
`removeFromWorld`/`dispose()` frees it - never dispose `chassisBody` as well, or the shared handle
gets double-freed.


**`clone()` replays what the native objects can't be copied from.** Bullet has no copy of a
`btRaycastVehicle` or its wheels, so `AmmoRaycastVehicleComponent.addWheel` keeps a copy of each
wheel's `WheelOptions` (its `position` copied too: the app's object may change afterwards) and
`SuspensionOptions` in its `wheels` record (`setWheelFrictionSlip` updates the stored
`frictionSlip`), and `clone()` adds the same wheels to a vehicle on `chassisBody.clone()`. Everything
the vehicle keeps per wheel (options, brake force, steering as set and as the last step used it,
ground offset as set and as applied) is one `AmmoWheelState` record in `wheels`, as Rapier keeps
its `WheelEntry`s, so a new per-wheel value can't fall out of step with the others. That
chassis copy brings the vehicle's collision groups, because the vehicle's group setters mirror them
onto `chassisBody` and `AmmoRigidBodyComponent.clone()` passes its groups to
`createRigidBodyFromShape`; `AmmoTriggerComponent.clone()` sets them on its copy, and
`AmmoCharacterControllerComponent.clone()` passes `pushMass` with the other options (left out, the
constructor merged the default 80 back in). The contract suite's clone tests cover all four.

**The vehicle is the one component of that native body in the world.** Its `addToWorld`/
`removeFromWorld` go through `AmmoRigidBodyComponent`'s own (add/remove the native rigid body with
the vehicle's own collision masks, emit `added$`/`removed$` for the vehicle), plus the action and
`raycastVehicles` bookkeeping; `chassisBody` is never added to the world. The constructor copies
`chassisBody`'s collision groups and body type/ccd/`canSleep` onto the vehicle, and the vehicle's
group setters keep `chassisBody` and the wheel raycaster's group/mask in step (`refreshCG` is
`AmmoRigidBodyComponent`'s). Don't route the vehicle's add/remove through
`chassisBody.addToWorld`/`removeFromWorld`: that emits `added$`/`removed$` for `chassisBody` as well,
putting two components for one native body in `children`, and on removal
`AmmoTriggerComponent`'s `removed$` reaction matches the pointer through `chassisBody` first and
reports `onEntityLeft` with it - a component whose `entity` is `null` (only the vehicle gets
`entity`), so `Trigger3dEntity` never sees the car leave. Collision events resolve the pointer
through `nativeBodyReverseMap`, where the vehicle registers last, so they always name the vehicle.
Regressions: the 3D contract suite's "is the one component of its chassis body" and
`ammo-trigger-player-vehicle-integration.spec.ts`'s removal case.

**`Ammo.destroy` on an already-destroyed object does not throw in this build: it runs the native
destructor again** (a double free, `Module.destroy` only checks that the object has a `__destroy__`).
It throws "Cannot destroy object. (Did you create it yourself?)" only for a class the IDL binds with
`NoDelete` (no destructor binding at all, e.g. `btVehicleTuning`) - such an object can never be
freed from JS, so `AmmoRaycastVehicleComponent.vehicleTuning` is one module-wide instance shared by
every vehicle (Bullet only reads it in the `btRaycastVehicle` constructor and `addWheel`, which copies
its values into the wheel; it keeps no reference). Neither a use-after-free nor a double free is
visible: an embind call on a freed object reads or writes freed WASM memory and returns, and the heap
corruption surfaces later, elsewhere (`Aborted(OOM)`, "memory access out of bounds", garbage
transforms). So `IEntity.dispose()`'s own idempotency guard (see `gg-engine-core-development`) is not
the only layer: `AmmoBodyComponent.dispose()` sets `nativeDisposed` and returns early once it is set,
and every subclass that frees handles of its own before or after `super.dispose()`
(`AmmoRaycastVehicleComponent`, `AmmoCharacterControllerComponent`) checks it first - a component
can be disposed directly, or by `removeFromWorld(world, true)` and then again by its entity. Each
handle is still destroyed in its own `try`/`catch`, so a `NoDelete` object slipping into a dispose
list doesn't stop the handles after it from being freed - but that `catch` is also what hid the
never-freed `btVehicleTuning` for a long time, so don't read a silent `catch` there as "freed".

A test catches both bugs by wrapping `Ammo.destroy` (`jest.spyOn(Ammo, 'destroy')`): record a second
destroy of the same wrapper object instead of passing it on, and after the real destroy shadow every
method of the destroyed wrapper (walk its prototype chain, `Object.defineProperty` an own property per
method) with one that records the call and throws - see `ammo-car-disposal.spec.ts`'s
`watchNativeFrees`. It only sees calls through the same wrapper object a component holds, which is
how components keep their handles. That spec is the regression coverage for disposing a `GgCarEntity`
(a raycast-vehicle subclass with its own child entities, wheel meshes, children ticking off the car
before and after the physics step): disposing while spawned, after `removeEntity`, with
`removeEntity(car, true)`, from the car's own `onRemoved$`, twice, during a tick (from a world entity
and from a child, before and after the physics step), from the car's own `tick$`, from its own
collision event, inside a trigger, and through `world.dispose()`; respawning many cars next to one
that stays; and after each, a fresh car settling at the same height and driving. None of these
crashes or leaks a vehicle handle.

## Several `AmmoWorldComponent`s in one process share one Ammo module instance

The vendored `ammo.js` is an Emscripten `MODULARIZE` factory: calling `Ammo(Ammo)` instantiates a
fresh WASM heap and rebinds every class onto the shared `Ammo` object. `AmmoWorldComponent.init()`
initializes it exactly once per process (a static `ammoModuleReady` promise) and every world awaits
that same promise. Running the factory once per world re-instantiates the heap underneath every world
created earlier: their native handles still point into the abandoned heap, so a body created for an
earlier world afterwards is silently never simulated (no error, `position` just never changes) while
the newest world works fine. Any page/test with two Ammo worlds (split views, an in-process multiplayer
harness) hits this. Regression: `ammo-world.component.spec.ts`'s "several worlds in one process".

A *rejected* initialization (a transient WASM fetch or instantiation failure) is not cached: the
promise is cleared on rejection, so the next `init()` runs the factory again. That is safe, because
no world exists on a module that never initialized. Caching the rejection would make every later
world on the page fail instantly with no way to recover. The factory's return value is wrapped in
`Promise.resolve`, because the Emscripten module is only a thenable and has no `catch`.
Regression: `ammo-world-init-retry.spec.ts`, which `jest.mock`s the vendored factory to reject once.

## Sleeping bodies silently ignored programmatic transform/velocity writes

See `gg-engine-physics-adapter`'s general contract note on this (the cross-adapter version of the
bug, with the regression-test recipe) - the Ammo-specific fact worth recording here is exactly which
calls needed it and why it was easy to miss: `AmmoBodyComponent.position`/`.rotation` (`setWorldTransform`)
and `AmmoRigidBodyComponent.linearVelocity`/`.angularVelocity` (`setLinearVelocity`/`setAngularVelocity`)
all wrote straight into a sleeping `btRigidBody`'s state with zero indication anything was wrong - no
exception, no warning, `getLinearVelocity()` even read back the value that was just set. The only
observable symptom was the body's `position` never actually changing tick over tick despite
`simulate()` running normally for everything else in the world. Fix: call `this.nativeBody.activate(true)`
at the end of all four setters. `activate(true)` (forced activation) is unconditionally safe to call
even on a static/kinematic body - Bullet's own implementation already no-ops for `CF_STATIC_OBJECT`
internally, so there's no need to guard the call with `isStaticOrKinematicObject()` first.

## `IRigidBodyComponent.isSleeping`/`wakeUp()`/`sleep()`: Bullet's activation-state trio

`AmmoRigidBodyComponent.isSleeping` reads `!this.nativeBody.isActive()`, gated by `this.bodyType !==
'static'` (a static body always reports `false`, matching the interface's own contract, rather than
relying on `isStaticObject()` - `bodyType` is this component's own stored constructor field, already
the source of truth every other branch in this file uses). `wakeUp()` calls
`this.nativeBody.activate(true)` - the exact same call the four position/rotation/velocity setters
already make to force-wake a sleeping body on write (see the section above); `sleep()` calls
`this.nativeBody.forceActivationState(2)` (Bullet's `ISLAND_SLEEPING` constant from
`btCollisionObject.h` - not exposed as a named export by this pinned Ammo.js embind build, only as a
plain numeric parameter, so it's hardcoded as a local `private static readonly` on the component
rather than referenced off the native module). Both are no-ops when `bodyType === 'static'`.

`forceActivationState` (not `setActivationState`) is the right call here specifically because it
writes Bullet's internal activation state field directly rather than merely requesting a
deactivation Bullet's own bookkeeping will honor on some later internal step - `isActive()`/
`isSleeping` reflect the change immediately after `sleep()` returns, with no need to run
`stepSimulation` first. `debugBodySettings`'s own `RIGID_DYNAMIC` variant now reads
`() => this.isSleeping` instead of querying `this.nativeBody.isActive()` a second, separate way -
one source of truth for whether a body reads as asleep, whether from the debug view or from
`IRigidBodyComponent.isSleeping` directly.

**Shapes are freed by reference count, through `src/owned-shapes.ts`.** Bodies share Bullet shapes
(a rigid body's or trigger's `clone()` reuses `getCollisionShape()`), and
`createRigidBodyFromShape`/`createTriggerFromShape` accept a shape the app built, so no body frees
its shape outright. The bookkeeping has three steps:

- `AmmoFactory.createShape` registers every shape it builds from a descriptor (`ownShape`), together
  with a `MESH`'s `btTriangleMesh` or a `COMPOUND`'s children, since `btBvhTriangleMeshShape` and
  `btCompoundShape` free neither.
- `createRigidBodyFromShape`/`createTriggerFromShape` take a use of the shape for each native body
  (`useShape`).
- `AmmoBodyComponent.dispose()` returns that use after destroying the native body (`releaseShape`).
  At 0 uses the shape is freed, then its mesh or children.

An unregistered shape belongs to the app and is never freed. The app must not keep a registered one
past its last body, as the rigid body's class doc says. If a `COMPOUND` child fails to build, the
factory frees the children built so far and the `btCompoundShape` (`discardShape`) before
rethrowing, since no body will ever use them.

The count is per native body, not per component: a raycast vehicle shares its chassis body's native
body and only the vehicle disposes it, so a count per component would never reach 0. The registry is
keyed by native pointer, and an entry is deleted when its shape is freed, since the heap reuses
pointers. The character controller builds and frees its own capsule outside the registry.

**Every other native object is freed by the time what it was made for is.** The factory frees the
vectors, transforms and the `btRigidBodyConstructionInfo` it builds with right after use, since
Bullet copies them (shape constructors their vectors, `addChildShape` and `btDefaultMotionState`
their transform, `btRigidBody` its construction info and inertia, a ghost object's
`setWorldTransform` its transform). Every transform from a position and rotation (bodies, triggers,
`COMPOUND` children, the character controller's ghost) comes from `newTransform` in
`src/ammo-scratch.ts`, which builds it through the scratch vector and quaternion (see below) and
reads a `null` position or rotation (level JSON) as the origin or identity, as the `||` fallbacks
it replaced did; the caller destroys the transform. The motion state lives as long as its body, and
`btRigidBody`'s destructor leaves it alone: `AmmoRigidBodyComponent.dispose()` frees it, from
`getMotionState()`, after the body. `test/ammo-native-leaks.spec.ts` checks every path: it swaps each
Ammo class whose prototype has `__destroy__` for a wrapper that records every `new` by pointer, spies
on `Ammo.destroy` to drop the pointer again, runs a scenario once unwatched (module-wide objects such
as the shared `btVehicleTuning` and the scratch vectors are made on first use) and expects a second
run to leave nothing. It keys by pointer, not by wrapper object, because the motion state is freed
through the `btMotionState` wrapper `getMotionState()` returns, not the `btDefaultMotionState` one the
factory made. A new `new Ammo.X(...)` in the adapter gets a case there.

## A freshly-created collider not being visible to a query the very same tick

The exact same broad-phase-registration lag `gg-engine-physics-adapter-rapier` documents in detail
for Rapier also exists in this package's pinned Ammo.js build: every existing
`AmmoRaycastVehicleComponent`/`world.raycast()` test already calls `world.simulate(1)` once after
`addToWorld()` for exactly this reason. The `settleWorld()` no-simulate-in-between-moves test pattern
described there applies equally here.

## `world.raycast()` missing a hit when `from` starts inside (or has passed through) the target

Bullet's `rayTest` can only compute an entry point when the ray *starts outside* its target - once
`options.from` lands inside a convex shape (or has flown all the way through it and out the other
side), it finds nothing for that shape at all, from any distance further along the same direction,
not just while still inside it. `Rapier3dWorldComponent.raycast` doesn't have this gap (it calls
`castRay` with `solid: true`, Rapier's own explicit "report a hit at zero distance on whatever
contains the ray's origin" mode), so the exact same query behaves differently depending on which
physics adapter a world is built with - purely an adapter-parity bug, invisible from `packages/core`
alone.

Found from a real, reproducible gameplay report, not from reading Bullet's source first: a
Portal-style demo's `ObjectGrabController.tryGrab()` (core, shared across every adapter)
deliberately starts its pick-up ray a fixed distance in front of the holder's camera to dodge a
self-hit on the holder's own capsule - fine for a target further away than that offset, but that
same fixed offset lands *inside* a small grabbable prop sitting closer than it, which this gap then
makes silently ungrabbable - reproduced on Ammo specifically (Rapier handled the identical query
fine) only once the player stood close enough to the prop, matching the report exactly ("works fine
until I step back a bit").

**Fix**: `AmmoWorldComponent.raycast` now falls back to a discrete point-overlap probe
(`btCollisionWorld.contactTest`, the same discrete-overlap primitive
`AmmoCharacterControllerComponent.recoverFromPenetration` already uses for an unrelated reason)
whenever the plain `rayTest` found nothing - construct a throwaway zero-size `btGhostObject` (a
bare `btCollisionObject` has no public constructor in this build, "no constructor in IDL";
`btGhostObject` is a plain collision object with a real one, and nothing about it being a ghost
type matters since it's never added to the world) at `options.from`, run `contactTest`, and report
whatever it overlaps as a hit at distance 0 - mirroring Rapier's `solid` result shape exactly.

**A real filtering limitation, verified empirically rather than assumed**: `options
.collisionFilterGroups`/`collisionFilterMask` can only ever *narrow* what this fallback reports,
never widen it past whatever Bullet's own default pair filtering already lets through.
`ContactResultCallback`'s internal `needsCollision` check runs against a candidate's *real*
broadphase proxy and the callback's own `m_collisionFilterGroup`/`m_collisionFilterMask` fields
(fixed at Bullet's stock `DefaultFilter`/`AllFilter` values) - but `ConcreteContactResultCallback`
has no exposed setter for either field in this Ammo.js build (`set_m_collisionFilterGroup`/
`set_m_collisionFilterMask` are simply `undefined` on a constructed instance, unlike the same two
setters on `ClosestRayResultCallback`, which do exist and are what the plain `rayTest` above already
uses). Registering the probe itself in the broadphase with explicit group/mask bits via
`addCollisionObject` doesn't help either (tried and measured no effect - only the *candidate's* own
proxy is ever consulted). Net effect: a candidate whose `interactWithCollisionGroups` excludes this
world's default/main group (`mainCollisionGroup`, always group `0`) never reaches this fallback's
JS callback at all, no matter what `options` asks for - an unusual configuration in practice (most
bodies keep interacting with the default group even after adding custom ones), and not one the
reported bug hits (`tryGrab()` passes no filter at all, against a body left at the engine-wide
default `ownCollisionGroups`/`interactWithCollisionGroups: 'all'`). The fallback's own JS-side
group/mask check (reading each candidate's public `ownCollisionGroups`/`interactWithCollisionGroups`
getters) still meaningfully narrows *down* from whatever Bullet's fixed default let through - it
just can't rescue a candidate Bullet's own default already excluded upstream.

**A second, more severe regression this fix created and had to be paired with a fix for**:
`AmmoCharacterControllerComponent.trySnapToGround`'s ground-snap ray deliberately starts its `from`
point a hair inside this character's own capsule (moving "up" from the capsule's own lowest point
moves towards its center, not away from it) - previously a safe trick, since a ray starting inside
its own shape simply found nothing via plain `rayTest` and self-hits were never a concern. Once the
solid-ray fallback above started reporting a hit for exactly that "starts inside a shape" case, this
ray began self-hitting the character's own capsule on every tick instead of finding no ground -
confirmed by a full test-suite run after landing the fallback: a "free fall in empty space, no floor
at all" character-controller regression test failed with the character's fall arrested almost
immediately, because it was being reported as standing on itself. Fixed by wrapping
`trySnapToGround`'s `this.world.raycast(...)` call with the exact same temporary self-detach
`sweep()` already uses for its own `convexSweepTest` call (`collisionWorld.removeCollisionObject
(this.nativeBody)` / `detachIgnoredBodies()` before, `addCollisionObject`/`reattachIgnoredBodies`
after, in a `try`/`finally`) - `trySnapToGround` is the *only* internal caller of `world.raycast()`
in this package, so no other call site needed the same treatment, but the lesson generalizes: any
future internal raycast call in this package that relies on "my `from` point happens to be inside my
own shape, so it can't self-hit" needs the same explicit self-exclusion now, not just an assumption
about `rayTest`'s own limitation.

Regression coverage: `packages/ammo/test/components/ammo-world.component.spec.ts`'s `Raycast`
describe block has the solid-ray-hit-at-distance-0 case, the filter-narrowing case (candidate kept
in the default/main group alongside a custom one), and a close-range reproduction of the exact
`ObjectGrabController`-shaped query against a small prop resting on a pedestal;
`ammo-character-controller-freefall.spec.ts`'s existing "falls under gravity in empty space" test is
what caught the `trySnapToGround` regression.

**This fix alone did not resolve the original gameplay report - it was real and worth keeping (see
the regression coverage above), but the report's actual root cause turned out to be a different,
adapter-agnostic bug in `ObjectGrabController.tryGrab()` itself, fixed in `packages/core` instead -
see `gg-engine-core-development`'s own notes on it.** Found by reproducing the user's *exact*
reported failing position (read from the in-game dev console's entity inspector, not guessed) in a
jest harness matching the real scene geometry: the fixed `holderClearance()`-sized forward skip this
adapter fix was built to accommodate landed the ray not *inside* the small prop (this fix's case) but
*past* it entirely and into the pedestal the prop was resting on - a real, legitimate hit on a
non-grabbable body, which the "starts inside a shape" fallback above has no way to help with, since
the plain `rayTest` already succeeds (on the wrong target) and never reaches the fallback at all.
Worth remembering next time a raycast-adjacent gameplay bug report comes in only *partially*
resolved by an adapter-level fix: re-test with the reporter's own exact numbers before considering it
closed, rather than assuming a plausible-looking mechanism was the whole story once one real bug in
the vicinity has been found and fixed.

## Pitfall: `btKinematicCharacterController` produced zero collision response in this build

Implementing `AmmoCharacterControllerComponent`, the "obvious" approach - a `btPairCachingGhostObject`
+ capsule shape driven by Bullet's own `btKinematicCharacterController` via `setWalkDirection()` then
directly calling `preStep(collisionWorld)`/`playerStep(collisionWorld, dt)` (never `world.addAction`/
`stepSimulation`, to keep `move()` synchronous per the interface contract) - compiled and ran, but
produced **no collision response at all**, for both vertical (falling through a static floor) and
horizontal (walking straight through a wall) motion, verified empirically with a minimal standalone
repro against this package's actual pinned Ammo.js WASM build. `controller.onGround()` also reported
stale/incorrect state throughout (`true` immediately at construction, in mid-air, before any `preStep`
ever ran). The ghost object's own `getNumOverlappingObjects()` stayed at `0` before and after
`preStep` in every case, suggesting the class's internals depend on its `btGhostObject`
overlapping-pairs cache (populated by broadphase pair maintenance, which nothing here ever triggers,
matching the "no `world.addAction`" design) even though its main step logic is documented/believed to
use `btCollisionWorld::convexSweepTest` - a **direct** `convexSweepTest` call against the identical
shape/world/transforms, by contrast, correctly detected the same floor/wall every time. Root cause not
fully isolated (plausibly that dependency, or a build-specific issue with this class in the vendored
WASM binary) - not worth chasing further given a working alternative exists.

**Fix used**: drop `btKinematicCharacterController` entirely and implement the mover directly as a
sequence of `btCollisionWorld.convexSweepTest` calls (`AmmoCharacterControllerComponent`'s `sweep()`
helper - construct `btTransform` from/to, a `ClosestConvexResultCallback` with the character's own
`_ownCGsMask`/`_interactWithCGsMask` copied onto `set_m_collisionFilterGroup`/`set_m_collisionFilterMask`,
read `hasHit()`/`get_m_closestHitFraction()`/`get_m_hitNormalWorld()`, destroy all three Ammo objects
after). Movement is split into a horizontal sweep (with one step-up-and-retry pass for ledges up to
`maxStepHeight`, and one slide bounce along the hit plane's tangent when blocked) and a vertical sweep
(gravity/jump, also used to detect ground), plus a fallback downward raycast (via the existing
`IPhysicsWorld3dComponent.raycast()`, which already works reliably) approximating `snapToGroundDistance`
for a stationary/near-ground character with no explicit vertical input that tick. The ghost object is
still created and added to the collision world - it's just a transform/collision-object identity now,
not driven by the removed class. A `btPairCachingGhostObject` is not actually required for this
approach (a plain `btGhostObject` would do), but there's no reason to change it once a
`btPairCachingGhostObject` is already in hand.

**Pitfall inside that fix**: `convexSweepTest`'s `allowedCcdPenetration` parameter (passed as this
component's `offset`/skin value) lets the capsule end up resting *already slightly inside* whatever it
swept into - by exactly that amount (e.g. a resting `z` of `0.89` instead of the geometrically exact
`0.9` for a `0.01` offset). A ground-snap raycast whose `from` point is derived from that
already-slightly-penetrating position (even nudged up by only the same skin amount) starts *inside*
the floor's collision shape - and a ray that begins inside a shape does not register an entry hit
against it, so the snap silently always missed (character correctly fell/settled once via the main
vertical sweep, then immediately read back `isGrounded: false` on the very next horizontal-only move,
since nothing re-derives groundedness from a stale sweep result). Fix: start the snap ray comfortably
above the theoretical resting bottom (`max(skin * 4, 0.02)`, not just `skin`) - enough margin to clear
the sweep's own allowed penetration in the worst case - before sweeping down through
`snapToGroundDistance`.

**The same embedded-landing quirk also affects a core-level query that runs *after* `move()`, not just
this component's own ground-snap ray - worth backing the landing position off proactively rather than
trusting every future caller to add its own margin, even though (see the note at the end of this entry)
it turned out not to be the whole story.** The ground-snap fix above only patched the one ray inside
this file that happened to trip over `allowedCcdPenetration`'s embedding first; `position` itself was
still left embedded after any blocked vertical sweep, ceiling or floor alike. That looked, at first, like
the cause of a second, unrelated symptom: `CharacterController3dEntity.tryStandUp` (core, shared across
every backend) casts a headroom ray starting only `max(offset * 2, 0.02)` above the character's *current*
top to decide whether standing up from a crouch is clear, and jumping while crouched under a ceiling too
low to stand under was standing the character up mid-jump and clipping it into the ceiling. `move()` now
backs the landing position off by a shared `contactClearance` getter (`max(offset * 4, 0.02)` - the same
formula the ground-snap ray above already used, now factored out) whenever the vertical sweep is blocked
by something that *isn't* walkable ground underfoot (a ceiling while ascending, or a too-steep slope
pressed straight into) - deliberately **not** applied to the ordinary floor-landing branch, to avoid
perturbing that branch's established, tightly-tested embedded-by-`skin` resting precision. This is a
real fix worth keeping (it does make every consumer of `position` - not just `tryStandUp` - see a
non-embedded landing spot after a blocked vertical sweep), but **it did not fix the reported bug on its
own** - see the note below and `gg-engine-physics-adapter`'s "pitfall inside `tryStandUp`" style entry in
`character-controller-3d.entity.ts` for the actual root cause and fix, which landed in core instead.
Confirmed via a real end-to-end repro (`ammo-player-character-controller-integration.spec.ts`'s "crouch +
ceiling + jump" test - drives the real `CharacterController3dEntity` + `PlayerCharacterController` +
`AmmoWorldComponent` together, no mocks) that the character still stood up and clipped into the ceiling
with only this fix in place: the failure tick wasn't even touching the ceiling yet (still ~1.5cm below
it) - `move()`'s own sweep hadn't engaged at all, so there was no embedded landing position for this fix
to correct. The character's own natural, entirely legitimate per-tick rise had simply landed within
`tryStandUp`'s own ray margin of the ceiling for one tick, which is a category of bug this component's
`position` can't fix by itself no matter how clean it's kept - see core's fix (gate `tryStandUp` on
`isGrounded`) for why. Lesson for next time a core-level raycast/query fed by this component's `position`
behaves differently on Rapier than on Ammo: checking whether the Ammo-side position is quietly embedded
is a reasonable first hypothesis, but confirm it with a real end-to-end regression test before declaring
victory - a component-level test that only checks the position/raycast machinery in isolation (as the
first version of this fix's own test did) can pass while the actual reported symptom, driven through the
real entity, still reproduces.

Once core's actual fix (gate `tryStandUp` on `isGrounded`) was in place, this Ammo-side backoff was
re-checked for redundancy by reverting it alone and re-running the same end-to-end test: the character
correctly never stood up (core's gate alone is enough for *that*), but the resting `position` after the
blocked sweep was still measurably embedded in the ceiling for one tick. So this fix earns its keep for a
real, independently-confirmed reason - keeping every consumer of `position` honest, not just
`tryStandUp` - even though it wasn't the fix for the headline symptom. Worth re-running a check like this
(temporarily revert one candidate fix, keep the other, re-run the regression test) whenever two fixes for
the same bug report land in the same session, rather than assuming both are still pulling weight.

**Pitfall: an unconditional ground-snap fallback silently cancels every jump.** If `move()` falls back
to an extra downward ray/sweep whenever the main vertical sweep didn't already confirm grounded (e.g.
because the vertical component this tick was zero, or too small to register a floor hit), that
fallback must skip entirely whenever the desired vertical component is **upward** (jumping/rising) -
otherwise it pulls the character straight back down to the floor it just launched from, since a jump's
first tick or two moves it only a few centimeters up, well within any reasonable snap distance. Found
exactly this way: `jump()` visibly set the right internal state and the very first `move()` afterward
even integrated gravity correctly, but the character's height never changed frame to frame at all - the
snap fallback was undoing the small rise every single tick before it could accumulate. Fix: gate the
fallback on `dot(desiredVertical, up) <= 0` (falling or stationary), never when moving away from the
ground.

**Pitfall (more severe, found after the above): `convexSweepTest` has no built-in "don't hit me"
concept, and a character sweeping its own shape self-collides.** Unlike `btKinematicCharacterController`
(which excludes its own ghost object from its internal sweeps by identity, via a callback subclass
`needsCollision` override that JS can't replicate against the embind-exposed `ClosestConvexResultCallback`),
a hand-rolled `collisionWorld.convexSweepTest(shape, from, to, callback, ...)` happily reports the
character's **own** collider as the closest hit - a resting capsule always geometrically overlaps its
own ghost object's collider, by definition, at the sweep's `from` transform. Symptom was severe and
easy to misdiagnose as something else entirely: ordinary WASD movement on a completely flat, empty
floor (no walls, no other bodies at all) was capped to a small, *direction-dependent* fraction of the
intended speed (e.g. one strafe direction covering roughly half the expected distance while the exact
opposite direction was unaffected) - the self-hit's reported fraction/normal are essentially
floating-point noise from the exact geometry of the self-overlap, so different sweep directions "lose"
by different, inconsistent amounts. Do not try to fix this by filtering the hit normal (e.g. "discard
hits whose normal looks floor-like/walkable") - that was tried first and made things worse in a
different way: it also discards genuine ledge/step-corner hits whose blended normal (from sweeping into
a box's edge, not a clean face) happens to fall within the walkable-slope threshold, silently letting
the character glide through a real step instead of climbing it. The actual fix: exclude the character's
own collision object from the collision world for the duration of each sweep call -
`collisionWorld.removeCollisionObject(this.nativeBody)`, run `convexSweepTest`, then
`collisionWorld.addCollisionObject(this.nativeBody, ownMask, interactMask)` in a `finally` block. This
is the one case where filtering by collision group/mask isn't a viable alternative either: a
character's own group is generally not exclusive to it (it commonly shares the default/main group with
ordinary static geometry like the floor itself), so masking the query to exclude "my own group" would
also hide real obstacles that happen to share it, not just self. When implementing a from-scratch
sweep-based mover (here, or for any future adapter whose engine's native character controller turns out
unusable the same way `btKinematicCharacterController` did), write an end-to-end test that drives
continuous movement in **all four horizontal directions** (not just one) over a plain floor with
nothing else in the scene, asserting each covers the same, undiminished distance - a single-direction
test is exactly the kind of test that keeps this bug hidden (it happened to still look correct in the
direction that was tested first).

**Pitfall (most severe of all: silent, permanent tunneling through geometry, not just a jitter):
`convexSweepTest` finds nothing once this character's shape is even slightly embedded in a body,
forever after.** `convexSweepTest` is a conservative-advancement/GJK-based cast, which can only compute
a time-of-impact when it *starts* outside the target - a well-documented Bullet limitation, not a bug
specific to this package. The moment this character's shape ends up penetrating another body by even a
hair - from ordinary `allowedCcdPenetration`/skin tolerance on a settle, or a per-tick step distance
simply overshooting the exact contact point - **every subsequent `convexSweepTest` against that
specific body silently returns no hit at all, from any position, in any direction, permanently** (not a
one-tick glitch: this is a standing blind spot to that body until the character moves away and back).
Symptom that made this hard to trace: walking toward a low overhead beam correctly slowed the character
down tick over tick as it approached (a legitimate, not-yet-penetrating sweep hit each time) - then, the
instant it got close enough to end up a hair inside the beam, the very next `move()` found nothing there
at all and the character sailed straight through, at full speed, with zero further resistance. A test
that only checks "is progress blocked while approaching" (e.g. `is slowed/stopped when walking directly
into a wall` in this package's own suite) cannot catch this - it only shows up as a **failure to still
be blocked after having already made contact**; write the regression test as "walk *through* the
obstacle's full footprint" and assert final position never got picked up.

**Fix**: run a `recoverFromPenetration` step at the very top of `move()`, before any sweep, using
Bullet's discrete `btCollisionWorld.contactTest(collisionObject, resultCallback)` (a same-instant
overlap query, unaffected by the sweep's start-outside limitation since it isn't a cast at all) to find
the deepest current penetration and push the character back out along its normal before proceeding -
the same "recover from penetration" step `btKinematicCharacterController` runs internally (and the
reason this class needs its own copy, having dropped that class - see above). Two more embind quirks
specific to wiring this up in Ammo.js, found empirically, neither documented in `ammo-ambient.d.ts`:

- `ConcreteContactResultCallback`/`RayResultCallback`-style "JS-overridable" classes require the
  override to be an **own property of the instance**, not a prototype method - `class X extends
  Ammo.ConcreteContactResultCallback { addSingleResult() {...} }` fails at the very first call with
  `"a JSImplementation must implement all functions, you forgot
  ConcreteContactResultCallback::addSingleResult"`, even though the method is right there, because the
  generated glue checks `instance.hasOwnProperty('addSingleResult')` and an ES6 class method lives on
  the prototype, not the instance. Fix: `const cb = new Ammo.ConcreteContactResultCallback();
  cb.addSingleResult = function(...) {...};` (plain assignment after construction, not a subclass).
- Every object parameter a callback like this receives (`cp: btManifoldPoint`,
  `colObj0Wrap/colObj1Wrap: btCollisionObjectWrapper`) arrives as a **raw numeric handle**, not a
  wrapped instance, despite what the ambient types say - call the undeclared-but-present
  `Ammo.wrapPointer(ptr, Ammo.ClassName)` on each one before using any of its methods, or every method
  call throws `TypeError: ... is not a function`.
- `m_normalWorldOnB` always points from collision object B towards object A - which of the pair is
  "this character" depends on Bullet's own internal ordering of the two bodies for that pair, not call
  order, so compare `Ammo.getPointer(wrap0.getCollisionObject())` against
  `Ammo.getPointer(this.nativeBody)` to orient the push-out direction correctly instead of assuming a
  fixed side.
- Wrap the `contactTest` call in the same remove-self/`try`/re-add-self-in-`finally` pattern as
  `sweep()` above, for the same self-collision reason.

**Pitfall: a step-up assist that only checks "did this clear more horizontal distance" will
incrementally climb any smooth, tall, non-walkable obstacle it's pressed against.** A step-up-and-retry
pass (see the fix above) accepts stepping up whenever the retried horizontal sweep at the raised height
clears strictly more distance than staying flat. That comparison alone is not enough: sweeping a
capsule's rounded profile against a curved or perfectly vertical surface (a cylinder, a sphere) can
yield a *slightly* larger clearance fraction a few centimeters higher up for reasons that have nothing
to do with there being a step there - pure curvature/contact-point drift. Accepting the step on that
basis alone means every tick spent walking along such a surface nudges the character up by a small
fraction of `maxStepHeight`, compounding into visibly "climbing" a wall that is, by construction,
unclimbable (found by walking the character along a tall vertical cylinder in the example scene - it
slowly walked right up the side). Fix: after tentatively raising and re-sweeping horizontally, also
sweep straight back down by the raised amount from the new position and require that settle-down
actually lands on a normal within `maxSlopeClimbAngleRad` of `up` (reuse the same `isWalkableNormal`
helper used for grounding) before committing to the step at all; otherwise fall back to the ordinary
flat-sweep-and-slide result as if no step had been attempted.

**Pitfall: a vertical-only sweep with no slide-along-tangent leaves a character stuck jittering against
a too-steep slope instead of sliding down it.** The horizontal movement leg already slides the
remaining blocked distance along the hit surface's tangent when obstructed (see the self-collision
pitfall above); the vertical leg (gravity/jump/falling) originally did not - it just stopped dead at
whatever fraction the sweep allowed. Combined with `CharacterController3dEntity` correctly refusing to
treat a too-steep contact as "resting" (see its `isWalkableGround`, which keeps integrating gravity in
that case instead of zeroing it), the two together should make a character slide off a steep slope
under gravity - but without a slide step on the vertical leg too, the character just gets re-blocked at
(almost) the same point every tick, never actually going anywhere. Fix: mirror the horizontal leg's
slide logic on the vertical leg too - whenever the vertical sweep hits something that isn't a walkable
floor, project the remaining vertical distance onto the plane perpendicular to the hit normal and sweep
that as a second pass, same as an obstacle-blocked horizontal move already does.

**Pitfall: a ghost-object character controller's native Bullet contact response "pushes" dynamic
bodies, but is mass-blind and never spins them - it must be disabled, not built on.** A kinematic
character built as a `btPairCachingGhostObject` (see the note above on why `btKinematicCharacterController`
itself is unusable here) is never added via `addRigidBody`, so it's never actually integrated by the
constraint solver - but `performDiscreteCollisionDetection` still generates manifolds between it and
any dynamic body it overlaps during `stepSimulation`, and the solver still processes those manifolds:
`btRigidBody::upcast()` on a non-rigid-body collision object returns null, so the solver falls back to
treating that side of the manifold as a fixed/immovable body. The resulting correction lands entirely on
the dynamic body, but since it's driven by the manifold's penetration depth and Bullet's own
Baumgarte/split-impulse recovery-speed cap - not by any real momentum transfer from the "immovable" side
- it comes out at *roughly the same magnitude regardless of the dynamic body's own mass*, and carries no
friction/tangential component (so it never spins a pushed sphere). Confirmed empirically
(`3d/player-character`, added while building `pushDynamicBody`): a light and a heavy dynamic box
both got shoved at effectively the same ~0.8 m/s by an identical walk-into, even with a hand-rolled,
explicitly mass-aware push additionally disabled - i.e. this native response was the actual (mass-blind,
non-rotating) source of "pushing" the whole time, silently drowning out anything a mass-aware push tries
to add on top. Fix: set `CF_NO_CONTACT_RESPONSE` (4) alongside `CF_CHARACTER_OBJECT` (16) on the ghost
object's collision flags at construction (`ghostObject.setCollisionFlags(CF_CHARACTER_OBJECT |
CF_NO_CONTACT_RESPONSE)`) so Bullet's own dynamics never generates a response for it at all, then
implement pushing entirely by hand as its own step: reuse the hit info an existing horizontal sweep
already produces (extend the sweep helper's result type with the hit `Ammo.getPointer()`, look it up in
`AmmoBodyComponent.nativeBodyReverseMap` to recover the wrapping component), model the contact as a
simple inelastic collision against a virtual character mass (`bodySpeedAlongPush = characterSpeed *
pushMass / (pushMass + bodyMass)`, only ever *adding* velocity along the push direction, never
subtracting) - set linear velocity only, no shape-specific handling needed. Computing `characterSpeed`
itself needs real `desiredTranslation / dt`, not the raw per-tick translation distance alone (which is
off by a factor of the tick's own timestep) - `ICharacterController3dComponent.move()` takes an optional
trailing `dt` argument for exactly this, which `CharacterController3dEntity` always passes (its own tick
delta); a backend that doesn't push dynamic bodies is free to ignore the parameter entirely. A backend
that *does* push dynamic bodies, however, must not fall back to treating the raw per-tick distance as if
it were already a speed when a caller omits `dt` (found live in both `AmmoCharacterControllerComponent`
and `Rapier3dCharacterControllerComponent`, which had copy-pasted the identical fallback: `dt && dt >
1e-9 ? len / dt : len`) - `CharacterController3dEntity` always passes `dt`, so this only bites a caller
going through `ICharacterController3dComponent` directly without it, but when it does, it silently
understates push force by roughly a factor of `dt` (a 16ms tick's displacement is ~60x smaller than the
equivalent m/s figure) rather than erroring or visibly misbehaving, which is exactly the kind of
wrong-but-plausible-looking physics that goes unnoticed. Fix: skip the push for that tick entirely when
`dt` is missing/non-positive, guarded by `@gg-web-engine/core`'s `warnOnce` (deduped process-wide by
message text, not per-instance, so a scene with several such characters logs once total) rather than
per-tick spam. Both this component and `Rapier3dCharacterControllerComponent` used to hand-roll this
with their own `private static warnedMissingDtForPush` boolean before `warnOnce` existed - reach for
the shared helper instead of repeating that pattern in a new backend.

**Related pitfall, easy to misdiagnose as "friction can't induce rotation" - it can: a pushed sphere
given pure linear velocity looked like it would never start rolling on its own, but the real cause was
`m_rollingFriction` being set equal to sliding friction, not any inability to generate spin from sliding
contact.** First measured while chasing the pitfall above: giving a resting sphere pure linear velocity
and letting it slide across a static floor for dozens of ticks decelerated it as expected, but its
angular velocity never left exactly zero the whole time - which looks exactly like "this Bullet build's
contact solver just doesn't generate the friction torque that would spin a sliding sphere up into
rolling." The actual cause was `AmmoFactory.createRigidBodyFromShape` calling
`environmentBodyCI.set_m_rollingFriction(options.friction)` - reusing the *sliding*-friction value (0.5
by default, via `defaultBodyOptions`) as *rolling* friction too, a physically distinct and normally much
smaller quantity (real-world rolling-resistance coefficients run roughly two orders of magnitude below
typical sliding-friction ones; Bullet's own construction-info default is `0`, i.e. no rolling resistance
at all). At `rollingFriction: 0.5`, the same manifold's rolling-friction constraint damped any spin the
sliding-friction contact *did* generate back out within the same solver step it was generated in, before
anything outside the solver ever read a nonzero value - so it wasn't that the inducing torque was
missing, it was being cancelled in the same step it appeared. Confirmed by isolating the two: reverting
sliding friction back to its old value while leaving `rollingFriction` at a small fixed default
(decoupled from `options.friction` entirely) was enough on its own to restore natural slide-to-roll
spin-up - no sliding-friction change needed. This means a project that first "fixes" the symptom by
manually setting a pushed sphere's angular velocity to the rolling-without-slipping value (`ω = (speed /
radius) · (up × pushDirection)`, the `ω` that makes the contact point's velocity `v_com + ω ×
(-radius·up)` exactly zero) is treating the wrong layer - once `m_rollingFriction` is fixed at the
factory level, that per-push workaround becomes redundant (rolling now emerges from ordinary floor
contact, the same way it would for any other shape/interaction, not just a character's push) and should
be removed rather than layered on top; a workaround like this is also easy to get backwards on the
*sign* of `ω` (an earlier version of it used `direction × up`, which Bullet's own naturally-induced spin
- the actual ground truth once compared - showed to be exactly opposite: `up × direction`), one more
reason to prefer removing it over trying to keep it "correct" once it's no longer needed for anything.
Picking the actual *magnitude* for that small rolling-friction default matters too, not just getting it
away from `options.friction` - too small (an initial `0.02`) undershoots badly, giving a pushed sphere
8+ *simulated* seconds to coast to a stop (bounces off several walls in a room-sized space first, reading
as "never stops" even though it technically does eventually); this repo settled on `0.05` after measuring
stop time across a spread of values by giving a resting sphere realistic rolling-without-slipping
velocity and counting simulated ticks to rest.

**Related pitfall: fixing `m_rollingFriction` above still leaves a sphere spinning about the
contact-normal axis (a "top" spin, not a "rolling" spin) undamped *forever*, not just slowly -
`m_rollingFriction` and sliding friction only ever touch spin about axes *tangent* to the contact
normal.** A sphere's contact point velocity is `ω × r_contact` (`r_contact` pointing from center to the
single contact point, i.e. straight down for a sphere on flat ground) - this is exactly zero whenever
`ω` is parallel to `r_contact`, i.e. spin purely about the vertical/contact-normal axis, no matter how
fast that spin is. Neither sliding friction nor `m_rollingFriction` (which only opposes the kind of spin
that couples to translation via the rolling condition) generates any torque against that axis, since
there's no relative sliding at the contact point to oppose. Confirmed empirically: a sphere given *only*
vertical-axis angular velocity (zero linear velocity, zero other-axis spin) held that exact spin speed,
completely undiminished, for 12+ simulated seconds with the `m_rollingFriction` fix above already in
place - not a slow decay, no decay at all. A straight-on push (character running directly behind a body)
only ever imparts rolling-axis spin, which is why this can go unnoticed for a while, but any
off-center/glancing contact (brushing something at an angle, a wall bounce that isn't perfectly square)
puts some spin on the vertical axis too, which would otherwise persist literally forever once everything
else has settled. Bullet models resistance to *this* axis as a third, separate quantity,
`m_spinningFriction` - unlike `m_rollingFriction`, `btRigidBodyConstructionInfo` has no field for it at
all, so it can't be set via the construction-info object during body construction; it's only ever
settable on the already-constructed `btRigidBody` itself, via `nativeBody.setSpinningFriction(x)`
(`AmmoFactory.createRigidBodyFromShape` calls this right after `new Ammo.btRigidBody(...)`, before
wrapping it in `AmmoRigidBodyComponent`). Reuses the same `0.05` magnitude as `m_rollingFriction` - both
are "resistance to spin" quantities of the same physical character, just about different axes.

## `ignoredBodies`: excluding a specific body from this character's own sweeps *and* penetration recovery

`AmmoCharacterControllerComponent.ignoredBodies` (a `Set<AmmoRigidBodyComponent>`) is implemented by
temporarily removing each currently-ignored body from `dynamicAmmoWorld` via
`AmmoRigidBodyComponent.detachFromBroadphaseTemporarily()`/`reattachToBroadphase()` - two small public
methods on that class using its own `addRigidBody`/`removeRigidBody` pair (not
`addCollisionObject`/`removeCollisionObject`, which is for ghost objects like the character's own
shape, not full rigid bodies) - right alongside the character's own self-exclusion in **both**
`sweep()` and `recoverFromPenetration()`, via a shared `detachIgnoredBodies()`/
`reattachIgnoredBodies()` helper pair. Both call sites matter equally: excluding a body from `sweep()`
alone stops it from blocking *movement*, but `recoverFromPenetration()` runs independently (at the top
of every `move()`, regardless of whether that tick's sweep would have hit anything) and reacts to
*any* overlap by shoving the character out - so a body excluded only from `sweep()` still gets treated
as a solid obstacle the instant it overlaps the character (e.g. a currently-held prop the holder walked
into before the hold spring moved it away), reintroducing the exact "held prop blocks/launches its own
holder" bug `ignoredBodies` exists to fix, just via the other code path. `detachFromBroadphaseTemporarily()`
returns `false` (no-op) for a body that isn't currently `addedToWorld`, so `reattachIgnoredBodies()` is
only ever called with the subset that was actually detached - reattaching a body that was never removed
would double-add it to the broadphase.

`CharacterController3dEntity.recreateCapsule()` (core, shared across every adapter) copies the old
capsule's `ignoredBodies` into the freshly-created replacement itself before discarding the old one -
this is a core-level fix, not an Ammo-specific one, but worth knowing when debugging a crouch/stand
transition that appears to silently drop a held-object exclusion: without it, every capsule swap (e.g.
`recreateCapsule`) would reset to an empty set and re-enable collision with whatever was being ignored.

## Every `AmmoTriggerComponent` is excluded from a character's own sweeps (broadphase detach) and from every `world.raycast()` (JS-side post-filter, not broadphase detach) - these are two different mechanisms, deliberately

A `Trigger` (see `ITrigger3dComponent`) is a sensor with no collision response by definition - it was
never supposed to be a solid obstacle to *any* query, character-owned or not. Several call sites need
this, and only one of them still uses the broadphase-detach mechanism - every other one uses a
JS-side post-filter instead, because the broadphase-level one turned out to have a real, measured
performance cost against real (non-box) scene geometry:

- **`AmmoCharacterControllerComponent.sweep()`** calls `AmmoWorldComponent.detachTriggers()`/
  `reattachTriggers()` (pulling every `AmmoTriggerComponent` out of the broadphase for the query's
  duration via `AmmoTriggerComponent.detachFromBroadphaseTemporarily()`/`reattachToBroadphase()` -
  `removeCollisionObject`/`addCollisionObject`, since a trigger's native body is a ghost object, not
  a full rigid body) - alongside its own `detachIgnoredBodies()`/`reattachIgnoredBodies()`. This is
  the one remaining caller: its `convexSweepTest` is driven by `Ammo.ClosestConvexResultCallback`,
  which this Ammo.js build never exposes an overridable `addSingleResult` on (unlike
  `ConcreteContactResultCallback`, see below), so there is no JS-side hook available to reject a
  trigger candidate mid-sweep the way every other call site here does - a physical broadphase detach
  is the only option left.
- **`AmmoCharacterControllerComponent.recoverFromPenetration()`** uses `Ammo.ConcreteContactResultCallback`
  (its `addSingleResult` is already a JS override, needed anyway to compute the penetration
  push-out), so it resolves the *other* side of each candidate contact via
  `AmmoBodyComponent.nativeBodyReverseMap` and skips it (`return 0` without updating
  `worstDistance`/`worstPush`) when that resolves to an `AmmoTriggerComponent`, instead of detaching
  anything. It used to detach/reattach every trigger around its `contactTest` call, up to 4 times per
  invocation (its own internal correction loop) - see the "starts appearing over time" note below for
  why that mattered more than it looked.
- **`AmmoCharacterControllerComponent.trySnapToGround()`**'s ground-detection ray calls
  `AmmoWorldComponent.raycast()` directly, which already excludes triggers on its own (next bullet) -
  it needs no trigger handling of its own at all beyond that, only its pre-existing self-exclusion
  (`removeCollisionObject(this.nativeBody)`) and `detachIgnoredBodies()`/`reattachIgnoredBodies()`.
- **`AmmoWorldComponent.raycast()`** does **not** use `detachTriggers()`/`reattachTriggers()` at all.
  It uses `Ammo.AllHitsRayResultCallback` (every hit along the ray, unsorted) instead of
  `ClosestRayResultCallback`, then picks the closest hit in JS whose resolved body is not an
  `AmmoTriggerComponent` (`m_hitFractions` - smaller is closer). `solidRayFallback`'s own
  `contactTest` callback does the identical check inline (skips a candidate that resolves to an
  `AmmoTriggerComponent` before considering it further) rather than detaching anything either.

**Why raycast() doesn't just reuse detachTriggers()/reattachTriggers(), even though that's the
"obvious", already-proven-correct mechanism right next to it:** it was the first version of this fix,
and it caused a severe, real regression - not a hypothetical one. The reproducing scene had one
world-enclosing `Trigger3dEntity` (a map-bounds kill volume - a huge box around the whole playable
area, left at the default/main collision group like everything else) over a streamed map of real
triangle-mesh static geometry. Repeatedly removing and reinserting that huge
AABB into `btDbvtBroadphase` doesn't just cost O(1) bookkeeping - each reinsertion forces Bullet to
regenerate that trigger's broadphase pairs and re-run *narrow-phase* collision detection against
every real body it overlaps (narrow-phase runs regardless of the ghost object's
`CF_NO_CONTACT_RESPONSE` flag, which only suppresses the constraint solver's response, not collision
detection itself - same point `gg-engine-core-development`'s trigger-vs-sweep note makes elsewhere).
With `PlayerCharacterController`'s third-person camera-collision raycast calling `raycast()` every
tick (on top of the character's own already-existing 3 sweep-related detach/reattach cycles per
tick), this measured at 300+ ms per simulated frame the moment a player character existed - confirmed
via isolated timing directly around `stepSimulation`, and confirmed *specific to real scene content*:
an isolated synthetic benchmark using simple box shapes for the same body count showed no such cost
even under far more detach/reattach churn than the real scene ever produced, while only real
(triangle-mesh) static geometry reproduced it. The post-filter approach touches the broadphase not at
all, so it has none of this cost, at the price of Bullet reporting every hit along the ray instead of
just the closest one (negligible - a ray typically crosses only a handful of shapes).

**The lesson generalizes beyond this one call site - and undoing it at the raycast() layer alone
wasn't enough on its own:** removing and reinserting a *large* collision shape into
`btDbvtBroadphase` at high frequency is not free the way it looks from the API alone, once real
(non-primitive) scene geometry is in play - prefer a query-time post-filter over a broadphase
detach/reattach for anything that runs every tick or every frame. The first pass at this fix only
converted `raycast()` itself and left `recoverFromPenetration()`/`trySnapToGround()` on the
detach/reattach path, reasoning (wrongly) that "the character's own movement-resolution calls...only
run when that specific character is actually moving/ticking" made them a lower-frequency, tolerable
baseline. That's backwards: `recoverFromPenetration()` runs unconditionally on *every* tick a
character exists at all (per its own doc, "must run before any sweep this tick"), not just while
moving, and its own internal correction loop repeats the detach/reattach up to 4 times in a single
call - a far higher frequency than a third-person camera's one raycast per tick ever was. A real,
reported symptom this produced: a chase/third-person camera (and, since it's a broadphase-wide
effect and not localized to the character, every other body resting near the map-bounds trigger's
real geometry too) visibly jittering, worse the longer a session ran and the more of a streamed-in
map's real geometry the map-bounds trigger had come to overlap - the per-reinsertion narrow-phase
cost scales with how much real geometry currently overlaps the reinserted trigger, so the same
detach/reattach call gets more expensive over a play session purely from more map chunks having
loaded, with no leak or bug required to explain "it gets worse the longer/more you play." Fixed by
applying the identical JS-post-filter technique to `recoverFromPenetration()` too (see above) -
`trySnapToGround()` needed no separate fix at all once it was routed through `raycast()`, since that
already excludes triggers on its own. Reserve the physical detach/reattach pattern only for a call
site with no JS-filterable native callback available at all (`sweep()`'s `ClosestConvexResultCallback`,
per the bullet above) - never assume a call site is "low frequency enough" without actually checking
how often it runs and how many times it repeats the detach/reattach internally.

See `gg-engine-core-development`'s `RaycastResult`/`RaycastOptions` doc for the cross-adapter
contract every adapter's `raycast()` must satisfy uniformly (a raycast never resolving a trigger as
a hit) - a character could crouch but never stand back up before this fix
(`CharacterController3dEntity.tryStandUp()`'s headroom raycast was permanently "blocked" by the same
trigger, retried every tick per its own doc, so a one-off glitch was actually a permanent stall), and
a third-person camera collapsed onto the character every tick.

**Measured cost of the new `solidRayFallback()` fallback path** (`raycast()`'s own doc explains why
it exists): now that a trigger is never resolved as a hit, a ray whose only intersections are
trigger volumes - previously short-circuited by "hitting" the trigger - reaches `solidRayFallback()`
on every such call, allocating a `btGhostObject`/`btSphereShape`/`btTransform` and running one
`contactTest`. Benchmarked directly (`AmmoWorldComponent`, real Ammo/Bullet, no mocks) against a
world-enclosing trigger with real static geometry: ~0.07ms/call with 300 static bodies spread near
the ray origin (realistic scene density), rising to ~0.5ms/call in a deliberately pathological case
of 500 large static bodies all overlapping the exact probe point (not a realistic layout - real
scenes don't stack hundreds of colliders on one point). Both are negligible next to the 300+ms/frame
detach/reattach regression this whole fix exists to avoid, and even the pathological case stays well
under a 16ms frame budget for the handful of calls (`recoverFromPenetration()`'s up-to-4 plus one
camera raycast) this can run per tick. No further optimization needed here.

Bug found empirically (regression test: `ammo-trigger-player-vehicle-integration.spec.ts`): before
this, a character walking straight at a `Trigger`'s volume physically stopped dead at its boundary
instead of walking through it - `convexSweepTest`/`contactTest` test geometry only, unaffected by the
`CF_NO_CONTACT_RESPONSE` flag a trigger's ghost object carries (that flag only suppresses
`btDiscreteDynamicsWorld`'s own constraint-solver response, a completely different code path this
character's hand-rolled mover never uses to begin with - see the class's own doc for why). So a
character could get stuck straddling a trigger's boundary, `onEntityEntered` firing correctly (its
capsule genuinely does overlap the volume at that boundary) but `onEntityLeft` never following, since
the character could make it no further in. `AmmoTriggerComponent.onEntityEntered`/`onEntityLeft`
themselves needed no fix at all - they already resolved a character-controller overlap correctly via
the shared `AmmoBodyComponent.nativeBodyReverseMap` every body component registers into; the bug was
purely that the character could never actually get far enough into/out of the volume to exercise it
realistically. See `gg-engine-physics-adapter-rapier`'s own note on this same class of bug on that
adapter (a different root cause there - `ActiveCollisionTypes`/`QueryFilterFlags`, not a manual
broadphase-detach loop - but the identical symptom: a trigger physically blocking movement).

Their *type* did need a fix, separately: both getters used to force-cast whatever
`nativeBodyReverseMap` resolved to `AmmoRigidBodyComponent`, which type-checked even for a
character-controller overlap but was inaccurate - a character controller only satisfies
`IBodyComponent` (`.entity`/`.position`/`.rotation`/...), not `IRigidBodyComponent`
(`linearVelocity`/`resetMotion()`/`onCollisionStart`/`onCollisionEnd`). Both getters are now typed
`Observable<AmmoRigidBodyComponent | AmmoCharacterControllerComponent>` (`| null` for
`onEntityLeft`), matching the core `ITrigger3dComponent.onEntityEntered`/`onEntityLeft` contract
(`PTypeDoc['rigidBody'] | PTypeDoc['characterController']` - see `gg-engine-core-development`'s
type-accuracy note on this). `Trigger3dEntity` itself was never at risk (it only ever reads `.entity`
off the emitted value), but adapter-level code reaching these getters directly and calling a
rigid-body-only member against what was actually a character controller would have hit a runtime
`undefined`/throw with no compile-time warning. The narrowing still ultimately rests on an explicit
cast (`nativeBodyReverseMap`'s own value type is the abstract `AmmoBodyComponent<any>`, since any
subclass - in principle including another `AmmoTriggerComponent` - can register there), justified by
the contract that a trigger's overlap partner is always a rigid body or a character controller, never
another trigger - not something the type system can verify on its own from this map's shape.

## `AmmoTriggerComponent` reacts to `world.removed$` to purge a stale overlap - but only ever emits `onEntityLeft` on a microtask, never synchronously

A body disposed elsewhere (e.g. a map chunk's static geometry freed on unload) while still recorded
in a trigger's own `overlaps` set used to stay there until some *later* `checkOverlaps()` poll
happened to notice it dropped out of the ghost object's live overlap list. By then its native pointer
had already been freed and can have been reused for an unrelated new allocation, which
`AmmoBodyComponent.nativeBodyReverseMap` (keyed by raw pointer) then resolved to a completely
different, still-live entity - `onEntityLeft` fired for the wrong entity, and app code reacting by
removing *that* double-disposed something still in active use. Fixed by having
`AmmoTriggerComponent`'s constructor subscribe to `this.world.removed$` and, on any removal, look up
the removed component's `nativeBody` **by native pointer** (`Ammo.getPointer()`, not object identity -
`overlaps` holds whatever wrapper objects `getOverlappingObject()` handed back, which embind doesn't
guarantee are the same JS object as the `nativeBody` a component retains from its own construction,
even though both wrap the same pointer) among `overlaps`, and drop it there if found. `removed$` fires
synchronously from `removeFromWorld`, *before* that body's own `dispose()` runs (see
`AmmoBodyComponent.removeFromWorld`), so the pointer being compared is always still a live handle at
comparison time.

**`onEntityLeft` itself is deliberately never emitted synchronously from this reaction** - only
`queueMicrotask(() => this.onLeft$.next(left))`, after the stale entry is already deleted
synchronously. It carries a component, not its pointer: a body removed with `dispose` is already
gone from `nativeBodyReverseMap` when the microtask runs, so a pointer would resolve to `null`, and
core's `ITriggerComponent.onEntityLeft` contract (every adapter) is to report the removed body.
`left` is resolved through `nativeBodyReverseMap` synchronously, in the `removed$` handler (the
handle is still live there), falling back to the removed component itself, so `onEntityLeft` names
the same component `onEntityEntered` reported for that pointer (pointer -> map), whichever component
sharing the native body carried `removed$` - a component without an entity would make
`Trigger3dEntity.onEntityLeft` emit `null`. Regression: `ammo-car-disposal.spec.ts`'s "inside a
trigger". `onLeft$`
therefore carries either a pointer (from `checkOverlaps()`) or a component. Emitting synchronously was the first version of this fix, and it caused a real,
reproduced regression: `world.removed$` can fire from deep inside another component's own in-progress
lifecycle operation - found via `CharacterController3dEntity.recreateCapsule()` (called by the
`isCrouching` setter), which removes the *old* `characterController` with `dispose: true` partway
through swapping in the new one, well before reassigning `this.characterController = created`. If a
trigger's `onLeft$` subscriber (app code driving despawn/reset logic through `Trigger3dEntity`, e.g. a
map-bounds kill-volume resetting a character that wandered outside it) reacts by writing straight back
into that same character (e.g. setting `.position`), it does so through the *old*, currently-being-
disposed `characterController` - the swap hasn't happened yet on that same call stack. That corrupted
Ammo/WASM state badly enough to eventually trip `Aborted(OOM)` (Emscripten's abort, after which every
further call into the module fails) some number of ticks later, nowhere near the actual point of
corruption - a genuinely hard bug to trace back to its cause without a minimal repro. Deferring to a
microtask sidesteps this entirely: the purge itself still happens immediately (so a same-pointer
reallocation can never resolve to the stale entry), but the notification only ever runs after every
currently in-flight synchronous call stack - including whatever triggered the removal - has finished,
so no `onLeft$` subscriber can ever be reentered into an unrelated component's own in-progress
lifecycle transition. Any future reactive hookup off `world.removed$`/`added$` inside an Ammo
component should default to this same deferred-emission shape rather than assuming its subscribers
are safe to reenter synchronously - they generally aren't, since nothing about their own call sites
was written expecting to run nested inside arbitrary unrelated removal code.

## `AmmoTriggerComponent.checkOverlaps()`: broadphase pairs, decided by the step's own manifolds

A `btPairCachingGhostObject`'s `getNumOverlappingObjects()`/`getOverlappingObject(i)` list is filled
by the broadphase alone: every object whose AABB overlaps the ghost's AABB. That AABB is the
world-space bounding box of the rotated shape, so on its own a box trigger rotated 45 degrees about
Z fires for a body in its bounding box's corners, and a `COMPOUND` trigger anywhere in the union of
its children's AABBs (the empty quadrant of an L). `checkOverlaps()` keeps a listed body only if
the shapes really overlap - a contact point with `getDistance() <= 0` (touching or inside; points at
a small positive distance within the collision margins don't count) - deciding each one by the
first rule that applies:

1. **No component in `nativeBodyReverseMap`**: skipped, there is nothing to report.
2. **Both shapes concave** (`MESH` or `PLANE`, alone or inside a `COMPOUND` - `shapeHasConcave`, core's
   `shapeContains` memoized per descriptor): Bullet's dispatcher has no algorithm for a concave-vs-concave pair
   (`btEmptyAlgorithm`), so no narrowphase - the step's or `contactPairTest`'s - ever reports a
   contact for it. The broadphase result stands: such a pair overlaps while the AABBs overlap.
   `AmmoFactory.createTrigger` logs an Ammo-specific `warnOnce` saying so for a trigger shape
   containing a `MESH`/`PLANE`, next to core's `warnIfMeshTrigger`.
3. **The last step left a manifold for the pair**: overlapping iff one of its contact points has
   `getDistance() <= 0`. The ghost object (collision flags `5`: `CF_STATIC_OBJECT` from
   `btCollisionObject`'s default plus `CF_NO_CONTACT_RESPONSE`) stays `ACTIVE_TAG`, so the
   dispatcher's `needsCollision` passes for all its pairs and the narrowphase runs for each of them
   every substep, static and sleeping partners included (measured). `AmmoWorldComponent.
   processManifolds()` already walks `getNumManifolds()`/`getManifoldByIndexInternal(i)` after every
   step for collision events; whenever the world has a trigger it also hands every manifold whose
   `getBody0()`/`getBody1()` pointer is a registered trigger ghost (`triggersByPointer`, kept by the
   trigger's `addToWorld`/`removeFromWorld`/`dispose`) to that trigger - zero-contact manifolds
   too, since "tested, not touching" is an answer - regardless of `enableCollisionEvents`. A
   `COMPOUND` side yields one manifold per child pair; any one touching counts. The trigger keeps
   that as `stepPartners`/`stepTouching`, valid while its `stepId` equals the world's `stepCount`
   (bumped only by a `simulate()` call that actually stepped). `Trigger3dEntity` ticks at
   `OBJECTS_BINDING`, after `PHYSICS_SIMULATION`, so in a `GgWorld` tick the walk always precedes
   `checkOverlaps()`. Like the broadphase list it filters, the result describes the poses at the
   last substep's collision detection (`performDiscreteCollisionDetection` runs before
   `integrateTransforms`), one substep behind the bodies' current transforms.
4. **Anything else** (`testPair`): a body added since the last step (`addCollisionObject`/
   `addRigidBody` puts it into the ghost's list at once via `btDbvtBroadphase::createProxy`, but its
   manifold only exists after the next dispatch), a `COMPOUND` pair none of whose children's AABBs
   overlap (the compound algorithm frees its child algorithms and their manifolds), or a trigger not
   yet through a step since it was added. In order: a cached result if neither the trigger's nor the
   body's pose (`[x, y, z, qx, qy, qz, qw]` from `getWorldTransform()`, compared exactly) changed
   since the pair was last tested - so a static trigger next to static geometry is tested once; a
   JS check that a rigid body's `getAabb()` corners all lie inside one convex part of the trigger's
   shape (a `BOX`/`SPHERE`, alone or as one `COMPOUND` child), which means overlapping with no
   narrowphase - skipped outright for a trigger with no such part (`canContainAabb`, computed once
   per component, since the shape never changes); and otherwise one `btCollisionWorld.contactPairTest(ghost, other, callback)`. The
   cache is rebuilt on every call (pairs that left the list drop out) and purged by pointer on
   `world.removed$`, since a freed pointer can be reused.

**Why the manifold route matters**: `contactPairTest` builds and runs a fresh collision algorithm
for the pair. For convex vs a BVH triangle mesh it walks every triangle in the trigger's AABB with
no early exit (returning `0` from the JS callback doesn't stop it) and crosses WASM->JS once per
contact point, so a large trigger over dense static level geometry paid that every frame even with
nothing moving. Reading the step's manifolds costs a few embind calls per pair. There's no per-pair
route to a manifold in this build (`btBroadphasePair.m_algorithm`/`getAllContactManifolds`/
`btManifoldArray` aren't in `ammo.idl`), which is why the trigger's results come from the
world-wide walk rather than from its own pairs. With a trigger in the world the walk reads both
bodies of every manifold, not only of those with contacts.

**Detaching a trigger deletes its manifolds.** `detachTriggers()`/`refreshCG` remove and re-add the
ghost: the pairs come back at once (`createProxy`), their algorithms and manifolds don't until the
next step. That's why the step's results are copied into the trigger during the walk rather than
looked up from the dispatcher in `checkOverlaps()`; a character's sweeps run at
`PHYSICS_SIMULATION - 5`, before the step, so they never cost a trigger its manifold results.

`contactPairTest` runs the pair's collision algorithm with no dispatcher or collision-group
filtering (the broadphase already applied the groups when it listed the pair). Its
`ConcreteContactResultCallback` is created once per trigger on first use and destroyed in
`dispose()`; its `addSingleResult` override gets raw pointers (`wrapPointer(cpPtr,
Ammo.btManifoldPoint)`, as in `recoverFromPenetration()`). `btRigidBody.getAabb` fills two
module-wide scratch `btVector3`s.

`overlaps` holds the wrapper objects `getOverlappingObject()` returns (identity-stable per
pointer); a body that stops touching while its AABB still overlaps leaves through the same diff as
one whose AABB left, and the `removed$` purge above matches by pointer. A body touching several
children of a `COMPOUND` trigger is one pair, so it enters and leaves once. Regression:
`ammo-trigger.component.spec.ts`'s "exact shape overlap" block (rotated box, L-shaped compound, a
static body, a body crossing from one child into the other and out), its "narrowphase cost" block
(no `contactPairTest` for pairs the step decided, also with `enableCollisionEvents = false`; one
test for a static pair with no manifold until either side moves; the AABB-inside check for a box
and for a compound child) and the concave `MESH`-vs-`MESH` case. They spy on
`world.dynamicAmmoWorld.contactPairTest` to count narrowphase runs.

## `IRigidBodyComponent.applyForce`/`applyImpulse`/`applyTorque`/`applyTorqueImpulse`: Bullet's own semantics fit the contract

Bullet accumulates `applyForce`/`applyTorque` into the body's `m_totalForce`/`m_totalTorque`, uses
them in every internal substep of the next `stepSimulation` and clears them at its end
(`clearForces`), which is exactly the "next `simulate()` call only, all substeps" lifetime the core
contract asks for - no adapter bookkeeping. Two embind details: this build exposes no
`applyCentralForce`, so a central force is `applyForce(force, zero rel_pos)`; and `rel_pos` is the
point relative to the centre of mass in world orientation, so a world point is converted with
`getCenterOfMassPosition()`. Every call ends in `activate(true)`, as the velocity setters do, or a
sleeping body ignores the force. `prepareStep` and the `kinematicVelBodies` integration in
`simulate()` are unaffected. `setWheelFrictionSlip`/`getWheelFrictionSlip` on the raycast vehicle
read/write `getWheelInfo(i).m_frictionSlip`, which `btRaycastVehicle::updateFriction` reads every
step.

`getWheelContact(i)` reads `m_raycastInfo.m_contactPointWS`/`m_contactNormalWS`,
`m_wheelsSuspensionForce` (already in Newtons: Bullet multiplies the spring's acceleration by the
chassis mass) and `m_skidInfo`. It tests contact with `m_groundObject`, as `isWheelTouchesGround`
does, never `m_raycastInfo.m_isInContact`: `updateWheelTransform`, which `getWheelTransform` calls
every tick for the wheel meshes, starts with `updateWheelTransformsWS`, and that resets
`m_isInContact` to `false`, so it reads `false` for every wheel after the first render tick. Don't
use `m_raycastInfo.m_wheelAxleWS` for the axle either: it is the chassis axle without steering
(Bullet steers only the wheel transform `updateFriction` builds its own axle from). The values go
to core's `buildWheelContact` together with `m_maxSuspensionForce`: `m_wheelsSuspensionForce` is
the spring's force before `updateVehicle` clamps it to `m_maxSuspensionForce` for the impulse.
Bullet runs the vehicle action after integrating the chassis, so the contact point and the
chassis' pose and velocities read after `simulate()` are from the same moment.

`m_groundObject` is written only by `rayCast`, which nothing calls while the vehicle's action is
out of the world, so it would keep the last step's contact through a removal and, after a re-add,
until the next step - at the old location, wherever the chassis has been moved since. Bullet's own
`resetSuspension` keeps it too, while it overwrites `m_contactNormalWS` with `-m_wheelDirectionWS`,
so a teleport (`resetTo`, a network snap) would report the old ground with a made-up normal.
`addToWorld` and `resetSuspension()` therefore clear it on every wheel (`clearWheelContacts`,
`set_m_groundObject(0)`). `removeFromWorld` does not touch it: `isWheelTouchesGround` and
`getWheelContact` check `addedToWorld` before reading anything native, which covers a removed
vehicle, and `removeFromWorld(world, true)` frees `nativeVehicle` - a second removal writing into it
would write into freed WASM memory, since an embind call on a freed object doesn't throw. For the
same reason `dispose()` clears `addedToWorld` itself: a vehicle disposed without a removal would
otherwise keep reading the freed vehicle.

`setWheelGroundOffset` (see `gg-engine-physics-adapter`'s "wheel ground offset") is applied in
`prepareStep`: `set_m_chassisConnectionPointCS` with the wheel's position lowered by the offset,
passed through the scratch vector (embind copies it into the struct). `getWheelContact` raises the
contact point by the applied offset along the chassis' up from the same `getWorldTransform()`, and
`getWheelTransform` raises the centre against `m_raycastInfo.m_wheelDirectionWS`, which the
`updateWheelTransform` call just before recomputed from the current chassis pose. Bullet's
`resetSuspension` leaves the connection point alone, so the offset survives it with no code.

Bullet checks no wheel index either (`btAssert` is compiled out of this build): `getWheelInfo(4)`
or `setSteeringValue(v, 4)` on a 4-wheel vehicle reads or writes WASM memory past `m_wheelInfo`
and returns whatever is there. Every wheel-indexed method goes through `hasWheel(i)` first (a
setter does nothing, `getWheelFrictionSlip` returns 0, `isWheelTouchesGround` `false`,
`getWheelContact` `null`).

The axle is built from the steering the last step used, not `getSteeringValue`: an app steering
between `simulate()` and reading the contact would otherwise turn the axle of a contact the step
produced with the old steering. `setSteering` mirrors each wheel's value in its record's
`steering`, and `prepareStep` (called by `simulate()` before `stepSimulation`, see below) copies it
to `stepSteering`. The chassis rotation and centre of mass come from one `getWorldTransform()` (a
`btRigidBody`'s world transform is its centre-of-mass frame).

**The "ignored while not in a world" half of the contract needs an explicit guard.** `clearForces()`
only iterates the world's bodies, so a force/torque applied to a body outside the world (before
spawn, or between `removeFromWorld` and `addToWorld`) stays in `m_totalForce`/`m_totalTorque` and
fires as one summed push on the first step after it is (re)added. All four `apply*` methods return
early on `!this.addedToWorld` (the flag `AmmoBodyComponent` keeps) besides the `bodyType !==
'dynamic'` check; regression: `ammo-rigid-body-forces.spec.ts`'s "dropped, not banked".

## `AmmoWorldComponent.simulate()`: substeps of `delta / n`, never carried over

`simulate(delta)` runs `n = max(1, ceil(dt / fixedTimeStep))` substeps (clamped by `maxSubSteps`) of
exactly `dt / n` each, so the simulated time of every call equals `dt`. See `fixedTimeStep`'s doc for
the whole rationale; the history behind it:

- **Bullet's own accumulator drifts against the render loop.** `stepSimulation(dt, maxSubSteps,
  fixedTimeStep)` consumes whole `fixedTimeStep` chunks and carries the rest into the next call: at a
  real ~16.7 ms delta it alternates between simulating 10 ms and 20 ms. Nothing else in the tick loop
  is quantized like that (`CharacterController3dEntity.move()` uses the real `dt`, `position` reads
  `getWorldTransform()` with no interpolation), so a held `Grabbable3dEntity` flickered along the
  strafe axis, and a camera flickered against a moving raycast vehicle. `Rapier3dWorldComponent`
  uses the same split (`delta / n` steps, nothing carried over) and never had this.
- **Bullet's single-step variable-timestep mode (`stepSimulation(dt, 0)`) removes substepping
  altogether**, and that broke this package's own tests at ordinary `simulate(60)` frames (a vehicle's
  suspension stopped settling, a trigger's exit stopped firing).
- **Even with `stepSimulation(dt, n, dt / n)`, Bullet's accumulator is involved inside the call and
  keeps time in `float`**: `float(dt) / float(dt / n)` can come out just below `n`, so Bullet ran
  `n - 1` substeps and carried one into the next call (which then ran `n + 1`, of its own length). It
  happened about once per 1000 calls with jittery deltas; for a kinematic body it also doubled that
  frame's derived velocity (`saveKinematicState` divides the move by `(n - 1) * h`). `simulate()` now
  passes `dt + h / 2` (the float division always lands between `n` and `n + 1`), then calls
  `stepSimulation(0, 0)`: variable-timestep mode with a zero step simulates nothing, sets
  `m_localTime = 0` (dropping the half substep) and syncs every motion state to its body's current
  transform. The return values are `[n, 0]` for every call - regression:
  `ammo-frame-rate-independence.spec.ts`'s "runs exactly ceil(delta / fixedTimeStep) substeps".
  `stepSimulation(0, 0)` also calls `clearForces()`, harmless since `stepSimulation` itself already
  cleared them at the end of the real step.

**The substep length depends on the frame rate** (8.3 ms at 30/60 FPS, 5.6 ms at 90, 10 ms at 100,
6.9 ms at 144), so the solver isn't bit-identical across frame rates. Measured with a 1549 kg raycast
vehicle at 30/60/90/100/144 FPS: braking distance, cornering yaw over 3 s and suspension travel on a
landing all agree within ~2% (after the brake conversion below). A constant substep with an
accumulator plus render interpolation (the textbook alternative) would make the physics identical,
but costs up to one substep of display lag against the camera (the jitter cases above, now as lag)
and changes what `position` means for every consumer; `GgWorld`'s `fixedPhysicsStep` option already
gives an app a constant step (without interpolation) if it needs one. A bouncing ball *does* differ
by frame rate: its rebound height depends on where a step boundary falls relative to the impact,
because the `erp2 = 0.8` penetration correction (`init()`) injects energy for a deep penetration -
but that's equally sensitive to a 5 cm change of drop height at a fixed frame rate (apex 1.95 m vs
4.73 m from ~5 m), a property of `erp2`, not of the substepping.

**Raycast vehicle brakes are converted per substep.** Bullet's `btRaycastVehicle::setBrake` takes the
maximum impulse of one substep (`updateFriction` -> `calcRollingFriction` clamps the wheel's rolling
impulse to `m_brake`); the engine force, by contrast, is multiplied by the step length inside Bullet
(`rollingFriction = m_engineForce * timeStep`), so it already is a force. `applyBrake()` stores the
force (Newtons); `simulate()` calls `prepareStep(dt / n)` on every vehicle in
`raycastVehicles` right before `stepSimulation`, setting `m_brake = force × substep length` - exact,
since every substep of one call has that length. Unconverted, a 1549 kg car braked at 3.4 g at 50
FPS, 4.1 g at 60 and 5 g at 144 with the same values. Note also that Bullet applies a wheel's brake
only while its engine force is exactly `0`.

**Bullet's ray test against a box hundreds of meters long misses now and then.** A test car on a
`4000 m` box floor lost wheel contact at random while braking (every few frames, a different wheel)
and decelerated at a fraction of its brake force; on a `PLANE` it braked at exactly `sum(F) / m`.
Use a plane or modest boxes for vehicle tests.

## `onCollisionStart`/`onCollisionEnd`: manifold polling, not a native callback

`AmmoRigidBodyComponent.onCollisionStart`/`onCollisionEnd` (backing `IRigidBody3dComponent`'s
contract) are driven entirely by `AmmoWorldComponent.simulate()`'s own `processManifolds()`,
called once per tick right after `stepSimulation` - Ammo/Bullet has no native "collision
started/ended" callback usable from this embind build, so this package uses the standard polling
technique instead: walk `dispatcher.getNumManifolds()`/`getManifoldByIndexInternal(i)` (both
declared directly on the `btDispatcher` base class - `_dynamicAmmoWorld.getDispatcher()` returns
one), and for each manifold with `getNumContacts() > 0`, resolve `manifold.getBody0()`/
`getBody1()` back to components via the existing `AmmoBodyComponent.nativeBodyReverseMap` (no
second reverse-map needed). A `Map<string, [AmmoRigidBodyComponent, AmmoRigidBodyComponent]>` keyed
by a sorted `"${lowerPtr}:${higherPtr}"` string, diffed frame to frame, is what turns "which pairs
have contacts this tick" into "started"/"stopped" events - present now but not last frame = start,
present last frame but not now = end.

**Every start event of a `simulate()` call is built before the first one is emitted.** A subscriber
may remove or dispose a body (a car disposed from its own `onCollisionStart`): `removeRigidBody`
cleans the body's broadphase pairs, which releases its contact manifolds, and `dispose()` frees the
body - building the reciprocal event (or any later pair's) after that reads a freed `btManifoldPoint`
and the freed body's velocity, which returns garbage instead of throwing. `buildCollisionStart`
reads everything native; the emit loop that follows reads nothing native. Regression:
`ammo-car-disposal.spec.ts`'s "from its own collision event".

**A manifold existing is not the same as two bodies touching** - Bullet keeps a manifold alive for a
mere broad-phase AABB overlap with zero narrow-phase contact points, so gating on
`getNumContacts() > 0` (not manifold presence alone) is required, exactly as the general skill's
task description warns.

**Triggers and the character controller need no special-casing at all, because they already fail a
simpler check.** Both `AmmoTriggerComponent` (a `CF_NO_CONTACT_RESPONSE` ghost object) and
`AmmoCharacterControllerComponent` (also a ghost object) still generate ordinary manifolds/contact
points against anything they overlap - `CF_NO_CONTACT_RESPONSE` only suppresses the *solver*'s
response, not narrow-phase manifold generation, confirmed by this package's own dedicated test
(`ammo-rigid-body-collision.spec.ts`'s trigger-overlap case: a real floor collision fires
`onCollisionStart` while a trigger occupying the same overlap volume never does). Rather than
checking collision flags/instance type against two separate classes, one `instanceof
AmmoRigidBodyComponent` check on **both** resolved components is sufficient and simpler - a trigger
or character controller's ghost object resolves to its own, different component class via the same
reverse map, so it's excluded automatically without needing to know that CF_NO_CONTACT_RESPONSE is
even involved.

**Contact geometry/impulse API surface used** (none of this is declared in `ammo-ambient.d.ts` as a
single documented group, so recording the exact combination here): `btManifoldPoint
.getPositionWorldOnA()`/`.getPositionWorldOnB()` (contact point on each side, in world space),
`.get_m_normalWorldOnB()` (contact normal - **always points from the manifold's body1 ("B") towards
its body0 ("A")**, the same convention `AmmoWorldComponent.solidRayFallback` already documented and
relies on; orient it per-body by negating for whichever side is body0), and
`.getAppliedImpulse()` (solved impulse magnitude for that contact point, already non-negative in
practice - picking the contact with the largest one is enough to pick "the" contact when a manifold
has several, e.g. a box resting flush on a floor with 4 corner contacts).

**`relativeVelocity` is necessarily an approximation, not the literal pre-collision approach
vector.** Bullet resolves contact response within the same `stepSimulation` call that first
generates a manifold's contact points, so by the time `processManifolds()` runs (right after
`stepSimulation` returns) and reads `self.linearVelocity`/`other.linearVelocity`, both are already
post-response - there's no embind hook exposed in this build for a pre-solve velocity snapshot.
This is fine in practice: the two reciprocal events remain exact negations of each other by
construction (both read the same two velocities at the same instant), which is the property the
core contract and this package's own reciprocal-event test actually check, rather than bit-exact
physical precision.

**`onCollisionEnd`'s `null` case is not just "best-effort via dispose"** - `processManifolds`
checks `this.children.includes(...)` for the other side of an ended pair, which flips to `null`
for a plain `removeFromWorld()` (dispose or not), not only an actually-disposed component. No
dedicated test exercises the disposed-while-touching sub-case specifically (removed-while-touching
is the one path this package's own suite doesn't happen to need for its reported scenarios), but the
mechanism naturally covers both since `children` reflects `removed$`/`added$` regardless of whether
`dispose()` was also requested.

Regression coverage: `packages/ammo/test/components/ammo-rigid-body-collision.spec.ts` - a falling
box landing on a static floor (start event, `impulse > 0`, roughly-vertical normal), the reciprocal
event on the floor with a negated normal and negated `relativeVelocity`, no re-firing of
`onCollisionStart` for a pair that has settled at rest across many further `simulate()` calls, an
end event when a settled box is knocked straight up and separates, and a trigger overlapping a real
floor collision never producing a rigid-body collision event for that overlap (only its own
`onEntityEntered`).

**Performance: don't extract contact-point/impulse data for a pair that was already touching last
frame.** The first version of the collision-event walk (`processManifolds()`) ran its per-contact `getContactPoint(j)`/
`.getAppliedImpulse()` loop for *every* manifold with contacts, every tick, unconditionally - but
that data is only ever used to build a `CollisionEvent` for a pair transitioning into contact
(`onCollisionStart`); for a pair already present in `previousContactPairs` (still resting on
something from a prior tick) it was computed and immediately discarded, every single frame. In a
scene with many settled bodies - stacked crates, a car's wheels on the ground, static level geometry
resting on other static geometry - that's the steady-state common case, not the rare one, so this
was real, always-on wasted cost: `getContactPoint`/`getAppliedImpulse` each cross the embind/WASM
boundary, which is measurably more expensive per call than plain JS. Fix: check
`this.previousContactPairs.has(key)` (cheap - just the two `Ammo.getPointer()` calls and a string
key, already needed anyway to track `currentPairs`) and `continue` before ever touching a contact
point, for any pair already known to be touching. This shrinks the *unconditional* per-tick cost of
collision polling for an already-settled scene down to "one manifold walk, cheap
pointer/map-lookup work per manifold, no embind contact/impulse calls at all" - the expensive path
now only runs proportionally to how many pairs are *newly* touching this tick, not how many are
touching in total. Worth checking for the same shape of waste in any future adapter that polls
native per-contact data every tick rather than reacting to a native start/stop event directly
(Rapier/matter-js don't have this problem at all - their own `onCollisionStart`/`onCollisionEnd`
implementations are driven by the native engine's own edge-triggered event queue/callback, which
simply never fires for a continuing contact in the first place).

**`AmmoWorldComponent.enableCollisionEvents` (default `true`) lets an app opt out of collision-event
polling.** Even after the above optimization, `processManifolds()` still does one cheap
pass over every manifold every `simulate()` call - unconditionally, regardless of whether anything is
subscribed - to know which pairs are currently touching. For an app that never reads
`onCollisionStart`/`onCollisionEnd` at all, and has a very large number of simultaneously-resting
bodies (a big debris field, a dense physics playground), that per-manifold bookkeeping is pure
overhead with nothing to show for it. With `enableCollisionEvents = false`, `simulate()` skips
`processManifolds()` entirely in a world with no trigger; with a trigger it still walks the
manifolds after each step but only routes the trigger ones (see `checkOverlaps()` above), so
`onEntityEntered`/`onEntityLeft` are unaffected either way. Toggling this back to `true` later resumes
normally without needing to clear any state first: `previousContactPairs` is simply never advanced
while disabled, so the first `processManifolds()` call after re-enabling diffs the world's
actual current contacts against whatever `previousContactPairs` last held (empty, if collision
events were never enabled before) - any pair already touching at that point is (re-)reported as a
fresh `onCollisionStart`, which is the correct, if slightly delayed, way to surface a transition that
happened while nobody was watching, rather than silently losing it. This flag is Ammo-specific by
design (see the flag's own doc comment) - Rapier2d/3d and matter-js derive these events from a native
start/stop event rather than polling, so they have no equivalent always-on cost and don't need (and
should not get) a matching setting.

## Wiring `bodyType: 'static'`/`'kinematic_pos'`/`'kinematic_vel'` and `ccd`

`AmmoFactory.createRigidBodyFromShape` is the one place all of this is set up - see
`gg-engine-physics-adapter`'s own section on the general `bodyType`/`ccd` contract first.

**Every one of these is a `btCollisionObject` collision *flag* or activation *state*, not something
Bullet derives from `mass` on its own.** `mass === 0` alone (what `bodyType !== 'dynamic'` already
zeroes) makes a body immovable by forces, but `isStaticObject()`/`isKinematicObject()` are backed by
`CF_STATIC_OBJECT`/`CF_KINEMATIC_OBJECT`, two completely separate bits nothing in this package used to
set at all - confirmed empirically (and worth re-checking if this ever regresses): before this was
added, every "static" body in the engine reported `isStaticObject() === false`, so anything reading
that flag (this component's own `debugBodySettings`, `clone()`) silently mislabeled every static body
as dynamic. Fix, both inlined as local numeric constants in `ammo-factory.ts` following the existing
`CF_CHARACTER_OBJECT`/`CF_NO_CONTACT_RESPONSE` convention (Ammo.js's embind bindings only expose these
as a string-keyed type, not real numeric exports - see those two constants' own doc comments):
`CF_STATIC_OBJECT = 1` for `bodyType: 'static'`, `CF_KINEMATIC_OBJECT = 2` for either kinematic
variant. A kinematic body additionally needs `setActivationState(DISABLE_DEACTIVATION)` (`= 4`, same
activation-state constant `AmmoRaycastVehicleComponent`'s chassis body already uses) - without it,
Bullet eventually deactivates a kinematic body that's gone motionless for a while exactly like it would
a resting dynamic one, and a deactivated body ignores further `setWorldTransform` writes.

**A teleport has to write every pose slot Bullet reads for that body type.** The
`position`/`rotation` setters (`AmmoBodyComponent`, shared by every body type) end in
`applyWorldTransform(transform)`, which `AmmoRigidBodyComponent` overrides per body type:

- `kinematic_pos`/`kinematic_vel`: `nativeBody.setWorldTransform(transform)` **and**
  `nativeBody.getMotionState().setWorldTransform(transform)`. Once `CF_KINEMATIC_OBJECT` is set,
  Bullet's own `btRigidBody::saveKinematicState` runs every `stepSimulation` for that body and
  **overwrites `m_worldTransform` by reading it back out of the body's motion state**
  (`getMotionState()->getWorldTransform(m_worldTransform)`); the delta from the previous step is the
  kinematic velocity that lets it push/wake dynamic bodies it sweeps into. A `setWorldTransform`
  alone is reverted by the next step - confirmed with a slider-driven moving-platform floor
  (`kinematic_pos`, position written every tick) that could be dragged down but not back up. There
  is no separate "next kinematic transform" API (unlike Rapier's `setNextKinematicTranslation`).
- `dynamic`: `nativeBody.setCenterOfMassTransform(transform)` **and** the motion state.
  `setCenterOfMassTransform` also sets the interpolation transform/velocities and recomputes the
  world-space inertia tensor (a rotation teleport through `setWorldTransform` alone leaves the
  inertia tensor oriented for the old rotation until the next step). The motion state matters
  because `btRaycastVehicle.updateWheelTransform(i, true)` (`AmmoRaycastVehicleComponent
  .resetSuspension()`) places the wheels from the chassis's motion state, which otherwise still held
  the pre-teleport pose.
- `static`: the base `setWorldTransform` alone - Bullet reads nothing else of a static body, and a
  static body teleported every tick (`SurfaceFollowingEntity`'s road planes) keeps zero velocity,
  which is the point. Its broadphase AABB still follows, since `btCollisionWorld`'s
  `m_forceUpdateAllAabbs` (default `true`) updates inactive objects too.

**Setters pass values through shared scratch objects, never `new Ammo.btVector3(...)`.**
`scratchVector(x, y, z)`/`scratchQuaternion(q)` (`src/ammo-scratch.ts`, not exported from the
package; `AmmoBodyComponent`'s protected statics of the same names delegate to them) return one
module-wide `btVector3`/`btQuaternion` with the value set; every native call they feed
(`setOrigin`, `setRotation`, `setLinearVelocity`, `setAngularVelocity`, `newTransform`'s
`btTransform` constructor) copies it. A `new Ammo.btVector3` per setter
call is never freed by the garbage collector: `SurfaceFollowingEntity` moves its planes every tick,
which piled up two leaked objects per plane per tick until `Aborted(OOM)`. Any new per-tick native
call taking a vector should use the scratch objects (or free what it allocates).

**`resetMotion()` works in place** - `clearForces()`, zero linear/angular velocity, and for a
dynamic body `applyWorldTransform(getWorldTransform())` so the interpolation velocities (copied from
the now-zero velocities by `setCenterOfMassTransform`) and the motion state are cleared too.
`AmmoRaycastVehicleComponent.resetMotion()` calls it, then `resetSuspension()`. It used to remove the
body (and the vehicle's action) from the world for one tick and re-add it, as a workaround for
"linear velocity randomly turns NaN on the next tick after a reset". That workaround emitted
`world.removed$`/`added$`, which made `SurfaceFollowingEntity` drop the reset car's road plane (the
car then fell forever), and its own NaN check ran right after re-adding, before any step, so it could
never detect anything. The NaN could not be reproduced: 9000 resets (a car driven around rolling
hills at 30/60/144 FPS, reset to random positions and orientations, often embedded in the ground or
upside down, on `SurfaceFollowingEntity` planes and on a triangle mesh; with the workaround, with
`setWorldTransform` only, and with `setCenterOfMassTransform`) stayed finite. Regression coverage:
`ammo-frame-rate-independence.spec.ts`'s reset tests. If a NaN after a reset ever shows up again,
reproduce it with the reporter's exact pose before adding a workaround back.

**`kinematic_vel` has no native Bullet equivalent at all** - a `CF_KINEMATIC_OBJECT` body's transform
is only ever moved by explicit `setWorldTransform` writes; Bullet's dynamics solver never integrates a
kinematic body's `linearVelocity`/`angularVelocity` into its position the way it does for a dynamic
body (those fields are still stored and readable, and still matter for contact response - a dynamic
body pushed by a moving kinematic one reads a sensible relative velocity - but nothing auto-advances
the kinematic body's own position from them). Emulated instead by `AmmoWorldComponent.simulate()`,
which keeps its own `kinematicVelBodies: Set<AmmoRigidBodyComponent>` (registered/unregistered by
`AmmoRigidBodyComponent.addToWorld`/`removeFromWorld`) and, once per `simulate()` call - not per
internal substep, since `linearVelocity`/`angularVelocity` are a per-second rate for the whole call
regardless of how many substeps `stepSimulation` splits it into - integrates
`position += linearVelocity · dt` and rotates by `angularVelocity`'s axis/magnitude via `Qtrn
.rotAround`, writing through the same `position`/`rotation` setters an app would use. Because
`kinematic_pos` vs `kinematic_vel` collapse to the identical `CF_KINEMATIC_OBJECT` flag natively,
Bullet has no way to report back which one a body was created as - `AmmoRigidBodyComponent` stores its
own `bodyType` explicitly rather than trying to re-derive it, which `clone()` also depends on.

**`ccd` (dynamic bodies only) uses Bullet's swept-sphere CCD**, `setCcdMotionThreshold`/
`setCcdSweptSphereRadius` - cruder than Rapier's conservative-advancement sweep of the real shape (see
`gg-engine-physics-adapter-rapier`), since Bullet only sweeps an approximating sphere, but it's the
only CCD Bullet has. Both values are derived from the constructed body's own world-space AABB
(`nativeBody.getAabb(aabbMin, aabbMax)`, called right after construction so it's still at the body's
starting transform) rather than hand-computing a shape-specific bounding radius per `Shape3DDescriptor`
variant (`MESH`/`CONVEX_HULL`/`COMPOUND` would otherwise need real vertex-iteration math) - half the
AABB's diagonal as the radius, `motionThreshold = radius` (trigger the sweep once a step's motion
exceeds roughly the body's own size) and `sweptSphereRadius = radius * 0.5` (Bullet's own canonical
CCD setup convention, e.g. its `Kinematic`/`Chains` demos: the swept sphere approximating the moving
shape is smaller than the shape itself, not equal to it).

## `MESH` shapes: indexed, unwelded, quantized below 2^21 triangles

`AmmoFactory.createShape`'s `MESH` case reads the descriptor through core's `meshShapeArrays`, which
returns typed arrays and rejects an index past the vertices (Bullet would read outside the mesh).
It adds each vertex once, in order, with `findOrAddVertex(v, false)`, and each face with
`addTriangleIndices`.

Don't build it with `addTriangle(a, b, c, true)`. That welds vertices: for every corner Bullet's
`findOrAddVertex` searches all vertices added so far, which is quadratic in the vertex count (1.4 s
for 15k vertices, against 0.1 s for 58k indexed). The descriptor is already indexed, and both builds
give the same triangles: `ammo-mesh-shape.spec.ts` casts rays near the edges against both (a ray
through a shared edge may report either triangle's normal).

A `MESH` without faces is refused before anything native is built: Bullet's BVH build over zero
triangles writes outside its memory ("memory access out of bounds") and corrupts the heap every Ammo
world on the page shares, so every world after it fails too. The check is in the factory, not in
`meshShapeArrays`: three draws an empty `MESH` fine, and an app may pass one as the debug
descriptor of a body built on its own shape. Rapier refuses it with a similar error (3D contract
suite).

The `btBvhTriangleMeshShape` uses quantized AABB compression (a quarter of the BVH memory; the
quantized boxes only grow, the triangles are tested exactly) below
`AmmoFactory.MAX_QUANTIZED_BVH_TRIANGLES` (2^21) triangles, and the full-size BVH from there on. A
compressed node stores `(partId << 21) | triangleIndex` (Bullet's `MAX_NUM_PARTS_IN_BITS` is 10, and
its asserts are compiled out), so a larger triangle index spills into the part bits and Bullet reads
mesh parts that don't exist. The spec checks the flag with the BVH constructor stubbed for the big
mesh (a real 2-million-triangle BVH takes seconds and hundreds of MB). A leak spec counting these
constructors must track liveness per pointer: the scratch vector freed during the build can hand its
address to the BVH shape created right after.

A test that only checks that a body *was created* from a descriptor misses a broken mesh: a mesh
whose corners are mixed up (say `x` from one vertex and `y` from another) builds fine and collides
with nothing. Drop something on it, as `ammo-frame-rate-independence.spec.ts`'s "collides with a
triangle mesh" does.

## Frame switch (`onFrameSwitch`): every copy of the pose Bullet keeps

The hooks (see `gg-engine-physics-adapter` for the contract) live on `AmmoBodyComponent` (ghost
objects: triggers, character controllers), `AmmoRigidBodyComponent`, `AmmoRaycastVehicleComponent`,
`AmmoCharacterControllerComponent` and `AmmoWorldComponent`. None calls `activate()`.

- **Rigid body**: velocities first (rotated), then the world transform is changed in place and
  passed to `setCenterOfMassTransform`, which also sets the interpolation transform (Bullet sweeps
  from it for CCD and the AABB of a body under continuous collision; left behind, the next step sees
  a streak from the old pose) and copies the current velocities into the interpolation velocities -
  hence velocities first. For a kinematic body it takes the interpolation transform from the current
  world transform, already the new one, so `saveKinematicState` derives no velocity from the switch.
  Then the motion state (`getMotionState().setWorldTransform`), which kinematic bodies and wheels
  are placed from. A dynamic body's pending `getTotalForce()`/`getTotalTorque()` (forces applied
  since the last step; a force at a point is already split into the two) is cleared and re-applied
  rotated.
- **AABB**: `updateSingleAabb` on every moved object. Bullet refreshes AABBs in a step only for
  active, non-static objects, so without it a static or sleeping body stays findable by raycasts and
  overlaps only where it was.
- **Contact manifolds** are kept (warm-starting, no collision end/start from the switch). The world
  hook moves each point's `m_positionWorldOnA/B` and rotates `m_normalWorldOnB`: Bullet recomputes
  the positions from body-local ones each step, but keeps the normal of a point the narrowphase does
  not regenerate.
- **Vehicle**: Bullet recomputes world-space wheel data at the start of each step, so only what is
  read before it moves: each wheel's `m_contactPointWS`/`m_contactNormalWS`, and its transform via
  `getWheelTransform(i)` from the moved chassis.
- **Ghost objects (triggers)** keep their overlapping pairs: everything moves together. Their
  overlaps are AABB-based, so a static `PLANE` (an infinite AABB) counts as inside every trigger, and
  a yaw can change which near-miss AABBs overlap.

Pitfalls hit while writing them:

- **Never send the basis through a quaternion.** `getRotation()`/`setRotation()` re-derive the
  3x3 basis and perturb its float32 components; a running car amplified that into 0.3 mm of drift
  from an *identity* switch. `moveTransformByFrame` computes `Rz(yaw) * basis` from the rows and
  writes basis and origin back with `setFromOpenGLMatrix` (column-major). An identity switch then
  changes nothing.
- **`btMatrix3x3.getRow(i)` returns a copy, and every call returns the same temporary
  `btVector3`.** Holding `getRow(0)`, `getRow(1)`, `getRow(2)` gives three handles to row 2 (the
  wrong basis, a car turning off course by tens of meters), and `setValue` on one changes nothing in
  the matrix. Read each row's components before the next call.
- **Far from the origin, ammo.js is single precision.** 15-21 km out a coordinate has a 1-2 mm step:
  the frame-switch suite's `far` car drive differs from the near-origin one by ~3 cm, ~0.14° and
  ~6 cm/s, and spawning the car there (switches on the first two ticks, at rest) gives the same.
  Near the origin (the `recentred` scenario) it stays within ~1.5 mm. `ammo-frame-switch.spec.ts`
  passes the measured `farBounds`.

## Keep this skill current

This file is read by future agents fixing/extending `packages/ammo` specifically, not by end users of
the engine. If Ammo/Bullet's API fights the mapping described in `gg-engine-physics-adapter` in some
new way, or something written here turns out wrong/incomplete once you've actually worked with it, add
a short note (what went wrong, why, the fix) before finishing, folded into the relevant section rather
than left as a loose log entry.
