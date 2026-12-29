<!-- Generated from .claude/skills/gg-engine-app-development/SKILL.md by etc/generate_agent_docs.mjs. Do not edit by hand: edit the skill and rerun the script. -->

> **For AI coding agents building an app or game with `@gg-web-engine/*`.** This is the same
> guide as the `gg-engine-app-development` Claude Code skill, shipped inside
> `@gg-web-engine/core` so it is readable from `node_modules` by any agent. Other skills it
> mentions by name live in [`.claude/skills`](https://github.com/AndyGura/gg-web-engine/tree/main/.claude/skills) of the
> [repository](https://github.com/AndyGura/gg-web-engine); the API reference is at https://andygura.github.io/gg-web-engine/.

# Building apps with gg-web-engine

This skill is for writing consumer code against the published `@gg-web-engine/*` packages —
gameplay, scenes, UI glue. It does **not** cover modifying the engine's own packages; for that see
`gg-engine-core-development`, `gg-engine-visual-adapter`, or `gg-engine-physics-adapter`.

## Mental model

`GgWorld` (via `Gg3dWorld` or `Gg2dWorld`) is the root object. It composes two independent,
swappable halves that must share dimensionality (both 2D or both 3D):

- **visualScene** — a rendering backend component (`@gg-web-engine/three` for 3D,
  `@gg-web-engine/pixi` for 2D).
- **physicsWorld** — a physics backend component (3D: `@gg-web-engine/ammo` or
  `@gg-web-engine/rapier3d`; 2D: `@gg-web-engine/matter` or `@gg-web-engine/rapier2d`).

Either half can be `null`/omitted if you only need rendering or only physics. Both halves are
optional generics on `GgWorld`, so entities gracefully no-op the missing side.

An **Entity** (`Entity3d`/`Entity2d`) pairs a visual display object with a physics body and keeps
their transforms in sync each tick. Renderer, trigger, raycast vehicle, and the built-in
`GgCarEntity` are all specialized entities/components layered on top of this.

## Setup

```bash
npm install --save @gg-web-engine/core
# pick exactly one visual + one physics package of matching dimensionality:
npm install --save @gg-web-engine/three @gg-web-engine/ammo        # 3D
# or
npm install --save @gg-web-engine/pixi @gg-web-engine/rapier2d     # 2D
```

Each adapter brings its library as a regular dependency (`three` with `@types/three`, `pixi.js`,
`matter-js` with `@types/matter-js`, the Rapier compat build; Ammo is vendored), pinned to the exact
version that engine release is built against, so an app installs only `@gg-web-engine/*` packages.
If the app also imports the library itself, pin that same version so the bundle has one copy. All
`@gg-web-engine/*` packages in one app must share the same version.

## Bootstrap pattern

```typescript
import { Gg3dWorld, Pnt3, Qtrn } from '@gg-web-engine/core';
import { ThreeSceneComponent } from '@gg-web-engine/three';
import { AmmoWorldComponent } from '@gg-web-engine/ammo';

const world = new Gg3dWorld({
  visualScene: new ThreeSceneComponent(),
  physicsWorld: new AmmoWorldComponent(),
});
await world.init(); // must await before touching factories/renderers

const renderer = world.addRenderer(
  world.visualScene!.factory.createPerspectiveCamera(),
  document.getElementById('gg') as HTMLCanvasElement, // element must already exist in DOM
);
renderer.position = { x: 12, y: 12, z: 12 };
renderer.rotation = Qtrn.lookAt(renderer.camera.position, Pnt3.O);

world.addPrimitiveRigidBody({
  shape: { shape: 'BOX', dimensions: { x: 7, y: 7, z: 1 } },
  body: { bodyType: 'static' },
});

world.start(); // starts the tick clock (visual RAF loop + physics simulate())
```

The 2D equivalent (`Gg2dWorld`) uses `Shape2DDescriptor` (`BOX`/`CIRCLE`/`CAPSULE`/`CONVEX_HULL`/
`POLYGON`/`COMPOUND`) and `Point2`/`number` rotation instead of quaternions - a `COMPOUND` child's
`rotation` is a plain radians scalar rather than 3D's `Point4` quaternion. A 2D camera's `position`
is the world point at the center of the view; `camera.origin = 'top-left'` makes it the view's
top-left corner instead (see "A 2D UI layer over the game's canvas").

## Loading screen while the game starts

`LoadingScreen.show()` covers the page with the engine's loading screen (`DefaultLoadingView`:
opaque backdrop, an animated CSS 3D cube, "Loading", and a progress bar once progress is reported)
until `hide()`, which fades it out. The app decides what it covers - usually startup and level
(re)loads:

```typescript
const loading = LoadingScreen.show(); // { view?, container?, fadeOutDuration? }
const world = new Gg3dWorld({ visualScene, physicsWorld: await createPhysicsWorld() });
await world.init();
await world.loader.loadLevel(level, 'Level', { onProgress: p => loading.setProgress(p) });
// ... renderer, controllers
world.start();
loading.hide();
```

Show it before anything slow (a dynamically imported physics backend included), hide it after
`world.start()`. A game with its own loading screen - any object implementing `LoadingView`
(`element`, `setProgress`, `dispose`) - sets it once at startup with
`LoadingScreen.setDefaultView(() => new MyLoadingView())`: every `show()` without a `view` and every
`ScreenManager` without a `loadingView` then makes one from it. It takes a factory, not a view,
because hiding disposes the view. `view` on a single `show()` overrides it for that one.

Don't wrap loads that happen while the game keeps running (the next round's pieces, streamed map
chunks) - that would cover the game. Hide it in a `finally` if the startup can fail, or a failure
stays hidden behind it. A `ScreenManager` app doesn't need it: the manager shows the same default
view while a screen enters (see "Screens").

## Renderer size and resolution

`addRenderer`'s third argument (`RendererOptions` plus the adapter's own renderer options) sets the
canvas size and pixel resolution; neither needs the renderer recreated to change:

- `size` (CSS pixels): `'fullscreen'` (the default) follows the page's visible area, a function maps
  that area to a size, an `Observable<Point2>` drives it from app code, a plain `Point2` fixes it.
  The page is measured with `measureViewport()` (through `window.visualViewport` where there is one,
  which mobile browsers keep current where `innerWidth`/`innerHeight` can be stale - an iOS
  home-screen app right after a rotation), re-measured on resize and on rotation, once more
  `VIEWPORT_REMEASURE_DELAY` (300 ms) after it. App code laying out its own DOM around the game can
  subscribe to the same `viewportSize$()` instead of listening to `resize` itself.
- `forceResolution` (render pixels per CSS pixel): unset means the device's `devicePixelRatio`; a
  number fixes it; an `Observable<number>` changes it live - a game's resolution or quality setting
  feeds it, and every value is applied while the renderer is in a world (drawing buffer and any
  post-processing composer the adapter owns resized, CSS size unchanged). Until the observable's
  first value the device resolution is used, so pass a `BehaviorSubject` to start at the setting's
  value.

- `redrawWhenPaused` (true by default): a renderer draws on world ticks only, but while its world is
  paused it still draws one frame when it is added to the world and right after each new size or
  resolution (when the renderer is `active`), so a paused game keeps its picture across a window
  resize or rotation - no app code needed for it. `renderer.redrawWhenPaused` changes it live; turn
  it off for a renderer the app draws itself while paused.

```typescript
const resolution$ = new BehaviorSubject(settings.hiRes ? devicePixelRatio : 1);
world.addRenderer(camera, canvas, { forceResolution: resolution$ });
resolution$.next(0.5); // later, from a settings menu
```

## Hidden tab: pausing automatically, or just reacting to it

