---
name: gg-engine-core-development
description: Modify packages/core of gg-web-engine — the dimension-agnostic and 2D/3D abstract interfaces, entities, math, and world classes that every rendering/physics adapter implements. Use when the task touches packages/core itself, not app code or a specific adapter package.
---

# Developing packages/core

`packages/core` (`@gg-web-engine/core`) has **no rendering or physics library dependency** — it
only defines abstractions (interfaces, generics, math, entity/world plumbing) that adapter
packages (`packages/three`, `packages/pixi`, `packages/ammo`, `packages/matter`,
`packages/rapier2d`, `packages/rapier3d`) implement. Treat it as the contract layer: changes here
ripple into every adapter and every app.

## Layout

```
src/base/    dimension-agnostic: IComponent, IEntity, clocks, math (Point2/3, Quaternion,
             Matrix4, Box, splines), inputs, GgWorld base class, body-options base,
             assets/ (fetch with progress, the per-world asset cache), screens/ (ScreenManager),
             audio/ (MusicPlayer, playAudioOneShot, the mobile audio preset - helpers written
             against the audio scene/source contract only, so they work with any audio adapter)
src/2d/      2D specialization: Gg2dWorld, Entity2d, 2D components/interfaces, 2D shapes
src/3d/      3D specialization: Gg3dWorld, Entity3d, 3D components/interfaces, 3D shapes,
             loaders, controllers (camera/car/free-fly), GgCarEntity, MapGraph3dEntity
src/dev/     in-page console + debugger UI, performance meter
```

Each of `base/2d/3d` mirrors the same sub-structure: `components/{physics,rendering}`,
`entities/`, `interfaces/`, `models/`. When adding a concept to 3D, check whether it belongs in
`base/` instead (dimension-agnostic) before duplicating it into both `2d/` and `3d/`.

## 2D is a strict counterpart of 3D: same API, same semantics, same units

Every 2D interface, entity, world command, level class and default is the counterpart of its 3D
twin (`CharacterController2dEntity` ↔ `CharacterController3dEntity`, `Gg2dLevelLoader` ↔
`Gg3dLevelLoader`, `rapier2d` ↔ `rapier3d`, ...): same member names, same option names, same
behavior, the same console commands and the same numeric defaults, differing only where
dimensionality forces it (`Point2` vs `Point3`, a scalar angle vs a quaternion, no Z axis, no
camera view modes). A change to one side - a new option, a changed default, a bug fix in shared
logic such as gravity integration or collision-event dedup - is made to the other side in the same
change, and its contract suite (`test/contract/physics-(2d|3d).contract.ts`, see below) gets the
same test on both sides. Something 3D-only by nature (lights, GLB models, vehicles, frames) is the
only exception.

**Both dimensions measure in meters, kilograms and seconds**: positions and sizes in meters,
velocities in m/s, `physicsWorld.gravity` in m/s² (`{x: 0, y: 9.82}` in 2D, screen Y down),
forces in N, particle sizes in meters, character tuning (`walkSpeed` 4 m/s, `maxStepHeight`
0.3 m, ...) and the level loader's `"Player"` capsule (`radius` 0.4, `centersDistance` 1) identical
in 2D and 3D. There is no pixel unit anywhere in core: how many screen pixels a meter covers is the
2D visual adapter's business (`ICamera2dComponent.zoom` documents it - pixi draws a texture at
one texel per screen pixel at zoom 1 and sizes it as texels / `pixelsPerMeter` meters, 100 by
default), and a 2D physics library that is not meter-native converts privately at its adapter
boundary (`packages/matter`). A numeric default copied between the dimensions is therefore copied
verbatim; a 2D adapter or entity that scales a value by 100 somewhere is a bug.

## Deduping a warning that could fire many times with the same message: `warnOnce`

`base/logging.ts` (exported from the package root) provides `warnOnce(message, ...optionalParams)`:
a drop-in replacement for `console.warn` that logs `message` (plus any `optionalParams`, e.g. an
error object) only the first time that exact `message` string is seen, and is a silent no-op on
every later call with the same `message` - deduped process-wide via a module-level `Set<string>`,
forever (no expiry, no per-instance/per-world scoping). Reach for it instead of a bare
`console.warn` for anything that could plausibly fire many times with an identical message from a
hot path - once per tick, once per blueprint trigger/event firing, once per entity in a level-load
loop - where a plain `console.warn` would flood the console with the same line and teach a
developer to tune it out. It is used this way throughout `packages/core` itself (`GgWorld`,
`LevelLoader`, `Blueprint` and its built-in nodes, `Gg3dLoader`) and by adapter packages for
per-tick warnings (e.g. `packages/matter`'s unsupported-`bodyType`/`ccd` warnings,
`packages/ammo`/`packages/rapier3d`'s character-controller missing-`dt` warnings) - prefer it over
hand-rolling a local `Set<string>` or a `private static warned = false` flag the way those adapters
used to before this helper existed.

Don't reach for it when every occurrence of a warning carries genuinely distinct information (a
different entity name, a different id baked into the message) - deduping on message text alone
would silently drop exactly the information that makes each occurrence worth seeing. It's also not
useful for a warning that can only fire once per process regardless (nothing to spam). If a warning
legitimately needs to reappear later (e.g. once per level load rather than once ever), bake
something that changes into the message string itself - `warnOnce` has no notion of "reset" and
dedupes purely on the string it's given.

## Setup mistakes fail with the fix in the message (`base/setup-errors.ts`)

A common app setup mistake throws (or, where throwing would break a valid ordering, logs once) with
a message naming the fix. The pieces, all exported from the package root:

- **Mismatched dimensions.** `Gg2dWorld`/`Gg3dWorld` wrap their `super(...)` argument in
  `assertWorldDimensions(worldClass, 2|3, args)`, which throws when a scene of the other
  dimensionality is passed, naming the world class it belongs in and the matching adapter packages.
  TypeScript already rejects this, but with a structural error that never says "2D" or "3D"; the
  runtime check covers that and JS/`any`. Detection is structural and only ever positive, so a
  custom or mock scene with none of the telltale members is let through: `physicsWorldDimension`
  (gravity has `z` or not), `visualSceneDimension` (`registerRenderLayer`/factory `createLight` is
  3D, factory `createParallaxLayer` is 2D), `audioSceneDimension` (`defaultPanningModel` is 3D; a 2D
  audio scene has nothing of its own, so it is never detected). Each reads members through a
  `try`, since an adapter getter may throw before init. A new 2D-only or 3D-only interface member
  is a candidate for these checks; a member added to both dimensions must not be used by them.
- **Not initialized.** `notInitializedError(component, role, action, reason?)` is the error every
  adapter throws when its native state is used before `init()` (see `gg-engine-physics-adapter`/
  `gg-engine-visual-adapter`). `GgWorld.init()` itself is idempotent - a second call returns the
  first call's promise (initializing the scenes twice re-created native worlds and subscribed the
  tick loop twice, doubling every tick), a rejected run clears it so `init()` can be retried, and
  `isInitialized` turns `true` once it resolves. `start()` before `init()` only warns: starting the
  clock first and initializing afterwards works (the tick loop attaches when `init()` finishes),
  so throwing would break it. `addEntity` before `init()` is not checked in core - many specs add
  entities to an uninitialized `MockWorld`, and the real failure is adapter-specific (a three/pixi
  display object would be dropped, Ammo/Rapier have no factory yet), so each adapter throws
  `notInitializedError` at that point instead.
- **A canvas whose renderer was disposed.** Every adapter's renderer `dispose()` releases its
  canvas's WebGL context (see `IRendererComponent.dispose`), so that canvas can't host another
  renderer. `IRendererEntity.dispose` records `renderer.canvas` in a module-level `WeakSet`
  (`base/components/rendering/canvas-reuse.ts`, `markCanvasReleased`), and both worlds'
  `addRenderer` call `assertCanvasReusable(canvas)` before `createRenderer`, throwing a message
  that names `replaceCanvas`. Both helpers are internal (`base/index.ts` exports only
  `replaceCanvas` from that module); a renderer component disposed on its own, outside an entity,
  is not recorded. `replaceCanvas` is `cloneNode(false)` plus `replaceWith`: the copy keeps
  attributes and inline style, never listeners or a context. A per-renderer "keep the context"
  dispose option was rejected: three's renderer would reuse a context with the first renderer's
  creation attributes (antialias, alpha) whatever the next one asks for, along with whatever GPU
  resources the old world never freed, and pixi's destroy loses the context unconditionally.
- **Two core versions in one page.** `src/index.ts` calls `registerCoreVersion(VERSION)`, which
  records every loaded copy's version on `window.gg_core_versions` and `console.error`s when a
  different one is already there. Every adapter pins core exactly and lists it in `dependencies`,
  so an app on another core version gets a second, nested copy - which breaks `instanceof` between
  them. Same-version duplicates are deliberately silent (a hot-module reload re-runs `index.ts`).
  Adapters don't carry a "built for core X" constant of their own, so this is the check.

The Blender-side authoring tool that produces the `.glb`+`.meta` pair `src/3d/loader.ts`'s
`Gg3dLoader.loadGgGlb` reads is **not** part of this package — it lives at the repo-root
`blender-addon/` as a standalone, independently-versioned Blender add-on (see
`blender-addon/README.md`), not shipped inside the `@gg-web-engine/core` npm tarball. If a change
here touches the `.meta` JSON shape (e.g. `GgMeta`, `packages/core/src/3d/models/gg-meta.ts` or
whatever the loader currently expects), bump `GG_META_FORMAT_VERSION` in
`blender-addon/gg_web_engine_exporter/exporter.py` and update `blender-addon/README.md`'s
object-convention table to match — the two sides aren't type-checked against each other.

`exporter.py` has to stay one self-contained module that imports only `bpy`, `rna_prop_ui` and the
standard library. Other tools download that single file from GitHub `main` and import it without
installing the add-on, and they check that the downloaded copy accepts an `export_glb_meta` keyword
argument by name before passing it. So a new option is a new keyword argument whose default changes
nothing, never a renamed one, and helper code goes into `exporter.py`, not a sibling module.

Its `.glb` material patch (`patch_glb_materials`, driven by the `gg_*` material properties) is a
plain function of the file's bytes. `blender-addon/tests` unit-tests it with `bpy` stubbed
(`python3 -m unittest discover -s blender-addon/tests`, also a step of the Blender e2e workflow), and
`e2e/blender-export` checks the real export.

## World frame switch: `Gg3dWorld.switchFrame` and `IFrameSwitchable`

`switchFrame(newFrame)` computes `delta = newFrame.inverse().compose(frame)` and moves the world's
content by it, then sets `frame` and emits `frameSwitched$` (`FrameSwitch`: `delta`,
`previousFrame`, `frame`). Called from inside a tick before the physics step (`GgWorld`'s protected
`isBeforePhysicsStep`), it is parked in `pendingFrame` and applied from `onPhysicsStepped()` - the
protected no-op hook `GgWorld.tick` calls right after the physics block (also in a world without
physics), before the post-physics listeners and rendering. Otherwise it applies at once. A second
switch before the pending one applies replaces it. A call made while a switch is being applied (an
`onFrameSwitch` hook, a collision or trigger callback fired by the physics world's own hook, a
`frameSwitched$` subscriber) is parked the same way and applied right after that switch completes,
so `frame` and `frameSwitched$` always describe every move. `GgWorld`'s tick clears
`isBeforePhysicsStep` in a `finally`: a throwing physics step would otherwise hold every later switch
back.