Pass `pauseWhenHidden: true` in the `Gg3dWorld`/`Gg2dWorld` constructor args to have the world pause
itself automatically while the browser tab is hidden and resume itself when it becomes visible again
(it won't resume a world your own code already paused before the tab was hidden - that pause is left
alone). Whether or not you use that option, `world.visibility$` is an `Observable<boolean>` (`true` =
visible) you can subscribe to directly for anything else that should react to tab visibility - muting
audio, pausing polling/network calls, etc. Separately, `maxTickDelta?: number` in the same constructor
args (default 250ms, forwarded to `world.worldClock.maxTickDelta`) bounds how large a single tick's
delta can ever be, so returning to a long-backgrounded tab (if you didn't opt into
`pauseWhenHidden`) can't hand physics/animation one huge catch-up frame - pass `0` only if your app
genuinely needs unbounded ticks. World time moves in ticks: `world.worldTime` (and any
`PausableClock`'s `elapsedTime`) is the time of the last tick, the sum of every tick delta since
`start()`, so it equals the `elapsed` a `tick$` handler receives and stands still between ticks; the
first tick after `start()`/`resumeWorld()` counts only from that call. A clock from
`world.createClock()` ticks after the entities, yet an entity's `tick` reading it gets the current
tick's time, and `stop(); start()` there (a lap timer) loses no time between the runs. A clock that
must go on while the world is paused (a network race) goes under the global clock instead
(`new PausableClock()`): it counts real time frame by frame, ignoring the world's pause, time scale
and cap. A hidden tab has no frames, so it stands still until the tab is back, and then its first
frame counts the time hidden (all of it with `maxTickDelta = 0`).

## Opt-in fixed physics timestep

By default, `world.physicsWorld.simulate()` runs once per world tick with that tick's own
(variable) delta - fine for most apps, since every adapter's own physics stepping tolerates a
varying `delta`. Pass `fixedPhysicsStep` (milliseconds) to `Gg3dWorld`/`Gg2dWorld`'s constructor to
switch to a constant-size step instead:

```typescript
const world = new Gg3dWorld({
  visualScene: new ThreeSceneComponent(),
  physicsWorld: new AmmoWorldComponent(),
  fixedPhysicsStep: 1000 / 60, // simulate physics at a constant 60Hz regardless of frame rate
});
```

With this set, the world accumulates each tick's real delta and calls `simulate(fixedPhysicsStep)`
as many times as fit into the accumulator that tick (zero, one, or several - a fast frame may
accumulate for a couple of ticks before the next substep fires), carrying any leftover fractional
time into the next tick. `maxPhysicsStepsPerTick` (default 8, also a constructor arg) caps how many
of those calls one tick can make - if the world falls badly behind (e.g. the tab was backgrounded
and resumes with a huge delta), the rest of that tick's accumulated time is dropped rather than
queued up as an ever-growing backlog.

Reach for this when gameplay logic depends on the physics engine advancing by predictable, identical
steps regardless of the actual frame rate - a fighting-game-style input buffer keyed to physics
ticks, replay/determinism work, or any tuning (spring constants, character-controller acceleration
caps) that was validated at one step size and drifts visibly when the frame rate varies. Leave it
unset for the common case of a physics simulation that already behaves fine driven by whatever delta
the renderer happens to produce each frame - the fixed-step accumulator's own zero/one/several
`simulate()` calls per rendered frame is a real behavior change from "always exactly once," not a
free upgrade, and not needed unless something downstream actually cares about the step size being
constant.

## Typing the world down to the integration-library level

`Gg3dWorld`/`Gg2dWorld` are generic over a `TypeDoc` (which concrete component classes fill each
role — display object, renderer, camera, rigid body, trigger, factory, etc.) and a `SceneTypeDoc`
(the concrete `visualScene`/`physicsWorld` instance types). Left at their bare/default generics,
`world.visualScene`/`world.physicsWorld` and everything derived from them (`.factory`, entities'
`.objectDisplay`/`.objectBody`) type as the dimension-agnostic *interfaces* (`IRenderer3dComponent`,
`IRigidBody3dComponent`, ...) — enough to compile against, but not the real adapter classes, so
backend-specific members (e.g. an Ammo-only tuning field, a Rapier-only collider handle) aren't
visible and you'd need casts to reach them.

Each adapter package exports one ready-made type alias for exactly this purpose — `Gg3dWorld`/
`Gg2dWorld` pre-filled with that adapter's own concrete types on the half it implements, the other
half left generic:

| Package | World alias | Dim |
|---|---|---|
| `@gg-web-engine/three` | `ThreeGgWorld` | 3D visual |
| `@gg-web-engine/pixi` | `PixiGgWorld` | 2D visual |
| `@gg-web-engine/ammo` | `AmmoGgWorld` | 3D physics |
| `@gg-web-engine/rapier3d` | `Rapier3dGgWorld` | 3D physics |
| `@gg-web-engine/rapier2d` | `Rapier2dGgWorld` | 2D physics |
| `@gg-web-engine/matter` | `MatterGgWorld` | 2D physics |

Combine one visual alias and one physics alias of matching dimensionality with core's
`TypedGg3dWorld<VW, PW>` / `TypedGg2dWorld<VW, PW>` to get a world type fully resolved on **both**
sides — **visual world first, physics world second**:

```typescript
import { Gg3dWorld, TypedGg3dWorld } from '@gg-web-engine/core';
import { ThreeGgWorld, ThreeSceneComponent } from '@gg-web-engine/three';
import { AmmoGgWorld, AmmoWorldComponent } from '@gg-web-engine/ammo';

const world: TypedGg3dWorld<ThreeGgWorld, AmmoGgWorld> = new Gg3dWorld({
  visualScene: new ThreeSceneComponent(),
  physicsWorld: new AmmoWorldComponent(),
});
```

With this, `world.visualScene` is a `ThreeSceneComponent`, `world.physicsWorld` is an
`AmmoWorldComponent`, `world.visualScene.factory.createPrimitive(...)` returns a
`ThreeDisplayObjectComponent`, entities' physics bodies are `AmmoRigidBodyComponent`, and so on —
full autocomplete/type-checking all the way down, no casts needed. If you only ever need one half
(rendering-only or physics-only world), pass the literal `null` for the other type argument, e.g.
`TypedGg3dWorld<ThreeGgWorld, null>` for a world constructed with no `physicsWorld`.

A single adapter's alias (just `ThreeGgWorld`, just `AmmoGgWorld`, ...) is the *correct* type,
not a shortcut to avoid, whenever the code is meant to stay agnostic on the other half — a
physics-agnostic visual entity/helper that only touches `world.visualScene`, an entity written to
work with any physics backend, a function parameter typed `world: AmmoGgWorld` so it accepts an
Ammo world under Three, other, or no renderer at all. That's exactly what leaving the other type
argument at its generic-interface default is for.

When the physics backend is chosen at runtime (a settings menu, a `?physics=` parameter loading the
adapter with a dynamic `import()`), there is no adapter world type to name. Wrap the visual alias in
`Gg3dWorldWithPhysics`/`Gg2dWorldWithPhysics` instead: `world.physicsWorld` is then the generic
`IPhysicsWorld3dComponent`/`IPhysicsWorld2dComponent`, never `null`, so no `!` is needed:

```typescript
const world: Gg3dWorldWithPhysics<ThreeGgWorld> = new Gg3dWorld({
  visualScene: new ThreeSceneComponent(),
  physicsWorld: await createPhysicsWorld(), // returns IPhysicsWorld3dComponent
});
```

The pitfall is narrower: don't reach for a single-adapter alias to type a `world` variable/
parameter whose concrete instance genuinely has both halves and whose code *does* use both
concretely (e.g. reads an Ammo-specific field off `world.physicsWorld` while also holding a
`ThreeSceneComponent`-specific reference) — that compiles (the unfilled half is still the generic
interface, so a concrete `AmmoWorldComponent` satisfies it structurally) but silently downgrades
the unfilled side back to the generic interface, forcing casts you didn't need. Use
`TypedGg3dWorld`/`TypedGg2dWorld` there instead.

For a larger app, extract a named `TypeDoc` alias once and reuse it everywhere a generic is needed
— entity classes, renderer/trigger helper types, function signatures — rather than repeating
`TypedGg3dWorld<...>` or spelling out the interfaces by hand:

```typescript
import { TypeDocOf, TypedGg3dWorld } from '@gg-web-engine/core';
import { ThreeGgWorld } from '@gg-web-engine/three';
import { AmmoGgWorld } from '@gg-web-engine/ammo';

export type AppWorld = TypedGg3dWorld<ThreeGgWorld, AmmoGgWorld>;
// the world's full type document (visual, physics and audio halves), derived so it can't drift
export type AppTypeDoc = TypeDocOf<AppWorld>;
```

`AppTypeDoc` is what every other generic in the engine keys off of — pass it (or a `['vTypeDoc']`/
`['pTypeDoc']` slice of it) wherever a class expects a `TypeDoc`:

- `Entity3d<AppTypeDoc>` / `Entity2d<AppTypeDoc>` — both halves, e.g. an app entity subclass
  (`class Car extends Entity3d<AppTypeDoc> { ... }`) or a variable holding one
  (`world.addPrimitiveRigidBody(...)` already infers this from `world`, so you rarely annotate it
  explicitly).
- `Renderer3dEntity<AppTypeDoc['vTypeDoc']>` / `Renderer2dEntity<AppTypeDoc['vTypeDoc']>` — visual
  side only (what `world.addRenderer(...)` returns).
- `Trigger3dEntity<AppTypeDoc['pTypeDoc']>` / `Trigger2dEntity<AppTypeDoc['pTypeDoc']>` — physics
  side only.
- `RaycastVehicle3dEntity<AppTypeDoc>`, `MapGraph3dEntity<AppTypeDoc, ...>`, `GgCarEntity<AppTypeDoc>`
  — 3D-only built-ins that need both halves, same as `Entity3d`.
- `TypeDocOf<W>` / `SceneTypeDocOf<W>` (from core) recover the type document / the scene type from
  a world type `W`, as `AppTypeDoc` above does. Don't spell the type document out by hand: it has an
  audio half (`aTypeDoc`) too, and a literal `{ vTypeDoc; pTypeDoc }` doesn't satisfy
  `Entity3d<...>`.

Use the extracted-alias form for any app that passes the world/entities across multiple files or
classes (constructor parameters, helper functions, entity subclasses in their own modules). For a
small single-file app, inlining `TypedGg3dWorld<ThreeGgWorld, Rapier3dGgWorld>` directly at the
`world` declaration is enough — no need to name a separate `AppTypeDoc`/`AppWorld` alias.

## Every custom entity class needs `static readonly entityTypeName`

**Any class the app defines that extends `IEntity`/`Entity3d`/`Entity2d` (a `Car`, a
`ShapeSpawner`-style level-JSON class registered via `registerClass`, a custom controller) must
declare `static readonly entityTypeName: string = 'ClassName';`, matching the class's own name, as
(or near) its first member.** This is a required practice, not an optional nicety - check for it on
any new entity class you write, and flag its absence when reviewing one:

```typescript
class Car extends Entity3d<AppTypeDoc> {
  static readonly entityTypeName: string = 'Car';
  // ...
}
```

**Why this matters more than it looks:** it's a stable, class-identifying string every entity's
auto-generated default name is built from (see below). It's unrelated to `LevelLoader`'s own JSON
round-trip - `loadLevel`/`world.loader.createEntity(entityJson)` to build an entity from a `class`
alias, `world.loader.serializeEntity(entity)`/`serializeLevel(level)` to reconstruct an `EntityJson`
back from a live entity (see the `gg-engine-level-json` skill) - which never reads `entityTypeName`
either: it either matches a registered live serializer against the entity's own concrete class, or
falls back to echoing the `class` alias an entity was actually built under via the loader. Declaring
`entityTypeName` doesn't by itself make a class serializable either way, and skipping it doesn't
prevent an entity the loader built from being serializable via the echo. Declare it anyway, for the
naming benefit below.

As a free bonus today: any `Car` an app constructs without an explicit `name` (`new Car(...)` with
nothing else naming it - e.g. one dynamically spawned at runtime rather than loaded from level JSON)
would otherwise show up in the dev console's `entities`/`entity` commands, and in any `console.log`
of the raw entity, as an opaque `e0x7`-style default with no indication of what it even is. With the
tag, it reads as `Car_0`, `Car_1`, ... instead - `IEntity` reads `entityTypeName` off
`this.constructor` at construction time and uses it to build the default name, whenever the app
hasn't given the entity an explicit `.name` itself (level-JSON-loaded and explicitly-named entities
are unaffected either way - see `gg-engine-level-json`'s own naming section).

Two details worth getting right:

- **Always add the `: string` type annotation**, even though `static readonly entityTypeName =
  'Car';` compiles fine on its own - TypeScript infers the bare literal type `'Car'` without it,
  which breaks the moment a subclass of `Car` also declares its own tag (`Class static side ...
  incorrectly extends base class static side ... Type '"..."' is not assignable to type '"Car"'`,
  TS2417). The annotation avoids that surprise for any future subclass.
- A subclass that doesn't declare its own tag inherits its parent's automatically (ordinary JS
  static inheritance via the constructor prototype chain) - only give a subclass its own tag when it
  should read as its own name rather than its parent's in the debug console.

Don't derive this from `this.constructor.name`/`Function.name` instead - a production bundler
commonly mangles a class's real `Function.name` under minification (most minifiers don't preserve it
by default), which would make the default name meaningless, or worse, silently different between a
dev build and this same app's production build. `entityTypeName` is a plain static string property,
untouched by minification regardless of build config.

## Subscriptions that end with the entity, and per-world singletons

An entity can be removed from its world and added again (a network layer hides entities that way,
a level reload re-adds them), and `onSpawned` runs on every add. So anything subscribed in
`onSpawned` has to end on removal, or each re-add stacks another copy of it. The protected helpers on
every entity do that:

```typescript
class Blinker extends Entity3d<AppTypeDoc> {
  static readonly entityTypeName: string = 'Blinker';

  onSpawned(world: Gg3dWorld<AppTypeDoc>) {
    super.onSpawned(world); // first, then subscribe
    this.onTick((elapsed, delta) => this.update(delta)); // tick$ until the next removal
    this.whileSpawned(world.keyboardInput.bind('KeyL')).subscribe(on => (this.lit = on)); // any observable
  }
}
```

`whileSpawned(obs)` is `obs.pipe(takeUntil(<next removal>))`; `onTick(fn)` is that over `tick$`,
returning the `Subscription` for ending it earlier. A subscription meant to last as long as the
entity (made in the constructor) needs neither.

A service one world needs exactly once, shared by many entities (one skid-mark mesh for every car,
one particle pool, a race director), comes from `world.getOrAddEntity(name, factory, type?)`: the
entity named `name` if the world has one, otherwise `factory()`'s result, renamed to `name` and
added. Wrap it in a static accessor so every user gets the same instance:

```typescript
class SkidMarks extends Entity3d<AppTypeDoc> {
  static readonly entityTypeName: string = 'SkidMarks';
  static of(world: Gg3dWorld<AppTypeDoc>): SkidMarks {
    return world.getOrAddEntity('SkidMarks', () => new SkidMarks(), SkidMarks);
  }
}
```

Pass the class as `type` so an unrelated entity that happens to carry the name throws instead of
being returned under the wrong type (any class works, one with a private constructor too). Only
what is in the world now counts: once the entity has been removed, the next call builds a new one.
Prefer this over a `WeakMap<world, entity>` of your own, which keeps returning an entity after it
left the world.

## Adding a loose component to the world without an entity

Every component that can live in a world - display objects/renderers (visual), rigid
bodies/triggers (physics), audio sources - implements the same `IWorldComponent` contract:
`addToWorld(world)` / `removeFromWorld(world, dispose?)`. `Entity3d`/`Entity2d.addComponents`
(and `world.addPrimitiveRigidBody`, `world.addRenderer`, etc.) are just thin wrappers that call
this for you and additionally track the component under an owning `IEntity` - there's no
requirement to go through an entity at all. For a one-off object with no gameplay identity of its
own (a placement/attachment preview "ghost" mesh, a debug marker, a fire-and-forget UI overlay),
call `addToWorld`/`removeFromWorld` on the component directly:

```typescript
const ghost = world.visualScene!.factory.createPrimitive(shape, material);
ghost.addToWorld(world);
// ...
ghost.removeFromWorld(world, true); // dispose: true also frees the native mesh/geometry
```

This is the correct replacement for reaching into `world.visualScene.nativeScene`/
`world.physicsWorld`'s native handle and adding the adapter's native object yourself - every
adapter's `addToWorld` already does exactly that internally (e.g. `ThreeDisplayObjectComponent
.addToWorld` calls `world.visualScene.nativeScene.add(...)` for you), so calling it needs no cast
to a concrete adapter class on either the component or the `world` argument - it's declared on the
dimension-agnostic interface itself. The one thing you lose by skipping the entity wrapper: the
component's own `entity` stays `null`, so anything that resolves a physics hit/collision back to
an owning entity (raycasts, collision events) reports `entity: null` for it - expected for a
standalone object with no entity-level identity, but worth knowing if you later want to give the
ghost object gameplay behavior (tick logic, named lookup via `getEntityByName`) - at that point
wrap it in an `Entity3d`/`Entity2d` instead and add it via `world.addEntity`.

## Where to find capabilities

- **Available 3D shapes**: `Shape3DDescriptor` in `packages/core/src/3d/models/shapes.ts` —
  `PLANE`, `BOX`, `CONE`, `CYLINDER`, `CAPSULE`, `SPHERE`, `COMPOUND`, `CONVEX_HULL`, `MESH`. A
  large `MESH` (level geometry) takes `vertices` as a `Float32Array` (`x, y, z` per vertex) and
  `faces` as a `Uint32Array` (three indices per triangle), the form a loaded geometry's buffers
  already have; leave the arrays unchanged once a body is built from them. A body frees its shapes
  when the last body sharing them (its clones) is disposed.
- **Available 2D shapes**: `Shape2DDescriptor` in `packages/core/src/2d/models/shapes.ts` —
  `BOX`, `CIRCLE`, `CAPSULE`, `CONVEX_HULL`, `POLYGON`, `COMPOUND`.
- **Body options** (`Partial<Body3DOptions>`/`Body2DOptions`): `mass`, `bodyType` (`'dynamic'` |
  `'static'` | `'kinematic_pos'` | `'kinematic_vel'`), `ccd`, `canSleep` (default `true`; `false`
  keeps a resting dynamic body simulated, e.g. one whose collision groups change under it),
  friction/restitution, collision groups — see `packages/core/src/base/models/body-options.ts`.
- **Materials and textures**: `DisplayObject3dOpts` (`color`, `shading`, `diffuse`, `opacity`,
  `castShadow`, `receiveShadow`; `shading` defaults to `'unlit'`, a flat color that ignores lights
  and shadows, so a lit, shadowed object needs `shading: 'standart'`) and `DisplayObject2dOpts` (`color` - a tint when combined with a
  `texture` -, `texture`, `stroke: { color, width }` for an outline, `opacity`). Textures come from
  `world.loader.loadTexture(url, options)` - `{ repeat, filter, mapping }` in 3D (`repeat: { x, y }`
  tiles a texture across a surface), `{ filter }` in 2D (`filter: 'nearest'` keeps pixel art crisp) -
  or `world.visualScene.factory.createTextureFromCanvas(canvas)` for one drawn at runtime. See
  "Loading assets" below. Every 3D display object also has live `castShadow`/`receiveShadow` properties
  that apply to a loaded model's whole hierarchy (`loadGgGlb` and the `"Glb"` level class take the
  same two options); every 2D display object has live `tint` and `opacity`.
- **Measuring a display object**: `getBoundings()` is the axis-aligned box in world coordinates (it
  grows when the object is turned); `getLocalBoundings()` is the object and its children in its own
  frame - as if at the origin, unrotated, at scale 1 - so a car model's footprint along its own
  forward axis, whatever way it faces. Nested children hidden with `visible = false` are left out;
  multiply by `scale` for the size as drawn.
- **World frame (3D) for open worlds made of sections**: `Gg3dWorld.frame` (a `Frame3d`: `position`
  plus `yaw` about +Z, no pitch/roll) says where the world's local origin sits in a larger global
  space, so each section can be simulated near its own origin. Identity by default; set it with the
  `frame` constructor option or `world.frame = { position, yaw }` before placing content - setting it
  moves nothing, it only changes the mapping (`frame$` emits changes). Convert with
  `world.toGlobalPoint`/`toLocalPoint`, `toGlobalDirection`/`toLocalDirection` (vectors: velocities,
  offsets) and `toGlobalRotation`/`toLocalRotation` (quaternions). `Frame3d` composes
  (`a.compose(b)` applies `b` first) and inverts; `newFrame.inverse().compose(oldFrame)` maps content
  from one frame's local space into another's. 2D worlds have no frame.
- **Switching a running world to another frame**: `world.switchFrame(newFrame)` moves everything the
  world holds by `newFrame.inverse().compose(oldFrame)`, so nothing changes globally - the player
  crossing into the next section keeps driving, nothing pops. Bodies keep their velocities, sleep
  state and contacts, cars their wheels and suspension, cameras and their controllers their
  smoothing, triggers their overlaps. Called from inside a tick (a tick listener, an entity's
  `tick$`), it waits until after that tick's physics step and applies before rendering
  (`world.pendingFrame` shows it meanwhile). `world.frameSwitched$` emits `{ delta, previousFrame,
  frame }` afterwards: anything of the app's own holding world-space coordinates outside entities (a
  cached target point, a path) moves through `delta.toGlobalPoint`/`toGlobalDirection`/
  `toGlobalRotation`. Only entities in the world at the time move: one removed and re-added later (a
pool) is mapped by the app. Animator functions (`Camera3dAnimator`, `Entity3dPositioningAnimator`)
answer in the current frame each tick, so a follow camera reading the car's position just keeps
following; a path fixed in space is written in global coordinates and mapped with
`world.toLocalPoint`/`toLocalRotation`. An app entity class holding such state implements `IFrameSwitchable`
  (`onFrameSwitch(delta)`; `Entity3d` subclasses call `super.onFrameSwitch(delta)` first); with the
  dev console loaded, a switch warns once per positioned entity class without the hook. Keep the
  content near the new origin: a far frame (km away) costs single-precision physics its accuracy.
- **Nesting display objects**: `parent.addChild(child)` makes `child` (from the same visual adapter,
  not added to the world on its own) follow `parent`'s position/rotation/scale; `removeChild` detaches
  it. Use it for parts that must move with a body, e.g. a marker on a spinning wheel.
- **Text (2D)**: `world.visualScene.factory.createText(text, style)` returns an `IText2dComponent`
  (`text`, `style`, `setStyle(partial)`; `Text2dStyle` has font family/size/weight/style, `color`,
  `stroke`, `align` and `anchor`). Wrap it in an `Entity2d` to place it. Never reach for the
  adapter's own classes (`nativeMesh`, `nativeSprite`, `nativeBody`, pixi `Text`/`Graphics`, three
  materials) for any of the above - that ties the game to one renderer or physics engine.
- **Ready-made controllers** (attach to entities via `entity.addController(...)`):
  `FreeCameraController`, `OrbitCameraController`, `PlayerCharacterController` (3D) /
  `PlayerCharacterController2d` (2D), `CarHandlingController` /
  `GgCarHandlingController` in `packages/core/src/3d/entities/controllers/input/` (2D under
  `packages/core/src/2d/entities/controllers/input/`). Swapping a `PlayerCharacterController`/
  `PlayerCharacterController2d` to drive a different character, or temporarily suspending player
  input (a cutscene, a menu), only needs `controller.active = false`/`true` - setting `.character`
  to `null` is optional and never required just to stop the controller from acting on it, since
  `active = false` already stops every input subscription from touching `character` and neutralizes
  whatever it last wrote (`moveDirection`/`isRunning` zeroed, plus `isCrouching` in "hold" crouch
  mode) rather than leaving it stuck mid-motion.
- **Rebinding keys (controls menu)**: a controller's `keymap` option is `'wasd'`, `'arrows'`,
  `'wasd+arrows'` or custom `KeyboardEvent.code`s per direction - `{ up: 'KeyI', down: 'KeyK',
  left: 'KeyJ', right: 'KeyL' }`, each a code or a list. To rebind while the game runs, call the
  controller's `setKeys` with the keys that change - `player.setKeys({ jumpKey: 'KeyJ', keymap:
  {...} })`, `car.setKeys({ gearUpDownKeys: ['KeyE', 'KeyQ'], handbrakeKey: 'KeyB' })`,
  `freeCamera.setKeys({ upDownKeys, zoomOutInKeys, boostKey })`, `grab.setKeys({ grabKey })`. It
  writes them to `options` and takes effect at once; gamepad buttons press the new keys, and a
  `MobileControls` layout on screen is rebuilt (on the controller's `bindingsChanged$`, which
  emits `'keys'` or `'gamepad'` and which a hint of your own can listen to as well). A gamepad
  button still held when `setGamepad` assigns it - the one a menu just captured - counts from its
  next push, so the capture never fires the action. For your own actions, `followKey(world.keyboardInput,
  code$)` reports the state of whichever key an observable code names last,
  `followGamepadKey(world.gamepadInput, world.keyboardInput, code$, controls$)` keeps a gamepad
  button on it (an observable of the controls too; `of('b2')` for a fixed one), and
  `followGamepadPressed(world.gamepadInput, controls$)` is the button's own down/up (each
  `followGamepad*` that binds returns an unbind function: call it when the action goes away). A
  controller of your own that should rebuild a `MobileControls` layout declares `implements
  IRebindableController` and emits `'keys'` on its `bindingsChanged$` after a change. Label keys with `KeyboardInput.keyName(code)` ("W", "Left", "Num 8"; in the player's
  layout on Chromium - `await KeyboardInput.loadKeyboardLayout()` before showing the menu, so
  AZERTY's `KeyQ` reads "A" from the first frame), and check a captured `keydown`'s `e.code` with
  `KeyboardInput.isBindable(code)` (false for Tab, Escape, function keys, Ctrl/Alt/Meta, lock and
  media keys). Saving the bindings, and what to do when two actions get the same key, is the
  app's.
- **Both opposite keys held**: up and down (or left and right) held together cancel each other
  out by default. `oppositeKeys` makes one of them win per axis - `new DirectionInput(keyboard,
  'arrows', { oppositeKeys: { upDown: 'down' } })`, or the same option on `CarHandlingController`/
  `GgCarHandlingController` for a brake that overrides the throttle; `directionInput.oppositeKeys
  = {...}` changes it while the game runs. It decides the keys together with directions held
  through `directionInput.pressDirection('down', holder)`/`releaseDirection` - what an on-screen
  button does (`TouchButton.bindDirection(input, 'down')`, the mobile layouts' pedal, steering and
  move buttons) - in any mix; analog directions (gamepad sticks and triggers, touch sticks, tilt)
  are summed.
- **Gamepad**: every one of those controllers is driven by a gamepad out of the box, through
  `world.gamepadInput` (a `GamepadInput`, polled every frame while `world.inputEnabled`, also while
  the world is paused): left stick or d-pad moves/steers, right stick looks, triggers are a car's
  pedals, bumpers shift, A jumps, Start is yours to bind. Each controller's `gamepad` option takes
  its own binding (`gamepad: { ...DEFAULT_GG_CAR_GAMEPAD_BINDING, handbrake: 'b1' }`) or `null` to
  leave the gamepad alone; `controller.setGamepad({ handbrake: 'b1' })` (or `null`) changes it
  while the game runs, like `setKeys`. Controls are named by index (`'b7'` the right trigger, `'a0-'` the left
  stick to the left, per the standard mapping; `GamepadInput.controlName('b7')` gives "RT" for a
  menu). For your own actions: `world.gamepadInput.bindKeys(world.keyboardInput, { KeyF: 'b2' })`
  holds a key while a button is pressed, so whatever is bound to the key works; `pressed$('b9')`,
  `value$('b7')` (a trigger's 0..1) and `direction$(GAMEPAD_RIGHT_STICK)` read controls directly;
  `inUse$` tells whether to show gamepad or keyboard hints; `controlPushed$` captures the next
  control pushed for a "press a button" rebinding menu. Browsers list a gamepad only once a button
  was pressed on it. Which gamepad drives, with several connected (some keyboards and wheel pedals
  list themselves as gamepads too): `GamepadInput.choice`, a `{ id, nth }` every world's input
  follows - save it and assign it back at startup; without one, the first gamepad with the
  standard mapping. A controls menu shows `GamepadInput.gamepadName(GamepadInput.selectedGamepad())`
  and steps with `GamepadInput.chooseNext(1)`/`(-1)`. Rumble:
  `world.gamepadInput.rumble({ strong: 1, weak: 0.5, duration: 200 })` plays the motors of that
  same gamepad (0..1 each, ms; optional `leftTrigger`/`rightTrigger` for impulse triggers) and
  returns whether it can rumble (`canRumble`); a new call replaces the effect, `stopRumble()`
  stops it, and so do a pause (`inputEnabled` off) and a change of gamepad. Never read
  `navigator.getGamepads()`/`vibrationActuator` yourself. For a lasting rumble (an engine, a rough
  road) pass `duration: Infinity`: the engine keeps it playing until `stopRumble()` or the next
  effect, and a game that stops running (its tab hidden) ends it within a second by itself. A
  trigger-only effect on a gamepad without trigger motors is ignored and leaves the grip rumble
  playing. Steering wheels' force feedback has no web API: rumble only.
- **GLB scene loading (3D)**: GLB + `.gg` meta sidecar, driven by `packages/core/src/3d/loader.ts`
  and the adapter's own `<lib>-loader.ts` (e.g. `ThreeLoader`). Levels are authored in Blender and
  exported with the `GG Web Engine Exporter` add-on in `blender-addon/` (see `blender-addon/README.md`
  for install/usage). Material custom properties (`gg_unlit`, `gg_color` in sRGB `"rrggbb"`,
  `gg_alpha_mode` `"opaque"`/`"cutout"`/`"blend"`, `gg_alpha_cutoff`, `gg_texture_filter`
  `"nearest"`/`"linear"`/`"linear_mipmap"`, `gg_wrap_s`/`gg_wrap_t`, `gg_double_sided`), or the
  export panel's options for every material, write unlit/alpha/sampler settings into the `.glb`:
  three.js loads an unlit one as a `MeshBasicMaterial`, so the app converts no material after
  loading. `world.loader.loadGgGlb(path, options)` returns ready-to-add `Entity3d`s (plus
  recursively loaded props) whose names are scoped under `options.nameScope` as
  `` `${nameScope}__${blenderObjectName}` `` - by default a fresh process-unique scope per call
  (`glb_0__Suzanne`, `glb_1__Suzanne`, ...), so spawning the same file repeatedly never trips
  `GgWorld`'s world-wide name-uniqueness check (`addEntity` throws on a collision, adding nothing).
  Pass a string `nameScope` when names must be deterministic (networked spawns, lookups by name), or
  `null` to keep the raw Blender object names for a file loaded exactly once.
- **Level JSON loading (2D & 3D)**: `world.loader` turns a JSON document of entities into world
  content, with built-in `"Primitive"`/`"Trigger"`/`"Camera"`/`"Light"`/`"Sprite"`/`"GroundProjectedSky"`/`"Environment"`/`"ParallaxLayer"`/`"Glb"`/`"GgCar"`/
  `"MapGraph"`/`"Backdrop"` (all but the first two 3D only) classes and support for app-registered custom classes. Loading resolves to a
  group entity holding everything the level
  produced, so `world.removeEntity(level, true)` tears the whole level back down in one call, and
  `level.getChildEntityByName(name)`/`world.getEntityByName(name)` find a named entity afterwards —
  see the dedicated `gg-engine-level-json` skill for full authoring details. A level can be
  validated before loading against the JSON Schema core ships,
  `@gg-web-engine/core/schema/level-3d.schema.json` / `level-2d.schema.json` (draft 2020-12). Classes
  the app registers pass it with any `config`; to check theirs too, write an app schema that
  `$ref`s the engine one and adds one `if`/`then` per class (`gg-engine-level-json`, "Validating a
  level").
- **Lights, sky and fog (3D)**: `world.addLight(descriptor, position?, target?)` creates an
  `AMBIENT`/`HEMISPHERE`/`DIRECTIONAL`/`POINT`/`SPOT` light (see `Light3dDescriptor` in
  `packages/core/src/3d/models/lights.ts` - color, intensity, `castShadow` and `shadow: { mapSize,
  area, near, far, bias, normalBias }`) wrapped in a `Light3dEntity`; `target` aims a directional/spot
  light, which otherwise shines along its local `-Z` (the way a camera with the same rotation looks).
  Meshes only take part in shadows with `castShadow`/`receiveShadow` in their `DisplayObject3dOpts`.
  `world.visualScene.setEnvironment({ background, environmentMap, fog })` sets the scene background
  (a color or a sky texture), image-based lighting and fog; sky textures come from
  `world.loader.loadCubeTexture({ px, nx, py, ny, pz, nz }, { filter })` (faces named by world
  direction, `pz` overhead; side images' top edge towards `+Z`, `pz`'s towards `+Y`, `nz`'s towards
  `-Y`; `filter: 'nearest'` for a pixel-art sky, as in `loadTexture`) or `world.loader.loadTexture(url, { mapping: 'equirectangular' })`. The level JSON has
  matching `"Light"`/`"Environment"` classes.
  For a sky without image files, pass a `ProceduralSky3dOpts` as `background` (and the same object
  as `environmentMap` to light `'standart'`/PBR materials with it): `{ type: 'PROCEDURAL', timeOfDay:
  17.5, haze: 0.3, clouds: { coverage: 0.6, density: 0.8, scale: 1, wind: { x: 0.006, y: 0 } },
  stars: 1, moon: 1 }`, every field optional (`PROCEDURAL_SKY_DEFAULTS`). `timeOfDay` runs `0..24`
  (sunrise `6`, noon `12`, sunset `18`), the sun's path is set by `sunAzimuth`/`sunPeakElevation`,
  `clouds: { coverage: 1, density: 1 }` is a full overcast and `clouds: null` a cloudless sky.
  `cirrus: { coverage, density, scale, wind }` (off unless given; `{}` for its defaults) adds a
  layer of high, thin streaks drawn along its `wind`, above the main clouds. Call
  `setEnvironment` again any time, e.g. every tick to animate the time of day; a sky object
  replaces the previous one as a whole, so pass all of it with the change (`{ ...sky, timeOfDay }`),
  to `environmentMap` too if it is set there. Clouds drift on the world clock, so they stop while
  the world is paused and follow its `timeScale`.
  `mode: 'DYNAMIC'` (default) draws it every frame with drifting clouds and twinkling stars;
  `mode: 'BAKED'` draws it into a cube texture (`bakeResolution` per side) only when a setting
  changes - nearly free per frame, clouds stand still. As `environmentMap` it is always baked, and
  re-baked (and prefiltered) on each change, so animating a lighting sky every frame costs a bake per
  frame: pass a new `environmentMap` only every so often (a tenth of an in-game hour) and the
  `background` every tick. The sky doesn't light anything directly: point a `DIRECTIONAL` light at it with
  `proceduralSkyBodies(sky)`, which returns `sunDirection`, `moonDirection` and `sunLight: { color,
  intensity }` (`intensity` `0..1`, dimmed at dusk and under overcast; `sunDirection.z` below `0`
  is night - when to switch street lights on). Don't reach for the adapter's native light classes
  (`THREE.DirectionalLight` on `nativeScene`) - that ties the game to one renderer.
  `proceduralSkyColor(sky, direction)` is the sky's air in a direction as drawn (`0xRRGGBB`, without
  clouds, stars, sun and moon): give fog the horizon the camera looks at
  (`{ x: forward.x, y: forward.y, z: 0 }`) and distant objects fade into the sky behind them at any
  time of day, instead of into a fixed color that stands out at night.
- **Distant scenery (3D backdrops, a "3D skybox")**: `await world.addBackdrop({ scale, anchor,
  anchorInBackdrop, frustum })` returns a `Backdrop3dEntity`, a miniature scene every renderer draws
  behind the world from the world camera mapped through `anchorInBackdrop + scale * (P - anchor)`
  (`scale` 1/16 by default; `0` = infinitely far, turning with the camera but never moving), with
  that camera's lens: its fov and aspect, and with three.js also a `zoom` or `setViewOffset` set on
  the renderer's native camera, so the backdrop's horizon stays on the world's.
  Content goes in with `backdrop.addChildren(entity)` - display-only `Entity3d`s, lights, particle
  systems, loaded models, any app entity; they tick and are named like any entity, but draw into the
  backdrop's own scene. Author it in backdrop units (a 1/16 model at 1/16 coordinates). The world's
  sky stays `world.visualScene.setEnvironment({ background })` and is drawn behind the farthest
  backdrop; `backdrop.setEnvironment({ fog, environmentMap })` sets the backdrop's own (a
  `background` there throws). Several backdrops draw farthest (smallest `scale`) first; `scale` and
  the anchors are live. Physics bodies and audio sources are refused inside (they would live at
  the wrong scale), and a world frame switch leaves backdrop content in place. The level JSON has a
  matching `"Backdrop"` class with nested `children`. Prefer this to placing far-away scenery at
  real distance in the world: that needs a huge far plane, fights the shadow frustum and moves on
  every frame switch. A renderer that must show the world alone (a rear-view mirror) takes
  `drawBackdrops: false` in `addRenderer`'s options; `renderer.drawBackdrops` switches it live. It
  then draws the world under the world's own sky, as without backdrops.
- **Particles (3D)**: `world.addParticleSystem({ capacity, texture?, blending?, textureAlpha?,
  billboard?, sort?, depthWrite?, ... }, { lifetime, gravity, drag, size, frames, sizeOverLife,
  opacityOverLife, rate, bursts, update, onStep, fixedTimeStep, attachTo, offset, space, ... })`
  returns a `ParticleSystem3dEntity` (one draw call). With `attachTo` an entity, the system is
  hidden and paused while that entity is out of the world; add it as the entity's child to remove
  and dispose it with it. Spawn with `system.emit(count, (p, ctx) => {
  p.position = ctx.pointToSim(localPoint); p.velocity = ...; p.size = { x: w, y: h }; ... })` -
  `ctx.pointToSim`/`directionToSim` map points in the attached entity's frame (offset included)
  to where particles live. Every duration is in seconds. Curves are a number, an evenly spread
  `number[]`, `{ t, value }[]` keyframes, `{ keyframes, interpolation: 'step' }` or a function;
  they multiply the particle's own `size`/`opacity`, so leave them unset to drive everything from
  `update`. `fixedTimeStep: 1 / 30` runs the simulation in 30 Hz steps (interpolated for display
  unless `interpolate: false`); emit from `onStep` to spawn in lockstep with them. Atlas regions
  come from `ParticleFrames.grid`/`fromPixels` (image coordinates). The simulation option `anchor`
  is the point of each sprite placed at the particle's position and turned around by its rotation,
  in fractions of the sprite as its image shows it (`y` down): `{ x: 0.5, y: 0.5 }` (default) the
  center, `{ x: 0.5, y: 1 }` the bottom edge's middle - smoke, dust, grass, flames standing on
  their base (screen-down for a camera-facing sprite, `-Z` for `billboard: 'vertical'`). A frame's
  own `anchor` (`fromPixels` takes it in pixels of the region) overrides it, so sprites with
  different pivots share one atlas. Blend modes: `normal`,
  `additive`, `multiply`, `subtractive`, `premultiplied` (+ `textureAlpha: 'brightness'` for a
  sprite on opaque black); with three.js, the `material` option adjusts or replaces the shader
  material for anything else - to add GLSL to the built-in vertex shader (a screen-space offset,
  say), use `extendThreeParticleVertexShader(m, { declarations, mainEnd })` there, never a string
  replace on `m.vertexShader`, whose text is not a stable API.
- **Sprites (3D)**: `world.addSprite(options, { attachTo?, offset? })` returns a `Sprite3dEntity`
  around one camera-facing textured quad (`entity.sprite`, an `ISprite3dComponent`) - a marker over
  a car, a name label, a lamp's glow. With `attachTo` it follows that entity at `offset` in its
  frame every tick (`attachTo()`/`detach()` later), and is hidden while that entity is out of the
  world; add it as a child (`car.addChildren(marker)`) to show, hide, remove and dispose it with
  that entity. `size` is meters, or with `sizeMode: 'screen'` CSS pixels of the canvas (the same
  size at any distance and resolution; `pixelSnap: true` puts the edges on whole device pixels,
  keeping a pixel font crisp).
  `anchor` is the point at the position (`{ x: 0.5, y: 1 }` stands it on its bottom edge; `y: 1 +
  gap / height` lifts it `gap` above, in the size's unit). Tint `color`, `opacity`,
  `angle`, `region` (an atlas frame; a negative `width`/`height` mirrors it, so
  `{ x: 1, y: 0, width: -1, height: 1 }` is the whole image flipped left to right) and `depthBias`
  change live; `blending`, `alphaTest`,
  `depthTest`/`depthWrite`, `fog`, `renderOrder`, `billboard` (`'vertical'` for trees and signs)
  and `textureAlpha` are set at creation. A cut-out marker is `{ alphaTest: 0.5, depthWrite: true
  }`; a label over everything is `{ depthTest: false, renderOrder: 1000 }` (plus a render layer
  only the main camera enables, to keep it out of a mirror); a lamp glow is `{ blending:
  'additive', depthBias: 0.5 }` (drawn half a meter nearer, so the lamp's housing doesn't hide it;
  never nearer than the camera's near plane, so a camera close to the lamp still sees it).
  `sprite.onBeforeDraw = view => ...` runs before every draw, per camera, with `view.distance`,
  `depth`, `toCamera`, `cameraDirection`, `metersPerPixel(depth)` - return `{ size, color,
  opacity, angle, depthBias }` for that draw, or `false` to skip it (fade a glow by the angle the
  camera sees the lamp at, clamp a size between pixels and meters). Many sprites of one texture
  (street lights, a track's glows) go in one draw call with `world.addSpriteBatch({ capacity,
  texture, blending, sort, sizeMode, ... })` (`SpriteBatch3dEntity`): `entity.batch.setSprites([{
  position, size, color, opacity, angle, region, anchor, depthBias }, ...])`, or write
  `batch.sprites` (`writeBatchSprite`, or the arrays directly, then `count` and `batch.changed()`;
  the arrays start zeroed, so before writing only positions, fill every entry once with
  `writeBatchSprite` - a zero `region` samples one corner texel and a zero `anchor` is the top-left
  corner, which makes a glow texture's sprites invisible);
  its `onBeforeDraw(view, sprites)` may rewrite them per camera (in the batch's own space and units;
  `view.metersPerPixel` answers in meters). Positions are relative to the batch entity. A sorted
  batch is sorted again only when its sprites changed or the camera moved. The `"Sprite"` level
  class takes the same options with `texture` an image URL.
- **Ground-projected sky (3D)**: `world.addGroundProjectedSky({ texture, height, radius? },
  position?)` draws an equirectangular panorama (`loader.loadTexture(url, { mapping:
  'equirectangular' })`) on a sphere whose lower half is flattened into a ground, so a model
  standing at `position` stands on the photo's ground instead of floating in front of a
  `background`. `position` is the ground point under the panorama's camera, `height` how high that
  camera was (about 1.7 m for a photo from a tripod), `radius` (default 100, more than `1.5 *
  height`: the ground is the part of the sphere below that) how far cameras may go from it -
  outside, the sphere is seen inside out. An sRGB panorama is colored as the same texture is as a
  background (not tone-mapped, scaled by the scene's `backgroundIntensity`). It faces as the same panorama does as the
  scene's `background` (turn it with the entity's `rotation`), is drawn over the background and
  under everything else (hiding nothing), and doesn't light anything: set the panorama as the
  scene's `environmentMap` too for reflections. `entity.sky.texture`/`height`/`radius` change
  live (raise `radius` before `height`, or the setter throws); `entity.visible = false` hides it. In a world with backdrops, put it in the farthest
  backdrop instead (`backdrop.addChildren(new GroundProjectedSky3dEntity(factory
  .createGroundProjectedSky({ texture, height: h * scale, radius: r * scale })))`, positioned in
  backdrop units): in the world's scene it would cover the backdrops. Level class
  `"GroundProjectedSky"`.
- **Reflection probe (3D, dynamic reflections)**: `world.addReflectionProbe({ resolution?, near?,
  far?, facesPerFrame?, intensity? }, { attachTo?, offset? })` returns a `ReflectionProbe3dEntity`
  whose `probe` draws the surroundings into a cube texture before every frame;
  `probe.addTarget(displayObject)` makes that object's PBR materials (`'standart'` primitives, loaded
  models) reflect it instead of the scene's `environmentMap`, and leaves the object out of the
  capture - a car reflecting the street it drives through: attach the probe to the car about a meter
  above its origin and add its chassis (`car.raycastVehicle.chassis3D`) as the target.
  `removeTarget` gives the materials back what they reflected before, as does the probe leaving the
  world; hidden, it captures nothing and its targets keep the last capture. A capture renders the
  scene six more times (small views) and then prepares the cube for the materials (filtering it for
  roughness), which costs more than the views: keep `resolution` (128) and `far` small, and set
  `facesPerFrame: 2` - a third of the cube per frame, prepared once every third frame; the default
  `6` does all of it every frame. A probe with no targets costs only its views. How much shows depends on the material:
  non-metallic clear-coated paint reflects a few percent head-on and strongly only at grazing
  angles, while metallic or low-roughness surfaces mirror the surroundings. A material shared by
  several objects (a model loaded once and shown many times) reflects the probe everywhere it is
  used.
- **Particles (2D)**: `world.addParticleSystem({ capacity, texture?, blending?, zIndex? }, options)`
  returns a `ParticleSystem2dEntity` with the same simulation options, callbacks and curves as in
  3D, on `Point2` vectors: sizes, speeds and `gravity` in meters (`{ x: 0, y: 9 }` pulls down
  in a y-down world), a particle's `rotation` in the 2D world's own sign (as any display object's),
  `attachTo` any 2D entity, `anchor` as in 3D (the image's top edge towards `-y`). Blend modes are `normal`, `additive` and `multiply` only; the entity's
  component `tint`/`opacity` multiply every particle's own. Particles are drawn in spawn order
  (newest on top) at the system's `zIndex`.
- **Draw order and backdrops (2D)**: every 2D display object has a `zIndex` (higher draws on top,
  default `0`). `world.visualScene.setEnvironment({ background })` sets a background color or a
  screen-fixed image scaled to cover the view (images from `world.loader.loadTexture(url)`).
  `world.addParallaxLayer({ texture, parallax?, zIndex?, repeat?, offset?, scale? })` adds a
  `ParallaxLayer2dEntity`: a texture that scrolls at `parallax` times the world's rate as the camera
  moves (`0` stays fixed on screen, `1` moves with the world; default `0.5`), repeating along `'x'`
  (default), `'y'`, `'both'` or `'none'`, drawn at `zIndex` (default `-1`, behind the world).
  `offset` is the texture's world position while the camera is at the origin; `scale` is world units
  per texture pixel. The level JSON has matching `"ParallaxLayer"`/`"Environment"` classes.
- **Audio**: `world.audioScene.factory.loadClip(url)`/`world.loader.loadClip(url)` then
  `createSource({ clip, loop, volume, playbackRate, spatial, bus, priority })`, placed with
  `AudioSource(3d|2d)Entity` (static, attached to another entity, or `playOneShot`); bus volumes via
  `setBusVolume`. With many simultaneous sources (vehicles, crowds), mobile especially, set a voice
  budget: `world.audioScene.maxVoices = 16` (default `Infinity`). Beyond it the lowest-ranked playing
  sources go virtual - silent, no audio processing, position still advancing, faded back in where
  they would be when they rank high enough again. Rank = audible before silent, then `priority`
  (higher wins, default `0`; give music/UI/the player's own vehicle a high one, ambient detail a low
  one), then loudness at the listener. `source.isVirtual`, `audioScene.voiceCounts` and the
  `audio_voices [int|inf]` console command show what is going on. Keeping a loop playing at volume 0
  is fine under a budget: a silent source never takes a voice from one that is heard. 3D sources
  pan with HRTF by default (front/back and elevation, but a convolution per source);
  `world.audioScene.defaultPanningModel = 'equalpower'` before creating sources makes every new one
  use the far cheaper left/right split (worth it on mobile), or set `panningModel` per source (in
  the descriptor or at runtime). **Reverb** (tunnel, cave, hall) is per bus, not per source:
  `world.audioScene.setBusReverb('sfx', { wet, dry, decay, preDelay, damping })` (defaults
  `0.3`/`1`/`1.5`s/`0.02`s/`0.5`; `damping` `0` = bright hard walls, `1` = dull), `null` to remove,
  `getBusReverb(bus)` to read. Fade it by calling it every frame with a changing `wet` (ramped, no
  clicks) and constant `decay`/`preDelay`/`damping` (changing those rebuilds the reverb); each call
  replaces all settings, so pass the full object every time. At `wet: 0` it costs nothing; call it
  once at load with `wet: 0` to build the impulse response up front. A car in a tunnel: `{ decay:
  1.8, preDelay: 0.03, damping: 0.3 }`, `wet` faded towards ~`0.4` inside. Keep sounds that must not
  echo (UI, music) on other buses. Console: `audio_reverb BUS [wet|off] [decay] [preDelay] [damping]`.
  **Bus layout**: `setBusParent('engine', 'world')` makes a bus feed another bus instead of the
  master output, so the parent's volume and reverb apply to it too (volumes multiply down the
  chain; a cycle throws). The usual layout: `engine`/`sfx`/`ambient` under one `world` bus that
  carries the environment reverb, `music`/`ui` beside it - separate volume sliders per category, one
  shared tunnel echo. Set it up once at load (moving a playing bus can click). `getBusVolume` reads
  a bus's own volume, `getEffectiveBusVolume` (Web Audio scenes) the product with its parents'.
  Console: `audio_bus_parent BUS [PARENT|master]`. Each world's audio scene has its own
  volumes, buses and budget (even on a shared context): apply the app's audio settings to each new
  world's scene when creating it. A world's scene is silent until the world's first tick: sources
  started while the level loads (a spawned car's `autoplay` loops) begin then, already where their
  entities are, and a pause asked for meanwhile applies from then on. Loading-screen music goes on
  the menu scene, not the world's - and never `await` a `fadeTo` or an `ended$` of a sound on a
  world's scene before `world.start()`: neither settles before the first tick, so the start would
  wait forever.
  **Fades**: `source.fadeTo(volume, ms)` is a timed fade on the audio clock (it pauses with the
  world; `volume` reads the target at once); it resolves `true` when done, `false` when a `volume`
  write, another `fadeTo` or `dispose()` took over - so `if (await s.fadeTo(0, 500)) s.stop();`
  never stops a sound that was faded back in. Don't animate `volume` per frame for a fade.
  **Sounds outside the world** (menu clicks, UI): `audioScene.playOneShot({ clip, bus: 'ui',
  volume })` - non-positional, disposes itself at the end, needs no world or entity. For menus that
  have no world, create a scene of its own (`new WebAudioScene3dComponent()`, `await
  scene.init()`) and keep it for the app's lifetime. **Share that scene's `AudioContext` with every
  world** (`new WebAudioScene3dComponent({ context: menuScene.context })`, 2D likewise): browsers
  start a context only after a gesture, and iOS starts a new one on its own only within ~2 s of a
  tap, so a world created after a long load stays silent until the next tap, while the menu's
  context, unlocked once, keeps running. Such a scene doesn't own the context (`ownsContext`
  false); scenes on one context never silence each other: a pause (the world's) pauses only that
  scene's own sources, and the context is closed only when the last scene on it is disposed. The
  menu scene (the owner) unlocks it on gestures. A context the app suspends itself
  (`context.suspend()`) stays suspended until its own `context.resume()`. Leave the 3D listener to
  the world's scene (a menu scene no world updates never writes it). **Music**: `new MusicPlayer(scene, { bus?,
  crossfadeMs?, loadClip? })` (core) plays `MusicTrack`s (`{ url, volume?, loop?, loopStart?,
  loopEnd? }`, extend it with your own fields such as a title): `play(trackOrList, { crossfadeMs,
  shuffle, repeat })` crossfades from what is playing, `next()`, `stop(fadeMs?)`, `nowPlaying$`
  for a "now playing" display; shuffle never repeats a track back to back; tracks play on the
  `"music"` bus at priority `Infinity`, decoded whole before they start. **Mobile**:
  `applyMobileAudioDefaults(audioScene)` right after creating a scene sets a 16-voice budget and
  `'equalpower'` panning on a touch device (`MOBILE_AUDIO_DEFAULTS`) and does nothing elsewhere;
  pass `true`/`false` as its second argument to use your own detection or a player setting.
- **Raycasting**: `world.physicsWorld.raycast({ from, to, collisionFilterGroups?, collisionFilterMask? })`.
  Without filters it hits bodies of every group. Triggers are never hit; a character's capsule is,
  and `hitBody` is then the character controller, so narrow it before calling rigid-body members
  (`linearVelocity`, `applyImpulse`).
- **Collision groups**: `world.physicsWorld.registerCollisionGroup()` /
  `deregisterCollisionGroup(group)`; every body has `mainCollisionGroup` set by default (both
  `ownCollisionGroups` and `interactWithCollisionGroups` start as `[mainCollisionGroup]`, not
  `'all'`, unless the body's creation options say otherwise). Filtering is **bidirectional** - two
  bodies only collide if *each* one's own `ownCollisionGroups` appears in the *other*'s
  `interactWithCollisionGroups` - so giving one body a new dedicated group to narrow what it collides
  with must **add** that group to whatever the body already had, not replace it: dropping
  `mainCollisionGroup` from a character's own groups makes it stop colliding with every other body
  still relying on the default `[mainCollisionGroup]` mask - ordinary level geometry included, which
  reads as the character falling straight through its own floor (a real regression this repo hit).
  This bidirectional AND-based model also **cannot** express "these two specific bodies never
  collide with each other, but both still collide with everything else" whenever they share a group
  both need for that "everything else" (almost always true) - no rearrangement of bits fixes this; see
  `ICharacterController3dComponent.ignoredBodies` for the mechanism that actually solves that specific
  shape of problem (e.g. `ObjectGrabController` excluding a carried prop from its own holder).
- **Dev tools**: `packages/core/src/dev/` — `gg-console.ui.ts` (in-page command console),
  `gg-debugger.ui.ts` (physics wireframe overlay toggle), `performance-meter.entity.ts`. See
  "Debugging with the dev console" below — it's the preferred way for an agent to inspect/mutate a
  *running* game instance instead of poking internals through devtools.
- **Vehicles**: `RaycastVehicle3dEntity` / `GgCarEntity` in `packages/core/src/3d/entities/` for
  raycast-based car physics. `GgCarProperties` has optional gearbox (`shiftTime`,
  `downshiftMargin`, `gearEfficiencies`), rev limiter, engine braking, air drag and rolling
  resistance settings, and `GgCarEntity` exposes `computeDrive`/`applyDrive`/`selectAutoGear`/
  `applyResistance` as `protected` hooks for a subclass; `raycastVehicle.setFrictionSlip(axle, v)`
  retunes tyre grip at runtime (a sliding handbrake, a surface change), and
  `raycastVehicle.setWheelGroundOffset(wheelIndex, meters)` moves the ground under one wheel along
  its suspension axis for road bumps and noise (set it every tick before the physics step; the
  suspension, contact and drawn wheel follow; `0` is exactly no offset). A car's `engine.torques`
  push the whole car, not each driven wheel. A `RaycastVehicle3dEntity` subclass supplies its own
  wheel entities by overriding `protected createWheelEntity(options, index)` (return
  `{ entity, localRotation }`, or `null` for no wheel entity) - the vehicle names them, adds them as
  children and moves them to the wheel transforms every tick; the default clones
  `display.displayObject`. It runs from the base constructor, before the subclass's own fields
  exist, so it may read only its arguments. For hit sounds, damage, camera shake and sparks, use the
  vehicle's own events rather than the chassis body's collision events: `raycastVehicle.impact$`
  fires once per hit with `speed` (approach speed along the normal, m/s, from the velocities
  *before* the step that resolved the hit - `CollisionEvent.relativeVelocity` is read after it) and
  `mirrored` (`true` on the second report of a hit between two vehicles - skip it for one sound per
  crash, keep it for per-car damage); `airborne$`/`landed$({ speed, airTime })`/`isAirborne` tell
  jumps from bumps (every wheel off the ground for `airborneDelay` ms, default 250).
  ```typescript
  car.raycastVehicle.impact$.subscribe(hit => {
    if (!hit.mirrored && hit.speed > 2) playCrash(hit.position, hit.speed);
  });
  car.raycastVehicle.landed$.subscribe(({ speed }) => shakeCamera(speed / 10)); // your own effects
  ```
- **Forces and impulses**: `applyForce(force, worldPoint?)`/`applyImpulse(impulse, worldPoint?)`/
  `applyTorque`/`applyTorqueImpulse` on every rigid body (`entity.objectBody`), on every physics
  backend. A force acts during the next `simulate()` only, so re-apply a continuous one (wind,
  drag, a thruster) every tick from an entity ticking before `TickOrder.PHYSICS_SIMULATION` and let
  the adapter integrate it at any frame rate; an impulse (an explosion, a hit) changes the velocity
  at once. Prefer these over writing `linearVelocity` each tick, which fights the solver and other
  writers.

## Loading assets: progress, cancellation, and when they are freed

Everything loaded from a URL goes through `world.loader`: `loadLevel`/`loadLevelFromUrl` (see
`gg-engine-level-json`), `loadGgGlb` (a Blender-exported `.glb`+`.meta` pair, as entities),
`loadModel` (a plain `.glb`, as a display object), `loadTexture`, `loadCubeTexture` (3D),
`loadClip` (audio) and `preload([...])` (several assets at once, by `AssetRef`). With
`@gg-web-engine/three`, a `.glb` may be meshopt-compressed (`EXT_meshopt_compression`/
`KHR_meshopt_compression`, quantized attributes: what `gltfpack -c`/`-cc` writes) - the loader
decodes it as it is, fetching the decoder with the first such file and decoding in web workers;
Draco and KTX2 are not supported. A `GLTFLoader` of your own takes the same decoder:
`new GLTFLoader().setMeshoptDecoder(lazyMeshoptDecoder)` (both from `@gg-web-engine/three`), and
`lazyMeshoptDecoder.useWorkers(0)` keeps decoding on the main thread. They share three options:

```typescript
const result = await world.loader.loadGgGlb('assets/city', {
  onProgress: p => console.log(p.fraction, p.loadedItems, p.totalItems, p.bytesLoaded, p.bytesTotal),
  signal: abortController.signal, // abort() rejects with an AbortError
  scope, // who holds the asset in the cache, see below
});
```

- **Progress** covers the download (by bytes; `bytesTotal` is `null` when the server hides the size,
  as compressed or cross-origin responses often do, and the asset then jumps when it arrives) and
  the decoding after it: parsing a model, decoding an image or a clip, and uploading to the GPU.
  The GPU part is only counted when the world already has a renderer, so call `world.addRenderer`
  before loading if the first frames after a loading screen must not stutter. A level reports one
  progress for all it references.
- **Each asset is fetched and decoded once per world.** Loads of the same asset, at the same time or
  later, share it. `loadGgGlb`/`loadModel` hand out a copy per call (own position, own animation
  state) that shares geometry, materials and textures with the cached original; `loadTexture`/
  `loadClip` return the one shared object. Consequences: changing a material on one copy changes it
  on all, and you never dispose a loaded texture yourself. `cachingStrategy: CachingStrategy.Nothing`
  on `loadGgGlb` loads a private, uncached instance instead (parsed again on every load).
- **A copy you change per instance needs copies of its own** - a car painted per player, a prop
  that fades out on its own, a mesh whose vertices you edit. Ask for them with the `unique` option
  (`loadModel` and `loadGgGlb`, props included) or call `makeUnique` on a 3D display object later;
  never clone the native materials/geometry by hand, since `dispose()` then neither frees your
  copies nor knows the cached originals are no longer used by this copy:

  ```typescript
  const car = await world.loader.loadModel('assets/car', { unique: 'materials' });
  // or, on any 3D display object: entity.object3D.makeUnique('materials');
  ```

  `'materials'` (the default) copies the materials, `'meshes'` also the geometry, `'all'` also the
  textures (for per-copy wrapping/filtering/offset; the image itself stays shared). The file is
  still parsed once - `unique` is not part of the cache key. The copy frees exactly what it got
  copies of when disposed and never touches the cached original; calling `makeUnique` again with
  the same or a lower level does nothing. Do it before changing anything, and before `clone()`ing
  the object yourself if those clones should share the copies.
- **An asset is freed when nothing holds it anymore.** A level holds what it loaded until it is
  removed; a `MapGraph` chunk until it unloads; an entity built with `world.loader.createEntity`
  until it is disposed. Anything you load directly is held until `world.dispose()`, unless you pass
  a scope and release it earlier:

  ```typescript
  const scope = world.loader.createAssetScope();
  const boss = await world.loader.loadGgGlb('assets/boss', { scope });
  // ... once the boss fight is over and its entities are removed:
  scope.release();
  ```

  Dispose the entities made from an asset before releasing its scope, not after.
- **A load that fails rejects, and is not cached**: the next call for the same asset fetches again.
  `isTransientLoadError(error)` (core) tells a failure worth retrying - no connection, a download
  that stalled, an HTTP 408/429/5xx answer - from one that isn't (a 404, a file that doesn't parse);
  a non-2xx answer rejects with an `HttpStatusError` (`url`, `status`). A download is given up as
  stalled, with a `TimeoutError`, when no response or no further bytes arrive for 30 s; a slow one
  that keeps delivering is never cut off. `world.loader.fetchStallTimeout` (ms) changes that, `0`
  waits forever. `audioScene.factory.loadClip(url)` (`@gg-web-engine/audio`) behaves the same.

Another world has its own cache: two worlds showing the same model each fetch and decode it (the
browser's HTTP cache normally spares the second download).

## Screens: menu, loading, game, pause

`ScreenManager` and `Screen` (in `@gg-web-engine/core`) structure an app as a stack of screens.
Each screen is a DOM layer over which it has full control; the game is usually the only screen with
a world.

```typescript
const screens = new ScreenManager();
screens.push(new MenuScreen());