What gets moved, in order:
- Every entity in `world.children` (the flat list, nested ones included) that has no `ISceneOwner`
  ancestor (backdrop content lives in its backdrop's own space - see the next section), deepest first, through its
  `onFrameSwitch(delta)` (`IFrameSwitchable`, `3d/interfaces/i-frame-switchable.ts`). Each hook moves
  only what it owns; children get their own call. Positions go through `delta.toGlobalPoint`
  (rotated about `+Z`, then translated), orientations through `toGlobalRotation` (yaw multiplied in
  front), velocities, offsets and normals through `toGlobalDirection` (rotated only).
- Then `physicsWorld.onFrameSwitch?.(delta)` - for world-level native state (contact manifolds, the
  broad phase), after every body moved.
- Then `visualScene.onFrameSwitch?.(delta)` (`IVisualScene3dComponent`): turns the directional
  environment (a sky texture `background`, the `environmentMap`) by `delta.yaw`, so the sky keeps its
  global orientation. `Environment3dEntity` only sets those fields and needs no hook of its own.

Only entities in `world.children` at the time move: one removed and added back later (pooling)
keeps its old local pose, for the app to map.

Helpers in the same file: `switchBodyFrame(component, delta)` hands a physics component to its own
optional `onFrameSwitch` (on `IRigidBody3dComponent`, `ITrigger3dComponent`,
`ICharacterController3dComponent`) and otherwise falls back to the pose/velocity/`up` setters, which
may wake a sleeping body; `switchPoseFrame(target, delta)` does the same for anything with
`position`/`rotation` (display objects, cameras, lights, audio sources). Both go through
`claimFrameSwitch(target, delta)`, a WeakMap of the last `delta` instance each object moved by: one
switch hands every hook the same `Frame3d`, so an object reached from two entities (the camera of a
`Camera3dEntity` and of a `Renderer3dEntity`) moves once. A hook moving shared state itself calls
it too.

State that is easy to miss when writing a hook: velocities cached for the next tick
(`RaycastVehicle3dEntity`'s pre-step velocities, `Grabbable3dEntity`'s last commanded velocity,
the character's fall/air/actual velocity and `externalDisplacement`), smoothing targets (camera
controllers rotate `theta` by the yaw and move their target, reset their motion and re-emit the
pending target), forces applied since the last step (the adapters' rigid-body hooks rotate them),
functions returning world-space values (`SurfaceFollowingEntity.followFunc` is wrapped by the composed frame; assigning a new one
resets it; the animators `Entity3dPositioningAnimator`/`Camera3dAnimator` are the exception: their
function is re-evaluated every tick and typically reads live entity positions - a follow camera -
so they have no hook and their function answers in the current frame; a path fixed in space is
written in global coordinates and mapped through `world.toLocalPoint`), and asynchronous loads (`MapGraph3dEntity` composes the switches made while a chunk's
GLB loads and applies them when it lands; entities still being prepared are moved at once).

An entity with `position` and `rotation` but no hook is left in place, and - only when
`window.ggstatic` exists, the existing dev-only signal - `console.warn` names its `entityTypeName`
once per world. Engine code never imports `GgStatic` for it.

Tests: `test/3d/gg-3d-world-switch-frame.spec.ts` (timing, every built-in hook, dedupe, the warning);
the adapters run the shared physics suite `test/contract/frame-switch.contract.ts` (see
`gg-engine-physics-adapter`).

## Scene ownership and backdrops: `ISceneOwner`, `Backdrop3dEntity`

One rule, in `3d/interfaces/i-scene-owner.ts`: **an entity draws into the `ownedScene` of its nearest
proper ancestor implementing `ISceneOwner`, otherwise into the world's `visualScene`.**
`resolveVisualScene(entity, world)` applies it (`findSceneOwner` returns the ancestor), and every
visual adapter component calls it in `addToWorld` instead of reading `world.visualScene`;
`Environment3dEntity` applies its override to the resolved scene too. `IEntity` stays
visual-agnostic: ownership is an opt-in interface, duck-typed by `isSceneOwner` (an `ownedScene`
member). The contract is wider than "draws elsewhere": an owned scene is its own coordinate space,
which is why `Gg3dWorld.moveIntoFrame` skips every entity with an owning ancestor without a second
flag. Anything later needing a subtree in another space reuses this interface.

`Backdrop3dEntity` (`3d/entities/backdrop-3d.entity.ts`) is the one implementation: a scene from
`IVisualScene3dComponent.createBackdropScene()`, with `scale` (backdrop units per meter,
`DEFAULT_BACKDROP_SCALE` 1/16), `anchor` (global) and `anchorInBackdrop` live-settable, `frustum`
fixed at construction (`models/backdrop.ts`). It holds no camera: `createCamera()` makes a
perspective one from its scene's factory with `frustum` as its planes, and every renderer keeps
one of its own per backdrop (a camera shared by renderers carries one renderer's lens and native
state into the next one's draw). `poseCameraFor(mainCamera, camera)` places the camera it is given,
mapping through `world.frame` (`anchorInBackdrop + scale * (global P - anchor)`, global rotation,
fov copied only when it differs), so a frame switch changes nothing there. What to keep when
changing it:

- **Children are validated, not the world.** `addChildren` (and `onSpawned`, for a subtree that grew
  afterwards) throws on any physics component (`debugBodySettings` + `interactWithCollisionGroups`,
  which every `IBodyComponent` has) or audio source (`fadeTo` + `isVirtual`) anywhere in the
  subtree, naming the entity, before anything is attached. The check in `onSpawned` runs before
  `super.onSpawned`, so a refused spawn leaves nothing registered. A descendant added later to an
  already-spawned child is not checked.
- **An entity already in a world with no parent is taken out first** (`world.removeEntity`) by
  `addChildren`: `IEntity.addChildren` only re-adds through `removeChildren` of a previous parent,
  so a generator that self-added its result (`addPrimitiveRigidBody` does) would otherwise stay
  attached to the world's scene while being parented under the backdrop.
- **No background on a backdrop scene**: `setEnvironment` and a descendant `Environment3dEntity`
  both go through `assertNoBackdropBackground` (a non-`null` `background` throws; the
  `Environment3dEntity` check runs before `super.onSpawned`). The world's single sky is drawn by
  the farthest backdrop pass, an adapter concern.
- **`Gg3dWorld.backdrops`** is a private array kept by the world's own `entityAdded$`/
  `entityRemoved$` subscriptions (`instanceof Backdrop3dEntity`) and sorted in place by `scale` on
  every read (stable, so ties keep insertion order) - renderers read it every frame, so it must not
  filter `children`. `addBackdrop(options)` creates the scene, awaits `init()`, wraps and adds it.
- `dispose()` disposes children first (via `super`), then the owned scene. The cameras drawing it
  are the renderers', disposed by them when the backdrop leaves the world.
- **Per renderer, backdrops can be left out**: `IRenderer3dComponent.drawBackdrops` is an accessor
  over `rendererOptions.drawBackdrops` (the protected constructor fills in `true`; the subclass
  re-declares `rendererOptions` as `Renderer3dOptions & ...` with `declare`), stored nowhere else, so
  the options describe the renderer as it is and a renderer rebuilt from them draws the same.
  `Renderer3dEntity.drawBackdrops` proxies it. The setter calls the protected no-op
  `onDrawBackdropsChanged()` on a change, for adapter state held per backdrop, and the protected
  `backdropsToDraw(world)` (`world.backdrops`, or a shared empty array while off or outside a
  world) is the one place the rule lives: adapters iterate it instead of `world.backdrops`.
  `Renderer3dOptions` (`RendererOptions` plus 3D-only fields) types `Gg3dWorld.addRenderer` and
  `IVisualScene3dComponent.createRenderer`; the shared `RendererOptions` stays dimension-agnostic,
  so a new 3D-only option goes into `Renderer3dOptions`.

The `"Backdrop"` level class (`Gg3dLevelLoader.createBackdrop`) builds `children` with the same
loader's `createEntity` into a nested `LoadProgressGroup` (one slot per child up front), names an
unnamed child `<backdrop name>__<class>_<index>`, and disposes the backdrop and the child on any
failure; its `assets` hook is `collectLevelAssets({ entities: children }, name)`, so the nested
default names match. Named level `blueprints` are not passed down (a generator never sees them).
In the schema composition its `children` are `BuiltIn3DEntityJson[]`, and
`etc/generate_level_schema.mjs` rewrites every array of the built-in union nested in a `$defs`
entry to `LevelEntityJson`, so app-registered classes validate inside a backdrop as they do at the
top level.

Tests: `test/3d/backdrop.spec.ts` (pose mapping and frame, switchFrame exemption, routing through a
mock scene recording `resolveVisualScene`, refusals, environment, ordering, disposal, the level
class). A mock component built with `{ ...base, addToWorld() { ... result ... } }` records the
*original* object, not the spread copy (its closures reference the object they were defined on):
merge extras with `Object.assign(base, extra, { methods })` instead, as that spec's
`recordingObject` does.

## Networking contracts: core knows how to be corrected, not who corrects it

Core carries only what `@gg-web-engine/multiplayer` drives; it never mentions peers, owners,
transports or possession. The pieces (see `gg-engine-multiplayer` for the full model):

- `INetworkSyncable`/`INetworkInputDriven` (`base/interfaces/i-network-syncable.ts`), with
  `isNetworkSyncable`/`isNetworkInputDriven` duck-type guards, `NetworkApplyContext` (`ageMs`,
  `sinceReceivedMs`, `dt`, `snap`, `tuning`), `CorrectionTuning`/`DEFAULT_CORRECTION_TUNING` and `CorrectionOutcome` - what
  both correction helpers return and `applyNetworkState` passes on (optional: `void` is valid; a
  network layer reads it for diagnostics only, never for behavior).
- `RigidBodyCorrection`/`MoverCorrection` (`base/network/`): the correction math, written once and
  dimension-agnostic - `net-math.ts` tells 2D from 3D at runtime (`z` present / rotation is a
  number), the same way every other helper here operates on plain `Point2`/`Point3`/`Point4` data.
  `net-math.ts` is internal (not re-exported); its vector helpers only dispatch to `Pnt2`/`Pnt3`
  (rotations to `Qtrn`) - add missing math there, not as another copy here. Where a replica is
  steered to has one definition: each helper's `targetPosition(target, ageMs, tuning)`, which
  `correct` itself uses; `extrapolateNetPosition`/`isNetStateCoasting` (`net-extrapolation.ts`) expose
  it for a state of unknown class, so a network layer's diagnostics never re-derive it. A snapshot
  that arrived longer ago than `extrapolateMaxMs` (up to `coastMaxMs`) makes `correct` return
  `'coast'` without writing position or velocity - never for `ctx.snap`, a sleeping target or a
  kinematic body. That is `ctx.sinceReceivedMs`, never `ctx.ageMs`: the age includes the link's
  latency, so on a link slower than `extrapolateMaxMs` every snapshot would arrive already "stalled"
  and the replica would never be corrected.
- Implementations on `Entity2d`/`Entity3d` (`isNetworkSyncEnabled` only with a non-static body),
  `GgCarEntity` (plus `autoShiftEnabled`; while remote input drives it, auto-shift is suspended and
  `applyNetworkState` corrects only the chassis - the input already carries the driving state) and
  both character entities (`externalDisplacement` folded into the next `move()` then cleared,
  `jumpCount` incremented only by a jump that happened, `actualVelocity` = last tick's real
  displacement / dt).
- Network state is global: `NetworkFrame<D, R>` (`toGlobal*`/`toLocal*` for points, directions,
  rotations; `Frame3d` implements it) is an optional argument of both helpers' `capture` and
  `correct`, and their `toGlobal`/`toLocal` convert a state alone. The 3D built-ins pass their
  world's frame (`3d/network-frame.ts`, internal). Capture output is quantised (`net-quantize.ts`,
  exported: `quantizeNetPosition`/`Velocity`/`AngularVelocity`/`Rotation`), and `correct`
  normalizes the target quaternion. See `gg-engine-multiplayer` for the full split.
- `TickOrder.NETWORK_IN` (100): after input controllers, before the movers/vehicles at
  `PHYSICS_SIMULATION - 5`, so remote input and corrections land in the same tick they're applied.
- `GgWorld.eventAuthority` (consulted by `BlueprintBindingEntity` before each run) and
  `GgWorld.commandGuard` (consulted by `GgStatic.runConsoleCommand` before a command registered with
  `mutates: true`) - both are neutral by default, so single-player behavior is untouched.

A new entity class with state worth networking implements the interfaces itself (delegating to the
helpers); one nested under another networked entity is covered by its parent and never networked on
its own. Character entities also implement `ISerializableEntity` (the `"Player"` class) with a
`state` block applied back by `applyState` - a spawn descriptor on another peer continues mid-jump.
Setting a character's `isCrouching` before it is spawned only records the flag; `onSpawned` rebuilds
the capsule to match (there is no physics world to rebuild it against earlier). That spawn-time
rebuild keeps the capsule *center* at the position as set, unlike a runtime crouch/stand, which keeps
the feet planted. A serialized crouching character stores its crouched capsule's center as
`position`, so a feet-anchored rebuild would reload it lower, by half the height difference.

## `src/dev` is a debug-only shadow API: engine code never imports it

`GgStatic` and the rest of `src/dev` (console UI, debugger UI, `PerformanceMeterEntity`) exist for
debugging a running app. They are exported from the package root so an app can opt in, and that
export is the only link: no file outside `src/dev` - in core or in any other package - imports from
it, so the app's own reference is the only thing that can pull it into a build. Two rules follow:

- **Reach it through `window.ggstatic`, and only when it exists.** `GgWorld`'s constructor is the
  pattern: register commands right away if `window.ggstatic` is set, otherwise listen once for the
  `ggstatic_added` window event; deregister in `dispose()`. A world's `registerConsoleCommands`
  receives the instance typed as `GgConsoleHost` (`base/gg-world.ts`), a structural type listing
  exactly what world code uses - `registerConsoleCommand` and `createPerformanceMeter` (how the
  `performance` command gets its `PerformanceMeterEntity` without importing the class). Something a
  command needs from `dev/` is added to `GgStatic` and to that type, not imported. A test driving
  `registerConsoleCommands` with a fake host has to supply every member of the type
  (`test/mocks/console-commands.mock.ts`).
- **Never put a public API on `GgStatic`, or make one depend on it.** A feature lives on the world,
  its loader, or an adapter; a console command is a second way to reach it. An app that never touches
  `GgStatic` must lose nothing but the console.

Inside `src/dev`: `GgDebuggerUI` keeps one world per panel (`statsWorld`, `controlsWorld`); one shared
field let `setShowDebugControls(B)` mark the stats panel as already on B, so `setShowStats(B)`
returned early and the stats kept measuring the old (or a disposed) world. A world command wins over
a global one of the same name in `runConsoleCommand` as in `availableCommands`. Class names printed
by console commands and console errors go through `entityClassName` (`base/dev-text.ts`, internal:
`entityTypeName`, else the JS class name, which a minifier mangles), and the `entities`/`entity`
commands escape the entity names they print, since the console writes output with `innerHTML`.

The debugger panel (`gg-debugger.ui.ts`) builds its markup as template strings assigned to
`innerHTML`. App data put into them - an entity's name, from level JSON or anywhere - goes through
`escapeHtml` (`base/dev-text.ts`), attribute values included: a name with an apostrophe ends a single-quoted
attribute early, and one with markup in it is markup.

What keeps `dev/` out of an app's bundle is `"sideEffects": ["./dist/index.js"]` in
`packages/core/package.json`: a bundler drops every module whose exports go unused, and with it
stats.js. Without the field webpack keeps every module (stats.js, every entity class with a static
field - a sample bundle went from 202 KB to 59 KB). `src/index.ts` (it sets `window.gg_version`) is
the only module with a side effect at import time; a new one has to be listed there too, or it is
silently dropped from bundles that use none of its exports. Every other package declares the field
as well (`false`, or the files with an import-time side effect - see `gg-engine-visual-adapter`'s
package.json section); `packages/mobile-controls` declares `false`.

## Adding a built-in dev-console command

Built-in commands live in each world class's `registerConsoleCommands` override
(`base/gg-world.ts`, `2d/gg-2d-world.ts`, `3d/gg-3d-world.ts`) plus the global ones in
`dev/gg-static.ts`, all via `ggstatic.registerConsoleCommand(world, name, handler, doc?)`. Two
non-obvious constraints apply to both the `doc` string and any message passed to `throw new
Error(...)` inside the handler:

- **Never use `<...>`-style placeholders** (`<name>`, `<x>`). `dev/gg-console.ui.ts` renders
  command output — including a caught handler error — by assigning straight into
  `output.innerHTML`. `<name>` parses as an (unknown, self-closing) HTML tag, and the browser
  silently drops its "content" instead of showing the literal text, so `usage: foo <name>` renders
  to the user as just `usage: foo` with nothing after it — the exact bug that motivated this note.
  Every existing built-in command instead spells placeholders as bracket-free words —
  `NAME`, `X`, `Y`, `Z`, `ANGLE_RADIANS` — or a bare `first-person|third-person`-style choice list.
  Reserve real `<...>` for a `doc` string that deliberately wants actual markup, e.g. `bind_key`'s
  doc links to a key-code reference with a genuine `<a href=...>` tag.
- **Flag a command that changes world state as mutating** - the fifth `registerConsoleCommand`
  argument (`mutates: true`): teleports, spawns, removals, physics/time retuning. `GgStatic` checks
  the world's `commandGuard` before running such a command, which is how a network layer rejects
  local-only edits while a session is joined. Read-only commands (listing, inspecting, toggling a
  debug view) stay unflagged. `GgStatic.deregisterConsoleCommand(world, name)` removes a single
  command (a package that registers commands on a world it doesn't own cleans up with it).
- **Don't pick a command name that is a prefix-extension of another command's name** (e.g. don't
  add `spawn_player` next to the existing `spawn`). `gg-console.ui.ts`'s tab-autocomplete resolves
  a partial input to the *shortest* registered command that starts with what's typed, so typing the
  shorter command's full name locks autocomplete onto it and never reaches the longer one. This is
  why the default-player commands are named `player_spawn`/`player_mode` rather than
  `spawn_player` — they share the harmless `player_` prefix with each other instead of colliding
  with the unrelated `spawn` command.

## Entity naming: only adopt a non-empty native name

`Entity3d`/`Entity2d`'s constructor (and `CharacterController3dEntity`'s) copies `name` from
whichever native component was passed in (`objectBody.name`, `object3D.name`/`object2D.name`,
`characterController.name`), but **only when that native name is non-empty** — an empty string is
left alone so `IEntity`'s own auto-generated fallback (see "Entity naming: declare `entityTypeName`
on every new entity class" below) survives, set unconditionally by the `IEntity` base constructor.
This matters because every existing physics/rendering
adapter's native component defaults `name` to `''` unless the caller explicitly named it (e.g. via
Blender-authored level content, where object names come from the `.glb`) — assigning
unconditionally, as this code used to, clobbers the entity's only identifier with an empty string
for every ad hoc, console-spawned, or otherwise unnamed entity. This is what silently broke the
`player_spawn`/`player_mode` console commands: the spawned `CharacterController3dEntity` printed
as `spawned "" at ...`, and `player_mode ""` then failed to resolve. When adding a new entity class
that similarly seeds its `name` from a native component, guard the assignment with an `if (native
name truthy)` check the same way, and add a body/mock with the adapter-realistic empty default
(see `test/mocks/body.mock.ts`, `test/mocks/character-controller.mock.ts`) to any test asserting on
spawned-entity names — a test mock that defaults to a non-empty placeholder name (as
`mockCharacterController` used to) hides exactly this bug.

## `GgWorld.addEntity` is atomic over the whole entity tree - keep it that way

`addEntity(entity)` (`base/gg-world.ts`) spawns `entity` *and* everything nested under it (via
`IEntity.onSpawned`, which cascades back into `addEntity` for each child). Because a child can only
fail its own name-uniqueness check once its parent is already registered - and its earlier siblings
already have their bodies/display objects in the native scenes - a naive per-entity check leaves a
half-spawned tree behind on failure: the parent stays in `children`/`tickListeners`/the name index
with `world` set, the siblings before the offending one keep rendering and colliding, and the caller
gets nothing back to clean up with. Hit for real with a loaded model whose group carried a child
named the same as an already-loaded one (the two loads of one `.glb` produce identically-named
entities, see `Gg3dLoader`). `addEntity` therefore:

- **validates every name in the subtree up front**, at the outermost call only (tracked by a private
  nesting-depth counter - nested calls from `onSpawned` re-check just the entity itself, for a child
  added dynamically from inside an `onSpawned` hook), against both the world's index and the other
  entities of the same tree (two `"Suzanne"`s inside one group is rejected with its own message),
  skipping any descendant that already has a `world` (a directly-added entity merely being
  reparented keeps its registration; one in another world is skipped by the nested call anyway) -
  so a name collision throws before a single component reaches a native scene; and
- **rolls back on any other throw** from `onSpawned` (a component's `addToWorld` failing, say).
  `IEntity.onSpawned` itself undoes its own loop: it tracks which components actually had
  `addToWorld` succeed (`_attachedComponents`, a private set that `onRemoved`/`removeComponents`
  also iterate instead of `_components`), calls `removeFromWorld` on exactly those, removes whatever
  children already spawned, resets `entity.world` to `null`, and re-throws - a component whose
  `addToWorld` never ran (or threw) never sees `removeFromWorld`, since adapters generally free a
  native handle there with no guard against being called on something never attached. `addEntity`'s
  own catch then only unregisters the entity from the world's bookkeeping; neither `onSpawned$` nor
  `onRemoved$` fires. The one path where `addEntity` does run the full `removeEntity`/`onRemoved`
  teardown is a subclass override that throws *after* `super.onSpawned()` fully succeeded - there
  everything genuinely is attached. A nested failure has already rolled back its own subtree by the
  time it reaches the parent's catch, so each level only undoes itself.

If you add another failure mode to spawning (a new per-entity invariant, say), put its check into
the up-front subtree validation rather than inline after registration, so the "nothing reaches the
native scenes on failure" guarantee holds - and cover it in `test/base/gg-world.spec.ts`'s
`atomicity of a nested entity tree` block, which asserts on the mock components' `addToWorld`/
`removeFromWorld` spies, not just on `entity.world`. Also don't "soften" the collision into a
`console.warn` that continues: the entity then gets registered under a name that already maps to
something else, silently clobbering `getEntityByName` for the earlier one while both still render.

`addEntity` also throws immediately, before any name validation, if `entity.disposed` is `true` (an
`IEntity.dispose()`-backed getter, `false` until `dispose()` has run) - every component the entity
owns has already freed its native resources by that point, so nothing about it is valid to attach to
a world's native scenes again. This check runs on every nested call too (not gated behind the
outermost-call-only branch the name validation uses), so a disposed entity anywhere in a subtree
being added - not just at the root - still throws and rolls back the whole `addEntity` atomically.

### `GgWorld.entityAdded$`/`entityRemoved$`: per-entity spawn/removal notifications

`GgWorld` exposes `entityAdded$: Observable<IEntity>` and `entityRemoved$: Observable<IEntity>`
(private `Subject`s underneath, exposed via a getter's `asObservable()`, the same pattern
`IEntity.onSpawned$`/`onRemoved$` already use). `entityAdded$` emits an entity once `addEntity` has
fully succeeded for it - after `onSpawned` has returned without throwing, so `entity.world` is
already set and every one of its components has already had `addToWorld` called; `entityRemoved$`
emits once `removeEntity` has fully succeeded - after `onRemoved` has returned, so `entity.world` is
already back to `null` and every component has already had `removeFromWorld` called. Both fire from
inside `addEntity`/`removeEntity` themselves, not from `onSpawned$`/`onRemoved$` - they're a
world-wide feed of every entity that's ever passed through this world, as opposed to `IEntity`'s own
per-instance subjects.

Because `onSpawned`/`onRemoved` cascade into `addEntity`/`removeEntity` for every child (see the
atomicity section above), a nested entity emits its own `entityAdded$`/`entityRemoved$` independently
of its parent, and always *before* the parent's own event - a nested `addEntity`/`removeEntity` call
completes (and so emits) before the outer call that triggered it does. Neither observable ever fires
for an entity whose own spawn/removal call never actually completed: a name collision, a no-op call
(entity already spawned/not currently in this world), or a component/child throwing partway through
`onSpawned` all skip straight to rethrowing without reaching the emission - including for an entity
that gets swept up in a rollback after a *sibling* elsewhere in the same subtree failed (its own
`addEntity` call did complete first, so it still gets a matching `entityAdded$`/`entityRemoved$`
pair, one right after the other, rather than neither firing). Both subjects complete in `dispose()` -
but `dispose()` tears down its own top-level children by calling `onRemoved()`/`dispose()` on them
directly rather than through `removeEntity`, so `entityRemoved$` never fires for that teardown, only
completes afterward.

### An entity may be removed from a world and added again

`removeEntity(entity)` without `dispose` leaves an entity that `addEntity` accepts again (a network
layer does this to hide an entity for a while). So whatever an entity class sets up in `onSpawned`
must end in `onRemoved`, or each re-add stacks one more per-tick update on top of the previous ones.
`IEntity`'s protected `whileSpawned(obs)` (`obs.pipe(takeUntil(this._onRemoved$))`) and
`onTick((elapsed, delta) => ...)` (that over `tick$`, returning the `Subscription`) are the way to
write it in new code, called after `super.onSpawned(world)`; the character controller entities and
`CharacterAnimationController` use `onTick`. Most built-in classes still spell out
`.pipe(takeUntil(this._onRemoved$))` - equivalent, and fine to convert when touching one. A
subscription made in the constructor lives as long as the entity and needs neither.

`_onRemoved$` fires at the end of `onRemoved`, after the children and components left the world;
`dispose()` removes a spawned entity first, so it ends these subscriptions too. A spawn that fails
inside `IEntity.onSpawned` rolls back without emitting it - nothing subscribed by then, since a
subclass subscribes after `super.onSpawned` returned.

### A helper handing out an entity's stream owns the entity by reference count

`createInlineTickController` (`base/entities/controllers/inline-controller.ts`) returns a
`new Observable` that adds its entity on the first subscription, shares it with every later
subscriber, and removes and disposes it when the last one unsubscribes; the next subscription adds
a new entity. If something else disposes the entity (the world's `dispose()`), every subscriber is
completed, and the next subscription adds a new one.

Write any new helper of this kind the same way. Adding the entity in the function body and
removing it in a per-subscriber `finalize` fails at both ends: the entity sits in the world while
nobody subscribes, and the first unsubscription takes it from everyone. An error thrown inside the
subscribe function (`addEntity`'s name collision) reaches the subscriber's `error` callback, not
the caller of `subscribe()`. Spec: `test/base/entities/controllers/inline-controller.spec.ts`.

### Per-world singletons: `GgWorld.getOrAddEntity`

`getOrAddEntity(name, factory, type?)` keys a one-per-world entity on its world-unique name: it
returns `entitiesByName.get(name)` when present (checked with `instanceof type` when `type` is
given - typed `Function & { prototype: T }` rather than a constructor signature, so an abstract
class or one with a private constructor passes), otherwise renames `factory()`'s result to `name`
and `addEntity`s it. A factory result that is already in a world throws; one that fails to add (a
name in its subtree is taken) is disposed before the error is rethrown, since nothing else holds
it. Only spawned entities are in the index, so a removed singleton is replaced on the next call -
unlike an app-side `WeakMap<world, entity>`, which keeps handing back an entity that left.

## `IEntity.dispose()` is idempotent - a second call is a no-op, by design

A `_disposed` flag (exposed read-only as `entity.disposed`) makes every call after the first into a
no-op: none of `removeEntity`/completing the `onSpawned$`/`onRemoved$`/`tick$` subjects/disposing
children/disposing components runs again. This matters because `Gg3dWorld.removeEntity(entity,
true)` calls `entity.dispose()` unconditionally whenever `dispose` is `true`, regardless of whether
`entity.world` was already falsy - i.e. regardless of whether this is actually the *first* time this
entity is being removed - so any caller that can end up invoking `removeEntity(sameEntity, true)`
twice (not a hypothetical: a physics trigger's own overlap bookkeeping reacting a second time to a
body that already left hit exactly this, in `gg-engine-physics-adapter-ammo`'s own trigger/dispose
notes) would otherwise double-dispose every one of that entity's components. That matters because
an adapter component's `dispose()` frees native handles, and freeing one twice throws - for a
component that frees several handles in sequence, the throw on the first already-freed one also
leaks every handle after it. This entity-level guard is the backstop for every such component, not
a replacement for guarding a multi-handle `dispose()` itself (still worth doing independently - see
`gg-engine-physics-adapter-ammo`'s note on `AmmoRaycastVehicleComponent` for why both layers matter).

`removeChildren(entities, true)` and `removeComponents(components, true)` dispose what they remove
whether or not the entity is spawned: the caller usually drops its last reference right after, and
some adapters allocate native objects at creation, before any `addToWorld`. A spawned parent's
child goes through `world.removeEntity(child, true)`, any other one through `child.dispose()`. An
attached component is disposed only by `removeFromWorld(world, true)` (the `IWorldComponent`
contract makes that call free it), and any other one (no world, or not in `_attachedComponents`)
only by its own `dispose()`. Never call both on the same component: a component's `dispose()` has
no guard like `IEntity.dispose()`'s. Covered by `test/base/entities/i-entity.spec.ts`,
`removeChildren/removeComponents with dispose`.

## Entity naming: declare `entityTypeName` on every new entity class

**Every new concrete entity class - anything with its own `tickOrder`, i.e. anything that could be
constructed and added to a world on its own (`extends IEntity`/`Entity3d`/`Entity2d`/any other
entity base) - must declare `static readonly entityTypeName: string = 'ClassName';`, matching the
class's own name, as (or near) its first member.** This is a required practice for every entity
class added to `packages/core`, not an optional nicety - check for it explicitly whenever writing
or reviewing a diff that introduces one.

**Why this matters more than it looks:** it's a stable, class-identifying string every entity's
auto-generated default name is built from (see below) - a plain string, not `this.constructor.name`
(see below), so it survives minification unchanged. It's a separate mechanism from `LevelLoader`'s
own JSON round-trip (`loadLevel`/`createEntity` to build an entity from a `class` alias,
`serializeEntity`/`serializeLevel` to reconstruct an `EntityJson` from a live entity - see
`gg-engine-level-json`'s own section on this): neither of that round-trip's two reconstruction paths
- a live serializer matching an entity's exact concrete class, or the spawn-record echo keyed off the
`class` alias an entity was actually built under via the loader (remembered per-instance, not read
off the class) - ever reads `entityTypeName`, so declaring it doesn't by itself make a
class serializable, and skipping it doesn't prevent an entity built via the loader from being
serialized. Declare it anyway on every new class for the naming benefit described next.

Concretely today: `IEntity` (`base/entities/i-entity.ts`) reads this static field off
`this.constructor` when an entity is constructed with no explicit `name`, and uses it to build the
auto-generated default name as `` `${entityTypeName}_${n}` `` (`n` a counter scoped to that one
type) instead of the opaque `'e0x...'` fallback every class without the tag still falls back to -
a free bonus: an unnamed entity reads as `OrbitCameraController_0` rather than `e0x9` in the dev
console's `entities`/`entity` commands and in `console.log`s of raw entity objects. Every entity
`packages/core` itself defines already carries this tag (`Entity3d`, `Entity2d`, `GroupEntity`,
`Renderer3dEntity`/`2d`, `Camera3dEntity`, `Trigger3dEntity`/`2d`, `GgCarEntity`,
`CharacterController3dEntity`, `OrbitCameraController`, the internal `BlueprintBindingEntity`, and
every other one - grep `entityTypeName` across `src/` for the full, current list), and a new one
that skips this silently regresses back to the opaque fallback for every instance nobody explicitly
names.

Two things worth getting right when adding the tag:

- **Type it explicitly as `string`, never let TypeScript infer the bare string literal.** `static
  readonly entityTypeName = 'MyEntity';` (no annotation) gets inferred as the literal type
  `'MyEntity'`, not `string` - fine in isolation, but the moment a subclass of an *already-tagged*
  class declares its own tag too (e.g. `Grabbable3dEntity extends Entity3d`, both tagged), TypeScript's
  static-side inheritance check rejects it: `Class static side 'typeof Grabbable3dEntity'
  incorrectly extends base class static side 'typeof Entity3d' - Types of property 'entityTypeName'
  are incompatible - Type '"Grabbable3dEntity"' is not assignable to type '"Entity3d"'` (`TS2417`,
  hit for real introducing this convention - five of the first pass's classes needed the explicit
  annotation before the whole workspace built clean). Always write `static readonly entityTypeName:
  string = 'MyEntity';` with the annotation, even for a class with no tagged ancestor, so this never
  surprises a later subclass.
- **A subclass of an already-tagged class inherits its ancestor's tag for free via ordinary JS
  static inheritance** (`this.constructor.entityTypeName` walks the constructor-function prototype
  chain) if it doesn't declare its own - only redeclare the field when the subclass wants a more
  specific label than its parent's (which is normally what you want, since "every `Grabbable3dEntity`
  defaults to naming itself `Entity3d_7`" is a worse debugging experience than `Grabbable3dEntity_7`).

Deliberately **not** derived from `this.constructor.name`/`Function.name` - see `IEntity
.entityTypeName`'s own doc comment for why: a production bundler commonly mangles a class's real
`Function.name` under minification (most minifiers don't preserve it unless configured to), which
would make the default name meaningless, or worse, silently different between a dev build and a
production build of the same app. A plain static string property is an ordinary object property
assignment, completely unaffected by whether the class's own `Function.name` gets mangled.

This is a `packages/core`-authoring practice specifically; an app or example defining its own custom
entity class (e.g. a `ShapeSpawner`-style class registered via `LevelLoader.registerClass`) should
follow the exact same convention - see `gg-engine-app-development`'s own section on this for that
side of it.

`IEntity.useDefaultNameMiddleware(middleware)` registers a transform run on every subsequently-
constructed entity's auto-generated default name (whichever of the two schemes above produced it),
chaining in registration order, and returns a plain `() => void` unregister function that removes
*exactly that* middleware - the other registered middlewares (if any) keep running, in their own
original relative order, unaffected. Calling the returned function a second time (or after that
middleware was already removed some other way) is a no-op rather than throwing or removing a
different middleware. Since `defaultNameMiddlewares` is process-global static state, a test that
registers one should always call the function it got back in an `afterEach`/`finally` rather than
resetting the whole array by hand, so an assertion failure partway through the test doesn't leak the
middleware into every later test in the file.

## `MapGraph3dEntity.chunkLoaded$`/`attachToChunk`: tying app-spawned, per-chunk content to a chunk's own unload

`chunkLoaded$` emits a 3-tuple: the chunk's `LoadResultWithProps`, its resolved
`{position, rotation}`, and the `MapGraphNodeType` node itself (the same object identity
`this.loaded` is keyed by internally). That third element exists specifically so app code reacting to
a chunk load - to spawn something *in addition to* what the chunk's own GLB contains, e.g. traffic
placed at that chunk's own dummies - has a handle to give back to `attachToChunk(node, entities)`,
which adds those entities as children (same as the chunk's own GLB-loaded entities) *and* appends them
to `this.loaded.get(node)`, so `disposeChunk`'s `removeChildren(..., true)` picks them up and disposes
them automatically the next time that chunk unloads. Content spawned off `chunkLoaded$` without going
through `attachToChunk` (e.g. just `world.addEntity(...)`ing it directly) has no lifecycle tied to the
chunk at all - it leaks on unload, and if it's later reloaded under the same name while the leaked
copy is still around, collides with it (`Cannot add entity - name "..." is already in use`).

`attachToChunk` throws if `node` isn't currently loaded - always possible for content built
asynchronously in reaction to `chunkLoaded$` (e.g. awaiting a GLB fetch for what to spawn), since the
chunk can have already unloaded again by the time that async work resolves; check
`mapGraph.loaded.has(node)` first and discard (`entity.dispose()`) whatever was built instead of
attaching it, rather than letting the throw propagate out of an async handler unhandled.

**A second, independent way to hit the exact same "name already in use" collision, even with
`attachToChunk` already in place**: `MapGraph3dEntity` used to have no notion of "this node is
currently mid-load", only "already loaded" (`this.loaded`, populated once `loadChunk()` resolves).
Its own tick-driven load-list computation excluded nodes in `this.loaded` from being queued again,
but a node that had been handed to `loadChunk()` and was still awaiting `loader.loadGgGlb()` - not
yet in `this.loaded` - had no such protection, and `loadList` itself gets cleared the instant it's
handed to `Promise.all(...).then()`, well before that promise actually resolves. Net effect: flying
away from a chunk and back before its (slow network) load finished, then leaving `haveToBeLoaded`
still wanting it on a later tick, could queue and start a *second*, fully independent `loadChunk()`
call for the same node while the first was still in flight - both eventually firing `chunkLoaded$`
for the same chunk. `loadGgGlb()`'s own `nameScope` is always a fresh, process-unique token per call
(see `LoadOptions.nameScope`'s own doc), so the chunk's *own* GLB-derived entities never collided
this way - but app code reacting to `chunkLoaded$` that derives a name purely from the chunk's
position and its `.meta` dummy data (not from anything nameScope-scoped) computes the *identical*
name on both firings and collides attaching the second batch. Worse than a single lost entity:
`IEntity.addChildren(...entities)` stops at the first entity that fails `world.addEntity()`, so
attaching a whole batch of newly-spawned entities in one call means every entity *after* the
colliding one in that batch silently never gets added either - not just the one that collided.
Fixed at the source by tracking in-flight nodes (`loadingNodes`, a plain `Set<MapGraphNodeType>`
populated for the duration of `loadChunk()`) and excluding them from the load-list computation the
same way `this.loaded` already is. App code with the same shape - deriving a name for
`chunkLoaded$`-reacted content purely from chunk position/dummy data, then attaching a whole batch of
it in one `attachToChunk`/`addChildren` call - is still exposed to the identical "one collision drops
every entity queued after it in that batch" failure mode from any *other* cause (not just the
double-`loadChunk()` case just fixed); attaching one entity at a time, each in its own `try`/`catch`,
avoids that regardless of cause.

Per-chunk work an app subclass adds goes into the `prepareChunk(node, loaded, entities, signal)`
hook, never into a `loadChunk` override that awaits after `super.loadChunk(node)`. `loadChunk`
awaits `prepareChunk` between the GLB load and committing the chunk (`loaded`, `chunkScopes`,
`loadedWith`, `addChildren`, `chunkLoaded$`), so the node is still in `loadingNodes` meanwhile: the
unload scan can't dispose it and the load list can't queue it again. A chunk that left the window
while being prepared is committed and then queued for unload by `queueIfNowStale`. The entities the
hook returns are committed with the chunk's own (part of `loaded.get(node)`, unloaded with it) but
not put into `loadedWith`: they don't share the chunk's cached assets. Until it commits, `loadChunk`
throws the chunk away on any failure - the load rejecting, the signal aborting (map graph removed)
or the hook throwing: the chunk's entities and the hook's extras are disposed and the scope is
released. The race the hook prevents: an override awaiting after `super.loadChunk` runs while the
chunk is already committed and no longer loading, so the unload scan can dispose it in the
meantime, and the override's `loaded.set`/`addChildren` then brings back a chunk without its
terrain that the scan never loads again (it is in `loaded`), or a second copy if the node was
queued again.

The scan also filters `loadList` down to `canBeLoaded` each time it runs, so a queued chunk that
fell out of range before its turn is never loaded. The entity's own tick runs before the load
clock's scan within one world tick, so the chunk at the head of the queue can still be handed to
`loadChunk` in the tick the cursor moves; it unloads through `queueIfNowStale`.

`detachFromChunk(entities)` is the way out of a chunk's lifecycle: it drops the entities from
whichever `loaded` list holds them and returns the ones that actually were attached. They stay
spawned, as children of the `MapGraph3dEntity`, and no chunk unload touches them - for content that
has to outlive the chunk it was spawned with, typically a vehicle the player is driving, which
otherwise gets disposed under the player the moment its *home* chunk falls out of range, however far
from it the vehicle is by then. `attachToChunk` hands such an entity to a chunk again (the one it
stands on now), and equally moves an entity attached to one chunk over to another. Neither call
removes the entity from the world: `IEntity.addChildren` on an entity that already has a parent is a
`removeEntity` plus `addEntity` (bodies leave and re-enter the native scenes, `entityRemoved$`
fires, a network layer drops the entity's registration), so `attachToChunk` only calls it for
entities that are not children of the map graph yet. App code reacting to `chunkLoaded$` has to
expect a detached entity to still be around when its home chunk loads again, and skip respawning
anything whose name is already in the world. An entity the chunk loaded itself renders copies that
share the chunk's cached originals: leaving the chunk (detached, or moved to another chunk) gives it
its own `AssetScope` that `adopt`s the chunk's scope, released on the entity's `disposed$` - without
it the chunk's unload frees geometry the entity still draws. App content attached with
`attachToChunk` is not tracked (`loadedWith`), so moving it never pins a chunk's assets.

Network failures are handled inside the tick loop, not in `loadChunk`: the loop loads each chunk
through `loadOrRetry` (a closure in `onSpawned`), which resolves on a failure
`isTransientLoadError` accepts (`base/assets/load-error.ts`; a download `fetchWithProgress` gave up
as stalled is one) and rethrows everything else to the loop's `.catch(ignoreAbort)` - an unhandled
rejection, i.e. the app's error handler, which is where a broken file or a throwing `prepareChunk`
goes. A chunk that failed on the network is warned about once per failure streak and, with
`retryNetworkFailures` (default on), gets an entry in `chunkRetries` (an instance map, so the
`retryingChunks` getter can list its keys) with a `setTimeout` (`retryDelay` doubling per failure
up to `maxRetryDelay`; wall clock, not the world clock: the network doesn't pause with the world)
whose firing pushes it onto `loadList` - it then loads on the next tick of the entity, so a paused
world retries once it runs. While its timer runs, the scan leaves the node out of
`haveToBeLoaded`, or moving about offline would refetch every failed chunk at each nearest-node
change. The retry plan follows `lastWanted` (the `loadDepth` set of the last scan, not the inertia
band): a scan dropping the node, the timer firing for a node no longer in it, or a failure of a
node no longer in it drops its entry. The window's `online` event (listened to only where `window`
exists) fires every pending timer at once. `stopChunkRetries`, set per spawn, clears the timers,
the map and the listener in `onRemoved`.

`loadOrRetry` is also where `chunkLoadFailed$` is fed: every rejection but an abort, while the
entity is in the world (`!signal.aborted`), with `retryIn` set to the delay `onNetworkFailure`
planned or `null`. A connection failure that arrives after the entity left the world (a load that
doesn't stop on the signal, typically a fetch of `prepareChunk`'s own) is dropped there - no
warning, no event, no rejection: nobody waits for that chunk. Any other failure still rejects then.

`initialLoadComplete$` is completed by the first batch alone: `initialBatchStarted` (per spawn)
marks the first `Promise.all` the tick dispatches, and only that one's `.then` sets the flag.
Every batch dispatched while the flag is still `false` takes the same unthrottled branch - a retry
of a failed chunk a second later, chunks queued by a cursor move - and any of them can settle while
the first batch is still downloading, so none of them may complete it. Don't replace this with
"nothing loading and nothing queued": a retry whose timer fired sits in `loadList` until the next
tick, and an app that awaits the flag before `world.start()` never ticks. A first batch with a
network failure in it resolves its `Promise.all`, so the flag is set without that chunk instead of
never - a deliberate choice: an app waiting on it would otherwise hang until the connection
returns; `retryingChunks` tells such an app what is still missing.

In the scan, `canBeLoaded` is a copy of `haveToBeLoaded` when `inertia` is 0, never the same set:
`haveToBeLoaded` loses the loaded and loading nodes afterwards, and `queueIfNowStale` checks a
chunk that finished loading against `canBeLoaded`. Tests drive the retries with jest fake timers
and capture the rejections the loop passes on by wrapping `Promise.prototype.catch` (jest's own
unhandled-rejection detection fails the test and can't be listened to through the sandbox's
`process`; `chunkLoadFailed$` is no substitute, it says nothing about what was rethrown) - see
`map-graph-3d.entity.spec.ts`'s "network failures".

The `"MapGraph"` level class preloads the chunks the entity loads first (`initialChunks`, at the
cursor's starting position) through `Gg3dLoader.preloadInitialChunks`, so they are part of the
level's progress and signal. They are held by a scope of their own that is released once
`initialLoadComplete$` fires (the chunks hold them by then) or the entity is disposed - never by the
level's scope, which would pin them for the level's lifetime. A bare `Gg3dLevelLoader` can't load
`.glb` pairs, so its `preloadInitialChunks` does nothing.

## `tickOrder`: driving a dynamic rigid body before physics `simulate()` runs

`GgWorld`'s tick loop (`base/gg-world.ts`) fires every listener's `tick$` in ascending `tickOrder`
order, but splits that single loop around one fixed point: `IPhysicsWorldComponent.simulate(delta)`
runs exactly once per frame, right where an entity's `tickOrder` crosses `TickOrder.PHYSICS_SIMULATION`
(200). Anything with a **lower** `tickOrder` ticks *before* `simulate()` this frame; anything
**higher** ticks *after* it, once already-integrated. This matters for any entity/controller that
needs to set a dynamic rigid body's `linearVelocity`/`angularVelocity` and have the physics engine
actually integrate that value this same frame (as opposed to reading the body's position/rotation
back out, which only makes sense *after* `simulate()`) — it must use a `tickOrder` below 200, e.g.
`TickOrder.PHYSICS_SIMULATION - 5` (the convention `CharacterController3dEntity` and
`ObjectGrabController`/`Grabbable3dEntity` both use), not the default `TickOrder.OBJECTS_BINDING`
(400) that `Entity3d` itself ticks at to sync a mesh *from* a body's post-`simulate()` transform.
A single entity subclass can't do both (it only has one `tick$`, firing once at its own declared
`tickOrder`) — this is why `Grabbable3dEntity` (extends `Entity3d`, keeps its inherited
post-physics `OBJECTS_BINDING` tick for the mesh sync every other dynamic prop gets) does **not**
drive its own hold-spring from `tick$`; that logic lives in a separate `updateHold()` method that
`ObjectGrabController` (its own entity, `tickOrder = PHYSICS_SIMULATION - 5`) calls once per frame.
Splitting "pre-physics logic" and "post-physics sync" across a controller entity + a driven entity
this way, rather than cramming both into one entity's single tick, is the established pattern here
for anything that needs to act on both sides of `simulate()` — see `PlayerCharacterController`
(camera, post-physics) driving `CharacterController3dEntity` (movement) for the read-only-camera
version of the same split, and `ObjectGrabController` driving `Grabbable3dEntity` for the
velocity-setting version.

The tick handler walks a snapshot. `tickListeners` is copy-on-write (`addEntity`/`unregisterEntity`
assign a new sorted array, `dispose` an empty one), the handler keeps the array it started with for
both loops around the physics step, and `forwardTick` skips a listener whose `world` is no longer
this world. So an entity removed mid-tick (by itself, by another entity, by a trigger callback
inside `simulate()`) isn't ticked again, one added mid-tick starts on the next tick, and no other
entity is skipped or ticked twice. Don't mutate `tickListeners` in place: that shifts every later
listener under the loop's index, so a removal skips the next entity's tick and an added entity with
a lower `tickOrder` ticks the current one twice (`test/base/gg-world.spec.ts`, `tick loop`).

A held/driven dynamic body should also be moved via velocity (`linearVelocity`), not by teleporting
`position` directly, if it needs to keep colliding with the world realistically while driven —
`Grabbable3dEntity`'s own doc comment explains why (teleporting risks tunnelling through geometry
then exploding back out from deep penetration on release).

**A velocity spring driving a dynamic body directly at the object's own position error, with no cap
on how fast the *commanded* velocity itself can change tick to tick, will eventually let the object
punch through whatever it's pinned against - this is a real, reproduced bug, not just a smoothness
nicety, and it looks different per physics engine.** Confirmed with a standalone repro (realistic
spring constants for a held/carried object, driven at a static wall, logged every tick): with
an uncapped spring, on Rapier the object's *position* visibly creeps a few centimeters deeper into the
wall each tick for several ticks, then suddenly passes clean through at full speed once its origin has
crept far enough in that Rapier's CCD/TOI sweep can no longer find a valid time-of-impact from an
already-overlapping start (CCD only ever prevents crossing *into* a solid from a clear starting
position - it does nothing to rescue a body that already started penetrating, on any engine); on Ammo,
the same setup instead reads as the object's *velocity* oscillating hard tick to tick while position
barely advances - visible jitter rather than a clean tunnel-through, but the same underlying cause.
Both are downstream of the same mechanism: the spring recomputes and re-commands its full target
velocity from scratch every single tick regardless of what actually happened to the object last tick,
so a contact solver's partial correction gets immediately re-fought rather than allowed to converge.

Getting the actual fix right in `Grabbable3dEntity.updateHold()` (`grabOptions.maxAcceleration`) took
three iterations, each one only fully validated by an in-browser repro against a real, GLB-loaded
scene (real compound collider, real gravity, real WASM build) - a from-scratch standalone Node repro
(simple box shape, zero gravity, hand-built world) kept passing while the real scene still jittered,
so treat "it settles in the minimal repro" as necessary but **not** sufficient once tuning this kind
of spring:

1. **Unconditional cap** (cap the commanded velocity's rate of change every tick, blocked or not) -
   stops the tunnelling/jitter, but a real, reported regression: an unobstructed carry needs to swing
   its commanded velocity by up to `2 × maxFollowSpeed` in a single tick on an ordinary fast turn (the
   target point can reverse direction almost outright), and an unconditional cap throttles that
   exactly as hard as a genuinely blocked push, adding sluggish "inertia" to every turn.
2. **Single-tick "was last tick's command achieved" gate** (only cap once `achievedSpeed <
   commandedSpeed × 0.5` for the *immediately preceding* tick) - fixes turn responsiveness (a free
   turn's command is achieved in full the very next tick, so the cap never engages), but a real,
   reproduced regression of its own: a real physics body's per-tick contact response near an
   obstruction is noisy enough (one lucky bounce/settle tick) to occasionally read as "achieved" for a
   single tick while still genuinely pinned, which immediately re-arms a full-power push right when
   the object is already close to the obstacle - live-repro-confirmed to jitter *harder* than the
   always-on cap (a repeating full-power/damped alternation) and, on Rapier, still let the object
   squeeze through occasionally.
3. **Multi-tick streak, gated on the *raw* (pre-cap) desired velocity** - the shipped version.
   `UNBLOCK_STREAK` (6) consecutive achieved ticks are required before trusting the object is free
   again, which alone wasn't enough either: the first version of the streak compared against the
   previous tick's *already-capped* commanded velocity, which is self-fulfilling - a capped command is
   deliberately small enough to be achievable, so it reads as "achieved" every tick even while still
   genuinely pinned, rebuilding the streak from a gentle, accel-limited retreat and letting a
   full-power push back into the wall slip through the moment the streak completed. Live-repro-
   confirmed as a *third* distinct failure mode: a slow, sustained "bounce off the wall, retreat,
   recharge trust, slam back in" cycle (worse to look at than the original tick-to-tick jitter it
   replaced). Fixed by comparing against the *raw* spring output instead - what the spring actually
   wanted before any cap touched it, stored via `_lastCommandedVelocity = desiredVelocity` **before**
   the `maxAcceleration` clamp is applied, not after. Confirmed via the same live repro to settle
   cleanly and stay settled (position stable within ~0.001m for 5+ simulated seconds, both engines) -
   one known, accepted remaining rough edge: turning *away* from an obstacle immediately after being
   pinned against it still takes a handful of ticks to reach full speed (the streak has to rebuild from
   0, same as recovering from being blocked at all), unlike a turn in open space which stays instant.

Any future controller that drives a dynamic body's velocity as a per-tick function of position error
alone (not just `Grabbable3dEntity`) should expect to need the same three-part shape (an acceleration
cap, gated on a multi-tick achieved-streak, measured against the raw uncapped command) - and should
validate it against a live repro in the real scene it's meant for, not just a simplified standalone
one, given how differently each iteration's failure mode showed up in the real, GLB-loaded, gravity-
affected scene versus a simplified box-vs-wall reconstruction.

**Two entities at the same `tickOrder` writing to the same body's velocity this tick: last
subscriber wins, and that order is insertion order, not something to rely on.** `addEntity()`
appends to a copy of `tickListeners` and sorts it by `tickOrder` (`Array.prototype.sort` is
spec-stable), so ties fire in whatever order the entities were `addEntity()`'d in - the first-added
entity's `tick$` fires first among same-`tickOrder` peers, every frame. A driver that
unconditionally *overwrites* a dynamic body's `linearVelocity` each tick (rather than
reading-then-combining) silently discards whatever an earlier same-tick write already set, with no
error or warning - and which write "wins" then depends on app-level `addEntity()` ordering that has
nothing to do with either driver's own code. Found via `Grabbable3dEntity`/`ObjectGrabController`: a currently-held prop is excluded from
its own holder's collision entirely now (see `ICharacterController3dComponent.ignoredBodies`), so the
holder's own `pushDynamicBody`-style shove no longer applies to it at all - but *other* dynamic bodies
(not the holder) can still legitimately bump a held prop while `Grabbable3dEntity.updateHold()`'s
spring is also writing its velocity the same tick, and this same hazard applies to them: an earlier
same-tick push landing on the object, then getting silently overwritten by the spring's own (much
smaller, since the object is usually already close to its hold point) velocity before `simulate()`
ever integrates the push. `updateHold()`'s fix generalizes beyond just this one scenario: it never
*reduces* a component of the object's velocity that's already pointed towards the hold point faster
than the spring itself would carry it (`max(current speed towards target, spring's own speed)` along
the spring's direction, rather than always replacing outright - see that method's doc). Any future
controller that sets a shared dynamic body's velocity outright each tick should consider the same
"never fights a faster push already headed the right way" pattern rather than assuming it's the only
writer that tick.

## Asset loading: one fetch path, one cache, one progress model (`base/assets/`)

Everything a world loads from a URL goes through its loader (`LevelLoader` and its 2D/3D
subclasses), built from four pieces in `base/assets/`:

- `fetchWithProgress(url, onBytes?, signal?, stallTimeout?)`: the only place core fetches. Reads
  the body as a stream (whenever it can be: for the byte callback and for the stall watch), takes
  the total from `Content-Length` (ignored for a response with `Content-Encoding`, whose header
  counts compressed bytes while the stream yields decoded ones), rejects with an `AbortError` when
  aborted and an `HttpStatusError` (`url`, `status`) on a non-2xx answer. A loader method never
  calls it directly but through `LevelLoader.fetchFile(url, onBytes, signal)`, which passes the
  loader's public `fetchStallTimeout`.
  - **Stall timeout** (`DEFAULT_FETCH_STALL_TIMEOUT`, 30 s; `0` off): a connection that stalls
    without failing never settles a `fetch`, so a watch (`watchForStall`) restarts a timer when the
    request is made, when the response arrives and after every piece of the body; when it fires,
    the request is cancelled and the load rejects with a `TimeoutError`. It counts silence, never
    total time: a slow download that keeps delivering is not cut off. The request is made with the
    watch's own signal (aborted by the stall, and with the caller's), and every awaited step is
    raced against the stall and the caller's abort (`watch.race`), so a `fetch` or body read that
    ignores its signal rejects too. The step is rejected before the signal is aborted: a fetch
    honoring the signal would otherwise settle the step with its own `AbortError` first. A body
    that can't be read as a stream is not watched (nothing tells slow from stalled there):
    `watch.rest()` ends the wait but keeps the request's signal following the caller's, where
    `stop()` (in the `finally`) also detaches it. A timer that fires more than `OVERDUE_TIMER_MS`
    late measured a page that was not running (a phone in a pocket, a frozen background tab), not
    a silent connection, and what arrived meanwhile may not have been read yet - it restarts the
    wait once instead of failing a load the moment the player comes back. Specs use jest fake
    timers (`jest.setSystemTime` ahead of `advanceTimersByTime` makes a timer overdue);
    `fetch.hold()` of the fetch mock parks body reads, and a fetch that never answers is a promise
    that only rejects on its signal's abort.
  - `isTransientLoadError` (`load-error.ts`, same folder) classifies a failure as worth retrying:
    a fetch `TypeError` whose message *starts with* one of the browsers' network messages (anchored:
    `x.onNetworkError is not a function` is a `TypeError` too, and treating a programming error as
    a connection failure hides it behind endless retries), a `NetworkError`/`TimeoutError` (the
    stall above), an `HttpStatusError` of 408, 429 or 5xx, looked for along the `cause` chain;
    never an abort or a 404. Code that retries loads (the map graph does) asks it, never matches
    messages itself.
- `AssetProgress` (one asset: any number of files, then a decode step with a fixed
  `DECODE_PROGRESS_SHARE` of the asset) and `LoadProgressGroup` (combines nested loads: each
  `group.sub()` is a `LoadTaskOptions` to hand to one nested loader call, carrying signal and scope
  along). A group's fraction is the mean over the assets its slots report. A slot that has
  reported no asset yet and isn't complete weighs as one asset, so a loader opens the slots of
  every step it knows of up front - also those that only start once an earlier step is done (the
  level after its JSON document, a model's props after its own file, each entity after the
  preload) - or the first step finishing reads as the whole load being done and the bar sits at
  99.9% while the rest loads. `group.complete(slot)` releases a slot whose step reported nothing.
  When late assets lower the mean, the shown fraction holds and from then on covers the rest of
  the bar in proportion to the remaining work: it never goes down and never stalls, and reaches 1
  only on `finish()`. Test the fraction at a known point of the load (e.g. when a later file is
  requested), not just monotonicity - a stuck-at-99.9% bar is monotonic. A load served from the
  cache reports `totalItems: 0`, which gives it no weight - otherwise every cached asset would be
  counted once when preloaded and again when used.
- `AssetCache`/`AssetScope`: entries by key (`kind:url:options`), in-flight loads shared, each
  entry held by scopes and disposed when the last one releases it. No scope means the cache's
  `root` scope, released only by `dispose()`. Every caller races the load against its own signal
  (`abortable`), so it rejects at once rather than when a shared download, or a decode that ignores
  signals, ends. A load aborted by the caller that started it is restarted for the others waiting
  on the same entry; one nobody waits for any more is dropped from the cache and frees its result
  if it finishes anyway. The cache has a lifetime signal that `dispose()` aborts: running loads are
  cancelled and new ones rejected, so nothing loads into a disposed world. `preload` aborts its
  remaining assets on the first failure and rethrows that failure, not the aborts it caused.
- `AssetRef`: plain data naming one loader call, for `preload` and the `assets` hooks.

A new loader method follows the existing ones (`loadTexture`, `loadClip`): split
`{ onProgress, signal, scope }` off the options, call `this.acquireAsset(key, url, options, async
(item, loadSignal) => ...)`, fetch with `this.fetchFile(url, item.file(), loadSignal)` (never
`fetchWithProgress` directly, which would skip the loader's `fetchStallTimeout`) - the
signal the callback is given, never `options.signal`, which doesn't abort when the world is
disposed - decode through the adapter, return `{ value, dispose }`. When the key holds more than
the url (a model's or texture's options), fetch with `this.fetchShared(url, item, loadSignal)`
instead: loads of one file with different options running at the same time then share one download
(a short-lived `data:` entry, dropped once each of them has the bytes). A fetch that bypasses the cache
(`CachingStrategy.Nothing`, the level document) links `options.signal` with
`assetCache.lifetimeSignal` through `linkSignals` and `release()`s it when done. Add its kind to `AssetRef` and to `preloadAsset`. A built-in
level class that loads something declares it in `registerClass`'s `assets` option and passes its
generator's third argument (`load`) on to the loader call; the hook must produce exactly the key
the generator's call does, so derive anything computed (the `"Player"` model's offset) with one
shared function.

For models the cache holds an original that never enters a scene and every load returns
`clone()`s of it; `IDisplayObjectComponent.clone` documents the ownership rule that makes this
safe (a copy never frees shared resources, the source does), and each visual adapter implements it.
A copy that is changed per instance gets copies of its own through `IDisplayObject3dComponent
.makeUnique`; the `unique` option of `loadModel`/`loadGgGlb` calls it on the returned copy and is
stripped from the options before the cache key is built (in `acquireModel`, so a `preload` ref
carrying it hits the same entry) - never pass it on to the adapter's `loadFromGlb`.
Lifetime follows scopes: `loadLevel` creates one and releases it on the level group's `disposed$`,
`createEntity` does the same per entity when it isn't given one, `MapGraph3dEntity` keeps one per
chunk and cancels its chunk loads when it leaves the world (an abort controller per spawn; a chunk
that finishes anyway is disposed and its scope released). World teardown order matters: `GgWorld.dispose()` disposes entities (the copies), then the
loader's cache (the originals), then the scenes. Each step runs even when an earlier one throws
(the first error is rethrown at the end), so one adapter failing to dispose never leaves an
AudioContext or a GL context open.

Pitfalls met here:

- **Typing `GgWorld.loader` at the base class breaks unrelated code.** Declaring it as
  `LevelLoader<D, R, TypeDoc>` makes `GgWorld` invariant in `TypeDoc`, and every place that passes
  an `IEntity<any, any>` where `IEntity<D, R, TypeDoc>` is expected stops compiling, with the error
  pointing at `_world`, far from the cause. The base class declares `loader` (with `declare`, so
  nothing is emitted) as a small non-generic structural type listing only what base code calls;
  `Gg2dWorld`/`Gg3dWorld` declare the real type.
- **jsdom has no `TextEncoder`/`TextDecoder`**, which the loaders decode fetched JSON with:
  `test/jest.polyfills.ts` (a jest `setupFiles` entry) supplies them from `util`. Another package
  whose tests run core's loaders from source needs the same file.
- **A fetched image goes to the adapter as `imageBlob(data, url)`**, never a bare
  `new Blob([data])`: a browser recognizes PNG/JPEG/WebP by content but decodes an SVG only from a
  blob typed `image/svg+xml`, and the type is all an adapter's `textureFromData` has to tell one
  apart (`createImageBitmap` refuses an SVG in some browsers, so it needs an image element).
- **A level generator that builds a display object only to hand out `clone()`s of it** (the
  `"GgCar"` wheel meshes) owns that source: nothing else frees it, since a clone never frees what
  it shares. Dispose it on the entity's `disposed$`.
- **`loadLevel`'s abort checks all sit inside its `try`**, the one after the last entity included:
  a generator may ignore the signal, and only the `catch` removes the level and releases its scope.
- **Mock `fetch` with `test/mocks/fetch.mock.ts`**, not an ad hoc object: a response needs
  `headers.get`, a `body.getReader()` or an `arrayBuffer()`, and has to honor `init.signal`.
  `fetch.hold()`/`release()` park every body read for abort and stall tests. Every fetch is made
  with a signal (the stall watch's own, which also follows the caller's and the world's lifetime),
  so assert with `toHaveBeenCalledWith(url, { signal: expect.anything() })`, or match on
  `fetch.mock.calls[i][0]`.

## Screens (`base/screens/`)

`ScreenManager` + `Screen` + `LoadingView`/`DefaultLoadingView`: an app's menu/loading/game/pause
flow as a stack of DOM layers. The module imports nothing from an adapter and nothing from `dev/`
(its two console commands are registered through `window.ggstatic`, as `GgWorld` does). See
`gg-engine-app-development` for the consumer view; what matters when changing it:

- **One generic `transition(wantedStack, options)`** implements every operation: exit what is not in
  the wanted stack (top down), attach layers for new screens, then settle the top - cover the
  active screens below it, and uncover it, or enter it if it is `pending`. `push`/`replace`/`pop`/
  `popTo`/`reset` only compute the wanted stack, inside the queue, from the stack as it is when
  their turn comes.
- **Requests are serialized** on a promise chain. Each operation is a function from the stack
  before it to the stack after it (`wanted`). `request` applies it at once to `projected` - the
  stack once every queued operation has run - and any screen it removes that isn't shown yet
  (`pending`/`entering`) is cancelled: an entering one is aborted through its controller, a pending
  one is never entered (its transition sees it in `cancelled`, marks it `aborted` and returns
  `false` before covering anything). When the operation's turn comes, `wanted` is applied again to
  the real stack. A plain `push` removes nothing, so it cancels nothing; `push(a); push(b); pop()`
  cancels only `b`. An operation whose `wanted` throws on the projection (popTo with no such
  screen) cancels nothing. A cancelled screen stays in the stack until the cancelling operation's
  own transition removes it: taking it out at once would make a `pop()` issued to cancel a load
  remove the screen below as well. When that operation fails before its transition runs (a
  `reset` naming an exited screen), `request` removes the aborted screen itself (`removeAborted`),
  or it would stay on top, hidden, over an inert stack. `projected` is reset to the real stack
  whenever the queue drains.
- **Leaving screens stay on the page, untouched, until the new top is shown or the loading view
  appears.** `exitScreen` sets the layer inert, awaits `exit()` and calls `internals.leave()`,
  which marks the screen exited, stops its keyboard and suspends its worlds (input off, paused -
  through `coverWorld`, so a world that may not be paused locally keeps running). The screen is
  then held in the transition's `leaving` list; `dropLeaving()` - called when the top is uncovered,
  when the loading view appears, when the entered screen is shown, and in the transition's
  `finally` - calls `internals.teardown()` on each: the layer is removed first, then the teardowns
  run, then the worlds are disposed. The list is emptied as it is drained, so every path (shown,
  failed with or without a fallback, cancelled, manager disposed mid-transition) cleans a screen
  up exactly once. Consequence: a leaving screen's worlds coexist with the next screen's `enter()`;
  a teardown sees `layer.isConnected === false`. A loading view that appeared stays
  `loadingMinDuration`.
- **Operations resolve with whether their top screen was shown** (`false` when cancelled). A failed
  `enter()` asks `onEnterError` once per operation for a replacement screen; with one, the
  operation resolves `false` instead of rejecting.
- **The two console commands are shared by every live manager** (a static list); they are
  deregistered when the last manager is disposed. `screens` names a screen by its class's
  `screenTypeName`, falling back to the minifiable class name.
- **`exit()` is only for screens that finished entering.** A screen that was never entered, failed
  or was aborted gets its teardowns and world disposal alone, at once (`internals.teardown()`
  directly, layer included - not through `leaving`). `addWorld`/`addTeardown` called after the
  screen has exited (an `enter()` that ignored its signal) dispose their argument immediately.
- **The manager reaches into a screen through `screen.internals`**, an object of closures, since TS
  has no package-private access. It is `@internal`; app code has no use for it.
- **Gamepad keys of a screen** (`Screen.bindGamepadKeys`) are opt-in, never on by default: on a
  game screen, B (Escape in `GAMEPAD_MENU_KEYS`) is a gameplay button and would open the pause
  menu. They bind on `ScreenManager.gamepadInput` (created and started on first use, stopped in
  `dispose`; running beside a world's own input costs no second `navigator.getGamepads()` read -
  every running `GamepadInput` shares one per frame) with `bindKeys(..., { edge: true, repeat: arrows })` and end with the
  screen's teardowns; a call before the screen is pushed waits for `attach`. They pass `sticksOnly`
  too (overridable), so `bindKeys` drops the axis controls of an axis resting at an end (per poll,
  from the input's `axisRests` - `stickControls`): a wheel base's pedals sit on the axes the menu
  arrows use. `edge` is what makes it work
  across screens: B closing the pause menu is still held when the game screen's keyboard starts,
  and pressing it would open the menu again at once. An edge binding presses only a control
  pushed while the keyboard runs. Every binding, edge or not, drops a hold the keyboard no longer
  has (`KeyboardInput.isHeldBy`, false after a stop or `resetAllKeys`) and waits for the control's
  next push - checking `keyboard.running` instead misses a stop and start between two polls (a
  screen transition within one frame) - and treats what is held at the first read after the
  gamepad input itself restarted as a baseline, not a press: until then the control values are
  empty, which says nothing about the hand on the gamepad. Without both, A pressed on a pause
  menu's "Resume" (Enter) is still down when the world's input comes back and jumps (A is the
  character's jump). An edge binding also takes its first read after it was made as a baseline,
  so the button that closed the previous screen does not close the new one on its first frame. A
  spec therefore polls once with nothing pushed before its first press.
- **Covering a screen** sets `inert` on its layer, `inputEnabled = false` on its worlds and pauses
  them unless the push said otherwise or `world.localPauseAllowed` is `false`. While covered it
  follows `world.localPauseAllowed$`: a network session joined under an open menu resumes the
  world, one that ends pauses it. A world already paused by `pauseWhenHidden` is taken over
  (`adoptVisibilityPause`), so showing the tab again doesn't resume it under the menu; uncovering
  while the tab is still hidden hands the pause back (`handVisibilityPauseBack`) instead of
  resuming. Uncovering puts back only what covering changed (flags per world), so a world the app
  paused itself stays paused.

The same `DefaultLoadingView` is the engine's general loading screen. `LoadingScreen`
(`base/screens/loading-screen.ts`) mounts any `LoadingView` over the page (fixed, z-index 10000) or
over a positioned container until `hide()`, which fades it out and then disposes the view. Nothing
in the engine shows it on its own - not the world, not the loader: the app brackets what it wants
covered (startup, a level reload) with `show()`/`hide()`, since a world also loads while the game
runs on (level pieces per round, streamed map chunks) and only the app knows which load is which.
The default view is a static factory on `LoadingScreen` (`setDefaultView`/`createDefaultView`,
`DefaultLoadingView` unless set), read at each `show()` and each `ScreenManager` transition (not at
manager construction), so one call restyles every loading screen of a game.
`DefaultLoadingView` uses
inline styles and the Web Animations API (`element.animate`), never a stylesheet added to the page;
jsdom has no `animate`, so the view checks for it, and jsdom drops a `background` shorthand that
mixes a gradient and a color (set `backgroundColor`/`backgroundImage` separately, and assert on the
color).

`GgWorld.inputEnabled` is the single switch for "this world does not react to the player": the
setter stops/starts `keyboardInput` and feeds `inputEnabled$`, and everything else follows the
observable - the built-in input controllers through `runWhileInputEnabled(world, this._onRemoved$,
start, stop)` (`base/inputs/world-input.ts`), which replaces a direct `input.start()` in
`onSpawned`, and `MobileControls`, which syncs on every emission because a covered world is usually
paused and delivers no tick to poll on. A new built-in controller with inputs of its own must start
them the same way. Two properties of the inputs make stop/start safe and must be kept: everything a
consumer subscribes to on `MouseInput`/`DirectionInput` outlives a stop (`wheel$` is gated on
`running` instead of ending with `stop()`), and stopping releases what was held (`KeyboardInput`
resets its keys, `DirectionInput` its direction, `MouseInput` its drag state). `KeyboardInput`
ignores auto-repeat keydowns (`e.repeat`) for the same reason: a key held across a stop/start is
not pressed again, so a key that opens a screen cannot reopen it at the repeat rate when the
screen it opened closes on that same key.

`GgWorld` forwards its clock's `paused$` to `audioScene.setPaused` (optional on the interface), so
pausing a world silences it; see `gg-engine-audio-adapter`.

`test/base/screens/screen-manager.spec.ts` covers the transitions, covered-world rules, input
blocking, loading view timing (fake timers), abort and failure, and a leak test: 25 round trips
after which the number of worlds, the balance of `addEventListener`/`removeEventListener` calls on
`window` and `document`, the container's children and the worlds' observers are all back where they
started. Extend that test when a screen or a world gains something that needs releasing.

## Clock: bounding tick delta and reacting to tab visibility

**A `PausableClock`'s time moves in ticks.** A started clock's `elapsedTime` is the elapsed value of
its last emitted tick (`lastFiredTickElapsed`): the sum of every delta `tick$` emitted since
`start()`. It is 0 until the first tick and frozen while paused. It never reads the parent live, so
a tick handler sees exactly the time its tick carries and the clock stands still between ticks. A
clock has one time on purpose: a getter computed from the parent's live time is a second time, and
it disagrees with the ticks (what physics and every handler advance by). It runs ahead by however
long the earlier handlers of the frame took, it drops back to about 0 under a parent clock that is
stopped and started again while the child's ticks go on, and any slip in counting the ticks (a first
tick that counted time from before `start()` once put them seconds apart after a long synchronous
load) shows up as a permanent gap between the two.

**A read doesn't depend on the order of the parent's subscribers.** A clock subscribes to its
parent's `tick$` at `start()`/`resume()`, so a clock from `world.createClock()` started after
`world.init()` ticks after every entity (the world's tick loop subscribed first, and rxjs delivers in
subscription order). Read from an entity's `tick`, `elapsedTime` would be one tick behind, and a lap
timer read and restarted there (`stop(); start()`) would lose that tick from both runs. So every
`IClock` records its latest tick (`tickCount`, `lastTick`) in a subscription its constructor makes
first, before any other handler of the tick runs. A running clock whose `seenParentTicks` differs
from the parent's `tickCount` has a parent tick due (`uncountedParentTick`), and `elapsedTime`
returns what its tick for it will carry (`upcomingTick`: `deltaOf` plus the `firesAt` rate-limit
check, the same two helpers `onParentTick` uses), or the last tick's time when `tickRateLimit` will
hold it back. When the parent is itself a `PausableClock` that hasn't counted its own parent's tick
yet, its `upcomingTick` is the due tick, recursively: a world clock's child read from a handler of
the global clock's frame that runs before the world clock's. `stop()` and `pause()`
(`stopListeningTicksCountingDue`) unsubscribe and then count the due tick through `onParentTick`,
firing it, so the time they keep is the time a read just before returned. Unsubscribing first keeps
that tick from reaching the clock's own handler later in the frame, and keeps a handler of the
fired tick from reading it twice. `GgGlobalClock.elapsedTime` is the frame's time while its `tick$`
handlers run (`frameTime`) and `performance.now()` otherwise, so a clock restarted inside a frame
counts from that frame, not from however far into it the restart came. Specs: `pausable-clock.spec.ts`
"read from an earlier handler of the parent's tick" and the restart cases under "on the global
clock".

Each tick's delta is the delta the parent emitted, times `timeScale`, so every clock on one parent
advances by the same amount. Two worlds on the global clock both count the frame time; reading
`performance.now()` in each handler would add the first world's frame time to the second's. A parent
that is stopped and started again goes back to 0, and its children still don't run backwards.

The first tick after `start()`, `resume()` or a `timeScale` change is the exception. These calls read
the parent's live `elapsedTime` into `lastParentTime` and set `countingFromCall`, and that tick counts
only the parent's time since the call (`parentTime - lastParentTime`, plus `pendingTime` for the part
before a `timeScale` change, at the old scale). The parent's delta covers its whole frame, which began
before the call, so counting it would turn a long synchronous load before `start()` into one huge
first tick. The measure is used only if the parent time it covers (`pendingParentTime` plus the part
since the call) lies between 0 and the parent's delta, with 1e-6 ms allowed for rounding. Outside that
range the parent restarted after the call, and the parent's delta is used whole. The check works the
same for negative deltas (a parent with a negative time scale).

`pause()` rolls `countedElapsed` back to the last emitted tick and drops the time since then (part of
a frame, or what `tickRateLimit` held back), after counting a due parent tick as above. That keeps `step()` and the first tick after `resume()`
consistent with the sum of deltas. A child of another `PausableClock` reads its parent's tick time,
so a child started inside a parent tick counts from that tick exactly. The specs
(`test/base/clock/pausable-clock.spec.ts`) drive a parent mock whose frames come at fixed times, and
check in every tick handler that the emitted elapsed equals `elapsedTime` and the sum of deltas.

`PausableClock` (`base/clock/pausable-clock.ts`) has a public `maxTickDelta` field (milliseconds,
default `250`) that caps each tick's scaled delta (the parent's delta times `timeScale`) before it
reaches `tick$`. A larger delta is clamped to `maxTickDelta` and the rest is dropped, not carried into
a later tick, so `elapsedTime` falls behind wall-clock time by everything ever dropped. This keeps
anything driven by ticks (physics, animation, a controller's per-tick math) from seeing one huge
delta after a long stall, usually a backgrounded tab that throttled `requestAnimationFrame`.
`maxTickDelta = 0` turns clamping off. `PausableClock.step()`, the frame-by-frame advance the debug
console uses, is never clamped: it reports exactly the delta it was called with.

`GgWorld`'s constructor takes an optional `maxTickDelta?: number`, forwarded straight to
`worldClock.maxTickDelta` (so omitting it keeps `PausableClock`'s own 250ms default) - this is the
knob an app actually reaches for, rather than touching `world.worldClock.maxTickDelta` directly
after construction.

Separately, `GgWorld` also takes an optional `pauseWhenHidden?: boolean` (default `false`). When
`true`, `init()` subscribes to the document's `visibilitychange` event and calls `pauseWorld()` the
moment the tab goes hidden and `resumeWorld()` once it's visible again - but only for a hide/show
cycle the world itself paused: if the app had already called `pauseWorld()` before the tab was
hidden, that pause is left alone and the visibility handler never resumes it (tracked via a private
"did *I* cause this pause" flag, not just "is the world currently paused"). The subscription is torn
down in `dispose()`. Regardless of `pauseWhenHidden`, `GgWorld.visibility$: Observable<boolean>`
(`true` = visible) reports every visibility change to any app code that wants to react itself
(muting audio, pausing network updates, etc.) without opting into the auto-pause behavior. On a host
with no global `document` (a non-browser host, or a test harness with no DOM at all), both mechanisms
are a no-op - `visibility$` simply never emits, and `pauseWhenHidden` never pauses/resumes anything -
rather than throwing; this is what lets jsdom-less test suites construct and use a `GgWorld` freely.

The visibility handler is live from `init()`, so a tab hidden while a level loads pauses a world
that hasn't started yet. `PausableClock` therefore treats pausing and starting as independent:

- `pause()` before `start()` makes `start()` start the clock paused (`startedAt = pausedAt`, no
  tick subscription, `elapsedTime` 0) until `resume()`. `resume()` before `start()` only clears the
  pause.
- `start()` on a started clock, running or paused, does nothing. `pause()` on a paused clock does
  nothing either, except taking over a pause made by `timeScale = 0`, which a non-zero `timeScale`
  then no longer ends.
- `step()` throws unless the clock is started and paused.
- `start()` resets the tick bookkeeping (`countedElapsed`, `lastFiredTickElapsed`, which every
  tick's delta and the `tickRateLimit` filter read, and `pendingTime`) and sets `lastParentTime`, so
  a restarted clock counts from 0 and from the call, not from where its previous run stopped.

The invariant to keep: the clock is subscribed to its parent's ticks exactly when it is started and
not paused. `isRunning` reads the subscription and `isPaused` reads `pausedAt`, so code that breaks
the invariant makes a clock tick while it reports itself paused. Specs: `pausable-clock.spec.ts`
"pause and start order", and `gg-world.spec.ts` "tab visibility".

## Opt-in fixed physics timestep: `fixedPhysicsStep`/`maxPhysicsStepsPerTick`

`GgWorld`'s constructor (`base/gg-world.ts`) takes two optional args controlling how
`physicsWorld.simulate()` is driven off the world clock's tick loop:

- `fixedPhysicsStep?: number` - a constant step size in milliseconds. Left `undefined` (the
  default), the tick loop keeps calling `simulate(delta)` exactly once per world tick with that
  tick's own variable delta, unchanged from before this option existed. Set, the tick loop instead
  maintains an accumulator: each tick adds that tick's `delta` to it, then calls
  `simulate(fixedPhysicsStep)` as many times as fit (`while (accumulator >= fixedPhysicsStep)
  { simulate(fixedPhysicsStep); accumulator -= fixedPhysicsStep; }`), leaving whatever doesn't
  divide evenly to carry over into the next tick's accumulator. A tick faster than
  `fixedPhysicsStep` can therefore call `simulate` zero times, letting time accumulate across
  several ticks before the next substep fires.
- `maxPhysicsStepsPerTick` (default 8) - the spiral-of-death guard: the most `simulate()` calls a
  single world tick's accumulated time is allowed to spend down before the *rest* of that tick's
  accumulated time is dropped outright (accumulator reset to 0) rather than carried forward. Without
  this, a single abnormally large delta (e.g. a backgrounded tab resuming) would queue more fixed
  steps than the next tick can also spend down, compounding tick over tick into a runaway backlog
  that only grows - the classic "spiral of death" for a fixed-step loop. `warnOnce` fires (keyed on
  the world's own name, so distinct worlds each get their own first warning) whenever the cap is
  hit. A bounded/clamped tick delta upstream, wherever one exists in the world-clock chain, is a
  complementary safeguard at a different layer - it limits how large `delta` itself can ever be
  before it reaches `GgWorld`, whereas `maxPhysicsStepsPerTick` bounds how much physics work one
  already-received tick is allowed to trigger regardless of how large its delta was.

Both `Gg2dWorld` and `Gg3dWorld` re-declare their own constructor `args` object type (they don't
reuse `GgWorld`'s literally, since TS structural typing on an object-literal parameter needs the
member listed to accept it from a caller) - if this option ever needs a third field alongside it,
add it to all three constructor signatures (`base/gg-world.ts`, `2d/gg-2d-world.ts`,
`3d/gg-3d-world.ts`), not just the base class's.

`tickForwardTo$`/`tickForwardedTo$` emitting `'PHYSICS_WORLD'` still fire exactly once per world
tick regardless of how many substeps ran that tick - they wrap the whole accumulator batch (the
`while` loop above happens entirely between the two emissions), not each individual `simulate()`
call, so a hook listening for them has no way to tell how many substeps just ran from the emission
count alone. Likewise, an entity's own `tick$` still fires exactly once per world tick no matter
its `tickOrder` relative to `TickOrder.PHYSICS_SIMULATION` (200) - fixed-stepping only changes how
many times `physicsWorld.simulate()` itself gets called inside the gap between the pre-physics and
post-physics entity-tick loops, not the entity tick loop's own once-per-world-tick structure (see
the `tickOrder` section above for that split).

Because `IPhysicsWorldComponent.simulate` may now be called several times in a row with the exact
same constant `delta` within a single world tick - or zero times on a tick where the accumulator
hasn't reached `fixedPhysicsStep` yet - an adapter implementing it must not assume it's called at
most once per rendered frame, or infer anything about wall-clock time elapsed between two calls
from call count alone; see that interface method's own doc comment. No adapter shipped in this repo
needed a change for this - none of `packages/ammo`/`matter`/`rapier2d`/`rapier3d`'s `simulate()`
implementations key any per-call bookkeeping off assumed call frequency, only off the `delta`
argument itself - but this is exactly the kind of assumption to check for when reviewing a new
adapter's own `simulate()`.

Regression coverage lives in `test/base/gg-world.spec.ts`'s `fixedPhysicsStep` describe block, using
a mocked `physicsWorld.simulate` jest spy and `worldClock.start()`/`pause()`/`step(ms)` to drive
exact, deterministic ticks (the same pattern the console `step` command itself relies on - see
`PausableClock.step`'s own doc) - covering the unset/unchanged-default case, an exact-division tick
with a carried remainder, the substep cap dropping (not carrying) the remainder, both hook subjects
firing once per tick regardless of substep count, and a `PHYSICS_SIMULATION`-adjacent entity's
`tick$` still firing exactly once per world tick.

## Frame-rate independence: every per-tick rule has to be written in time, not ticks

A game must behave the same at 30, 60 and 144 FPS. In core code driven from `tick$`, that rules out:

- **A constant applied per tick.** Scale it by the tick's `delta` (`FreeCameraController`'s zoom is
  `FOV_CHANGE_PER_SECOND * delta / 1000`, not `fov += 1`).
- **A counter in ticks.** Accumulate time instead (`Grabbable3dEntity`'s unblock streak is
  `UNBLOCK_STREAK_SECONDS`, `GgCarEntity`'s auto-shift runs every `AUTO_SHIFT_INTERVAL` ms of world
  time). Don't use rxjs `throttleTime`/`debounceTime` on `tick$` for this either: they measure
  wall-clock time, so a paused, slowed-down or manually stepped world (`worldClock.step()`, every
  headless test) behaves differently from one running in real time.
- **"Close a fraction `k` of the gap every tick" smoothing.** Use `1 - (1 - k)^(dt * 60)` when `k`
  is defined per 1/60 s (`PlayerCharacterController2d.cameraSmoothing`, `Grabbable3dEntity
  .angularDamping`), or `1 - e^(-rate * dt)` for a per-second rate (`gainFactor` in
  `base/network/net-math.ts`, `ggElastic`). The linear `k * 60 * dt`/`rate * dt` is only a
  first-order approximation that converges ~10% faster at 30 FPS than at 144.
- **Moving by the end-of-tick velocity under constant acceleration.** `CharacterController3dEntity`/
  `CharacterController2dEntity` move by the average of the fall velocity at the start and the end of
  the tick (exact for constant gravity) - the end velocity alone lowered a 5 m/s jump by
  `jumpSpeed * dt / 2` (6% at 30 FPS). A takeoff tick the adapter still reports as grounded
  (`_justJumped`) is airborne for this too: skipping gravity on it raised the jump by
  `jumpSpeed * dt`.
- **An impulse handed to a physics engine once per tick or per step.** Core APIs speak in forces:
  `IRaycastVehicleComponent.applyEngineForce`/`applyBrake` and `GgCarProperties.brake` are Newtons
  per wheel, and the adapter converts a force into whatever its engine wants per step (see
  `gg-engine-physics-adapter`'s `simulate()` notes). A per-tick velocity *set* (a velocity spring
  like `Grabbable3dEntity.updateHold`'s `followStrength * error`) is fine: its steady-state tracking
  lag `speed / followStrength` doesn't depend on `dt`.

Test it the way the regressions do: run the same scenario at 30, 60 and 144 FPS (`tick$.next([t,
1000 / fps])` on an entity, or `worldClock.step(1000 / fps)` on a world) and compare the outcome
after the same world time - jump apex, gear checks per second, damping per second, braking time.

**`SurfaceFollowingEntity`'s planes are `static` bodies, oriented with `Qtrn.fromTo(Pnt3.Z, normal)`,
and placed under their collider from creation** (`setupCollider` passes the follow function's pose
as the plane's initial transform). A road surface has zero velocity. As `kinematic_pos` (which they
briefly were), Ammo derived a velocity from every per-tick teleport - the collider's own speed, plus
a spin of ~200 rad/s around the normal, because `Qtrn.lookAt(normal, ...)` picks the plane's twist
from `cross(up, normal)`, which flips sign with a nearly flat road's tiny tilt - and a new plane's
first step "moved" it from the world origin. The chassis box got every bit of that velocity on any
contact (landing, bottoming out, a tilted car). Raycast wheels never noticed, since Bullet's wheel
ground object is always a fixed body - only the chassis contacts did. Moving a static body every
tick is fine on both Ammo and Rapier (a teleport, no velocity).

Each collider gets a registered group of its own: the plane is in that group only and interacts
with it only, and the group is appended to *each* of the collider's two lists, own to own and
interact to interact, then filtered out by `releaseCollider` (from `removeCollider`, the collider's
`removed$` and `onRemoved`). Building one list from the other loses what the collider interacted
with, and since filtering is two-sided it then stops hitting bodies outside its own groups. A list
that already holds the group is left alone both ways (the setup records which lists it was added
to): every backend's getter reads `'all'` as all 16 groups, the new one among them, and filtering
it out on removal would leave the collider in 15. `test/3d/entities/surface-following.entity.spec.ts`
checks the lists; the 3D contract suite's `SurfaceFollowingEntity` cases check a collider still hits
a body only in a group it interacts with, and a collider in every group stays in every group.

## Particle systems: simulation in core, the adapter only draws (`base/particles/`)

`ParticleSimulation<D, T>` (`base/particles/particle-simulation.ts`) is the whole particle
behaviour, dimension-agnostic (`dimensions: 2 | 3`; vectors carry `z` only in 3D): a pool of
`capacity` pooled `Particle` objects (fields, not typed arrays - the callbacks read and write them
directly), a live list in spawn order, emission (`emit(count, init)`, `rate`, `bursts`), motion,
aging, frame sequences, curves (`particle-curve.ts`), an optional `fixedTimeStep` with
interpolation, and `writeRenderBuffers()` into `ParticleRenderBuffers` (`particle-render.ts`: flat
`Float32Array`s sized for `capacity` - position, width/height, rotation, sRGB tint + opacity, atlas
region, anchor, four free `extra` floats). `ParticleSystem3dEntity` (`3d/entities/particle-system-3d
.entity.ts`) owns one, ticks it, and hands the buffers to `IParticleSystem3dComponent.setParticles`
(`3d/components/rendering/i-particle-system-3d.component.ts`, created by the 3D factory's
`createParticleSystem`; `VisualTypeDocRepo3D.particleSystem`/`particleSystemExtraOpts`, the latter
merged into the render options the way `rendererExtraOpts` is). The 2D side mirrors it one for
one on `Point2`: `ParticleSystem2dEntity` (`2d/entities/particle-system-2d.entity.ts`, emitter
rotation a number, `Pnt2.rot` for the attachment offset) drives `IParticleSystem2dComponent`
(`2d/components/rendering/i-particle-system-2d.component.ts`; `VisualTypeDocRepo2D.particleSystem`/
`particleSystemExtraOpts`, the 2D factory's `createParticleSystem`) with the same simulation and
buffers at `dimensions: 2`. `ParticleSystem2dRenderOptions` omits `textureAlpha`/`alphaTest`,
narrows `blending` to `ParticleBlendMode2d` (`normal`/`additive`/`multiply`, what every 2D renderer
has natively) and adds `zIndex`; a particle's `rotation` is documented per dimension (counter-
clockwise as seen by the viewer in 3D, the 2D world's own sign in 2D - what a 2D display object's
`rotation` means). What to keep when changing it:

- **Every particle duration is in seconds** (`lifetime`, `fixedTimeStep`, `frameDuration`, speeds
  per second), unlike the world's `fixedPhysicsStep`/`tick$` deltas in ms; the entity converts.
- **Step order is part of the contract**: live particles age (dying when `age >= lifetime -
  1e-7` - the epsilon makes `n` steps of `1/30` reach a lifetime of `n/30`), move (semi-implicit
  Euler, drag as `exp(-drag * dt)`), advance frame sequences, run `update`; then `onStep` runs and
  `rate`/`bursts` spawn. A particle spawned in a step is drawn first in its initial state and moves
  from the next step on - apps mirroring a fixed-tick original rely on this. The integration loop
  walks a snapshot of the live list and skips particles whose `serial` is newer than the step's
  start, because an `update` callback may `emit()` (which pushes to, compacts or rotates the live
  list).
- **Interpolation renders one step behind**: drawn values are `lerp(state before the last step,
  state after it, leftover / fixedTimeStep)`; a newly spawned particle has both equal. Curves are
  evaluated at the interpolated age at write time; frames and tint are never interpolated (frames
  change exactly on steps, like the original).
- **Vectors on `Particle` are accessors that copy on assignment** (`p.position = shared` copies),
  so one point object can seed many particles; `Point2`/`Point3` are `Readonly`, so the getters
  return `MutableParticleVector<D>`.
- **The emitter transform is read at `emit()` time**, not only on the entity's tick
  (`syncAttachment` in `emit`), so an app emitting from its own tick, before the particle system
  ticks, spawns at the target's current position.
- **Following is one helper, `Attachment<D, R>`** (`base/entities/attachment.ts`, internal - not
  exported from the package root): target, offset, the placement function per dimension, and
  `away` - the target is an entity outside any world. Its `update()` returns `null` then, without
  reading the target (a removed entity may be disposed, its body freed), and calls the follower's
  `onAwayChanged`, which re-runs `updateVisibility`: `ParticleSystem3dEntity`/`2dEntity` and
  `Sprite3dEntity` hide while their target is away, and the particle systems skip their whole
  update (nothing moves, ages or spawns). Following never ties lifetimes: removing with the target
  is `addChildren`, which the docs and examples show. A new follower entity uses the same helper. The entity ticks at `TickOrder.RENDERING - 10`,
  after every controller and physics sync, right before the renderers.
- **World vs local space**: in world space the component stays at the origin and particles carry
  world positions; in local space the entity copies the emitter transform onto the component
  every tick and `pointToSim`/`directionToSim` are the identity.
- **The anchor is resolved in core, per particle**: `writeRenderBuffers` writes the drawn frame's
  `ParticleFrame.anchor`, else `options.anchor`, else the center, into `buffers.anchor` - in
  fractions of the sprite as its image shows it (`y` down, like atlas regions and `Text2dStyle
  .anchor`), the same numbers in 2D and 3D, so an adapter never re-derives it and both dimensions
  agree on what "the bottom" is (screen-down for a camera-facing 3D sprite, `-Z` for a vertical
  billboard, `+y` in 2D). It lives with `frames` in the simulation options, not in the render
  options, because it varies per particle (with the frame it shows); there is no per-`Particle`
  anchor field - a particle needing its own pivot shows a frame that carries it.
- **Back-to-front sorting is a core helper** (`sortParticlesBackToFront`, by depth along the view
  direction, ties in spawn order) that the adapter calls per camera at render time - the camera is
  only known there.

Tests: `test/base/particles/particle-simulation.spec.ts` (curves, frames, emission order and
overflow, motion, death on the exact step, step order, fixed step with the same result at 30/60/144
FPS, interpolation) and `test/3d/entities/particle-system-3d.entity.spec.ts` /
`test/2d/entities/particle-system-2d.entity.spec.ts` (world ticks, attachment with offset, local
space, a fixed step on the world clock) with a mock component.

## Sprites and sprite batches (3D): the adapter draws, core places

`ISprite3dComponent` (`3d/components/rendering/i-sprite-3d.component.ts`) and
`ISpriteBatch3dComponent` (`i-sprite-batch-3d.component.ts`) are created by the 3D factory's
`createSprite`/`createSpriteBatch` (`VisualTypeDocRepo3D.sprite`/`spriteBatch`) and wrapped by
`Sprite3dEntity`/`SpriteBatch3dEntity` (`Gg3dWorld.addSprite`/`addSpriteBatch`, the `"Sprite"`
level class). What to keep when changing them:

- **The look options mirror the particles'.** `SpriteMaterial3dOptions` (fixed at creation) reuses
  `ParticleBlendMode`, `textureAlpha`, `alphaTest`, depth test/write, fog, `renderOrder` and
  `billboard`, and adds `sizeMode`; a batch's buffers are `ParticleRenderBuffers` plus `depthBias`
  (`createSpriteBatchBuffers`, `writeBatchSprite`), the same anchor and region conventions (image
  coordinates, `y` down). A change to one of these means the same to particles and sprites.
- **Screen-sized means pixels of the renderer's canvas** - its CSS size, the unit of
  `RendererOptions.size` - not device pixels: the same label size at any `setResolution`.
  `SpriteView.viewportSize` is in that unit too, for the area actually being drawn (a part of the
  canvas when an app draws a view there). `pixelSnap` snaps to device (drawing-buffer) pixels, the
  only grid that makes edges crisp at a fractional pixel ratio.
- **A batch's draw hook works in the batch's own space, but `metersPerPixel` answers in meters**:
  sprite sizes and depth biases are meters whatever the batch's scale, while the depths a hook
  measures from `view.cameraPosition` are in the batch's units, so the view converts.
- **`depthBias` never pulls a sprite past the camera's near plane** - beyond its own depth it would
  be clipped and vanish as the camera comes close, the opposite of what the bias is for.
- **The draw hook is per camera, never per tick.** `onBeforeDraw` exists because a glow's size and
  opacity depend on the camera it is seen from, and a mirror or a reflection draws the same sprite
  from another one in the same frame. `SpriteView`/`SpriteDrawView` objects are reused between
  calls (documented as read-during-the-call), so a hook allocates nothing per draw. A sprite's
  hook returns overrides for that draw only; a batch's hook writes its buffers, in the batch's own
  space.
- **`Sprite3dEntity` ticks at `TickOrder.RENDERING - 10`**, like `ParticleSystem3dEntity`, so an
  attached sprite reads its target after every controller and physics sync. A sprite's rotation
  only turns the attachment `offset`, never the quad. Neither entity adopts the component's `name`
  (an adapter may name its native mesh; two sprites would then collide on it).

Tests: `test/3d/entities/sprite-3d.entity.spec.ts` (attachment, frame switch, visibility,
`writeBatchSprite`, the world helpers, the `"Sprite"` level class); `test/contract/visual-3d
.contract.ts` checks every 3D adapter's sprites and batches read back and clone alike.

## Ground-projected sky (3D): a display object, not an environment setting

`IGroundProjectedSky3dComponent` (`3d/components/rendering/i-ground-projected-sky-3d.component.ts`,
the factory's `createGroundProjectedSky`, `VisualTypeDocRepo3D.groundProjectedSky`) is wrapped by
`GroundProjectedSky3dEntity` (`Gg3dWorld.addGroundProjectedSky`, the `"GroundProjectedSky"` level
class). It is an entity rather than a kind of `Environment3dOpts.background` because it has a place
and a size: its position is the ground point under the panorama's camera (a model viewer keeps it
under the model), its `radius` bounds where cameras may go. What to keep when changing it:

- **Defaults and validation live in core** (`resolveGroundProjectedSky3dOptions`, the
  `DEFAULT_GROUND_PROJECTED_SKY_*` constants, `assertGroundProjectedSkySize` and
  `assertGroundProjectedSkyShape` for an adapter's setters), so every adapter fills in and refuses
  the same values. The radius must exceed `GROUND_PROJECTED_SKY_MIN_RADIUS_PER_HEIGHT` (1.5) times
  the height: the ground bends into the sphere from `1.5 * height` below its center, so a smaller
  sphere has no ground and its bottom floats above the ground point. Each setter checks against the
  other value as it stands, so raising both means radius first.
- **`GroundProjectedSky3dEntity` (like `Sprite3dEntity`/`SpriteBatch3dEntity`) starts from its
  component's pose**: the cached `position`/`rotation` that `onFrameSwitch` maps are read from the
  component in the constructor, so a sky moved before it was wrapped keeps its place.
- **At no rotation it lines up with the same panorama as the scene's `background`** (center
  towards `+X`). Seen from its center (`position + height` up), it shows exactly the background's
  image; an adapter has to keep that, since apps use the panorama for both (`environmentMap` for
  lighting, this for what is seen).
- **It is drawn first in its scene and hides nothing** (no depth write), so in the world's scene it
  covers every backdrop drawn before the world. In a world with backdrops it goes into the
  farthest backdrop, in backdrop units; the backdrop camera's mapping is a uniform scale plus a
  shift, so the projection looks the same. The component's and entity's docs say this - keep them
  in step with any change to backdrop drawing.
- **The level class loads its texture with `{ mapping: 'equirectangular' }`**, the key an
  `"Environment"`'s `{ "equirectangular": url }` uses, so a level using one panorama for both loads
  it once. It has no live serializer: a texture can't be traced back to its URL, so it serializes
  through its spawn record.

Tests: `test/3d/entities/ground-projected-sky-3d.entity.spec.ts` (options, frame switch,
visibility, the world helper, a backdrop child, the level class and its shared texture); the visual
contract suite checks every 3D adapter reads the settings back, lays the ground flat at the
position with the sphere above it (Z up) and clones independently.

## Reflection probe (3D): dynamic reflections on chosen targets

`IReflectionProbe3dComponent` (`3d/components/rendering/i-reflection-probe-3d.component.ts`, the
factory's `createReflectionProbe`, `VisualTypeDocRepo3D.reflectionProbe`) is wrapped by
`ReflectionProbe3dEntity` (`Gg3dWorld.addReflectionProbe`). It draws the scene around a point into a
cube every frame for the materials of its targets to reflect - what an `environmentMap` can't do
once the world moves (a car driving through a city). What to keep when changing it:

- **Targets, not the scene**: a probe changes only the materials of the display objects added with
  `addTarget`, never `environmentMap`, and leaves its targets out of its capture (a probe placed
  inside its car would otherwise capture the car from within). Using it as the whole scene's
  environment would relight everything lit by the environment every frame and feed the capture
  into itself. Everything else is captured on every render layer, as a default camera sees it -
  an adapter's cube cameras must not narrow it to `MAIN_RENDER_LAYER`.
- **Defaults and validation live in core** (`REFLECTION_PROBE_DEFAULTS`,
  `resolveReflectionProbe3dOptions` and the `assertReflectionProbe*` helpers for an adapter's
  setters): `resolution` and `facesPerFrame` (1 to 6) are whole numbers, `far` exceeds a positive
  `near`, `intensity` is at least 0. `resolution` is fixed at creation; the rest is live.
- **Visibility is the off switch**: a hidden probe (or one following an entity that left the
  world) captures nothing and its targets keep the last capture; leaving the world (or `dispose`)
  gives the targets' materials back what they had. The entity follows a target with the shared
  `Attachment` helper and ticks at `TickOrder.RENDERING - 10`, like `Sprite3dEntity`; the cube is
  world-aligned, so the probe's rotation only turns its attachment offset.
- **`facesPerFrame` also paces the targets' updates**: the cube is prepared for the materials
  (prefiltered for roughness, the costly part) once per full turn of six faces, so the docs of the
  option and of the interface tell apps to lower it for the frame rate - keep them in step with an
  adapter that prepares the cube differently.
- No level class: targets are display objects, which a level document has no way to name.

Tests: `test/3d/entities/reflection-probe-3d.entity.spec.ts` (placement, attachment, visibility, the
world helper, option validation); the visual contract suite checks every 3D adapter reads the
settings back, refuses invalid ones, adds each target once and clones without targets.

## `GgCarEntity`: whole-car forces, a tunable gearbox, and hooks

`GgCarEntity`'s tick is `updateEngine(delta)` (rpm), `applyResistance(delta)` (air drag and
rolling resistance through `IRigidBodyComponent.applyForce`, off unless `carProperties.aerodynamics`/
`rollingResistance` are set), then on the ground `computeDrive()` → `applyDrive(force, brake)`. All
of these, plus `selectAutoGear()` and `engineBrakingForce(rpm)`, are `protected` hooks a subclass
overrides instead of the getters. Units to keep straight when touching them:

- **A drive force is the whole car's.** `tractionForce` (engine torque × gear ratio × final drive ×
  efficiencies / wheel radius) is what pushes the car; `applyDrive` splits it between the axles by
  `tractionBias` and equally over each axle's wheels (`RaycastVehicle3dEntity.wheelCount`), so the
  wheel count never changes the acceleration. The rev limiter's `engine.overRevBrakeForce` and the
  engine braking (`engine.brakingTorquePer1000Rpm` as a drivetrain-scaled torque, else
  `engine.brakingForcePerRpm` at the wheels) are whole-car forces too. `RaycastVehicle3dEntity
  .applyTraction`/`applyBrake` and `carProperties.brake` remain Newtons per wheel.
- **A gear change takes `transmission.shiftTime` ms of world time** (`isShifting`/
  `shiftRemainingMs`, started by the `gear` setter for any gear but neutral): no drive force, no
  engine braking, throttle cut in `updateEngine`, no automatic reconsideration. `GgCarNetState
  .shiftMs` carries it; `applyNetworkState` writes `_shiftRemainingMs` after the `gear` setter
  (which would otherwise restart the shift), less `ctx.ageMs`.
- The automatic shifts down only while the lower gear's projected rpm is at most that gear's
  `upShifts` entry minus `transmission.downshiftMargin`.
- In neutral the car gets no drive force at all.

`test/3d/entities/gg-car.entity.spec.ts`'s `drivetrain` block pins each of these with a mocked
vehicle (`totalForce()` sums the last engine force set per wheel).

`RaycastVehicle3dEntity`'s wheel entities come from `protected createWheelEntity(options, index)`
(`RVEntityWheelFullOptions` in, `RVEntityWheelEntity` - `{ entity, localRotation }` - or `null`
out), called once per wheel from the constructor; the constructor names each result, pushes it into
`wheels`/`wheelLocalRotation` and adds it as a child, so the naming, renaming and per-tick placement
stay in one place whatever a subclass returns. Being a constructor-time hook, an override runs
before the subclass's field initializers: its doc says so, and nothing the base passes it depends on
subclass state.

## `RaycastVehicle3dEntity`: impact and landing events from adapter-agnostic contracts

`impact$`, `airborne$`/`landed$`/`isAirborne` are computed in the entity from what every 3D
adapter already reports - the vehicle component's `onCollisionStart` and `isWheelTouchesGround`/
`getWheelContact` - so no adapter implements them. What to keep when changing them:

- **Velocities before the step come from the entity's own tick.** The entity ticks at
  `OBJECTS_BINDING`, after `simulate()`; at the end of that tick it samples the chassis' linear and
  angular velocity (`sampleVelocities`), which is what the next step starts from. Collision events
  fire inside `simulate()`, so `reportImpact` reads that sample, never `CollisionEvent
  .relativeVelocity` (every adapter reads it after the solver resolved the contact - a crash at 20
  m/s reads as a few m/s). The other body's velocity is another vehicle's own sample, or the body's
  current velocity (exact for static/kinematic bodies, post-step for a dynamic prop - documented on
  `impact$`). `speed` is the approach along the normal at the contact point (`v + ω × r`), clamped
  at 0. `resetTo` and `onSpawned` resample (`resetMotionTracking`).
- **`mirrored` pairs the two reports of a vehicle-vehicle hit** through `_unmirroredImpacts`: the
  first vehicle to report adds the other, the other's report finds itself there (and removes it).
  Both reports come from one `simulate()`, before any post-physics tick, so the set is cleared every
  tick. It assumes the adapter emits one start per body pair (see `gg-engine-physics-adapter`'s
  collision-event invariants); a per-collider duplicate would report a hit twice.
- **Airborne time is world time** (the tick's `delta` summed while no wheel touches), compared with a
  1e-6 ms tolerance: 15 ticks of `1000 / 60` ms add up to just under 250, which would make the
  default `airborneDelay` take a sixteenth tick at 60 FPS. A vehicle with no wheels is never
  airborne. The landing speed is the sampled velocity against the mean ground normal of the
  touching wheels' `getWheelContact` (`+Z` when none reports one).

`test/3d/entities/gg-3d-raycast-vehicle.entity.spec.ts` covers these with a mocked vehicle
component (emit on its `onCollisionStart` Subject, drive `tick$` by hand); the 3D contract suite's
`raycast vehicle` → `RaycastVehicle3dEntity` block runs a head-on crash, a drop and a resting car on
every backend. A contract test that spawns a car has to mind the drop to the ground: the wheel rays
end `restLength + tyreRadius` below the chassis, and a car spawned higher than about 0.3 m above
where they reach the ground falls longer than `airborneDelay` and is (correctly) airborne once.

## Collision groups can't express "these two specific bodies don't collide"

`ownCollisionGroups`/`interactWithCollisionGroups` filtering is bidirectional AND logic: a pair
collides only if *each* side's own group appears in the *other* side's mask (see the `tickOrder`
section above's sibling note on this in the bidirectional-filtering context). This flat bitmask
model has a real limitation worth knowing before reaching for it to solve "exclude collision
between exactly these two bodies, but leave both still colliding with everything else": if both
bodies must independently keep colliding with some shared third group (almost always true — e.g.
both need to keep colliding with the level's `mainCollisionGroup` static geometry), that shared bit
alone satisfies the AND-check for the *pair* you wanted excluded too, no matter what other bits get
added or removed from either side. Removing a "the other body's own dedicated group" bit from one
side's mask only helps when that bit was the *only* thing making the pair collide in the first
place — it does nothing if a broader shared group (typically `mainCollisionGroup`) is also present
on both sides, which is the normal/default setup for any two bodies that both need to collide with
ordinary level geometry. There is no way to route around this with cleverer bit assignment; it's a
property of AND-based two-sided filtering, not a configuration mistake to fix by rearranging groups.

Found via `Grabbable3dEntity`/`ObjectGrabController`: `holderCollisionGroups` was meant to stop a
carried prop from colliding with its holder by removing the holder's dedicated group from the
prop's `interactWithCollisionGroups`, but both the holder and the prop keep `mainCollisionGroup` in
their own group/mask (needed to keep colliding with the level), so the pair kept colliding
regardless of that setting — confirmed empirically two ways: holding a prop and deliberately
wedging it under the holder's own capsule (looking down to place it at your own feet) launched the
holder into the sky once the object's velocity spring and the character controller's own
overlap-correction fed back into each other through the holder's camera; and separately, sprinting
into a prop resting on the ground directly ahead (an entirely ordinary way to carry something) got
the holder stuck against its own held object, since the holder's own movement genuinely still
collided with it. Group/mask filtering was never going to fix either, no matter how it was
rearranged — the actual fix is `ICharacterController3dComponent.ignoredBodies`, a real per-pair
exclusion checked directly by each adapter's own sweep/overlap-recovery query rather than via
broadphase bits at all (`ObjectGrabController.tryGrab()`/`throwHeld()`/`dropHeld()` add/remove the
held object's body from `holder.characterController.ignoredBodies`) — see
`gg-engine-physics-adapter`'s own section on this member for the two adapter-side implementation
strategies (a native exclusion predicate where the engine's sweep call supports one, e.g. Rapier's
`computeColliderMovement filterPredicate`; otherwise temporarily pulling the ignored body out of the
collision world's broadphase for the duration of each query, e.g. Ammo — checked: this pinned
Ammo.js embind build exposes no native per-pair mechanism like Bullet's own
`btCollisionObject::setIgnoreCollisionCheck` at all, absent from both the generated bindings and the
compiled `.wasm`'s own symbols). `holderCollisionGroups` itself was removed from
`ObjectGrabControllerOptions` once `ignoredBodies` shipped — it never actually worked (per the
argument above) and there was no scenario where keeping a permanently-inert option around was better
than deleting it. `Grabbable3dEntity.grab()` still takes its own `ignoreCollisionGroups` parameter
directly (a generic "exclude these groups while held" knob with no built-in notion of "the holder"),
and `ObjectGrabController.clampAwayFromHolder()` (keeping the hold point geometrically outside a
cylinder around the holder's capsule) still exists alongside `ignoredBodies` too, but purely as a
cosmetic finishing touch (stops a prop from visibly poking into the holder's own model at the instant
it's picked up) — see that class's own doc for the current division of labor between the two.

## `characterControllerSelfHitSkip()` - the shared fix for "my own capsule self-hits a raycast starting on its axis"

Exported from `packages/core/src/3d/entities/controllers/input/character-controller-self-hit-skip.ts`
(and from the package root), `characterControllerSelfHitSkip(origin, direction, capsuleCenter, up,
radius, centersDistance, maxDistance, skin = 0.05)` returns a safe forward-skip distance, from `origin`
along `direction`, for raycasting from a point on or inside a character controller's own capsule (a
first-person camera, or a third-person camera's look target on the character's centerline) without
ever reading an exit point off the raycast result itself. Two unrelated call sites need exactly this:
`ObjectGrabController.tryGrab()`'s pick-up ray and `PlayerCharacterController`'s third-person
`cameraCollision` ray - both hit the same underlying problem and share this one helper instead of each
re-deriving it.

**Why a raycast result can't supply this distance itself**: `RaycastOptions` has no per-call "exclude
this body" hook, and a raycast whose origin already lies inside a shape has no reliable way to report
where it *exits* that shape either - an adapter using a "solid" ray mode reports the containing shape
hit at distance `0`, from the origin again, not its far boundary (Rapier3d's
`castRay(..., solid: true, ...)`), while Ammo's `rayTest` simply can't see the shape containing its own
origin at all and silently omits it. Building a retry on whatever point such a raycast happens to
report is therefore adapter-dependent by construction: on Rapier (whose solid-ray mode *always*
prefers the containing capsule over anything genuinely beyond it) a retry nudged forward from that
reported point lands right back inside the same capsule, self-hitting again every time - `tryGrab()`
went through exactly this as a real regression, working fine on Ammo (whose `rayTest` never needed the
retry to begin with, since it already skips its own containing shape transparently) while silently
breaking pick-up entirely on Rapier.

**The fix computes the skip geometrically instead, by sphere-tracing the capsule's own exact distance
field**: a capsule is exactly "every point within `radius` of its own medial segment" (the line
between its two hemisphere centers, `centersDistance` apart, clamped to that segment when a point's
axial projection falls outside it), so `radius - distanceToSegment(point)` is the *exact* signed
distance from any point to the capsule's surface - not an approximation. Starting at `origin`, each
iteration advances by exactly that remaining distance and re-measures; because the distance field is
exact and 1-Lipschitz, this can never overshoot past the real exit point, and converges to it (20
iterations gets well under float precision for realistic capsule sizes - verified empirically). The
result plus `skin` (0.05 by default, ordinary float/engine surface tolerance) is clamped to at most
90% of `maxDistance` (the full ray length in play at the call site) so a capsule large relative to a
short ray can't consume the entire cast.

This replaced an earlier, simpler attempt that skipped a flat `radius + skin` regardless of direction
or where on the capsule `origin` actually sat - correct only when `origin` is in the capsule's
cylindrical midsection and `direction` is close to horizontal. That assumption broke on a real
gameplay report at `ObjectGrabController`'s own default settings: a first-person camera sits
`eyeHeight` (0.7 by default) above the character's capsule center, taller than the capsule's own
half-height (`centersDistance / 2`, 0.5 at the example's own player settings) - so the camera actually
starts inside the *rounded top cap*, not the cylindrical body - and a real downward-pitched look
toward a low, close prop meant the flat skip landed the retry still measurably inside the capsule,
self-hitting again and leaving the prop permanently ungrabbable at that exact position (found by
reproducing the reporter's own exact in-game position, read from the dev console's entity inspector,
in a jest harness matching the real scene geometry - not guessed). Sphere-tracing has no separate
"which part of the capsule, which look angle" case to get wrong, since the same distance field
describes the cylindrical body and both rounded caps continuously - this is also why the flat-`radius`
version's own prior fix (see below) needed `holderClearance()` in the first place: that version
couldn't safely handle *any* pitch, so it had to fall back to a worst-case bound for the ones it
couldn't.

The `holderClearance()`-sized skip that came before the flat-`radius` attempt (`radius +
centersDistance / 2 + margin`, `ObjectGrabController`'s own worst-case bound for *any* direction) is
still used, unrelated to the skip distance itself, as the *trigger* for whether to retry at all:
`ObjectGrabController.tryGrab()` only calls into `characterControllerSelfHitSkip()` as a retry, not on
every cast - it casts once from the camera's actual, un-skipped position first, and only retries when
that first hit is closer than `holderClearance()` could ever put a genuinely different object (i.e.
plausibly the holder's own capsule) - this is what lets a prop close enough to be found before any
self-hit would even occur get grabbed directly, without ever needing the skip at all.

Every adapter reports a ray reaching a character's capsule with that character as `hitBody`, so a
self-hit can be told apart by identity (`result.hitBody === holder.characterController`), but that
alone doesn't replace the geometric skip: it says the first hit was the holder, not where a retry
can start. A ray from inside the capsule reports it at distance 0 on Rapier, and Ammo's `rayTest`
can't see the shape containing its own origin at all, so no hit tells where the ray leaves the
capsule; `characterControllerSelfHitSkip()` computes that from the capsule's geometry.

Regression coverage: `character-controller-self-hit-skip.spec.ts` covers the helper directly (default
skin, custom skin, the pitched-above-midsection case, the `maxDistance * 0.9` clamp).
`object-grab.controller.spec.ts`'s `grabbing` describe block has the "found immediately, no retry"
case, the "retries by sphere-tracing past the holder's own capsule" case, and the "does not retry past
a hit farther than `holderClearance()`" case (a real obstacle still correctly blocks the grab).
`packages/rapier3d/test/components/rapier-3d-object-grab-integration.spec.ts` exercises the whole
mechanism end-to-end against a real `Rapier3dWorldComponent` and character-controller collider,
including the exact position/rotation the gameplay report above was reproduced from - real,
adapter-specific regressions like this one are worth reproducing at that level, not just against the
core-level mocked-raycast tests, precisely because the bug lived in how a real adapter's raycast
semantics interact with this helper, not in the helper's own math in isolation.

## `PlayerCharacterController`/`PlayerCharacterController2d`: `active` fully detaches input

Setting `active = false` on `PlayerCharacterController` (3D,
`3d/entities/controllers/input/player-character.controller.ts`) or `PlayerCharacterController2d`
(2D, `2d/entities/controllers/input/player-character-2d.controller.ts`) fully detaches the
controller from whatever `character` it's driving: every subscription that writes to `character` -
direction keys (`moveDirection`), the run key (`isRunning`), the crouch key (`isCrouching`), and
(3D only) mouse-look (which feeds the internal `_spherical` state that `updateCamera()` turns into
`character.rotation`/the camera every tick) - is gated on `this.active`, the same way the jump key
and (3D) the view-toggle key already were. Deactivating additionally neutralizes whatever the
controller last wrote, so switching a controller off mid-input doesn't leave the character walking/
running/crouching forever: `moveDirection` resets to zero (`Pnt3.O` in 3D, `0` in 2D), `isRunning`
to `false`, and - only when `character.options.crouchMode === 'hold'` - `isCrouching` to `false` (a
`'toggle'`-mode crouch is a latched state the player explicitly set, not "input held down", so
deactivating leaves it alone). `character.rotation` is never touched by this neutralization -
facing direction isn't part of the "input held down" state being cleared. Reactivating
(`active = true`) runs the same `reset()`-based mouse-look resync it always did (3D only -
`reset()` re-derives `_spherical` from the camera's current rotation); it does not replay whatever
a key was doing at the moment of deactivation - a key still held down when the controller
reactivates only resumes affecting `character` on its next actual transition (release, or a
different key), since `DirectionInput.output$`/`KeyboardInput.bind(...)` only emit on a key
state change, not continuously.

Practical consequence for anything driving these controllers (an app, or `gg-engine-app-development`'s
own guidance): swapping a `PlayerCharacterController`/`PlayerCharacterController2d` to a different
character, or temporarily suspending player input (a cutscene, a menu), only needs
`controller.active = false`/`true` - `character` itself can stay whatever it already is (it's a
plain public, freely-reassignable field either way), and setting it to `null` is never required
just to stop the controller from acting on it.

`GgCarHandlingController`/`CarHandlingController` don't need (and don't have) this
same per-subscription `active` filtering on the writes that matter most (`car.steeringFactor`/
`acceleration`/`brake`, from `GgCarHandlingController`'s subscription to
`carHandlingInput.output$`): that output is only ever pushed from `CarHandlingController`'s
own `tick$`-driven subscription, and `GgWorld`'s tick loop (`forwardTick` in `base/gg-world.ts`)
never delivers a tick to an inactive entity in the first place. `CarHandlingController` is
added as a child of `GgCarHandlingController` via `addChildren` in the constructor, so
deactivating the parent already makes the child inactive too (`IEntity.active` factors in
`parent.active`) - no extra wiring needed. Confirming this holds requires driving a real `GgWorld`
tick loop in a test (`await world.init()`, then
`(world.worldClock as any)._tick$.next([elapsed, delta])`), not calling `controller.tick$.next(...)`
directly - the latter bypasses `forwardTick`'s own `active` check entirely and would pass even if
the gating were broken (see `car-handling.controller.spec.ts`/
`gg-car-handling.controller.spec.ts` for this pattern in practice).

## Inputs take analog and emulated sources; `packages/mobile-controls` relies on it

The input classes in `base/inputs/` are the single entry point for every input device, not only the
keyboard and mouse they are named after. Anything else feeds them:

- `KeyboardInput.emulateKeyDown`/`emulateKeyUp(code)` - a discrete action.
- `DirectionInput.pressDirection`/`releaseDirection(direction, holder)` - a held direction
  (`'up'`/`'down'`/`'left'`/`'right'`), for anything either pushed or not (an on-screen button).
  It counts as one more key: held while any key or holder holds it, part of `output$`, and
  resolved by `oppositeKeys` together with the keys.
- `DirectionInput.setAnalogDirection(source, { x?, y? } | null)` - an analog direction. Each
  `source` (any value, normally the calling object) holds one contribution; `direction$`/`direction`
  is the held directions plus every contribution, each axis clamped to [-1, 1] (`x` right, `y`
  up/forward), so several sources compose (a tilt sensor on `x`, a pedal stick on `y`). Not part of
  `output$`, and summed whatever `oppositeKeys` says.
- `MouseInput.emulateMove(delta)` - a view rotation, through `delta$`.

**Every key and gamepad control a built-in controller binds is rebindable through its `setKeys`/
`setGamepad`**, and a new key option or gamepad control has to be too. The mechanism is written once,
in `base/inputs/rebindable-keys.ts`, and each controller only wires it. `ControllerBindings` and
`sameBinding` there are internal - `base/index.ts` lists that module's exports by name and leaves
them out, and controllers import them by path; an app has the free `follow*` functions and
`IRebindableController` only. Each controller has a `XxxControllerKeys` type
(`Pick` of the key options), a private `bindings = new ControllerBindings(this.options,
DEFAULT_XXX_GAMEPAD_BINDING, this._onRemoved$)` built in the constructor right after `options` is
(it writes to that object, which is why `CarHandlingController`/`GgCarHandlingController` copy the
options they are given), `implements IRebindableController` with `bindingsChanged$` returning
`bindings.changed$`, `setKeys(partial)` calling `bindings.setKeys(keys)` (copies the keys, skipping
`undefined`, and emits `'keys'`; typed `Partial<Omit<O, 'gamepad'>>`, so a gamepad change can never
arrive as a `'keys'` one), and `setGamepad(partial | null)` calling `bindings.setGamepad(binding)`
(`null`, or the partial over the current binding or the default one while off; emits `'gamepad'`
and returns what it wrote). Every binding in `onSpawned` goes through the bindings' own methods,
each over a key picked from `options` and a control picked from `options.gamepad` (nothing while
that is `null`): `this.bindings.followKeymap(this.directionsInput, o => o.keymap)` keeps the
`DirectionInput`'s keys at `options.keymap` (no `setKeys` special case for it - a controller
only writes options, the bindings apply them), `this.bindings.followKey(this.keyboard, o =>
o.jumpKey)` (an observable, piped through `takeUntil(this._onRemoved$)`),
`this.bindings.followGamepadKey(gamepadInput, this.keyboard, o => o.jumpKey, g => g.jump)`,
`this.bindings.followGamepadPressed(gamepadInput, g => g.throw)` for an edge-triggered action
without a key of its own and `this.bindings.followGamepadDirection(gamepadInput,
this.directionsInput, g => g.move)` - the three that bind are unbound by the bindings themselves
when `_onRemoved$` next emits. `GgCarHandlingController` nests a `CarHandlingController` with
bindings of its own: it constructs the child with only the child's options (keymap, steering rate,
`oppositeKeys` and the steer/throttle/brake controls of its own binding - never the gear or handbrake controls)
and forwards `keymap` and the car controls of every `setKeys`/`setGamepad` to the child's methods.
The child is rebound only through the parent (its doc says so); nothing syncs a change made on
the child back up, on purpose - a two-way sync made the order of every forward matter. These wrap the free functions `followKey`,
`followGamepadKey`, `followGamepadPressed` and `followGamepadDirection` (for an app's own actions,
over plain observables) with `option$`/`gamepadOption$`; never `keyboard.bind(this.options.x)`, one
`gamepadInput.bindKeys` map of all keys, a `switchMap` of `option$` straight onto `pressed$`, or a
`gamepad` read once in `onSpawned`. Gamepad bindings are made whenever `world.gamepadInput` exists,
even with `gamepad: null`, since `setGamepad` can turn it on later; something read per tick (the
look stick, `lookSpeed`) reads `this.options.gamepad` on that tick. One binding per key is the
point: each follows its own code
and controls with `distinctUntilChanged` (controls compared by content, `sameBinding`), so changing
one key leaves the others' bindings (and a held gamepad button on them) alone - rebinding a whole
`bindKeys` map would release and re-press every held key, a rising edge that jumps or shifts gear
again. The same edge is why a control already pushed when it is assigned counts from its next push
only: a controls menu captures a button from `controlPushed$` while it is still down, and a
`bindKeys` made then would press the key on the spot (`followGamepadKey` binds, and
`followGamepadPressed` starts reporting, once `GamepadInput.released$` fires - see below). Anything that
switches on `option$` into a `combineLatest` of gamepad state (`FreeCameraController`'s pointer-lock
gate) puts `distinctUntilChanged(sameBinding)` before the `switchMap`, since `option$` emits on
every `setKeys` too.
`CarHandlingController`/`GgCarHandlingController` copy the options object they are given, since
`setKeys`/`setGamepad` write to it. `FreeCameraController` binds its zoom keys through `option$`
returning `null` for a camera without a fov, so the `combineLatest` keeps a fixed shape.

`DirectionInput.keymap` is a live setter: `bindKeys()`/`unbindKeys()` own one `Subscription`
over `combineLatest` of the four directions' `bindMany`, shared by `start`/`stop` and the setter,
so a rebind leaves no binding on the keyboard behind (the spec checks `KeyboardInput`'s private
`bindings` lists are empty after stop). A keymap standing for the same codes as the current one
(`'wasd'` over its codes spelled out, compared through `directionKeyCodes`) rebinds nothing: a
controller's `setKeys` forwards whatever `keymap` it is given, and a controls menu applying a whole
key set mid-game must not drop a held direction key. A direction with no codes binds `of(false)`,
never `bindMany()` with nothing - that returns `NEVER`, and `combineLatest` would then never emit
at all. `output$` (a `DirectionHeldOutput` - pressed directions included, so not keyboard-only;
`DirectionKeyboardOutput` is its deprecated alias) emits only when the resolved output changes:
every state change goes through `applyHeld`, which compares what is held now with the last
emitted value (`reportedOutput`), so a second key or holder of a held direction, the throttle under
a winning brake, a start with nothing held, a rebind keeping the same result and a stop with
nothing resolved emit nothing. `applyHeld` reports `heldOutput` as it stands after `direction$`
was updated, not the value it computed, because a `direction$` subscriber may press or release a
direction re-entrantly, and that nested call has already reported the newer value. Unbinding
drops the keys from the held directions and reports the change; on a stop the analog
contributions and pressed directions are cleared first, so `direction$` and `output$` go straight
to zero instead of reporting those alone on the way. `pressDirection` ignores (with `warnOnce`) a
name outside the four directions - a JS caller or level data isn't type-checked. `DirectionInput.oppositeKeys` (constructor `options` or the live
setter) decides an axis whose two directions are both held, by keys or pressed directions in any
mix: `'cancel'` (default) or the winning direction, for `output$` and `direction$` alike. Held
states are kept raw - the keys' (`heldKeys`, from the bound subscription) and the pressed
directions' holders (`pressedDirections`) - and resolved together (`held()`/`applyHeld`), so the
setter re-resolves them at once without rebinding and a rebind keeps the pressed directions.
Analog contributions (gamepad sticks and triggers, touch sticks, tilt) are summed whatever it says:
a gamepad's triggers held together sum on purpose, and one analog source can't push both ways of an
axis anyway. A new
`KeyboardInput.bind` starts at `false` whatever the key's state, so a key of the new keymap already
held counts from its next press. `KeyboardInput.keyName`'s layout map is module state filled by
`loadKeyboardLayout()` (each call re-reads it; `keyName` triggers the first), never read at import
time - `navigator` doesn't exist in every host. Its name tables are `Map`s, not object literals: a
code comes from saved bindings, and `'constructor'` indexed into an object literal returns a
function, not a label. Specs stub `navigator.keyboard` with
`Object.defineProperty(..., { configurable: true })` and reset it by deleting the stub and calling
`loadKeyboardLayout()` again.

`MouseInput.delta$` reports each movement exactly once, from `pointermove` alone - a mouse fires
`mousemove` for the same motion, and listening to both (as this class once did) doubled every
mouse-look sensitivity against its documented "radians per 1000px". Keep it that way when touching
the event wiring; the spec covers it with a `pointermove` followed by its `mousemove`.

`MouseInput` itself already handles a bare touch screen without any overlay: a touch pointer's
movement is measured from that finger's own previous position (per pointer id - `movementX`/
`movementY` of touch pointer events are not dependable across browsers) and multiplied by
`MouseInputOptions.touchSensitivity` (3 by default, the same factor the mobile-controls look area
applies; a finger covers far less distance than a mouse for the same intended turn), so every
controller reading `delta$` with a "radians per 1000px" sensitivity turns at a comparable speed on a
phone and on a desktop. Only the primary finger reports movement; a second finger is a gesture
(`twoTouchGestureDelta$`), not a turn. A mouse pointer keeps reporting `movementX`/`movementY`.

`twoTouchGestureDelta$` pairs consecutive pointer moves of one finger set only. The positions come
with their pointer ids (the private `_touchPointers$`, emitted with `multiTouchPositions$`),
`pairwise` sits inside the `switchMap` on `DRAG_TOUCH_TWO_FINGERS`, and a pair whose ids differ is
dropped. Both parts matter: the subject is a `BehaviorSubject`, so entering two-finger mode replays
the last list emitted, often the previous gesture's (lifting a finger emits nothing), and a finger
landing or lifting mid-gesture changes the list without a move. Pairing those made
`OrbitCameraController` jump at the start of a pinch. The center is each list's own mean, and
`angleDelta` is the turn of the line from finger 0 to finger 1 (`atan2`, wrapped to (-π, π],
clockwise positive in page coordinates). Specs: `mouse.input.spec.ts` "twoTouchGestureDelta$".

`OrbitCameraController` checks `active` in every input subscription (orbit, wheel, right-drag pan,
middle-drag dolly, two-finger gesture), not only where it places the camera: an inactive controller
that kept zooming and panning changed `spherical` and `target` behind the app's back, and the camera
jumped by all of it when it was active again. Activation calls `reset()`, so the orbit is re-read
from wherever something else moved the camera meanwhile. The setter resets at once, but a parent's
`active` never reaches it, and tracking the flag from the camera's ticks misses a parent the camera
shares (`forwardTick` skips inactive entities, so the camera doesn't tick either). So the
camera-tick subscription compares the world clock's `tickCount` with `syncedTick` (set by `reset()`,
`onSpawned` and every placement) and resets when it skipped a tick. Comparing the camera's pose with
the last one written would also catch it, but would reset on anything moving the camera while the
controller is active (a shake added after its write, a frame switch) and drift the orbit. Spec:
`orbit-camera.controller.spec.ts`, which steps a real world clock.
`ObjectGrabController` ignores the mouse-button edges on a touch device for the same reason - a
single finger reads as `DRAG`, which is how the view is turned there - and exposes `keyboard`,
`options`, `heldObject$`, `throwHeld()`/`dropHeld()` publicly so an on-screen button can do what the
mouse buttons do.

`MouseInput.isTouchDevice()` is what the controllers' `ignoreMouseUnlessPointerLocked`/
`ignoreKeyboardUnlessPointerLocked` gates are bypassed by (a touch screen has no pointer lock). It
is true for a phone/tablet user agent, an iPad reporting a desktop Mac user agent (told apart by
`maxTouchPoints`), and any device whose primary pointer is coarse - so it holds wherever
`packages/mobile-controls`' own `isTouchFirstDevice()` (`pointer: coarse`) shows the overlay. Keep
that implication when changing either: an overlay shown where the bypass is off feeds input the
controllers then drop.

All three are ignored while the input is not running, and a stopped `DirectionInput` drops
its contributions. A controller that moves by direction keys subscribes to `direction$`, never to
`output$`, and treats the vector as analog (normalizing only when it is longer than 1) - that is the
whole of what makes it drivable by an on-screen stick or a gamepad.
`CharacterController3dEntity` likewise scales its speed by a `moveDirection` shorter than 1.

All three are also what `GgWorld.inputEnabled` relies on (see "Screens"): an input that is stopped
ignores emulated keys, analog directions and emulated moves, so nothing has to gate them separately.

### `GamepadInput`: the gamepad feeds the other inputs

`GamepadInput` (`base/inputs/gamepad.input.ts`) is the one gamepad reader. `GgWorld` owns one
(`gamepadInput`), started in the constructor, stopped and started with `inputEnabled` (the
`inputEnabled` setter and `dispose()` handle it next to `keyboardInput`). While running it is
polled on every tick of `GgGlobalClock` - not the world clock, on purpose: a paused world has no
ticks, and a gamepad has to be able to unpause it. All running inputs are polled together from one
static tick subscription (`pollAll`, a static `Set` of the running ones), so `navigator
.getGamepads()` is read once per frame however many inputs run - a `ScreenManager`'s beside a
world's, or several worlds'. `poll()` is public and reads on its own, and that is how specs drive
it: `test/mocks/gamepad.mock.ts` stubs `navigator.getGamepads` (jsdom has none) with
`stubGamepads()`/`fakeGamepad()`, and a test calls `input.poll()` after `pads.set({...})`; a spec
of the shared read drives `(GgGlobalClock.instance as any)._tick$.next([t, dt])` instead.

What it holds to:

- **Which gamepad is read** is one decision for the whole page: `GamepadInput.choice` (static, a
  `GamepadChoice` `{ id, nth }`) resolved on every poll by `select()` (`selectedGamepad()` for a
  menu) - the chosen one if connected, else the gamepad in use, else the first with a button
  pressed, else the first standard-mapping gamepad, else the first connected one - by every input whose own `gamepadIndex` is `null` (an
  index there is a position in `navigator.getGamepads()`, as before). The gamepad in use is a
  static `inUseDevice` (`{ index, id }`), set by `readGamepad` the first time the gamepad read by
  default is used - a button pressed or an axis moved from where it rests, the same test as
  `inUse$`, never "a control past half way": pedals and axis triggers rest at -1 and would lock
  in on their first read - and cleared when a poll finds it gone (`findGamepad`, the polling
  path only - `select()` itself is pure, since `selectedGamepad()`/`chooseNext()` call it from a
  menu, and a label refresh during a momentary disconnection must not forget the device) or a
  `choice` is assigned: without
  it a standard pad whose button is pressed mid-game would displace a non-standard wheel being
  driven with (the first standard pad is preferred over the first listed one, since keyboards and
  pedals list themselves as gamepads), while a device merely listed first and never pushed must
  still give way to a pad plugged back in - a browser lists it because of a press on it. A choice
  by id survives a reconnect and a reload, an index does not; `nth` tells
  several pads of one model apart, and a choice whose `nth` is gone takes the last of that id.
  `Gamepad` objects are snapshots, so a device is told apart by `index` and `id`, never identity.
  When the polled device changes from one gamepad to another while one was connected (a new
  choice), `readGamepad` reports nothing on `controlPushed$` for that poll: what is already held
  on the new one was not pushed now. A gamepad read after a poll with none - the first ever, or
  one plugged back in - is not a switch: a browser lists a gamepad only once a button was pressed
  on it, that press is the one meant, and a "press any button" menu is waiting for exactly it.
  That is why `device` keeps the last gamepad over a disconnection and the test is on the previous
  poll's `_connected$`. Whether a browser needs a new press to list a replugged pad was not checked
  on hardware; if it doesn't, a control held on it reports as pushed once - the smaller harm,
  against swallowing the press a menu waits for. Change this only with a hardware test behind it.
  `test/mocks/gamepad.mock.ts`'s `fakeGamepad` takes `id`/`index` (default `'fake'`/0) for this.
- **A stopped `GamepadInput` reads every control as released** (`stopInternal` clears the button
  and axis values and emits `polled$`), which says nothing about the hand on the gamepad - and a
  controls menu runs with the world's `inputEnabled` off, i.e. with that very input stopped. So
  "a control held when it is assigned counts from its next push" (`followGamepadKey`,
  `followGamepadPressed`) cannot go by `pressed$` reading `false`: it would bind at once and the
  button still held on the menu's close would fire the action on the restart. They wait on
  `GamepadInput.released$(controls)` instead, which only counts a poll of the gamepad itself (the
  private `read$`, emitted by `readGamepad` and not by a stop) and only once the values are those
  of a read (`hasRead`: `false` from a start until the first poll, when the values are still empty,
  and after a stop) - `running` alone would bind at once in the frame a world's input is switched
  on and a captured binding applied, before the first poll, and the button still held from the
  menu would act. A spec therefore polls once with nothing pushed after starting a gamepad input
  before its first press. Anything else that must tell "released" from "not read" goes the same way.
- **Controls are strings by index** (`GamepadControl`: `'b7'`, `'a0-'`, `'a0+'`), never names: the
  standard mapping is only a convention the browser reports (`standardMapping`), and a DirectInput
  pad numbers its buttons differently. `GamepadInput.controlName` turns one into a menu label. A
  direction is a `GamepadDirectionBinding` of `{ negative, positive }` control lists per axis, so
  a stick, the d-pad and both together are the same shape (`GAMEPAD_LEFT_STICK`,
  `GAMEPAD_RIGHT_STICK`, `GAMEPAD_DPAD`, `GAMEPAD_LEFT_STICK_OR_DPAD`); a stick's `y` is inverted
  there, since the Gamepad API reports up as negative and `DirectionInput` wants up positive.
- **It never drives an entity itself.** `bindKeys(keyboard, { code: controls })` presses keys
  through `emulateKeyDown`/`emulateKeyUp`, `bindDirection(directionInput, binding)` calls
  `setAnalogDirection` with itself as the source; both return an unbind function.
  `bindDirection` re-applies on every poll while the stick is off center, so a `DirectionInput`
  restarted meanwhile gets the direction back. `bindKeys` does not: a key the keyboard let go of
  (the world's input switched off and on for a menu) is pressed again only by the control's next
  push, since the button that closed the menu must not act in the game (see "Screens" for this
  and for `edge`). `repeat`
  releases and presses a held key again after `repeatDelay`, then every `repeatInterval` (wall
  time, `performance.now()` - menus run without a world; specs stub it with `jest.spyOn`). Stopping the gamepad input clears every control's value and emits one last poll,
  so every binding releases - without forgetting the gamepad: `connected`, `gamepad`,
  `standardMapping` and `inUse` stay as of the last poll, so a menu shown while the world's input
  is off still names the buttons and `connected$` does not flicker over the stop. The world's
  `inputEnabled` therefore covers a gamepad through the inputs it feeds; a
  controller that reads `value`/`direction` on its own tick (the look stick) gates on
  `directionsInput.running` for the same effect.
- **Every built-in input controller takes a `gamepad` option** (`CarGamepadBinding`,
  `GgCarGamepadBinding`, `CharacterGamepadBinding`, `Character2dGamepadBinding`,
  `FreeCameraGamepadBinding`, `ObjectGrabGamepadBinding`, each with a `DEFAULT_*_GAMEPAD_BINDING`
  that is the default) and binds in `onSpawned` against `world.gamepadInput`, guarded by its
  presence (specs spawn controllers into `{} as any` worlds) and unbound on `_onRemoved$`. `null`
  turns it off, for an app with gamepad code of its own. Buttons go through the controller's own
  key codes on its `keyboard` (so a `TouchButton`, a key and a gamepad button are one path); the
  look stick is applied per tick, scaled by the tick's delta (`lookSpeed` is radians per second),
  onto the controller's look state - `PlayerCharacterController` writes `_spherical` through
  `clampPitch`, `FreeCameraController` feeds the pixel equivalent into its mouse-delta path, after
  the pointer-lock gate, so elasticity applies alike. A new controller with keys and a direction
  binds both the same way.
- `inUse$` turns `true` on any button pushed or any axis that is past the stick dead zone *and
  moved since the poll before* (a pad reporting its triggers as axes rests them at -1, and must
  not read as in use by merely being listed), and `false` on a real `keydown`/`pointerdown` on
  `window` (emulated keys fire no DOM event) or when the gamepad is gone. Stopping the input
  (`inputEnabled` off for a menu) keeps the value, so a menu still shows gamepad hints. It is a
  "which device did the player touch last" signal, not "is the gamepad pushed right now": a stick
  held still through a key tap reads as not in use until it moves again, so a controller that
  wants to know whether the gamepad is pushed reads `direction$`/`pressed$` of its own binding.
  `controlPushed$` emits each control the moment it passes half way (`RAW_PUSH_THRESHOLD`), raw,
  for a controls menu capturing the player's choice - except an axis direction towards where that
  axis rests, which is never a push: a trigger resting at -1 swings straight to -1 on release,
  and a capture of two actions in a row would bind the release to the second. Where each axis
  rests is one model, the static `knownGamepads` list (index, id, rests), shared by
  `controlPushed$`, `inUse` and every value (`controlValue` measures an axis from its rest:
  towards it 0, away from it the travel on that side - the raw value for a rest of 0, half the
  raw distance for a rest at an end - then the stick dead zone; `axisMoved` applies the dead zone
  to that same travel, the module's `axisTravel`, so a push `value` reads as 0 never counts as
  use). An input holds the `KnownGamepad`'s own `rests` array (`axisRests`), never a copy - no
  per-frame allocation, and a `learnAxisRests` shows at once. It is kept up
  to date in `pollGamepads`, the one read behind both `pollAll` and `poll()`: a gamepad missing
  from a poll is forgotten, then every input reads, then each connected gamepad not known yet is
  learned - so a pad listed while another is read is learned when the browser lists it, not
  once it is chosen with the gas held. Learning (the pure `judgeAxisRests`): the standard
  mapping's four stick axes rest at 0 whatever is held; any other axis past half way rests at
  that end, else 0 - the same threshold as a push, so an axis resting at -0.85 (a worn trigger)
  is never pushed towards its rest. Only a poll (and the public `learnAxisRests`) writes the
  list: the public `axisRest(gamepad, index)` is a pure read, judging an unknown gamepad from its
  current reading without remembering it - a menu asking while the world's input is off and a
  stick is held must not bake that reading in. Rests are kept over stops and switches (what is
  held when an input restarts says nothing about the rest) and relearned on a replug or on
  `GamepadInput.learnAxisRests(gamepad)` (in place, for an app's "let go of everything"
  calibration step - the only correction for a wrong rest, which since every value is measured
  from the rest leaves a mis-learned stick dead towards one end); value-only signals can't tell
  a resting trigger from a held one, and time-based ones (which side the axis sat on longer)
  learn a gas trigger held through a race as resting pulled. Known gaps, written in the doc and
  limited to axes outside the standard sticks: one held on the learning poll, and a trigger read
  as 0 until first touched (Linux; its release reads as a push). The same list tells a gamepad seen before
  from a new one: the first read after an input starts reports nothing when the gamepad is not
  `fresh` (learned on an earlier poll) - like `bindKeys`, a control held through a stop and
  restart is not pushed now - while a gamepad new on that poll reports what is held, the press
  the browser listed it for. Specs clear the list in `afterEach`
  (`(GamepadInput as any).knownGamepads.length = 0`).
- **Rumble** (`rumble(effect)`, `stopRumble()`, `canRumble`) plays on the gamepad the input reads
  (`rumbleGamepad`): `_gamepad` of the last poll, or - before the first poll (`hasRead` false),
  or when `GamepadInput.choice` was assigned since it (the static `choiceVersion` counter against
  the instance's `readChoiceVersion`) - a fresh `targetGamepad(connectedGamepads())` pick, so a
  gamepad just chosen rumbles at once while an effect renewed every tick costs no second
  `navigator.getGamepads()` read. The gamepads rumbling are static (`rumbling`, one
  `RumblingDevice` per device - `index`, `id`, the actuator, a held effect and when it was last
  played; `Gamepad` objects are snapshots, the actuator outlives them), because the motors are the
  gamepad's, not an input's: an instance only remembers the device it aimed at (`rumbleTarget`),
  and its `stopRumble` stops that device and the one it reads (`device`) - so a paused world's
  input (`inputEnabled` off, `stopInternal`) silences what another world's input started on the
  same pad. `readGamepad` reading another device (or none) and a `rumble` aimed at another device
  stop only the input's own target. `duration: Infinity` is a held effect: played
  `HELD_RUMBLE_EFFECT_MS` (1000 ms) long and played again from `pollGamepads`
  (`renewHeldRumble`, wall time via `performance.now()` - specs stub it with `jest.spyOn`) once
  `HELD_RUMBLE_RENEW_MS` (500 ms) old, so a game that stops polling ends it within a second;
  a one-shot effect replacing it ends the renewal. A trigger-only effect on a gamepad without
  `trigger-rumble` is ignored outright (returns `true`, plays nothing, stops nothing): the
  "no strength stops" rule counts only the motors that will be driven. A stopped input plays
  nothing (`rumble` returns `false`), but `canRumble` still answers for a controls menu. An
  actuator counts only with `playEffect` and, where the browser lists `effects` (Chromium,
  Safari; not in TS's DOM types, hence the private `RumbleActuator`), `dual-rumble` among them;
  `trigger-rumble` is used only when listed and a trigger magnitude is set, else the grip motors
  play alone. Every `playEffect`/`reset` is in a `try` with its promise's rejection swallowed
  (`ignoreRejection`): per the Gamepad Extensions spec and Chromium a preempted effect's promise
  *resolves* with `"preempted"`, so the rejections are refused parameters or a gamepad gone
  meanwhile - nothing an app can act on, and from an effect renewed every tick they would be an
  unhandled rejection per tick. Without `reset()` a zero-strength effect stops the motors.
  Durations are capped at 5000 ms (Chromium's maximum). Devices are compared with the module's
  `sameDevice(a, b)` (index and id) everywhere - `knownGamepads`, `inUseDevice`, `device`,
  `rumbleTarget`, `rumbling` - never by a hand-written pair of comparisons. Specs give
  `fakeGamepad` a `fakeActuator()` (`test/mocks/gamepad.mock.ts`) recording `played` effects and
  `resets`, and clear `rumbling` in `afterEach` next to `knownGamepads`. Steering-wheel force
  feedback (springs, constant force) has no web API: nothing to add here.
- `navigator.getGamepads()` is called inside a `try`: under a permissions policy that withholds
  the gamepad feature (a game embedded cross-origin) it throws on every call, which from the
  per-frame poll would be one unhandled error per frame. A throw reads as no gamepad.
- `KeyboardInput` skips a key down the focused HTML element uses itself (`focusUsesKey`, while
  `skipKeyDownsOnExternalFocus`), before the `preventDefault` of bound keys, so a focused button's
  Enter/Space click and typing in a text field go on untouched. `externalFocusOwnKeys` (CSS
  selector + codes, first match decides) is checked before `externalFocusBlacklist` (classes that
  use every key): an `<input type="button">` is an `HTMLInputElement` but uses only Enter and
  Space. Buttons were in the blacklist up to 0.0.89, which swallowed Escape for a DOM menu whose
  button had focus. Key ups always pass. A new kind of focusable control goes into one of the two
  lists; GgStatic's `bind_key` reads the same `focusUsesKey`.
- `KeyboardInput` remembers the codes held through `emulateKeyDown` (until `emulateKeyUp` or
  `resetAllKeys`) and ignores a real `keyup` of such a code. Without this, a gamepad button holding
  `Space` plus a tap on the physical `Space` would emit `false` on the keyup and `true` again on
  the next poll's re-press: a phantom rising edge that fires every edge-triggered action (jump,
  grab, gear shift) a second time. Symmetrically, it remembers the codes held on the physical
  keyboard (real `keydown` to real `keyup`) and ignores an `emulateKeyUp` of such a code: a
  sprint held on `ShiftLeft` survives a tap on the gamepad button bound to it. A key goes up when
  the last of its holders lets go. Emulated holders are told apart by the optional `holder` token
  of `emulateKeyDown(code, holder)`/`emulateKeyUp(code, holder)`: `GamepadInput.bindKeys` passes
  a token of its own per binding, a mobile-controls touch button/axis passes itself, so two
  bindings on one key (a touch button and a gamepad button both on `Space`, or two controllers'
  default gamepad buttons on `KeyE`) never release each other's hold - repeated `emulateKeyDown`
  by one holder is one hold, which is what lets `bindKeys` re-press on every poll. Calls without a
  token count as one shared holder. Anything that holds a key through `emulateKeyDown` for longer
  than a call should pass a token.
- The default gamepad bindings of controllers that are meant to run together share no button:
  `ObjectGrabController` pairs with `PlayerCharacterController` (X grabs, RT throws; A/B/Y/L3 are
  the character's) or with `FreeCameraController` (RB/LB fly up/down, L3 boosts). Check a new
  controller's defaults against the ones it will be spawned next to.
- `FreeCameraController`'s `ignoreKeyboardUnlessPointerLocked` gate also opens while
  `gamepadInput.inUse`, or while the gamepad's `move` direction or one of its `up`/`down`/`boost`
  controls is pushed (all part of the controls `combineLatest`): the gamepad's moves and keys
  arrive through the same direction input and keyboard, and the gate is against stray typing over
  the page, not against a gamepad - the look stick already bypasses it. `inUse` alone is not
  enough there: a key tap hands it over to the keyboard while the stick is still held, and the
  camera would stop until the stick moved again.

`packages/mobile-controls` (`@gg-web-engine/mobile-controls`) is the consumer of this: DOM controls
(`TouchButton`, `TouchStick`, `TouchDPad`, `TouchLookArea`, plus `TiltInput`) bound to those entry
points, and the `MobileControls` entity, which tracks the controllers of its world through
`entityAdded$`/`entityRemoved$` and polls their `active` on its own tick to show the layout
registered for each active one. It is a separate package so that an app not importing it ships none
of it; it depends on core only. What it needs from a built-in controller, and what to keep when
changing one:

- `options` and `keyboard` are public on `CarHandlingController`,
  `GgCarHandlingController`, `PlayerCharacterController`, `PlayerCharacterController2d`,
  `FreeCameraController` and `ObjectGrabController` - the layouts read key codes from them
  (`options.jumpKey`, `options.gearUpDownKeys`, `options.grabKey`, ...) and emulate on that same
  `keyboard`. A layout reads the keys when it is built; `MobileControls` rebuilds a shown one when
  the controller's `bindingsChanged$` reports a `'keys'` change (`isRebindableController` from core,
  so an app's controller implementing `IRebindableController` gets the same) - not on a `'gamepad'`
  change, which the layout doesn't read and whose rebuild would release the button a finger holds.
  `ObjectGrabController`'s layout also reads `heldObject$` (to turn its grab button
  into a release button and show a throw button while something is held) and calls `throwHeld()`.
- `directionsInput`/`mouseInput` are public on the same controllers and are what sticks and look
  areas bind to. A new option-driven key on a controller needs a button in its layout
  (`packages/mobile-controls/src/layouts/`) to be reachable on a phone.
- `CarHandlingController` is registered both on its own and as the child of
  `GgCarHandlingController`; `carLayout` returns nothing for the child, so a controller that
  nests another built-in controller needs the same guard. A bare `CarHandlingController` (on its
  own, or the child of an app's entity that drives the handbrake and gearbox itself) has no
  handbrake or gear keys in its options, so its handbrake/gear buttons press the keys of
  `CarLayoutOptions.keys` (static, or a function of the controller re-run on every build) on the
  controller's `keyboard`; a button without a key is left out. Core needs no accessor for this -
  the keys are the app's, not the controller's.
- A layout's direction buttons (car pedals and steering, the 2D character's move buttons) hold a
  named direction (`TouchButton.bindDirection(input, 'up')`, i.e. `DirectionInput.pressDirection`),
  never an analog `{ y: 1 }` and never an emulated direction key: a held direction follows the
  input's `oppositeKeys` with the keys, needs no keyboard (running or not) and no keymap, and
  presses nothing other listeners of that key would see. `TouchButton.bindDirection` with an
  `AnalogDirection` stays for a partial push. Sticks, the d-pad and tilt are analog. A button or
  axis control bound to a direction input pushes again when that input starts while the control is
  still held (`IInput.running$`, skipping its replayed value): stopping the input released the
  hold, and a control living outside the overlay is not reset by it. Unlike `bindKey` - a key held
  through a stop counts from its next press on purpose - a held direction is a continuous state,
  like a gamepad stick's `bindDirection`, which re-applies on every poll.
- Overlay-wide settings live on the overlay element, not in each placement: `inset` is written as
  the unitless `--gg-mc-inset-<edge>` custom properties, and `applyControlPlacement` folds them into
  every numeric edge (`calc(var(--gg-mc-unit) * (N + var(--gg-mc-inset-<edge>, 0)) + env(...))`),
  so layout controls, `extra` and `addControls` controls all move, a stylesheet can set the inset
  too, and a control outside an overlay reads 0. String placements and the look area's `0` edges
  are untouched. A spec asserts on the inline style strings (jsdom keeps the `calc` as written).

Pitfalls met building it:

- **A touch grants user activation on the finger lifting, not on it going down.** The HTML spec's
  activation-triggering events are `keydown`, `mousedown`, `pointerdown` of a *mouse*, `pointerup`
  of any other pointer, and `touchend` - so `requestFullscreen()` (or audio unlock, orientation
  lock) called from `TouchButton.onPress` (inside the touch's `pointerdown`) is refused on a phone
  while working with a mouse. `TouchButton.onTap` runs inside the `pointerup` handler instead
  (`onPointerEnd` gets the event; a `reset` passes `null`, a `pointercancel` is not a tap), and the
  fullscreen button uses it. Listening to `click` is no alternative: the controls `preventDefault`
  `touchstart`, which suppresses the synthesized click on touch.
- `toggleFullscreen` must never throw: iPhone Safari has no element fullscreen at all
  (`fullscreenEnabled`/`webkitFullscreenEnabled` absent or `false`, no `requestFullscreen`), older
  Safari only has the `webkit`-prefixed methods, whose request returns `undefined` rather than a
  promise and reports the result only through `webkitfullscreenchange`, and a request without a
  gesture rejects. jsdom has no Fullscreen API; specs define the members on `document`/the element
  with `Object.defineProperty(..., { configurable: true })` and delete them afterwards.
- The pause button's default toggles `pauseWorld()`/`resumeWorld()` (not for `localPauseAllowed ===
  false`), and the overlay stays shown in a paused world (its input is still on), so the same
  button resumes. An app with a `ScreenManager` pause menu replaces it with `onPress`: the manager
  only resumes on uncover what covering paused, so a world the button paused stays paused.
- A control must call `stopPropagation` on its pointer events, not only capture the pointer: a
  `MouseInput` created without a `canvas` listens on `window`, and would otherwise turn the camera
  with the very finger that is on a stick.
- `movementX`/`movementY` of touch pointer events are not dependable across browsers, so
  `TouchLookArea` computes deltas from client positions per pointer id itself.
- jsdom never computes layout: a spec gives an element a box by replacing its
  `getBoundingClientRect`, and dispatches pointer events as `MouseEvent`s with `pointerId`/
  `pointerType` defined on them (see `packages/mobile-controls/test/helpers.ts`).
- The default stylesheet (`src/styles.ts`) sits over a WebGL canvas, often on a weak mobile GPU
  (a press stutter was reported on a Samsung A16 while a gamepad on the same phone stayed smooth).
  On Android the GPU main thread runs the WebGL commands, the compositor's drawing and GPU raster
  alike, so whatever the overlay costs there is taken from the game. Three rules hold its cost down,
  and `test/styles.spec.ts` checks them on real control elements:
  - **Animate only `transform`/`opacity`, on an element with `will-change` for them.** A transition
    on an element without it makes Chrome create its layer at each press and drop it afterwards, a
    re-raster each time. A transitioned `background` repaints on every frame of the transition. The
    knob is a layer because an inline transform on a non-composited element repaints on every
    pointermove. The floating base moves by `transform` (not `left`/`top`, which is a layout).
  - **Never put an element that is a layer of its own (`will-change`) under one with `opacity` below
    1.** An opacity over two or more layers needs a render surface: an offscreen pass drawn on every
    frame, pressed or not. A pressed-colour `::before` layer inside a translucent button is exactly
    this, as is the knob inside a translucent stick. So `--gg-mc-opacity` is on `.gg-mc-control` but
    `opacity: 1` on `.gg-mc-stick`; the stick dims its knob and the base's `::before` (which draws
    the base's border and background) separately; and nothing sets `opacity` on the overlay.
  - **Colour changes are instant.** A button's or d-pad arm's pressed background is one small
    repaint per press and release. The alternative, a pressed-colour layer, needs the button's
    opacity off the button and onto each of its parts, three layers per button.
  To measure a change here, trace headless Chrome (`--use-angle=swiftshader`, a WebGL canvas under
  the overlay, touches sent with `Input.dispatchTouchEvent`). Compare per phase (idle, taps, stick
  drag) the `DirectRenderer::DrawRenderPass` count per `DirectRenderer::DrawFrame` (render surfaces)
  and the duration of `RasterDecoderImpl::DoEndRasterCHROMIUM` (GPU raster). Frame rate there tells
  nothing: a desktop GPU keeps 60 fps either way, and `--disable-frame-rate-limit` decouples
  `requestAnimationFrame` from drawn frames.
- Device orientation at `beta` = 90 is a gimbal singularity; `TiltInput` works from the gravity
  direction within the screen plane instead of reading `gamma`/`beta` as a roll angle directly. Its
  screen-rotation handling is covered by specs only, not yet by a hardware test.

## Renderer size and resolution are resolved by `IRendererEntity`

`IRendererEntity.onSpawned` (`base/entities/i-renderer.entity.ts`) turns `RendererOptions.size`
into `resizeRenderer` calls and an observable `forceResolution` into `setResolution` calls (values
that are not a positive finite number are dropped, repeats skipped), both ended by `_onRemoved$`,
so an adapter only implements the two methods and an entity removed and added again subscribes
afresh. After each applied size or resolution, and once at the end of `onSpawned`,
`redrawIfPaused()` calls `renderer.render()` when the `redrawWhenPaused` renderer option (true by
default, proxied live by the entity's `redrawWhenPaused` accessor) is on, the entity is `active` and
its world `isPaused`: a renderer draws on ticks only and a canvas resize clears it, so a paused
world would otherwise show a blank or stretched canvas. It draws synchronously, relying on both
adapter methods applying the change at once (pixi queues a pre-init resize and render in order).
The calls made while spawning draw nothing, since `world` is only set by `super.onSpawned`; the
call after it draws the size and resolution applied then. `'fullscreen'` and the function form follow `viewportSize$()`
(`base/components/rendering/viewport.ts`): `measureViewport()` reads `window.visualViewport` times
its `scale` (a pinch zoom must not shrink the canvas) and falls back to `innerWidth`/`innerHeight`
where it is missing - jsdom has none, and a spec stubs one with an `EventTarget` carrying
`width`/`height`/`scale` via `Object.defineProperty(window, 'visualViewport', { configurable: true
})`. Each `orientationchange` measures twice, at once and `VIEWPORT_REMEASURE_DELAY` later, because
an iOS home-screen app reports the pre-rotation size during the event; `distinctUntilChanged` makes
the second measurement free when the first was already right. Observables are detected by shape
(`subscribe` + `pipe`), not `instanceof`, since an app can carry a second copy of rxjs. Specs:
`test/base/entities/i-renderer.entity.spec.ts`, `test/base/components/rendering/viewport.spec.ts`
(fake timers).

## The TypeDocRepo generic pattern — read this before touching interfaces

Core interfaces don't hardcode adapter types. Instead each dimension defines a "type doc
repository" — a plain type mapping role names to the types an adapter must supply — and every
interface is generic over it:

```typescript
// packages/core/src/2d/gg-2d-world.ts
export type VisualTypeDocRepo2D = {
  factory: IDisplayObject2dComponentFactory;
  displayObject: IDisplayObject2dComponent;
  renderer: IRenderer2dComponent;
  rendererExtraOpts: {};
  camera: ICamera2dComponent;
  texture: unknown;
};
export type PhysicsTypeDocRepo2D = {
  factory: IPhysicsBody2dComponentFactory;
  rigidBody: IRigidBody2dComponent;
  trigger: ITrigger2dComponent;
  characterController: ICharacterController2dComponent;
};
export type AudioTypeDocRepo2D = {
  factory: IAudioSource2dComponentFactory;
  source: IAudioSource2dComponent;
  clip: unknown;
};
```

`IVisualSceneComponent<D, R, VTypeDoc>`, `IPhysicsWorldComponent<D, R, PTypeDoc>`,
`IAudioSceneComponent<D, R, ATypeDoc>`, etc. are generic over these repos with a default equal to
the base (unbound) interface. An adapter package instantiates concrete versions (e.g.
`ThreeVisualTypeDocRepo`, `Rapier2dPhysicsTypeDocRepo`, `WebAudioTypeDocRepo3D` in its own
`types.ts`) and implements the interfaces parametrized with them. `Gg2dWorldTypeDocRepo` /
`Gg3dWorldTypeDocRepo` combine a `vTypeDoc` + `pTypeDoc` + `aTypeDoc` triple, with
`...VPatch`/`...PPatch`/`...APatch` utility types letting an app specify only one side and utility
types like `TypedGg2dWorld<VW, PW, AW?>` compose a full app-level world type from an
independently-typed visual world, physics world, and (optionally - it defaults to the base/unbound
audio shape when omitted) audio world. **Don't break this indirection** — e.g. never have a base
interface reference a concrete adapter type directly, and when adding a new capability to a
component interface, add the new type to the relevant `TypeDocRepo` rather than hardcoding it.

**A getter returning `Observable<SomeWrapperType<..., PTypeDoc['rigidBody']>>` at the *base*,
unbound-PTypeDoc interface level fails to compile with a confusing, deeply-nested "types of
`subscribe`'s `next` parameter are incompatible" error** - found adding
`IRigidBodyComponent.onCollisionStart`/`onCollisionEnd` (`CollisionEvent`, mirroring
`ITriggerComponent.onEntityEntered`/`onEntityLeft`'s enter/leave shape but with a payload object
instead of just the body itself). The existing trigger getters get away with returning
`Observable<IBodyComponent<D, R, PTypeDoc>>` at the base interface (the *abstract* interface type
for the truly-guaranteed shape, not `PTypeDoc['rigidBody']`) precisely so nothing self-referential
happens; a 2D/3D-specific subinterface then re-declares the getter narrowed to whichever
`PTypeDoc[...]` members can genuinely overlap a trigger in that dimension - both `ITrigger2dComponent`
and `ITrigger3dComponent` declare `PTypeDoc['rigidBody'] | PTypeDoc['characterController']`, since a
kinematic character controller (2D or 3D) can walk through a trigger's volume too - see
`ITriggerComponent.onEntityEntered`'s own doc comment for
why the base declaration is deliberately `IBodyComponent`, not `IRigidBodyComponent`: only
`.entity`/`.position`/`.rotation`/etc. are guaranteed on whatever a trigger emits, never
`linearVelocity`/`resetMotion()`/collision-event members, which a character controller doesn't have).
Baking `PTypeDoc['rigidBody']` into a wrapper type used *directly in the base
interface's own declaration* breaks this: `PTypeDoc` defaults to `PhysicsTypeDocRepo<D, R>`, whose
own `rigidBody` field is `IRigidBodyComponent<D, R>` again - a self-referential expansion that, once
nested inside a nominal nested type of the wrapper class (like `otherBody: PTypeDoc['rigidBody']`
inside a `CollisionEvent<D, R, PTypeDoc>`), no longer matches structurally between two different
subinterfaces (e.g. `ITrigger2dComponent`'s narrowing of `ITriggerComponent`) even though it looks
like it should - `Observable`/`Subject`'s `subscribe` overloads take the emitted value as a callback
*parameter*, and a getter (unlike a method) gets no bivariant-parameter-checking leniency, so this
surfaces as a hard error instead of silently type-checking loosely. **Fix**: keep the wrapper type's
"other body" field generic over its own free type parameter instead of deriving it from `PTypeDoc`
directly (`CollisionEvent<D, RigidBody = unknown>`, not `CollisionEvent<D, R, PTypeDoc>`). Declare
the base interface's getter as `Observable<CollisionEvent<D, IRigidBodyComponent<D, R, PTypeDoc>>>`
(matching the existing trigger pattern's use of the abstract interface type at the base level), then
re-declare narrowed to `Observable<CollisionEvent<Point(2|3), PTypeDoc['rigidBody']>>` in each 2D/3D
subinterface, same as trigger's own enter/leave getters already do. Any future "richer than just the
body itself" event payload added to a `TypeDocRepo`-generic interface should follow this same split
rather than assuming `PTypeDoc['rigidBody']` is safe to embed at the base-interface declaration.

**Adding a new field to a dimension's `PhysicsTypeDocRepo(2D|3D)` (e.g. `characterController` when
2D gained a character controller, mirroring 3D's) can break *every* adapter package's own
`tsc --noEmit` with an error that looks nothing like the real cause** - confirmed live adding
`ICharacterController2dComponent`: every `packages/rapier2d` file referencing
`Rapier2dPhysicsTypeDocRepo` failed with `Type 'Rapier2dPhysicsTypeDocRepo' does not satisfy the
constraint 'PhysicsTypeDocRepo2D'`, drilling down through `factory.createRigidBody(...).clone()
.addToWorld` into a claim that the concrete `Rapier2dGgWorld` parameter type was "missing
`loader`/`addRenderer`" compared to the generic base `GgWorld<...>` - which reads like a completely
unrelated world-typing bug. The actual cause: `ITrigger2dComponent.onEntityEntered`/`onEntityLeft`
(a *sibling* interface, not the one being changed) was still narrowed to `PTypeDoc['rigidBody']`
alone, and once `PhysicsTypeDocRepo2D` gained a `characterController` field, that stale narrowing
made `Rapier2dPhysicsTypeDocRepo` structurally fail to satisfy `PhysicsTypeDocRepo2D` at all - which
then poisons every other structural check that recurses through `PhysicsTypeDocRepo2D` anywhere in
the same file (which is most of an adapter's own code), surfacing as this unrelated-looking
`addToWorld`/`GgWorld` error rather than pointing at the actual stale interface. Confirmed by
bisection: reverting only the `PhysicsTypeDocRepo2D` field addition reproduced a clean, direct
"Property 'characterController' is missing" error instead - the confusing cascade only appears once
a sibling interface's own narrowing has silently gone stale relative to the widened repo. **Lesson:
after adding a field to any `TypeDocRepo`, grep every interface that narrows a `PTypeDoc[...]`-typed
member (particularly a trigger/event-emitting interface's `Observable<PTypeDoc[...]>` getters, per
the pitfall above) for whether it also needs to include the new field, *before* trusting whatever
adapter-side error message shows up first** - the reported error site is rarely where the real
narrowing needs fixing.

Unlike the visual/physics factory abstracts (`IDisplayObject(2d|3d)ComponentFactory`/
`IPhysicsBody(2d|3d)ComponentFactory`, each declared fresh in `2d/factories.ts`/`3d/factories.ts`
since their shape genuinely differs by dimension - different shape descriptors, different creation
methods), the audio factory contract (`loadClip`/`createSource`) is identical regardless of
dimension, so it's declared once as `IAudioSourceComponentFactory<D, R, ATypeDoc>` in
`base/components/audio/i-audio-source.component-factory.ts`; `2d/factories.ts`/`3d/factories.ts`
each just re-declare an `IAudioSource(2d|3d)ComponentFactory` that narrows `D`/`R` with no new
members, the same way `IAudioScene(2d|3d)Component` narrows `IAudioSceneComponent`. Don't duplicate
`loadClip`/`createSource`'s signatures into a new dimension-specific interface if you ever touch
this - extend the base one instead.

**Adding a capability only some display objects have (not every adapter, not even every object a
given adapter produces) doesn't belong on the `TypeDoc`'s `displayObject` field itself** - that
field's type is a hard contract every value assigned to it must satisfy unconditionally, so baking
an optional capability in there forces every trivial primitive mesh to carry (even if only as
no-ops) methods that only make sense for a narrow subset of objects. `IAnimatedDisplayObject3dComponent`
(`3d/components/rendering/i-animated-display-object-3d.component.ts`) - the skeletal-animation
contract a loaded, bone-animated model satisfies but an auto-generated capsule/box never does - is
the established pattern for this instead: declare a separate interface `extends
IDisplayObject3dComponent<VTypeDoc>` with the extra members, keep the `TypeDoc`'s own
`displayObject` field typed as the plain base interface (an adapter's concrete class is free to
implement the richer interface without that needing to appear in the `TypeDoc` at all - see
`ThreeAnimatedDisplayObjectComponent` in `packages/three`, a `ThreeDisplayObjectComponent` subclass
nowhere named in `ThreeVisualTypeDocRepo`), and export a `isXxx(x): x is Xxx` type guard
(`isAnimatedDisplayObject3d`) that checks for the distinguishing method(s) at the call site instead
of an `instanceof` against any concrete adapter class - the latter would defeat the whole point of
the library-agnostic interfaces this pattern lives alongside. A driving controller
(`CharacterAnimationController`, `3d/entities/controllers/character-animation.controller.ts`)
narrows with the guard before touching the extra members, and is a correct no-op against any
display object that doesn't implement them (e.g. a `CharacterController3dEntity` using its default
auto-generated capsule mesh instead of a loaded animated model). The 2D side follows the identical
pattern one level down: `IAnimatedDisplayObject2dComponent`/`isAnimatedDisplayObject2d`
(`2d/components/rendering/i-animated-display-object-2d.component.ts`) for a frame-based atlas clip
(e.g. a pixel-art character's idle/walk/run/jump sprite sheet) instead of a skeletal rig, driven by
`CharacterAnimation2dController` (`2d/entities/controllers/character-animation-2d.controller.ts`) -
its own `PlayAnimation2dOptions` is a deliberately separate type from 3D's `PlayAnimationOptions`
(same shape today, kept distinct so the 2D module never has to import from the 3D one for a type
that only looks the same by coincidence). `IMaterialReadable3dComponent`/`IMaterialReadable2dComponent`
(`{3d,2d}/components/rendering/i-material-readable-{3d,2d}.component.ts`, with
`isMaterialReadable3d`/`isMaterialReadable2d` guards) are a third instance of the same pattern: a
display object built via `IDisplayObjectComponentFactory.createPrimitive`/its shortcuts remembers the
`DisplayObject(3d|2d)Opts` it was actually constructed with (as a plain `materialOptions` field), so
`LevelLoader`'s `"Primitive"` live serializer (and `GgCarEntity.serializeSettings`, for its chassis/
wheel meshes) can recover a `material` for the `EntityJson` it emits; a loaded `.glb`'s mesh has no
such field and never satisfies the guard.

## Entity-owned serialization: `ISerializableEntity`

`ISerializableEntity` (`base/interfaces/i-serializable-entity.ts`) is the opt-in interface an entity
class implements to own its own `EntityJson` serialization - `serializeSettings(): { shape?: string;
config?: Record<string, any> }`, called fresh (never cached) every time `LevelLoader.serializeEntity`
runs on a matching entity. `GgCarEntity` is the reference implementation (`3d/entities/gg-car/gg-car.entity.ts`):
its `serializeSettings` returns its construction-time tuning straight off `carProperties`, chassis
`dimensions`/`material`/`body` recovered from the live chassis body/mesh (the same
`debugBodySettings.shape`/`bodyOptions`/`IMaterialReadable3dComponent` mechanisms the `"Primitive"`
live serializer uses, applied to one specific entity class instead of registered externally against
the loader), and a `state` block capturing the car's *current* `gear`/`acceleration`/`brake`/
`handBrake`/`steeringFactor` - none of which a frozen spawn-time `config` could ever reflect. See the
`gg-engine-level-json` skill's "Serializing an entity or a level back to JSON" and "Making an
app-defined entity class serializable" sections for the full three-tier `serializeEntity` mechanism
this plugs into (live serializers, then `ISerializableEntity`, then the spawn-record echo) and how an
app-defined entity class adopts this on its own class - this is a `packages/core`-internal note on
where the interface itself lives and its reference implementation, not the consumer-facing guide.

`LevelLoader.registerClass` takes an optional third argument - the concrete entity constructor a
generator produces, when it always produces the same one - purely to let `serializeEntity` resolve a
self-serializing entity's `class` alias when that entity has no spawn record (i.e. wasn't built via
`createEntity`/`loadLevel` at all). `Gg3dLevelLoader` passes `GgCarEntity` for the `"GgCar"` alias;
it does *not* pass `Entity3d` for `"Primitive"` (one class produces many different shapes, so no
single alias is correct) or `GroupEntity` for `"Glb"` (several different classes all produce a plain
`GroupEntity`, so the mapping would be ambiguous) - skip this argument for any class in the same
situation, or for one that doesn't implement `ISerializableEntity` at all; a spawn record already
resolves `class` for any instance actually built through the loader either way.

## Interfaces that are the actual public contract

Changing any of these is a breaking change for every adapter package — grep
`implements I<Name>` across `packages/*/src` before editing, and plan to update every hit:

- `IComponent`, `IWorldComponent` (base)
- `IPhysicsWorldComponent` / `IVisualSceneComponent` / `IAudioSceneComponent` (+ 2D/3D specializations)
- `IRigidBodyComponent`, `ITriggerComponent`, `IBodyComponent` (+ 2D/3D)
- `IDisplayObjectComponent`, `IRendererComponent`, `ICameraComponent` (+ 2D/3D)
- `IAudioSourceComponent`, `IAudioSourceComponentFactory` (+ 2D/3D specializations - see `gg-engine-audio-adapter`)
- `IRaycastVehicleComponent`, `ICharacterController3dComponent` (3D only)
- `IEntity`, `IRenderableEntity`, `IRendererEntity`
- The loading hooks core's loader calls when present: `textureFromData`/`cubeTextureFromData`/
  `prepare` on the 3D visual loader, `textureFromData`/`disposeTexture`/`prepare` on the 2D factory,
  `decodeClip` on the audio factory, `setPaused` on the audio scene. All optional, so adding one
  never breaks an adapter - and core must keep working (minus byte progress) without each of them.
- The factory abstracts in `2d/factories.ts` / `3d/factories.ts` (3D includes `createLight`; 2D
  includes `createParallaxLayer`, `loadTexture` and `createCamera`)
- `IParticleSystem3dComponent`/`IParticleSystem2dComponent` and each factory's
  `createParticleSystem` (`VisualTypeDocRepo3D`/`VisualTypeDocRepo2D` have `particleSystem`/
  `particleSystemExtraOpts` members for them), and `ParticleRenderBuffers`, the layout an adapter
  reads
- `ILight3dComponent` and the 3D scene's `environment`/`setEnvironment`/`createBackdropScene`
  (see "Scene ownership and backdrops"), plus the 3D loader's
  `loadTexture`/`loadCubeTexture`/`disposeTexture` (`VisualTypeDocRepo3D` has a `light` member for the former).
  `models/procedural-sky.ts` holds the shader-drawn sky's settings (`ProceduralSky3dOpts`, an
  alternative `background`/`environmentMap` value), their defaults, `proceduralSkyBodies` (the
  sun/moon/star positions and sunlight every adapter and app derive from the same settings) and
  `proceduralSkyColor` (the air's color in a direction, as drawn: for fog that matches the horizon).
  Both are CPU ports of the three adapter's sky shader (`ATMOSPHERE_GLSL`, the fragment shader's
  twilight, airglow, ground and `1 - exp(-color * exposure)`, then linear to sRGB with no tone
  mapping): a change to that shader's air changes these two the same way, or fog stops matching
- `IDisplayObject2dComponent.zIndex`, `IParallaxLayer2dComponent` and the 2D scene's
  `environment`/`setEnvironment` (`VisualTypeDocRepo2D` has a `parallaxLayer` member for the
  layer). `resolveParallaxLayer2dOpts` fills in `ParallaxLayer2dOpts` defaults, so every adapter
  agrees on them.

## `IRigidBodyComponent.bodyOptions` - reading a live body's construction settings back out

`IRigidBodyComponent<D, R, PTypeDoc>` (`base/components/physics/i-rigid-body.component.ts`)
declares `get bodyOptions(): Readonly<BodyOptions>` - `bodyType`/`mass`/`restitution`/`friction`/`ccd`
exactly as the body was constructed, plus the already-live `ownCollisionGroups`/
`interactWithCollisionGroups` folded in, so the getter alone is a complete, reusable `BodyOptions`.
This is the read-back counterpart of the `body` field `IPhysicsBody(2d|3d)ComponentFactory
.createRigidBody` takes - `factory.createRigidBody({shape, body: existingBody.bodyOptions},
existingBody.position, existingBody.rotation)` reproduces an equivalent body. It exists specifically
to let `LevelLoader.serializeEntity`'s live serializers (see `gg-engine-level-json`'s own section on
this) reconstruct a `"Primitive"`/`"Trigger"` `EntityJson` from an entity's *current* physics state,
regardless of how - or by what code - that entity was actually built, rather than only from an
app-level record of what was originally requested.

`bodyType`/`mass`/`restitution`/`friction`/`ccd` are safe to treat as unconditionally accurate for a
body's entire lifetime, not just read once at construction: this engine's public API has no setter
for any of the five, on this interface or on any adapter's own concrete component, so none of them
can drift after creation. Each adapter's implementation reflects that:

- **Ammo** (`packages/ammo`): `mass`/`friction`/`restitution` are read live off the native
  `btRigidBody` (`getMass()`/`getFriction()`/`getRestitution()` - Bullet always has these, and
  `AmmoRigidBodyComponent.clone()` already called them before this getter existed, for its own
  `BodyOptions` reconstruction). `bodyType`/`ccd` have no Bullet-native getter at all (Bullet's own
  CCD setup is a derived swept-sphere radius from the body's AABB, not a boolean anywhere to read
  back) - both are instead plain constructor params stored on the component (`bodyType` already was;
  `ccd` was added alongside it), unconditionally accurate for the same no-setter reason above.
- **Rapier2d/Rapier3d**: reads straight off the stored `_bodyDescr`/`_colliderOptions` (already kept
  around for `factoryProps`/`clone()`), not the native body/collider - `_bodyDescr.status` maps back
  to `BodyType` via a small local `rapierBodyTypeToBodyType` inverse of the factory's own
  `BodyType -> RigidBodyType` mapping (`Fixed` -> `'static'`, `KinematicPositionBased` ->
  `'kinematic_pos'`, `KinematicVelocityBased` -> `'kinematic_vel'`, else `'dynamic'`). `mass` is the
  one field that differs between the two packages: Rapier2d's factory sets `mass` directly on
  `RigidBodyDesc`, so `_bodyDescr.mass` is correct there; Rapier3d's factory instead sets mass on
  each collider (`ColliderDesc.setMass`, for a real, shape-derived rotational inertia - see
  `gg-engine-physics-adapter-rapier`'s own section on this), so `Rapier3dRigidBodyComponent.bodyOptions`
  sums `_colliderDescr[].mass` across every collider instead of reading the (always-`0`, unused)
  `_bodyDescr.mass` field.
- **Matter** (`packages/matter`): `mass`/`friction`/`restitution` are read live off the native
  `Body`'s own plain fields (`Body.create`'s own resolved values, not just whatever was requested -
  more accurate than echoing the request, since matter-js applies its own defaults for anything left
  unset). `bodyType`/`ccd` are the *originally-requested* values, stored as plain constructor params
  - matter-js has no kinematic body concept (a `kinematic_pos`/`kinematic_vel` request silently
  degrades to a plain `isStatic` body) and no CCD at all, so neither is recoverable from - or even
  meaningfully "live" on - the native body; echoing the request instead of the degraded reality is
  what keeps a level reloaded under a different, kinematic/CCD-capable adapter faithful to what was
  actually asked for, consistent with `debugBodySettings`'s own doc comment on this same tension
  (that one deliberately reports the degraded reality instead, since it's a *debug view*, not a
  reconstruction source - the two accessors intentionally disagree here, for different audiences).

**A TypeScript narrowing pitfall found writing the `"Primitive"`/`"Trigger"` live serializers that
consume this getter:** guarding a function with `if (entity.constructor !== SomeConcreteClass) return
undefined;` and then, later in the same function, reading a plain inherited property directly off the
original (unnarrowed) parameter - e.g. `entity.name` - fails with `Property 'name' does not exist on
type 'never'`, even though the exact same property read via a separately-`as`-cast local variable
(`const narrowed = entity as SomeConcreteClass; narrowed.name`) compiles fine. TypeScript does narrow
control flow on a `.constructor === X` comparison (not just `instanceof`), and in this case narrowed
the parameter's type down to an empty intersection - `never` - for the remainder of the function,
specifically because the parameter's declared type (`IEntity<D, R, TypeDoc>` with a generic `TypeDoc`
bound) and the compared-against class's own type (`Entity3d<TypeDoc>`) didn't structurally unify the
way `instanceof` narrowing against a straightforward class would. **Fix**: don't reference the
original parameter for anything past the guard - do all further work through the explicitly-cast
local variable instead (which is needed anyway to access the subclass's own members). Cheap
insurance against a repeat: prefer casting once into a `const narrowed = entity as X;` right after the
guard and using only `narrowed` afterward, even if the original parameter would seem to work directly
for a particular later access.

## Math & helpers

`Point2`/`Point3`/`Point4` are plain `{x,y,...}` data objects (not classes) so any adapter's
native vector can satisfy them structurally. `Pnt2`/`Pnt3`/`Qtrn` (in `base/math/`) are static
helper namespaces (add, lerp, `O` origin constant, `lookAt`, etc.) operating on those plain shapes
— prefer extending these over introducing class-based vector types, to keep the structural-typing
story intact for adapters. Both `Pnt2` and `Pnt3` expose named axis constants — `Pnt2.X`/`Pnt2.Y`/
`Pnt2.nX`/`Pnt2.nY` for 2D, `Pnt3.X`/`Pnt3.Y`/`Pnt3.Z`/`Pnt3.nX`/`Pnt3.nY`/`Pnt3.nZ` for 3D (plus
each namespace's own `O` origin) — use those instead of spelling out a unit-vector literal when the
value represents a world axis or up-vector, not an arbitrary position.

Line segments are plain `{ start, end }` data too (`Line2`/`Line3`, `GgLine<T>` in
`base/models/geometry-nodes.ts`, next to `GgBox`), with `Ln2`/`Ln3` (`base/math/line2.ts`,
`line3.ts`) as their helpers: `dir`, `len`/`lenSq`, `lerp(line, t)`, and the closest-point queries
`closestParam`/`closestPoint`/`dist(line, p, clampToSegment = true)`. A position on a line is the
parameter `t` (`0` at `start`, `1` at `end`); `clampToSegment: false` answers for the infinite line
through the two ends, and a zero-length line answers `t = 0` (its `start`), never `NaN`. Projecting a
point onto a polyline (a route, a rail, a path made of segments) goes through these rather than
another local copy of the projection.

`Qtrn.mult(a, b)` is the Hamilton product: rotating by it applies `b` first, then `a`
(`Pnt3.rot(v, Qtrn.mult(a, b))` equals `Pnt3.rot(Pnt3.rot(v, b), a)`), and `combineRotations(q1, q2,
...)` multiplies left to right, so its last argument is applied first. Placing a pose given in a
parent's frame into the world is therefore `Qtrn.mult(parentRotation, localRotation)`, with the
position going through `Pnt3.add(Pnt3.rot(localPosition, parentRotation), parentPosition)` -
`Gg3dLoader.loadGgGlb` does exactly this for every loaded object and prop dummy. The reverse order
gives the same result only while the two rotations commute (both about one axis, or one of them
identity), so a spec checking an ordering needs a tilted rotation under a rotation about another
axis; compare by rotating the axes with `Pnt3.rot` one step at a time (see
`test/3d/loader.spec.ts`'s "loadGgGlb placement") rather than with `Qtrn.mult` itself.

`Pnt3.angle`/`Pnt2.angle` return `0` when either vector has zero length, and `Pnt3.norm`/`Pnt2.norm`
return a new zero vector (a caller for which a zero-length vector means "no direction at all"
checks the length itself - see `CharacterController3dEntity.isWalkableGround`). Both `norm`s divide
through `unitComponent` (`base/math/vector-norm.ts`, internal - not in `base/index.ts`), which holds
the zero-length rule for both dimensions. To orient something along a direction, use
`Qtrn.fromTo(from, to)` (shortest arc, no twist around `to`) rather than `Qtrn.lookAt`, whose twist
comes from an `up` vector and flips when the direction passes near it.

**Every 3D world is Z-up, always** — see `CLAUDE.md`'s "Non-obvious repo facts" section for the
full statement; `Pnt3.Z` is "up" everywhere in this engine's 3D code (core, every adapter, every
example), with no per-world way to change it. Any new 3D interface/entity/math helper you add
should assume this rather than taking an axis convention as a parameter.

## World frame: `Gg3dWorld.frame` and `Frame3d` (3D only)

A large open world can be split into sections, each simulated in its own `Gg3dWorld` near the
origin, where float precision is best. `Gg3dWorld.frame` (a `Frame3d`, `src/3d/models/frame-3d.ts`)
says where that world's local origin sits globally: `global = rotZ(yaw) * local + position`.
Everything inside the world - physics, rendering, every entity's `position`/`rotation` - is local;
the frame only maps it. Defaults to `Frame3d.IDENTITY`, so a world that never sets it has
local = global and nothing about it changes.

- **Yaw only, by design.** Pitch/roll would tilt the local `+Z` away from the global one, i.e. tilt
  gravity; a frame never does that.
- `Frame3d` is an immutable, frozen value (`yaw` wrapped to (-PI, PI], `toJSON()` gives
  `{ position, yaw }`). Conversions: `toGlobalPoint`/`toLocalPoint`, `toGlobalDirection`/
  `toLocalDirection` (rotation only: velocities, angular velocity vectors, offsets, normals) and
  `toGlobalRotation`/`toLocalRotation` (quaternions: `yawQuat * q` and its inverse). The world has
  the same six methods, delegating to its current frame.
- Frames compose like functions: `a.compose(b)` = `a ∘ b` (apply `b` first). The transform moving
  content from one frame's local space into another's, keeping its global pose, is
  `newFrame.inverse().compose(oldFrame)`. `equals(other, posEps, yawEps)` compares yaw on the circle.
- Setting `world.frame` (accepts any `Frame3dLike`) only changes the mapping - no entity moves - and
  emits on `frame$` only when the value actually differs. It is meant for world creation (or the
  `frame` constructor option).
- 2D worlds have no frame.
- `Frame3d` implements `NetworkFrame<Point3, Point4>`; the network helpers and the 3D built-in
  entities convert their state through it (see "Networking contracts" above).
- Anything that must compare across sections (a network layer's wire format, saved global
  positions) goes through these helpers; never apply a frame to state the physics adapter reads.

## Build & test

```bash
cd packages/core
npm install
npm run build   # runs `update-version` (regenerates src/version.ts from package.json) then tsc
npm test        # jest + ts-jest + jsdom
```

Never hand-edit `src/version.ts` — it's generated. Tests live under `test/`, mirroring `src/`
paths, with shared fakes in `test/mocks/` (`body.mock.ts`, `object.mock.ts`, `world.mock.ts`,
`raycast-vehicle.mock.ts`). Custom jest matchers shared by every spec (`toBeAround`) are registered
and declared (`declare global { namespace jest ... }`) in `test/jest.matchers.ts`, a
`setupFilesAfterEnv` entry. ts-jest type-checks each spec, and does so against
`tsconfig.spec.json` (the jest `transform` option), whose `include` covers `test/`: that is what puts
the matcher declaration into every spec's program. Under the library's own `tsconfig.json`, which
excludes `test/`, the declaration was seen only when ts-jest happened to compile the setup file in
the same run, so any spec changed since the last run failed with `Property 'toBeAround' does not
exist` once the setup file came from jest's cache (and passed with `--no-cache`). New core logic should get a `.spec.ts` there, not in an adapter
package, unless it's genuinely adapter-specific behavior.

`test/contract/` holds the shared adapter contract suites (`describePhysics3dContract`,
`describePhysics2dContract`, `describeVisual3dContract`, `describeVisual2dContract`). Core doesn't
run them itself; every adapter's `test/contract/*.spec.ts` calls the one for its kind. When an
interface change adds or alters behavior every backend must share (a new shape, a new body method,
a unit convention), extend the matching suite in the same change, so each adapter is checked
against it. `test/` is not published, so the suites can import anything from `src/`.

**A `get someProp()` accessor defined inside an object literal that also uses `...spread` to pull
in another object's properties silently stops being live** - this is real spec `Object.assign`/
object-spread behavior (invokes `[[Get]]` on the source and copies the *current return value* as a
plain data property), not a TS-downlevel artifact, and it bites a hand-rolled mock exactly the way
it would bite any other spread-merged object. Concretely: `{ ...base, get current() { return
x; }, set(v) { x = v; } }` looks like it defines a live getter on the result, but `current` reads
back the *value `x` happened to be at construction time* forever after, never updating even though
`set()` keeps reassigning `x` - confirmed with a minimal repro with no mocks involved at all.
`test/mocks/object.mock.ts`'s `mockAnimatedObject()` hit this building a mock
`IAnimatedDisplayObject3dComponent`: a `get currentAnimationName()` closure-backed getter, spread
together with a `mock3DObject()` base, always read back `null` even right after calling the mock's
own `playAnimation()`. Fix: skip the getter entirely and mutate a plain property directly off the
returned object reference from within its own methods (`result.currentAnimationName = name;` inside
`playAnimation`, closing over `result` itself) - see that file for the working pattern. Applies to
any new mock built by spreading a base helper's return value together with additional accessor
properties, not just this one.

### TypeScript 6 / Jest 30 pitfalls (hit upgrading off TS 5.5 / Jest 29)

- **`typescript` is pinned below major 7.** TS 7 is the native (Go-ported) compiler; `ts-jest`
  declares `peerDependencies.typescript: ">=4.3 <7"` and does not support it yet. Every package's
  jest-based tests would fail to even transform if bumped to 7 — stay on the latest TS 6.x release
  until `ts-jest` adds TS 7 support. The other blockers: `ts-json-schema-generator` (the level
  schema) declares `typescript` `>=5.9 <7`, the Angular example's `@angular/build` `>=6.0 <6.1`, and
  TS 7's package has no classic compiler API, which the webpack examples' `ts-loader` calls. Keep
  every `package.json` under `packages/`, `examples/`, `templates/` and `e2e/` on the same `~6.0.x`.
- **`tsconfig.base.json` needs `"ignoreDeprecations": "6.0"`.** TS 6 turns `moduleResolution: "node"`
  (classic/node10), bare `baseUrl` (without `paths`), and `esModuleInterop: false` into hard errors
  by default — this repo still relies on all three. `ignoreDeprecations` silences them for now; TS 7
  drops the option entirely and removes these features outright, so migrating off them (to
  `moduleResolution: "bundler"`, dropping `baseUrl`, enabling `esModuleInterop`) is required before
  the engine can move past TS 6 — that migration touches emitted-module resolution semantics for
  every published adapter and hasn't been done yet.
- **`tsconfig.base.json` needs an explicit `"lib"` array (`["ES2020", "DOM"]` currently).** With no
  `lib` set, TS infers a lib list purely from `target` (`es2016` → `ES2016,DOM`), and TS 6 got
  stricter about enforcing that inferred list than TS 5 was — `Object.entries`/`Object.values`
  (ES2017) and `Array.prototype.flatMap` (ES2019), used in `src/`, stopped type-checking. Setting
  `lib` explicitly only affects which global declarations type-check; it doesn't change emitted
  syntax (`target` still controls that).
- **A package's `tsconfig.json` needs an explicit `"types"` array if its tests use ambient globals.**
  With no `"types"` compilerOption, TS is supposed to auto-include every `@types/*` package found by
  walking up `typeRoots` from the tsconfig's directory — under TS 5 this silently picked up the
  workspace root's hoisted `node_modules/@types/jest` (and `@types/node`, for test code using
  Node's `global`) with no declaration anywhere in this package. Under TS 6 that walk no longer
  reaches far enough in this nested-workspace layout (`packages/core` has no local
  `node_modules`), so `describe`/`it`/`expect`/`global` all stopped resolving in `test/**/*.spec.ts`
  with `error TS2593: Cannot find name 'describe'` (etc.), even though `npm run build` (which
  excludes `test/`) kept compiling clean. Fix: add `"types": ["jest", "node"]` to the *package's own*
  `tsconfig.json` (not the shared base — packages without jest tests, `pixi`/`three`, don't need
  it), and add `@types/node` as an explicit `devDependency` instead of relying on it being hoisted
  in by some other package. Every adapter with a jest suite (`ammo`, `matter`, `rapier2d`,
  `rapier3d`, plus `core`) needs this same pair of changes.
- **Jest 30 dropped the `toThrowError` matcher alias** (`@types/jest` 30 no longer types it) — it's
  `toThrow` now, same signature. A grep for `toThrowError` across `test/` after bumping `jest`/
  `@types/jest` past 29 catches every call site at once.

## Level JSON schemas (`packages/core/schema`)

`schema/level-3d.schema.json` and `schema/level-2d.schema.json` ship in the core tarball (`files`
in `package.json`) and are generated, never edited: `etc/generate_level_schema.mjs` (repo root)
runs `ts-json-schema-generator` (a pinned devDependency of `packages/core`) over
`packages/core/etc/level-schema/level-{3d,2d}.ts`, which compose the level loader's exported
settings types (`Primitive3DSettings`, `Trigger3DSettings`, ..., `LevelJson`, `EntityJson`) into
one `Level3DJson`/`Level2DJson` whose entities are a union discriminated on `class` (and `shape`).
The script then rewrites the draft-07 output as draft 2020-12 (`$defs`, `prefixItems`), turns each
union tagged by `class`/`shape`/`type` into `if`/`then` branches so a validator reports only the
selected branch's errors, adds `default` where a field's JSDoc states a literal default ("Default
`0.5`.", "Defaults to `true`", "(default `5`)", kept only if it validates against that field),
adds the fallback for app-registered classes (`LevelEntityJson`: a built-in `class` goes to its
branch, any other to plain `EntityJson`) and a top-level `$schema` key.

```bash
npm run level-schema        # regenerate both files in place; commit them with the change (to a type the level settings reach, its doc comments included)
npm run check:level-schema  # regenerate to a temp dir, fail if the committed files differ (PR CI, release preflight)
npm run validate:levels     # validate every level in examples/ and templates/ (PR CI)
```

When to regenerate: any change to a level settings type or its JSDoc (descriptions are part of the
schema), a type it references (`Body3DOptions`, `DisplayObject3dOpts`, `Light3dDescriptor`,
`ProceduralSky3dOpts`, ...), or `EntityJson`/`LevelJson`/`BlueprintJson`. A **new built-in level
class** also needs a member in `etc/level-schema/level-{3d,2d}.ts` (its entity type in the
`BuiltIn*EntityJson` union, plus the `Same<>`/`ConfigRequired<>` checks at the end of the file);
`test/base/level-schema.spec.ts` fails until the schema's class enum equals the aliases a fresh
`Gg3dLoader`/`Gg2dLevelLoader` registers. `validate:levels` finds a TypeScript level by a
top-level `const x: LevelJson = ...`; it cuts that declaration out of its module with the
top-level declarations and imports it uses, bundles it with esbuild against `packages/core/src`
and runs it, so the rest of the module (creating a world, touching the DOM) never runs. A level
built some other way (a `let`, a function's return value) is not seen.

Generator pitfalls, each hit while building this:

- **`ts-json-schema-generator` depends on TypeScript 5.9**, which rejects this repo's TS 6 code
  (e.g. a generic assignment in `base/level-loader.ts` TS 6 accepts and 5.9 does not). The root
  `package.json` `overrides` entry makes it use the workspace's TS 6 instead; keep it when bumping
  the generator. The composition files have their own `etc/level-schema/tsconfig.json`
  (`moduleResolution: "bundler"`, no `ignoreDeprecations`), and `packages/core/tsconfig.json`
  excludes `etc/**` so the library build never sees them.
- **It fails with `Reference type ID not set yet`** on the deep generic graph behind live engine
  objects (`IDisplayObject3dComponent`, reached through `WheelDisplayOptions.displayObject` even
  when the level type `Omit`s that field). The script maps those type names to `any` with a custom
  node parser (`OPAQUE_TYPES`); add a name there if a new level type reaches another one.
- **It does not evaluate conditional types** (`{} extends C ? ...` comes out wrong, distributive
  conditionals don't distribute) and **`Omit` over a union collapses the union** (a cylinder's
  `radius` | `radiusX`+`radiusY` became one object requiring all three; `Light3dDescriptor`'s
  per-`type` members merged). So the composition files spell unions out member by member, decide
  `config?` vs `config` per class by hand, and prove both against the real types with
  `Same<>`/`ConfigRequired<>` assertions the generator's own type check runs.
- **It misreads `ShapeFields3D['BOX']`-style indexed access once the `COMPOUND` recursion is
  involved** (the whole interface came out as one object with a property per shape). Each shape's
  fields are therefore a named alias (`BoxFields3D`, ...) that the unions reference directly.
- **`Required<Pick<...>>` loses `required`**; intersect the `Pick` (which carries the JSDoc
  descriptions) with the descriptor's own required fields instead, as `DescriptorFields3D` does.
- **A descriptor field with a form JSON can't carry** (a `MESH`'s `Float32Array`/`Uint32Array`,
  `MeshShapeGeometry`) is pinned to its plain form in the composition (`MeshFields3D`), and its
  `ShapeFieldsMatch` entry checks only that the JSON form is assignable to the descriptor, not that
  the two are the same. The level loader's serializer turns the typed form back into the plain one
  (`meshShapePoints`).

## Debugging a running example live, without real keyboard/mouse input

Useful when a bug only shows up in a real, GLB-loaded scene (real gravity, real compound colliders)
and a from-scratch standalone repro isn't reproducing it (see the velocity-spring section above for a
case where this mattered) - drive the actual running example's own `world`/entities directly from the
browser console/`javascript_tool` instead of trying to automate real pointer-lock mouse look and WASD,
which is unreliable under CDP-driven automation (pointer lock in particular routinely fails with "The
root document of this element is not valid for pointer lock" when triggered by an automated click, not
a real user gesture).

Every example sets `GgStatic.instance.devConsoleEnabled = true`, and `GgStatic.instance` is reachable
from the page as `window.ggstatic` - `ggstatic._selectedWorld$.value` is the live `Gg3dWorld`/
`Gg2dWorld` instance (an RxJS `BehaviorSubject` holding whichever world the dev console currently has
selected - the only one in a single-world example). From there:

- `world.children` is every top-level entity, `.find(c => c.constructor.name === 'SomeClass')` /
  `.find(c => c.name === 'SomeName')` locates a specific one (level-JSON-spawned entities generally
  have no explicit `name`, so match on `constructor.name` for those; entities constructed by hand in
  `index.ts`, like a level's `Grabbable3dEntity` or `ObjectGrabController`, don't either unless the
  app happened to set one - check both).
- Call entity methods (`grab()`, `updateHold()`, `release()`, `move()`, etc.) and `world.physicsWorld
  .simulate(deltaMs)` directly in a plain synchronous JS loop, rather than waiting on the example's own
  `requestAnimationFrame` loop - this sidesteps needing the loop to even be running (it can be stalled
  or throttled for reasons unrelated to what you're debugging) and gives fully deterministic,
  single-step control over exactly when physics advances relative to your own calls, exactly like a
  jest spec's `world.simulate(16)` loop would, but against the real browser-instantiated adapters and
  assets instead of a hand-built one.
- Bypassing an input-driven controller's own target-acquisition logic (e.g. `ObjectGrabController
  .tryGrab()`'s camera raycast) by reassigning its private fields directly (`controller._heldObject =
  someEntity`) or monkey-patching one of its methods (`controller.holdPoint = () => ({x, y, z})`) works
  fine at runtime - TS's `private`/`protected` are compile-time-only, and the compiled bundle has no
  such restriction. Useful for pinning a controller to an exact, reproducible scenario (a fixed hold
  target beyond a wall, say) without needing to actually position a camera/character correctly first.
- To read what's actually happening tick-to-tick without instrumenting the app's own UI, add a
  temporary `console.debug` gated behind a `(globalThis as any).__someDebugFlag` check at the point of
  interest, flip the flag on from `javascript_tool` (`window.__someDebugFlag = true`), and read it back
  with the `read_console_messages` tool's `pattern` filter - remove the instrumentation once done, it's
  scratch, not something to leave in the shipped source. A single `javascript_tool` call is also a
  simpler source of the same data when you don't need every tick logged: read a component's own
  internal fields directly the same way (e.g. `someController._consecutiveAchievedTicks`), or accumulate
  samples into a local array across a loop and return it as the call's result instead of going through
  `console` at all.
- `npx tsc -b` at the repo root rebuilds `packages/core/dist` (and every adapter) in place; a `webpack
  serve` dev server for an example already running picks that up via its own file watcher and issues a
  hot-update automatically (confirm via its terminal log - look for a `hot-update.js` line referencing
  the changed file) - reload the page after that to get a clean state rather than trusting HMR to have
  swapped a class definition correctly under live entities that already hold references to the old one.

## Local dev workflow: core + adapter + example, all in watch mode

`packages/*` (not `examples/*`) is an npm workspace, defined by the root `package.json`. That's
the whole mechanism: `npm install` at the repo root symlinks every adapter's
`@gg-web-engine/core` (and inter-adapter, if any) dependency straight to the local `packages/*`
directories — no version bump, no publish, no manual `npm link` bookkeeping. `packages/*/tsconfig.json`
additionally declare TypeScript project `references` to `../core`, and the root `tsconfig.json` is
a "solution" file referencing every package, so a single `tsc -b` (TypeScript's project-reference
build orchestrator) rebuilds core and every adapter incrementally, in the correct dependency order,
from one process.

Put together, this gives you one long-running command that keeps every package's `dist/` current
as you edit `.ts` anywhere in `packages/`:

```bash
npm install       # one-time bootstrap: links the packages/* workspace (root package.json)
npm run build     # one-time full build (includes the non-TS asset copies — see caveats below)
npm run build:watch  # `tsc -b --watch` at repo root — leave this running
```

To also see the change live in a specific example's dev server, link that example once and start
it (see `gg-engine-examples`):

```bash
bash etc/switch_example_to_local_gg.sh examples/<example-dir>
cd examples/<example-dir> && npm start   # webpack-dev-server, also watches for changes
```

With both of those running, **editing `packages/core/src` (or any adapter's `src`) is reflected in
the browser with no other step**: `tsc -b --watch` notices the source change and re-emits that
package's `dist/` (and, transitively, any adapter whose public types changed); webpack's own
watcher notices the adapter's `dist/*.js` changed on disk (it's resolved through a plain symlink,
so this is indistinguishable to webpack from a normal file edit) and rebuilds/reloads the bundle.
This was verified end-to-end while writing this section: an edit to `packages/core/src/index.ts`
propagated through `tsc -b --watch` into `packages/core/dist`, was picked up by a `webpack --watch`
build of an example with no manual rebuild, and landed in the emitted bundle.

Caveats:

- `tsc -b --watch` only rebuilds what `tsc` itself emits. `ammo` has a non-TS asset copy step in
  its own `build` script (copying the prebuilt `ammo.js` WASM glue into `dist/`) that `tsc -b`
  doesn't run. Do one full `npm run build` (root script) first so those assets exist, then rely on
  `build:watch` for iterating on `.ts` changes; re-run `npm run build` for that package if you
  touch those vendored assets. `three` has no such step — it imports the `three` library's own
  `examples/jsm`/`addons` subpaths directly rather than vendoring a copy (see
  `gg-engine-visual-adapter`), so a plain `tsc -b` rebuilds it completely.
- `npm run build` (the per-package `build` script, or the root `npm run build`) and `tsc -b` are
  two different incremental caches; running one doesn't make the other skip work, and mixing them
  (e.g. `rm -rf dist` then `tsc -b` alone) will skip the asset-copy step above. This is expected,
  not a bug — treat `npm run build` as "full, correct build" and `tsc -b --watch` as "fast
  iteration on top of a build that already ran once."
- This is exactly what CI (`.github/workflows/pull_request_build.yml`) does too (`npm install` at
  the root, then build/test each adapter), so any core interface change should be validated the
  same way locally: run `npm install` at the repo root, then `npm run build && npm test` inside
  each affected `packages/<adapter>` (or all of them, for an interface-level change).
- An adapter's jest suite runs core from source (`moduleNameMapper`), but ts-jest type-checks the
  adapter's specs against core's built `dist/*.d.ts`. A core export added in the same change
  therefore fails the adapter's spec with `TS2305: Module '"@gg-web-engine/core"' has no exported
  member ...` although core's own tests pass: rebuild core first (`npx tsc -b` at the root, or
  `npm run build -w packages/core`).
- `switch_example_to_local_gg.sh` always resets the example's `package.json`/`tsconfig.json` to
  their committed state before patching (so re-running it is safe), pins every library a linked
  package uses that the example pins too to the engine's installed version (see
  `gg-engine-examples` for why), and deletes `.angular/cache`; undo it with
  `etc/restore_example_from_local_gg.sh examples/<example-dir>` to go back to the published
  `@gg-web-engine/*` versions (it deletes `.angular/cache` too, made from the local builds).
- If you ever add a new `packages/<name>/tsconfig.json` (new adapter package) or otherwise touch
  the composite-project setup: every package's tsconfig explicitly sets `rootDir` and
  `tsBuildInfoFile` (both under `./dist/`) alongside `outDir`/`baseUrl`, and this is load-bearing,
  not decoration. With `composite: true` (set once, in `tsconfig.base.json`) but `rootDir`/
  `tsBuildInfoFile` left to their defaults, both `tsc -b` and even a plain per-package `tsc`
  non-deterministically emitted output nested under a stray `dist/src/` (or, for packages whose
  `include` pattern already starts with `src/`, dropped the top-level `dist/index.js` entirely —
  breaking `main`/`types` resolution for consumers) and left an orphaned `tsconfig.tsbuildinfo` at
  the package root instead of inside `dist/`, which then made subsequent builds silently believe
  stale/deleted output was still up to date. Don't remove these two options without re-verifying
  `dist/` layout with a full `rm -rf packages/*/dist && npm run build` afterward — a broken adapter
  package.json (`main: dist/index.js` pointing at a file that doesn't exist) reads as a total build
  failure only when something outside this repo actually imports the package; jest doesn't catch
  it because `moduleNameMapper` bypasses `dist/` for `@gg-web-engine/core` entirely.

## Before starting non-trivial work

Skim `milestones.md` — it's a maintained backlog of known architectural gaps (non-null assertions
to remove, DI/event-bus work, etc.) and may already
describe the exact task, its rationale, and acceptance criteria.

## Keep this skill current

This file is read by future agents working on `packages/core`, not by end users of the engine. If
you hit a pitfall it doesn't mention — a build/test step that failed in a non-obvious way, a
generic/type-inference dead end, an interface change that broke more adapters than expected — or
something written here turns out to be wrong or incomplete and you had to dig out the real
answer, add a short note (what went wrong, why, the fix) before finishing the task. Prefer
folding it into the relevant existing section over appending an unstructured log at the bottom.

**Never name a real `examples/*` app, level, or in-app entity when adding such a note** (e.g. "the
portal example", "the radio prop"), even if that's literally where the bug was found or the repro
was validated. This file documents `packages/core` in isolation from any particular consumer of
it — a real example's name is noise to an agent whose task is core, and it rots the moment that
example is renamed, reworked, or deleted (which core has no way to track). Describe the *scenario*
generically instead — "a driven dynamic body pinned against static geometry", "a first-person
camera whose origin sits inside its own character capsule" — the same way the rest of this file
already does. Generic mentions of "an example" or the `examples/<example-dir>` placeholder path
(e.g. in the local-dev-workflow section above) are fine; only a specific example's own name or
content is off-limits. If you validated a fix against a real example and that provenance matters,
say so without naming it ("validated live in a real, GLB-loaded example scene, not just a
simplified standalone repro").