class MenuScreen extends Screen {
  enter() {
    this.layer.innerHTML = `<button>Play</button>`;
    this.layer.querySelector('button')!.onclick = () =>
      this.screens.push(new GameScreen('city'), { clearHistory: true });
  }
}

class GameScreen extends Screen {
  constructor(private readonly level: string) {
    super();
  }

  async enter(ctx: ScreenEnterContext) {
    const canvas = this.layer.appendChild(document.createElement('canvas'));
    const world = this.addWorld(new Gg3dWorld({ visualScene, physicsWorld })); // before anything can fail
    await world.init();
    // ... camera, world.addRenderer(camera, canvas) ...
    await world.loader.loadLevelFromUrl(`levels/${this.level}.json`, 'level', {
      onProgress: ctx.reportProgress,
      signal: ctx.signal,
    });
    world.addEntity(new MobileControls({ container: this.layer }));
    this.addTeardown(this.keyboard.bind('Escape').subscribe(down => down && this.screens.push(new PauseScreen())));
    world.start();
  }
}
```

- **Operations**: `push(screen, { clearHistory?, pauseBelow?, loadingView? })`, `replace(screen)`,
  `pop(count = 1)` (a positive integer, else it rejects), `popTo(screenOrClass)`,
  `reset([bottom, ..., top])`. Each is one transition and returns a promise for it; transitions run
  in request order. Screens that leave exit first, top down, then the new top screen enters; their
  layers stay up (inert) until the new screen or the loading view shows, so there is no blank frame.
  `clearHistory` makes the pushed screen the only one. `reset` builds a whole stack at once; the
  screens below its top enter later, when first uncovered. The promise resolves with `true` when
  its screen was shown, `false` when a later operation cancelled it.
- **Never `await` an operation inside a screen's own `enter()` or `exit()`** (a boot screen that
  `await`s `push(menu)`): the operation waits for the transition, which waits for that hook, and
  neither ends. Call it without awaiting - it runs right after.
- **A screen instance is used once.** Create a new one per push and give it its parameters through
  the constructor. `enter()` runs once, `exit()` once.
- **Loading**: while `enter()`'s promise is pending the screen's layer is hidden and, after
  `loadingDelay` (150 ms), the manager shows a loading view fed by `ctx.reportProgress` (a loader's
  `LoadProgress`, or a 0..1 number). `DefaultLoadingView` is the engine's loading screen (opaque
  backdrop, an animated CSS 3D cube, "Loading" and, once progress is reported, a bar); pass
  `loadingView: () => myView` (an object with `element`, `setProgress`, `dispose`) to the manager
  or to one push, or `null` for none. Once shown, the view stays at least `loadingMinDuration`
  (300 ms). An operation that removes a screen not shown yet cancels it: one that is loading is
  aborted (`ctx.signal`), one still waiting its turn is never entered - judged by the stack the
  queued operations lead to, so `push(a); push(b); pop()` cancels only `b`. "Back" during loading
  cancels the load: pass the signal to every load.
- **A failed `enter()`** removes the screen and shows the one below, and the operation rejects. A
  game that replaced the menu (`clearHistory`) leaves nothing below - give the manager
  `onEnterError: (error, screen) => new MenuScreen(...)` to show a screen in its place; the
  operation then resolves with `false` instead of rejecting.
- **Cleanup is registration, not code in `exit()`**: `addWorld(world)` and
  `addTeardown(fn | subscription | disposable)` as soon as the thing exists. The teardowns run in
  reverse and the worlds are disposed once the screen is off the page: after `exit()`, when the
  next screen or the loading view shows - which may be after the next screen's `enter()` started,
  so a leaving world briefly coexists with the next screen's loading. Until then the screen looks
  as it did (its worlds paused, input off), so a teardown that disposes a world rendering into the
  layer causes no blank frame; `layer.isConnected` is already `false` in a teardown. When
  `enter()` throws or is aborted the teardowns run at once, and `exit()` is not called at all. This
  is what makes menu → game → menu repeatable: every game session is a new screen with a new
  world, and the old one is gone completely, its WebGL context included (browsers allow only about
  16 at once).
- **A covered screen** (another one pushed on top) gets `onCovered()`, later `onUncovered()`. The
  manager makes its layer `inert`, switches `world.inputEnabled` off for its worlds (keyboard,
  the built-in controllers' mouse and direction inputs, pointer lock, the mobile-controls overlay)
  and pauses them, audio included. `pauseBelow: false` on the push keeps them running (an inventory
  over a live game). A world in a multiplayer session (`world.localPauseAllowed === false`, set by
  `@gg-web-engine/multiplayer` while joined) is never paused this way - the shared world goes on,
  only this player's input is off. A world you paused yourself is not resumed for you.
- **Keys**: `this.keyboard` is the screen's own `KeyboardInput`, running only while the screen is
  on top - use it for the screen's shortcuts (Escape, back). Gameplay keys stay on
  `world.keyboardInput`. `this.bindGamepadKeys()` in a menu screen's constructor or `enter()` has
  the gamepad press that keyboard too: d-pad or left stick are the arrows (held ones repeat), A is
  Enter, B is Escape, so a menu driven by `this.keyboard.bind('ArrowDown')` etc. works from a pad.
  A pedal or a trigger reported as an axis (one resting at an end, `GamepadInput.axisRest`) presses
  none of them, so a wheel base's pedals never move the selection; pass `{ sticksOnly: false }` to
  let one.
  Moving DOM focus or clicking the focused button on those keys is your handler's job. Keep the
  menu keys off a game screen (B is a gameplay button there) and bind only its pause key:
  `this.bindGamepadKeys({ Escape: 'b9' })` (Start). With the pointer locked the browser keeps Escape for releasing the lock,
  so a game that pauses on Escape also pauses on `pointerlockchange` when the lock is gone. An
  input you create yourself is not switched off for you: gate it on `world.inputEnabled$`, or
  start/stop it with `runWhileInputEnabled(world, until$, start, stop)`.
- **Focus**: key presses the focused HTML element uses itself don't reach the bindings: every key
  while a text `<input>`, `<textarea>` or `<select>` has focus (`KeyboardInput.externalFocusBlacklist`),
  only Enter and Space while a `<button>` (or an `<input>` button or checkbox) has
  (`KeyboardInput.externalFocusOwnKeys`) - the browser clicks it on those, every other key (Escape,
  WASD) passes. So a DOM pause menu focusing its Resume button still closes on a bound Escape, but
  Space bound to jump clicks a button left focused by a mouse click instead: call `button.blur()` in
  its click handler. `KeyboardInput.focusUsesKey(code)` tells the same for a listener of your own;
  `skipKeyDownsOnExternalFocus = false` on an input turns the skipping off.
- **Touch controls**: pass `container: this.layer` to `MobileControls`, so the overlay belongs to
  the game's layer and sits below any screen pushed on top. An on-screen pause button opening the
  pause screen is `new MobileControls({ container: this.layer, pauseButton: { onPress: () =>
  this.screens.push(new PauseScreen()) } })` - not the button's default, which pauses the world
  itself, and a world paused that way stays paused when the pause screen pops.
- **A screen can draw its UI with a renderer** instead of DOM: it creates its own world in `enter()`
  (a 2D world for a pause menu over a 3D game, with a transparent renderer on a canvas in its
  layer), registers it with `addWorld`, and never touches the game's world. Nothing requires both
  renderers in an app that doesn't do this. See "A 2D UI layer over the game's canvas" below.
- The manager adds a fixed, full-viewport container to `document.body` unless given `container`
  (which must be positioned). `screens.stack`/`top`/`stack$`/`busy$` expose its state.
- Declare `static readonly screenTypeName: string = 'MenuScreen';` on each screen class: the dev
  console's `screens` command prints it, where the class name would be minified in a production
  build (the same reason entities declare `entityTypeName`).

## A 2D UI layer over the game's canvas

A HUD or menu drawn with pixi over a 3D (or another 2D) game is a world of its own: a `Gg2dWorld`
with the pixi scene and no physics world (physics is optional), a renderer with `transparent: true`
on a second canvas stacked over the game's, a scene created with `pixelsPerMeter: 1` (one world
unit per screen pixel at zoom 1, instead of the default 100 that sizes game sprites), and a camera
whose `origin` is `'top-left'`, so world coordinates are canvas pixels with `(0, 0)` at the
top-left corner and y down. It runs on its own clock, so pausing the game world leaves the UI
running.

```typescript
import { Entity2d, Gg2dWorld } from '@gg-web-engine/core';
import { PixiGgWorld, PixiSceneComponent } from '@gg-web-engine/pixi';
import { Container, Sprite } from 'pixi.js';
import { firstValueFrom } from 'rxjs';

const ui: PixiGgWorld = new Gg2dWorld({ visualScene: new PixiSceneComponent({ pixelsPerMeter: 1 }) });
await ui.init();
const camera = ui.visualScene.factory.createCamera();
camera.origin = 'top-left';
const uiRenderer = ui.addRenderer(camera, document.getElementById('ui') as HTMLCanvasElement, {
  transparent: true, // the game shows wherever the UI draws nothing
});
ui.start();

// engine objects, placed in pixels
const score = new Entity2d({ object2D: ui.visualScene.factory.createText('0', { fontSize: 24, color: 0xffffff }) });
ui.addEntity(score);
score.position = { x: 16, y: 16 };

// raw pixi objects, for what the engine has no API for (pixi's pointer events, masks, bitmap fonts)
await firstValueFrom(uiRenderer.renderer.initialized$); // pixi's Application init is asynchronous
const menu = ui.visualScene.nativeContainer!.addChild(new Container());
const button = menu.addChild(new Sprite(await ui.loader.loadTexture('ui/button.png')));
button.position.set(40, 120);
uiRenderer.rendererSize$.subscribe(size => size && menu.position.set(size.x / 2 - 200, 0)); // re-layout on resize
```

- Stack the canvases with CSS (both `position: absolute`, the UI one later in the DOM or with a
  higher `z-index`). The UI canvas takes every pointer event over it: give it `pointer-events:
  none` when the game below needs them, and leave it on only while the UI itself is clickable.
- Leave `setEnvironment({ background })` unset on the UI scene: a background color or texture
  makes the layer opaque.
- `renderer.renderer.initialized$` (emits once, also to a late subscriber) is only needed before
  using pixi's own `application.renderer`; drawing, resizing and adding objects work before it.
  It errors with pixi's error when pixi can't start (its lazily loaded code failed to download, no
  usable WebGL), and the renderer then never draws: catch the rejected `firstValueFrom` to show the
  failure, or retry: `removeEntity(uiRenderer, true)`, then `addRenderer` on `replaceCanvas(canvas)`.
- Raw pixi objects in `nativeContainer` tie that part of the UI to pixi. Prefer the factory's
  text, primitives and textures (wrapped in an `Entity2d`) where they suffice.
- `camera.zoom` scales the whole UI around the top-left corner, e.g. to fit a UI authored at a
  fixed size: `uiRenderer.rendererSize$.subscribe(s => s && (camera.zoom = s.y / 720))`.
- In a `ScreenManager` app, the screen showing the UI creates this world in `enter()` and
  registers it with `addWorld`, like any other world.

## Touch devices: on-screen controls

`@gg-web-engine/mobile-controls` (a separate, optional package) overlays sticks and buttons on the
canvas on phones and tablets (see its package README for the full guide). One line covers every
built-in input controller in the world, present or added later:

```typescript
world.addEntity(new MobileControls()); // shown on touch-first devices only; enabled: true forces it
```

- It follows `GgCarHandlingController`/`CarHandlingController`,
  `PlayerCharacterController`, `PlayerCharacterController2d`, `FreeCameraController` and
  `ObjectGrabController` (grab/release and throw buttons next to the character's), showing the
  layout of whichever is `active` - so switching controllers by `active` (see "Common pitfalls")
  switches the touch controls too. `OrbitCameraController` handles touch drags natively, as does
  any controller's mouse-look without an overlay: `MouseInput` scales a finger's movement by its
  `touchSensitivity` option (3 by default) so a drag turns the view about as far as it does through
  the overlay's look area.
- Options pick a scheme per controller (`car: { steering: 'buttons' | 'stick' | 'tilt', pedals:
  'buttons' | 'stick' }`, `character: { movement: 'stick' | 'dpad', look: 'drag' | 'stick' }`) and
  adjust single controls (`placements`, `icons`, `hide`, `extra`). `inset: { left: -2, right: -2 }`
  (or one number) moves every control placed by numbers towards (negative) or away from the
  overlay's edges, in placement units - instead of restating every placement.
- A car controller of the game's own (an entity driving the vehicle's handbrake and gearbox by
  keys, around a bare `CarHandlingController` child for steering and pedals) gets handbrake and
  gear buttons through `car: { keys: { handbrake, gearUp, gearDown } }` - or a function of the
  controller returning them, called each time the layout is built (`controls.refresh()` after the
  game's keys change). The buttons press them on the `CarHandlingController`'s `keyboard`.
- `pauseButton: true` adds a pause button (top left) that pauses the world and resumes it on the
  next press; a game with a pause menu passes `pauseButton: { onPress: () => screens.push(new
  PauseScreen()) }` instead, since a `ScreenManager` resumes on close only a world it paused
  itself. `fullscreenButton: true` (top right) toggles fullscreen of the `container` and is hidden
  where fullscreen is unavailable (iPhone Safari). `toggleFullscreen(element?)` (standard and
  WebKit API, never throws) is exported for a button of your own - call it from
  `TouchButton.onTap` (the finger lifting), not `onPress`: a browser grants a touch the user
  gesture fullscreen needs on lift, not on press.
- `visible$: Observable<boolean>` shows the overlay only while it last emitted `true` (e.g. "in a
  car and no menu open"); hiding releases every held button, so no key stays pressed.
- An app's own keys get a button with `new TouchButton({...}).bindKey(world.keyboardInput, 'KeyF')`,
  added to a layout's `extra` or kept always on screen with `controls.addControls(...)`, on top of
  every layout.
- An app's own controller class gets a layout with `controls.registerLayout(MyController, factory)`.
  To be drivable by a stick, read movement from `DirectionInput.direction$` (a vector, keys
  and analog sources combined) rather than `output$`, which only reports the held directions -
  keys and on-screen buttons - not sticks, tilt or a gamepad.
- An app that embeds the canvas in a page, or uses the Fullscreen API, passes a positioned wrapper
  element as `container`; otherwise the overlay covers the viewport.

## Page CSS for a full-screen game

A game that fills the whole page, phones and tablets especially, makes the page unselectable in its
global stylesheet. Otherwise a long press on the HUD, a menu or the letterbox around the canvas
selects text or opens the phone's callout menu (copy/share/look up), and a stray mouse drag
highlights text outside the canvas:

```css
html,
body {
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}
/* fields the player types into or copies from stay selectable */
input,
textarea {
  -webkit-user-select: text;
  user-select: text;
}
```

- The engine doesn't apply this itself, because it doesn't own the page: an app that embeds the
  canvas in a page with text, forms or a chat wants that text selectable. What the engine creates
  handles itself: the canvas gets `touch-action: none` from `MouseInput`, the loading view and
  `@gg-web-engine/mobile-controls` are unselectable, and the dev console stays selectable under
  this rule.
- Text the player is meant to copy that isn't in an `input` (a room code, an error message) gets
  `user-select: text` on its own element. `user-select` isn't inherited, but an element left at
  `auto` under a `none` parent resolves to `none`, so the opt-out has to be on the element (or an
  ancestor below `body`).

## Multiplayer

`@gg-web-engine/multiplayer` makes a world shared between 2–8 peers (see its package README for the
full guide). The app-side shape:

```typescript
const net = new Network3dController({ transport: new WebRtcMeshTransport({ signaling, roomId }) });
world.addEntity(net);
await net.loadSharedLevel(levelJson, 'level', 'level.json'); // built by every peer itself
await net.connect();
const player = await world.loader.createEntity({ class: 'Player', name: `Player_${net.localPeerId}` });
world.addEntity(player); // runtime spawn: appears on every peer
net.possess(player); // this peer drives it; release(entity) gives it back
```

Rules of thumb:
- **Names are network ids.** Anything every peer builds itself (levels, seeded/streamed content) needs
  identical names everywhere - declare it shared (`loadSharedLevel`/`registerSharedLevel`,
  `markShared(entities)` right after creating them); per-peer things need distinct names (prefix the
  peer id). Seed per-chunk randomness from the room, never `Math.random()`.
- **Every peer sees every event; consequences happen once.** Gate gameplay reactions with
  `net.hasAuthority(entity, eventName, payload)` (level JSON `events` blueprints are gated
  automatically), remove shared things with `net.despawn(entity)`, share game state with
  `net.send(data)`/`appMessages$`, and give late joiners `net.joinState`.
- **Possession is game logic**: possess on entering a car / taking a control panel, release on
  leaving, and react to `possessionChanged$` (a race for the same seat is lost by one peer).
- Set `net.localPosition` to a function returning where the player is (`null` while spectating) -
  distance arbitration and zoning call it.
- **Room list and lobby**: don't build one on your own database code. `RoomDirectory` over
  `FirebaseLobbyBackend` (or `BroadcastChannelLobbyBackend` for two local tabs) lists rooms
  (`rooms$`: name, capacity, member count, meta, `joinable`) and `createRoom`/`joinRoom` gives a
  `Lobby` with atomic capacity, disconnect cleanup, `host`/`isHost$` (the senior member),
  host-written `state$`, `startMatch()` (locks `match.roster`, the room admits nobody until
  `endMatch()`), `setReady(round)`/`waitForReady(round, ms)`, `scheduleStart(round, at)`/
  `startsAt$(round)` on the shared `serverNow()` clock, and `writeResult(round, subject, value)`
  (first write wins). Pass `lobby.roomId`/`lobby.localPeerId` to the transport, build the game from
  `match.roster` (never from the live members), and `await net.waitForPeers(match.roster, ms)`
  before declaring ready - links open seconds after `connect()`. On `lobby.closed$` `'lost'` (the
  connection to the backend dropped) the player is out of the room.
- Custom entity classes take part by implementing `INetworkSyncable` (and `INetworkInputDriven` if a
  player drives them) - see `gg-engine-multiplayer`. Their payloads must be in **global
  coordinates**: convert local → global when capturing and global → local when applying, through
  the world's frame helpers (`world.toGlobalPoint`/`toLocalPoint`, `toGlobalDirection`/
  `toLocalDirection` for velocities, `toGlobalRotation`/`toLocalRotation`), reading the frame when
  you apply - or pass `world.frame` to `RigidBodyCorrection`/`MoverCorrection`'s `capture`/`correct`.
  Quantise what you send (`quantizeNetPosition`/`quantizeNetVelocity`/`quantizeNetRotation`).
  With the default identity frame (and in 2D) local is global, so this costs nothing until a frame
  is set.
- 2D worlds are meters too, so `Network2dController` uses the same defaults as 3D (`unitScale` 1).

## Framework integration

For Angular/React/Vue/vanilla wiring, the pattern is the same regardless of framework: create the
`GgWorld` in a lifecycle hook (`ngOnInit`/`useEffect`) once a canvas ref exists, and call
`world.dispose()` on teardown.

One canvas element hosts one renderer. Disposing a renderer (with its world, or
`removeEntity(renderer, true)`) releases the canvas's WebGL context right away - a page gets only
about 16, so a game creating a world per session would otherwise run out - and a released context
can't come back. An app that keeps one `<canvas>` in its layout for world after world passes
`replaceCanvas(canvas)` (from `@gg-web-engine/core`) to the next world's `addRenderer`: it puts a
blank copy (same id, classes, attributes, inline style) where the canvas was and returns it. Keep
the returned element (the old one is out of the page) and hand it to anything else that reads the
canvas. `addRenderer` throws, naming `replaceCanvas`, when given a canvas whose renderer was
disposed.

## Debugging with the dev console

Every `GgWorld` wires itself into one global command console (`packages/core/src/dev/`). This is
the preferred way to inspect or mutate a *running* game instance — including from a browser
automation session — instead of reverse-engineering bundled/minified internals through devtools.
Commands go through the game's own public API (entity `.position`/`.rotation` setters, world
getters, etc.), so they can't desync physics from rendering the way poking a raw property would.

`GgStatic` is a development aid, not part of the game-facing API: nothing in the engine depends on
it, and no engine feature is reachable only through it. Use it while developing; keep it out of a
production build. Its commands move, spawn and retune anything in the world, so shipping it hands
players a cheat console.

### Turning it on

```typescript
import { GgStatic } from '@gg-web-engine/core';

if (process.env.NODE_ENV !== 'production') {
  GgStatic.instance.devConsoleEnabled = true;
}
```

Guard every reference to `GgStatic` with a condition the bundler resolves at build time, as above
(or `import.meta.env.DEV` under Vite): the engine never imports `GgStatic` itself, so the app's own
references are the only ones there are, and a production build has none left. A runtime check (a
query flag, say) leaves the console reachable in production and only hides it.

This does two independent things:
- Enables the backquote (`` ` ``) key to toggle the visual console UI (`gg-console.ui.ts`) — a
  draggable panel with input, scrollback, ↑/↓ command history, and tab-style autocompletion.
- Creates the `GgStatic` singleton and publishes it as `window.ggstatic`. Note this second part
  happens from *any* access to `GgStatic.instance` (e.g. `GgStatic.instance.showStats = true`),
  with or without `devConsoleEnabled`. Until some access happens, worlds queue their per-world
  command registration on a `ggstatic_added` window event, so touch `GgStatic.instance` once
  early (before or right after creating the first `GgWorld`) if you want per-world commands
  registered from the start.

### Driving it headlessly — this is what an agent should use

`window.ggstatic` is a real scriptable object; the visual panel is just one frontend for it. From
a browser automation tool (e.g. `claude-in-chrome`'s `javascript_tool`, or plain DevTools),
evaluate:

```javascript
await window.ggstatic.console('set_position player 10 0 5')                        // one line, same parsing as the UI input box
await window.ggstatic.runConsoleCommand('set_position', ['player', '10', '0', '5']) // same, pre-split args
```

Both resolve to a string (HTML with color `<span>`s, as shown in the visual console; strip tags
if consuming it programmatically). Neither call needs `devConsoleEnabled` true, the backquote key,
or the panel visible — they work as soon as `window.ggstatic` exists.

### Built-in commands

Global (always available): `commands` (list all available commands), `help NAME` (print a
command's doc string), `worlds` (list worlds and the backends each runs on), `world [name]`
(select the active world, then print it: name on the first line, then its backends - each scene's
`backendName`, e.g. `three`/`rapier3d`/`webaudio` - clock state, time scale, entity counts —
world-scoped commands only run while their world is selected; `GgWorld.documentWorlds` lists all
worlds and the first one created is auto-selected), `stats_panel [0|1]`, `debug_panel [0|1]`,
`bind_key CODE COMMAND [args...]` / `unbind_key CODE` (bind a command to a keyboard key —
handy for a cheat-code hotkey).

Per-world, registered by the base `GgWorld` (so identical for `Gg2dWorld`/`Gg3dWorld`):
`timescale [float]`, `fps_limit [int]`, `renderers`, `debug_view [0|1] [rendererName]` (physics
wireframe overlay), `performance [avg|peak] [sampleCount] [hierarchy]` (`hierarchy` groups
entities by parent, so the cost of many small entities under one group adds up to one row), and three **generic, dimension-agnostic
entity commands that need no game-rules knowledge**:

- `entities [nameFilter?]` — list every entity's name and class in the selected world (`children`
  is already a flat list, nested entities included), optionally filtered by a substring. An entity
  with no explicit `name` reads as `ClassName_0`/`ClassName_1`/... here rather than an opaque
  `e0x7` - see "Every custom entity class needs `static readonly entityTypeName`" above - so an unreadable name in
  this listing is a signal the class producing it is missing the tag.
- `entity NAME` — dump one entity's class, active/visible flags, position/rotation (if it has
  any — printed generically via duck-typing, so this works for both 2D and 3D entities), parent,
  and children names.
- `remove NAME [dispose=0|1]` — `world.removeEntity`, dispose defaults to on.
- `step [ms]` — advance the world clock by exactly one manual tick of `ms` milliseconds (default
  `1000/120`, about 8.33), for frame-by-frame physics debugging. Only works while the world is
  paused (`timescale 0`) — it rejects otherwise, since stepping and letting the clock run freely
  don't mix. `worldClock.elapsedTime` genuinely advances by `ms` (never throttled by `fps_limit`),
  so anything keyed off elapsed time — animation mixers, tweens/lerps, child clocks from
  `world.createClock()` — progresses correctly frame by frame; the world just stays paused (no
  automatic ticking resumes) until you explicitly raise `timescale` again.

`Gg2dWorld`/`Gg3dWorld` each additionally register their own copies of a few commands whose
argument *shape* differs by dimension (mirroring how `addPrimitiveRigidBody` and its position/
rotation args already differ) — same command names, different parsing:

- `gravity` — 3D takes a `z` scalar or a full `x y z` vector (default `0 0 -9.82`); 2D takes a `y`
  scalar or `x y` (default `0 9.82`, screen Y down); m/s² in both. Rigid bodies and
  `CharacterController(2d|3d)Entity` characters without a `gravity` option follow the new value at once.
- `set_position NAME X Y [Z]` — teleport any named entity that has a `.position` (3D takes
  `X Y Z`, 2D takes `X Y`). This is the generic "teleport" command — it works on *any* named
  entity, not just a "player", since it goes through the same `Entity3d`/`Entity2d` position
  setter gameplay code uses, keeping physics and rendering in sync.
- `set_rotation NAME ...` — 3D accepts either 3 numbers (Euler angles, radians, converted via
  `Qtrn.fromEuler`) or 4 (a raw quaternion `x y z w`); 2D takes a single angle in radians.
- `spawn SHAPE X Y [Z] [bodyType=0|1|2|3|static|dynamic|kinematic_pos|kinematic_vel]` — drop a
  default-sized primitive rigid body at a point for probing physics/collisions without touching
  game code. 3D shapes: `BOX|SPHERE|CYLINDER|CONE|CAPSULE|PLANE`; 2D shapes:
  `BOX|CIRCLE|CAPSULE|CONVEX_HULL|POLYGON`. `COMPOUND` is deliberately excluded from the spawner
  in both dimensions - unlike every other shape, it has no single sensible "default size" (its
  `children` array is open-ended), so it isn't wired into either `spawn` command; reach for
  `addPrimitiveRigidBody` directly (or a level JSON `"Primitive"` entity - see `gg-engine-level-json`)
  to spawn one. `bodyType` defaults to `dynamic` (falls under gravity);
  numeric shorthand: `0`=static, `2`=kinematic_pos, `3`=kinematic_vel.

Both worlds also register `player_spawn` for a default controllable character, gated on a physics
world and at least one renderer already being present; 3D adds `player_mode`:

- `player_spawn X Y Z` (3D) / `player_spawn X Y` (2D) — spawn a default player character (a 0.4 m
  radius / 1 m centersDistance capsule, WASD/arrows movement, mouse-look in 3D) at that world-space
  position (Z-up in 3D, so `Z` is height off the ground), controlling the first renderer's camera.
  Prints the spawned controller entity's name (the "controlled by" part of the output) — that name
  is what `player_mode` below needs.
- `player_mode NAME first-person|third-person` (3D only) — switch the named
  `PlayerCharacterController` entity (`NAME` from `player_spawn`'s output) between first- and
  third-person view.

Pausing is already covered by `timescale 0` (and the underlying `world.pauseWorld()`/
`resumeWorld()` methods) — there's no separate `pause`/`resume` command. `timescale 0` + `step`
together give a full pause/frame-advance/resume debug loop: `timescale 0`, then `step` as many
times as needed, then `timescale 1` (or whatever the original scale was) to resume normally.

Beyond these, there is **no built-in game-specific introspection** (health, inventory, win
conditions, "the player" as a concept distinct from any other named entity) — that state is
app-specific, so it's on the app (or the debugging agent) to register whatever verb the debugging
session needs, per "Registering your own commands" below.

### Registering your own commands

`GgStatic.instance.registerConsoleCommand(world, name, handler, doc?)`:
- `world`: a specific `GgWorld` instance scopes the command to it (only runs/shows up while that
  world is selected — the common case for a single-world app); `null` registers a global command.
- `handler`: `(...args: string[]) => Promise<string>` — args are whitespace-split from the raw
  input; the resolved string is what gets printed/returned. Throw to report an error (rendered in
  red by the UI).
- `doc`: shown by `commands`/`help` — write one; it's the only way a later session (human or
  agent) discovers the command's argument shape without reading source. Both `doc` and the
  message of any thrown `Error` are pasted straight into the console panel's `innerHTML` (see
  "Common pitfalls" below for why that rules out `<...>`-style placeholders).

```typescript
GgStatic.instance.registerConsoleCommand(
  world,
  'give_item',
  async (...args: string[]) => {
    const player = world.getEntityByName('player') as PlayerEntity; // this game's own entity class
    const [itemId, countArg] = args;
    if (!itemId) throw new Error('usage: give_item ITEM_ID [count=1]');
    player.inventory.add(itemId, countArg === undefined ? 1 : +countArg);
    return `gave ${countArg ?? 1}x ${itemId}`;
  },
  'args: [itemId, count?]; add an item to the player inventory',
);
```

This is the pattern for anything genuinely game-specific — the engine has no idea what an
"inventory" is, so a command like this can only live in app code. Positioning entities, by
contrast, doesn't need a custom command at all: `set_position`/`set_rotation` above already work
on any named entity, including the player.

### Two ways to use this while debugging as an agent

1. **Temporary, source-free** — for a one-off session (e.g. "why does the player fall through the
   floor at this spot"), don't edit the app's source at all: call `registerConsoleCommand` (and/or
   `world.getEntityByName`, `window.ggstatic.selectedWorld`, `GgWorld.documentWorlds`) straight
   from `javascript_tool`/DevTools to close over whatever entity you need and add the missing verb
   as a console command on the spot — reach for this once the built-in `entities`/`entity`/
   `set_position`/`set_rotation`/`spawn`/`step` commands above aren't enough, e.g. a probe that
   needs to read a game-specific field. This is far faster and more reliable than reverse-engineering the
   game's internal class names/state shape by hand — it reuses the
   entity's real `.position`/method API instead, so physics and rendering stay in sync exactly as
   they would from normal gameplay code.
2. **Permanent cheat codes** — a genuinely reusable debug affordance (`give_item`, `noclip`,
   `set_health`, `skip_level`) is worth registering in the app's own bootstrap/entity code
   permanently, gated the same way as `devConsoleEnabled` (dev build / query flag / env check), so
   it's available every session without re-registering by hand. Pair with `bind_key` if a hotkey
   is more convenient than typing the command.

## Common pitfalls

- Defining a custom entity class without `static readonly entityTypeName: string = 'ClassName';` -
  see "Every custom entity class needs `static readonly entityTypeName`" above. Easy to miss since nothing fails to
  compile or run without it; the only symptom is an opaque `e0x7`-style name for any instance the
  app doesn't explicitly name, instead of a readable `ClassName_0`.
- Forgetting `await world.init()` before calling `.factory`, `.addRenderer`, etc. (adapters throw
  "not initialized" errors by design — see e.g. `AmmoWorldComponent.factory` getter).
- Passing a canvas element that isn't attached to the DOM yet when calling `addRenderer`.
- Handing the next world the canvas a disposed world drew on: its WebGL context is gone, and
  `addRenderer` throws. Use `replaceCanvas(canvas)` (see "Framework integration").
- Subscribing in `onSpawned` without ending the subscription on removal - every re-add then runs
  the handler once more per tick. Use `this.onTick(...)`/`this.whileSpawned(obs)` (see
  "Subscriptions that end with the entity").
- Mixing 2D and 3D packages, or mismatched `@gg-web-engine/*` versions across packages.
- Typing `world` as a single adapter's world alias (e.g. `ThreeGgWorld`) when the code actually
  uses *both* halves concretely — compiles, but silently erases the untyped half back to the
  generic interface. (A single-adapter alias is correct, not a mistake, when the code is meant to
  stay agnostic on the other half — see "Typing the world..." above.) Use `TypedGg3dWorld`/
  `TypedGg2dWorld` when both concrete sides are actually needed.
- Not disposing entities/world (`world.removeEntity(entity, true)`, `world.dispose()`) — native
  physics engines (Ammo/Rapier WASM) leak memory if handles aren't explicitly destroyed.
- Reaching into `world.visualScene.nativeScene`/a physics world's native handle and calling the
  adapter's native `add`/`remove` yourself, with a cast to the concrete adapter class to get there.
  Call `component.addToWorld(world)` / `removeFromWorld(world, dispose?)` on the component itself
  instead — every display object/renderer/rigid body/trigger/audio source component already
  implements this (see "Adding a loose component to the world without an entity" above), needs no
  adapter-specific cast on either side, and is what `Entity3d`/`Entity2d.addComponents` calls
  internally anyway.
- Assuming identical simulation across physics/render backends — every backend honors the same API,
  but the libraries underneath differ: character sliding, vehicle feel, sleeping, CCD and kinematic
  bodies all behave per backend (the engine's GitHub README, FAQ "Do all physics backends behave the
  same?", lists the known differences). Tune physics on the backend the app ships with, check the
  specific adapter's source under `packages/<adapter>/src` when a capability seems missing, and
  consult `milestones.md` for known gaps before assuming a bug.
- Overriding `MapGraph3dEntity.loadChunk` to do more per-chunk work after `await super.loadChunk(node)`
  (loading props, signs). By then the chunk is already in `loaded` and no longer loading, so it can
  unload while the override awaits, and whatever the override then adds (`loaded.set`,
  `addChildren`, `attachToChunk`) brings back a chunk that is gone: an entry without its terrain
  that never loads again, or a second copy. Override `prepareChunk(node, loaded, entities, signal)`
  instead: it is awaited before the chunk joins the world, may change the loaded entities, and the
  entities it returns are added with the chunk and disposed when it unloads.
- Treating a `MapGraph3dEntity` chunk that failed to download as lost. A load that failed on the
  network (`isTransientLoadError`: no connection, a stalled download, an HTTP 408/429/5xx answer -
  the GLB, its `.meta`, a texture or a fetch in `prepareChunk`) is a `console.warn` and is retried
  with a growing delay (1 s doubling to 30 s: options `retryDelay`/`maxRetryDelay`, off with
  `retryNetworkFailures: false`) while the chunk stays within `loadDepth`, at once on the window's
  `online` event; `chunkLoaded$` fires when it finally loads. Any other failure (a broken file,
  `prepareChunk` throwing) still reaches the app's unhandled rejection handler. Use
  `isTransientLoadError` too when the app retries loads of its own.
- Taking `MapGraph3dEntity.initialLoadComplete$` for "the ground is there". It turns `true` once
  the first batch of chunks has settled, and a chunk of it that failed on the network counts as
  settled (the flag never waits for a connection): offline at spawn, it turns `true` with nothing
  loaded. Before dropping a player or a car onto the map, check `mapGraph.retryingChunks` (the
  chunks in range still missing for want of a connection) or `mapGraph.loaded`, and subscribe to
  `chunkLoadFailed$` (`{ node, error, retryIn }`, `retryIn` the delay of the planned retry or
  `null`) to tell the player the connection is gone; `chunkLoaded$` reports each chunk arriving.
- Writing `<...>`-style argument placeholders (`<name>`, `<x>`) into a console command's `doc`
  string or thrown `Error` message. The console panel renders both via raw `innerHTML`
  (`gg-console.ui.ts`), so `<name>` parses as an (unknown, self-closing) HTML tag and its text is
  silently swallowed — the user sees `usage: give_item` with nothing after it, not
  `usage: give_item <itemId>`. Every built-in command's `doc`/usage text uses bracket-free
  placeholders instead (`NAME`, `X`, `Y`, `Z`, `ITEM_ID`, `ANGLE_RADIANS`, or a bare
  `first-person|third-person` choice list) — follow that convention for your own commands, and
  reserve real `<...>` only where you deliberately want actual HTML (e.g. `bind_key`'s doc string
  links to a key-code reference with a real `<a href=...>` tag).
- Naming a new console command as a suffix extension of an existing one's prefix, e.g. adding
  `spawn_player` alongside the existing `spawn` (both worlds register `spawn`). Tab-autocomplete
  (`gg-console.ui.ts`) resolves a partial input to the *shortest* registered command that starts
  with it, so typing `spawn` and hitting Tab (or having it auto-complete as you type) locks onto
  `spawn`, not `spawn_player`, even if `spawn_player` was the intended target. Prefer a name that
  doesn't share a common prefix with an unrelated existing command — this is why the built-in
  player-spawning command is `player_spawn`, not `spawn_player` (it now shares the harmless
  `player_` prefix with `player_mode` instead, where either full command is short enough that
  autocomplete resolving to the wrong one isn't a practical problem).

## Reference material

- Root `README.md` — quickstart, feature overview, integrations list.
- `https://andygura.github.io/gg-web-engine/` — the docs site: guides (`/learn/`), the API reference
  generated from the doc comments (`/api/`), the examples with their tags, and the changelog with each
  release's API changes.
