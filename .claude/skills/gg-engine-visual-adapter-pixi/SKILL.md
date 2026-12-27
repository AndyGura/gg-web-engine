---
name: gg-engine-visual-adapter-pixi
description: Known, already-solved implementation pitfalls specific to packages/pixi (the pixi.js v8 2D rendering adapter) - the hand-rolled cloneContainer/copyContainerState since Container has no clone(), stroked/tinted primitive representation, the background-color-resets-alpha quirk, TilingSprite parallax layers positioned per renderer, several renderers sharing the world container (pixi's change flags are shared between renderers), AnimatedSprite.update reading only ticker.deltaTime, decoding textures without the page-global Assets cache, prepare() via texture.initSource, Application.destroy() before init() resolves, the replaying initialized$ and its error when pixi's init fails, the camera origin in render(), no drawing while the WebGL context is lost, scale relative to a sized sprite's built size, and the jest setup (a babel-jest transform loads the real ESM-only pixi.js; unit specs still mock it). Use when fixing or extending packages/pixi itself, not when building a new rendering adapter from scratch (see gg-engine-visual-adapter for the general contract every adapter implements).
---

# packages/pixi implementation notes

This file is `pixi.js`-specific history: real issues hit and fixed while building and maintaining
`packages/pixi`, so the next agent touching this package doesn't rediscover them. The general
contract every rendering adapter satisfies (which interfaces to implement, the TypeDocRepo, the
`removeFromWorld(dispose)` rule, `package.json` conventions, how a new adapter is wired into the
repo) lives in `gg-engine-visual-adapter`; read that first if you're new to the adapter pattern,
then come here for what is particular to pixi.js v8.

## Meters and `pixelsPerMeter`

The world is in meters; `PixiSceneComponent({ pixelsPerMeter })` (default 100, a positive number,
readonly `scene.pixelsPerMeter`) is the scene's texel density: the screen pixels a meter covers at
camera `zoom` 1, and the texels of an image that fit in a meter. Everything that holds it gets it
from the scene's factory (`PixiFactory.pixelsPerMeter`, a getter reading the scene - the factory is
a field initializer of the scene, so it can't copy the value at construction; a factory without a
scene takes it as its second constructor argument, default 100): `createCamera()`,
`createText(...)`, `createParallaxLayer(...)`, `createParticleSystem(...)` all pass it into the
component (`PixiCameraComponent`, `PixiTextComponent`, `PixiParallaxLayerComponent`,
`PixiParticleSystemComponent` each take it as a trailing constructor parameter defaulting to 100,
and pass it on in `clone()`), and `PixiPhysicsDebugView` reads `world.visualScene.pixelsPerMeter`.

The rule for every native object: **build it in pixel space, give it a base scale of
`1 / pixelsPerMeter`**. A `Graphics` shape is drawn at meters times `pixelsPerMeter` with the stroke
width in pixels, then scaled down (in `PixiFactory.paint`); a text is rasterized at its `fontSize`
pixels and scaled down; an animated sprite's frames are texels and the sprite is scaled down; a
textured or plain `BOX`/`CIRCLE` sprite is sized in meters outright through `sprite.width/height`
(its native scale, which comes to the same). Building a `Graphics` straight in meter coordinates
is wrong: pixi tessellates circles and strokes from the path's own numbers, so a 0.1-radius circle
comes out as a polygon of a few segments and a 1-wide stroke is a meter wide. `getBoundings()`
(local bounds through the object's and its ancestors' transforms up to the world container) and
`getLocalBoundings()` (local bounds times `baseScale`) therefore come back in meters, and `scale`
stays relative to the built size.

`PixiRendererComponent.render()` scales the world container (and the debug container) by
`camera.zoom * scene.pixelsPerMeter`. The scene's value is the only source: the renderer writes it
to `camera.pixelsPerMeter` on construction and before every frame (the camera is a swappable public
field), so `PixiCameraComponent.worldToScreen`/`screenToWorld` always convert with the factor that
is drawn; the factory's value the camera is built with only holds until a renderer draws through
it. A HUD world in canvas pixels is `new PixiSceneComponent({ pixelsPerMeter: 1 })` with a
`'top-left'` camera.

## Primitives, materials and text

- An untextured shape is a tinted `Texture.WHITE` sprite when that's enough (cheap), but a
  `stroke: { color, width }` outline can't be drawn that way, so an untextured stroked `BOX` becomes
  a `Graphics` rect. `color` fills an untextured shape and tints a textured one. In a `COMPOUND`
  `opacity` is applied once on the container, not again on every part, or the parts multiply it.
  A `COMPOUND`'s container has scale 1 and its children sit at their `position` in meters, each
  carrying its own base scale.
- `tint` maps to `Container.tint`, `opacity` to `alpha`; both are inherited by children.
- `createTextureFromCanvas(canvas, options?)` is `Texture.from(canvas)`; the options helper is
  shared with `packages/three` (`utils/texture-options.ts` there). `loadTexture(url, { filter })`
  maps `filter` onto `texture.source.scaleMode` - the source is shared by every texture of that
  image, which pixi's `Assets` cache hands out per url.
- `PixiTextComponent` (`createText(text, style)`) rebuilds the native style object from the merged
  `Text2dStyle` on every `setStyle(partial)`, so a field set earlier is never lost.
- `PixiFactory.createPrimitive` passes its own `material` parameter verbatim into every
  `PixiDisplayObjectComponent` it constructs (not the fully-resolved material - an auto-picked random
  color reads back as `{}`), and only when given, so `isMaterialReadable2d`'s field-presence check
  reports "no capability" for `createAnimatedSprite`'s output.

## Cloning and nesting

pixi has no generic `Container.clone()`, so `src/utils/clone-container.ts` rebuilds each kind of
native object the package creates (`cloneContainer`, sharing only textures), and a component
subclass with its own constructor arguments or state overrides `clone()` to return its own class
(`copyContainerState` copies transform, tint, opacity and children onto a native object the
subclass built itself). **A new kind of native object the package starts creating needs a branch in
`cloneContainer`**, which otherwise copies it as an empty `Container`.

`addChild`/`removeChild` are `Container.addChild`/`removeChild`; `dispose()` is
`destroy({ children: true })` so nested children go with the parent. `name` is the native
`Container.label` (copied by `copyContainerState`), and `popChild(name)` detaches the first child
with that label and wraps it in a new `PixiDisplayObjectComponent`. **pixi.js 8 labels every
object built without an explicit label with its class name** (`new Graphics()` is `"Graphics"`,
a `Sprite` `"Sprite"`, `Mesh`, `TilingSprite`, ...). That is not a name: core's `Entity2d` adopts a
named display object's `name` as its own world-unique entity name, so two unnamed primitives of
one kind would make `GgWorld.addEntity` throw a name collision. The component's constructor
clears such a default label (the `PIXI_DEFAULT_LABELS` set next to the class), so `name` reads
`''` until something names the object; a new kind of native object the package starts creating
needs its pixi default label added to that set (grep `label: "` under `pixi.js/lib/scene`).

## Scale and bounds

An untextured `BOX` (a tinted `Texture.WHITE` sprite) and a textured `BOX`/`CIRCLE` get their size
in meters from the native sprite's `scale` (`sprite.width = ...` writes it); every other native
object's scale is `1 / pixelsPerMeter` (see "Meters and `pixelsPerMeter`").
`PixiDisplayObjectComponent` records that native scale at construction as `baseScale` and
reads/writes `scale` relative to it, so every primitive starts at `scale = { x: 1, y: 1 }` and
`scale = { x: 2, y: 2 }` doubles it, as in three. `clone()` passes `baseScale` on, since the cloned
native object already carries any scale the app set - a subclass with its own `clone()`
(`PixiAnimatedSpriteComponent`) must do the same, or a scaled source's copy reads `scale` 1;
`PixiTextComponent.clone()` builds a fresh text (base scale set) and copies the native state over
it, which comes to the same. `getBoundings()` is **not** `Container.getBounds()`: that goes up to the
stage, and the world container in between carries the renderer's `zoom * pixelsPerMeter` scale and
camera pivot once a frame has been drawn (and keeps it), so it would come back in canvas pixels
offset by the camera - 100x off at the defaults, and invisible to a test without a renderer. It
takes `getLocalBounds()` through the object's own `localTransform` and every ancestor's, stopping
at the world container, which `PixiSceneComponent.init()` registers in `utils/world-container.ts`'s
`WeakSet` (`markWorldContainer`/`isWorldContainer`) so a display object can tell where its world
frame ends without knowing the scene. `boundsArea` is only a user-set override and is usually
`undefined`. Regression: `test/pixi-display-object-bounds.spec.ts`. `getLocalBoundings()` is `Container.getLocalBounds()` multiplied by `baseScale`: pixi's
local bounds leave out the container's whole own transform, native scale included, which for a
sized sprite is its built size (a `BOX` would measure 1x1) and for a pixel-space drawing its pixel
size. pixi already skips children with `visible = false` there (not the root). A child nested under
a sized sprite sits in the sprite's native frame and so is magnified by `baseScale` when drawn;
multiplying the local bounds by it matches what is drawn.

## Draw order, backdrops and parallax layers

- The scene's world container is created with `sortableChildren: true`, and
  `IDisplayObject2dComponent.zIndex` maps to the native `zIndex`.
- `PixiRendererComponent.render()` applies the scene environment every frame. A background color
  sets `renderer.background.color` only when it changed: **pixi v8's color setter also resets the
  background alpha to opaque**, so the renderer re-applies the alpha it was created with right
  after. With no environment color it never writes to `renderer.background`, so pixi-native options
  such as `backgroundAlpha` passed through the renderer options stay in effect. A background texture
  becomes a `Sprite` at stage index 0, behind the world container.
- `PixiParallaxLayerComponent` is a `TilingSprite` in the world container (so it sorts by `zIndex`
  against everything else) with native scale `1 / pixelsPerMeter`. The scene tracks its layers in
  `parallaxLayers`, and each renderer positions every layer for its own camera right before drawing
  - `PixiRendererComponent.render()` calls `updateView(cameraPosition, halfExtent)` in meters, with
  `halfExtent = hypot(width, height) / 2 / (zoom * pixelsPerMeter)` on both axes so a rotated
  camera stays covered. `updateView` converts the center, half extent and `offset` to pixels and
  works in the sprite's own pixel space, where a tile is `texture.width * scale` texels: per axis,
  the texture's origin is `offset + camera * (1 - parallax)`; a repeating axis spans the whole view
  with `tilePosition = (origin - viewStart) mod tileSize`, a non-repeating one is placed at the
  origin one tile wide. `TilingSprite.width`/`height` are the tiling area in local (pixel) units,
  independent of the sprite's scale; only `position` is set back in meters.

## Several renderers on one scene (split screen)

A scene has one world container, and a pixi container has one parent. So each
`PixiRendererComponent.render()` puts the world container on its own stage right before drawing
(`takeWorldContainer`: index 0, or 1 above a background sprite, below the physics debug container).
`removeFromWorld` and `dispose` take it off their own stage only, and `dispose` has to, since
destroying an application destroys its stage's children.

pixi.js 8 keeps each display object's GPU data per renderer (`_gpuData[renderer.uid]`), but the
flags saying the object changed are shared, and the first renderer to draw it clears them
(`didViewUpdate`, a text's `_didTextUpdate`, a `GraphicsContext`'s `dirty`). The other renderer
would keep the old texture or shape, and show an `AnimatedSprite` frozen. So a renderer taking the
container onto its stage first calls `invalidateViewsChangedSince`
(`utils/shared-world-container.ts`). It raises those flags again on every object whose
`_didViewChangeTick` changed since this renderer last took the container (kept in a per-renderer
`WeakMap`), and gives particle containers a full upload. Taking the container also makes each
stage's render group rebuild its instructions: every frame with two renderers, and never after the
first frame with one.

Don't make the world container a render group (`isRenderGroup`). A render group has one
instruction set, built with one renderer's batchers, and the other renderer fails updating them
(`Cannot read properties of undefined (reading '_batcher')` in `validateRenderable`). For the same
reason `invalidateViewsChangedSince` makes every render group inside the container rebuild.

All of this relies on pixi internals. After a pixi.js bump, re-run the two-canvas check in headless
Chromium: one world, two renderers with different cameras, pixels read back after a texture swap,
a `Graphics` redraw, a text change and a screen-fixed parallax layer, then again with one renderer
removed. pixi's `multiView` (one renderer drawing to several canvases) would avoid all of it, at
the cost of one shared `Application` per scene. Regression: `test/pixi-split-screen.spec.ts`.

## Particle systems

`PixiParticleSystemComponent` (`createParticleSystem`) is a `ParticleContainer` with every
`dynamicProperties` flag on (`vertex`, `position`, `rotation`, `uvs`, `color`) - a particle's size
(scale), frame (uvs) and tint/opacity (color) all change per frame, and a flag left off makes the
container upload that attribute only on `update()`. `particleChildren` is filled directly from
`capacity` pooled plain `IParticle` records (`x`, `y`, `scaleX/Y`, `anchorX/Y`, `rotation`,
`color`, `texture`) truncated to the drawn count, then `container.update()`, instead of
`addParticle`/`removeParticle` churn. Things specific to pixi's particle pipeline:

- **`IParticle.color` is packed ABGR** (`alpha << 24 | blue << 16 | green << 8 | red`, forced
  unsigned with `>>> 0`), the same packing `Particle`'s `tint`/`alpha` setters produce; `tint` on a
  real `Particle` is BGR internally too.
- **Every particle of a container must share one texture source.** An atlas frame is a `new
  Texture({ source: base.source, frame: new Rectangle(...) })` sub-texture of the system's texture
  (its `frame` offset included, so a base texture that is itself an atlas region still works), one
  per distinct region cached on the component, destroyed with `destroy(false)` - never the source -
  when the texture is swapped or the system disposed. The whole image (region `0,0,1,1`) uses the
  base texture itself.
- **The anchor is pixi's own.** `anchorX`/`anchorY` are copied straight from `buffers.anchor`:
  both are fractions of the frame with a top-left origin, and pixi's particle vertex code offsets
  the quad by the anchor before the shader rotates it, so a sprite turns around its anchor. A
  record is reused for a different particle every frame, so the anchor is written every frame too,
  never only at pool creation.
- **The container is in pixel space** (native scale `1 / pixelsPerMeter`): `x`/`y` are the
  particle's position in meters times `pixelsPerMeter`, and sprite size is scale, `scaleX = size.x *
  pixelsPerMeter / texture.orig.width` (the frame's texel size), so a system without a texture draws
  `Texture.WHITE` (1x1) scaled to the size. `roundPixels` so rounds to whole texels - whole screen
  pixels at zoom 1 - and a user-set `boundsArea` is in that pixel space.
- **The blend mode is the container's `blendMode`** (`'normal'`/`'add'`/`'multiply'`), which is why
  core's 2D option type is limited to those three - `subtract` and the other advanced modes need
  pixi's optional advanced-blend-modes import and a filter pass.
- **`ParticleContainer` has no children and computes no bounds**; `getBoundings`
  (`Container.getBounds()`) reports its `boundsArea`, empty unless set, in world coordinates. It is not covered by `cloneContainer` - the component overrides `clone()`
  to build a fresh system from its options.
- A spec mocks `pixi.js` with a fake `ParticleContainer`/`Texture`/`Rectangle` (plus the empty
  classes `clone-container.ts` imports), see `test/components/pixi-particle-system.component.spec.ts`.

## Animated sprites

`PixiFactory.createAnimatedSprite(baseTexture, { frameWidth, frameHeight, clips })` builds a
`PixiAnimatedSpriteComponent` from a uniform-grid atlas (one row per named clip, `frameCount`
consecutive columns starting at column 0), slicing each frame as `new Texture({ source:
baseTexture.source, frame: new Rectangle(col * frameWidth, row * frameHeight, frameWidth,
frameHeight) })` - sharing the base texture's source rather than copying pixels. Set
`baseTexture.source.scaleMode = 'nearest'` once, before slicing, for a crisp look when a pixel-art
atlas is scaled up; every sliced sub-texture shares the same source, so one assignment covers all.

**`AnimatedSprite.update(ticker)` only ever reads `ticker.deltaTime`** (confirmed from pixi's own
source, not just its `.d.ts`). The component is driven by the engine's per-tick
`updateAnimations(deltaSeconds)`, never pixi's shared `Ticker`, so it synthesizes a throwaway
`{ deltaTime: deltaSeconds * 60 } as Ticker` (matching `deltaTime`'s "`1` == one frame at 60fps"
convention) instead of constructing a real `Ticker`. Construct the sprite with `autoUpdate: false`
(or the two-arg `new AnimatedSprite(frames, false)`) so `play()` never subscribes it to
`Ticker.shared` on its own.

## Loading and `prepare()`

- `textureFromData(blob, options)` decodes with `createImageBitmap` into an `ImageSource` of its own
  and never touches `Assets`: an `Assets.load` texture lives in a cache global to the page, shared by
  every world, with no owner to free it. `loadTexture(url)` (the url path) still uses `Assets.load`.
- `prepare(resource)` uploads through `renderer.texture.initSource(source)`, exposed by the renderer
  component as `nativeTextureSystem` (`null` until pixi's async `Application.init` is done). Don't
  use `renderer.prepare.upload`: it waits for a `Ticker.system` frame, which a background tab may
  never deliver, and the load would hang.

## Renderer lifecycle

A renderer can be disposed before its async native init has finished (a screen popped while its
world was still starting). pixi 8's `Application.destroy()` throws before `init()` resolves (its
resize plugin's `destroy` calls a function `init` sets up), and the late `init` would then create a
GL context nobody frees. `PixiRendererComponent.dispose()` therefore only marks itself disposed in
that case and the `init` callback destroys the application. Work deferred until init (`render`,
`resizeRenderer`, `setResolution`) goes through `afterInit`, `onInitialized$.pipe(take(1))`, never
`first()`: `dispose()` completes that subject, and `first()` errors on a subject completed without a
value.

`onInitialized$` is an `AsyncSubject`, exposed read-only as the public `initialized$` (plus the
`initialized` flag): an app waiting for `application.renderer` (its event system, a bitmap font)
may subscribe after init already finished, and a plain `Subject` would hand that subscriber only
the completion - `firstValueFrom` then rejects. An `AsyncSubject` replays its one value on
completion to every subscriber, early or late, still completes empty when `dispose()` comes first,
and errors every subscriber, early or late, when init fails. Apps reach it as
`world.addRenderer(...).renderer.initialized$`.

**pixi's init can fail.** `Application.init` rejects in the field: the environment chunk
`autoDetectRenderer` imports lazily (`browserAll`, through `loadEnvironmentExtensions`) not
downloaded on a flaky mobile connection ("Failed to fetch dynamically imported module", WebKit's
"Importing a module script failed"), or the WebGL renderer's own init throwing on a lost test
context (`getShaderPrecisionFormat(...)` null in `getMaxFragmentPrecision`). The init promise
therefore ends in a `.catch` after the init callback (so it also covers that callback throwing, e.g.
in the ticker teardown), which errors `onInitialized$` with the error: without it the rejection goes
to the app's global error handler while `initialized$` never settles, and an app awaiting it (its
loading screen) waits forever. `initialized` stays `false`, `render()` never draws.
`afterInit` subscribes with a no-op `error` callback: rxjs rethrows an error reaching a subscriber
that has none, asynchronously (`config.onUnhandledError`, else a `setTimeout` throw), which would
report the failure again for every deferred call - a `render()` per frame. pixi assigns
`application.renderer` and sets its plugins up only after `autoDetectRenderer` resolved, so a failed
init leaves nothing to destroy and `Application.destroy()` would throw: `dispose()` skips it, and its
`complete()` is a no-op on the errored subject. The specs check the handled rejection by running
under jest-circus, which fails a test during which a promise rejection goes unhandled, and rxjs's
unhandled errors with a `config.onUnhandledError` spy.

**Resolution.** `Application.init` gets `resolution: initialResolution` and `autoDensity: true`
whatever the resolution, so the canvas's CSS size is always the renderer size and only the
drawing buffer follows the resolution (without `autoDensity` a forced resolution of 2 would make
the canvas twice as large on the page). `setResolution(r)` is `renderer.resize(renderer.width,
renderer.height, r)`: pixi v8's three-argument `resize` keeps the screen size, resizes the canvas
source at the new resolution and emits the renderer's `resolutionChange` runner. Before init it
waits on `onInitialized$` like `resizeRenderer`, in call order, and is dropped by a `dispose()`
before init.

**Lost WebGL context.** `render()` returns before touching anything while
`(application.renderer as WebGLRenderer).gl?.isContextLost()` (a WebGPU renderer has no `gl` and
keeps drawing), as three.js does. pixi's `GlContextSystem` calls `preventDefault` on
`webglcontextlost` and on `webglcontextrestored` emits `contextChange`, which empties
`GlShaderSystem`'s program data, but `GlUniformGroupSystem` keeps its generated uniform sync
functions (keyed by uniform group signature + program key). A render while the context is lost
compiles the programs with `getProgramParameter(ACTIVE_UNIFORMS)` null, so their program data has
no uniforms ("Could not retrieve shader source", "Could not initialize shader"), and the cached
sync functions then throw on every frame (`Cannot read properties of undefined (reading 'value')`
/ `'location'`). Seen in production on Opera Mobile, Android 10, pixi 8.22.

## Camera origin

`PixiRendererComponent.render()` places the world container (and the physics debug container)
with `pivot = camera.position`, `scale = zoom * scene.pixelsPerMeter`, `rotation =
-camera.rotation` and `position` = the screen point the camera's `origin` names: the canvas center
for `'center'`, `(0, 0)` for `'top-left'` - read every frame, so a camera switched at runtime takes
effect on the next one. Parallax layers still get `camera.position` as their `updateView` center
(it is what their `offset + camera * (1 - parallax)` origin is defined against), with `halfExtent`
the whole diagonal over `zoom * pixelsPerMeter` instead of half of it when the origin is a corner,
so a square around that corner still covers the view at any rotation.
`PixiCameraComponent.worldToScreen`/`screenToWorld` are plain `(world - position) * zoom *
pixelsPerMeter` offsets (the renderer keeps `camera.pixelsPerMeter` equal to its scene's) that
ignore rotation and the origin: they match canvas pixels only for an unrotated `'top-left'` camera.

The physics debug view (`PixiPhysicsDebugView`) draws each body's shape as a `Graphics` built from
the shape in meters times `pixelsPerMeter`, stroked 1 px wide, scaled by `1 / pixelsPerMeter` and
placed at the body's position in meters - the same pixel-space rule as the factory, for the same
reason (stroke width and circle tessellation).

`dispose()` otherwise is `Application.destroy(...)` / `Container.destroy()`; `removeFromWorld(world,
dispose)` calls it when `dispose` is `true`. The renderer destroys with `{ removeView: !this.canvas }`:
a canvas the app passed in stays in the page (core's `replaceCanvas` swaps it for a blank copy before
the next renderer, which needs it to still be there), while a canvas pixi created itself is
removed. pixi's `GlContextSystem.destroy` loses the WebGL context either way (`loseContext()`), so
the canvas can't host another renderer.

## Testing (jest + jsdom)

`packages/pixi` needs `@types/offscreencanvas` as a devDependency and `"offscreencanvas"` in
`tsconfig.json`'s explicit `"types"` array (`["jest", "node", "offscreencanvas"]`): `pixi.js`'s own
`.d.ts` reference the `OffscreenCanvas` global, and an explicit `"types"` array replaces TS's
"auto-include everything under `node_modules/@types`" default, so leaving it out silently breaks
that ambient type.

**The real `pixi.js` loads under jest through a `babel-jest` transform.** `pixi.js` and several of
its dependencies (`earcut`, `@pixi/colord`, `tiny-lru`, ...) are ESM-only, which jest's CommonJS
runtime can't `require` from `node_modules` (`Must use import to load ES Module: .../earcut.js`).
`babel.config.js` (`@babel/plugin-transform-modules-commonjs`), a `"/node_modules/.+\\.m?js$":
"babel-jest"` transform and a `transformIgnorePatterns` carve-out listing those packages convert them
for the test run only, the same approach `packages/three` uses (see `gg-engine-visual-adapter-three`
for the `@babel/*` pins; pixi uses the same ranges). A pixi.js dependency that turns ESM-only in a
version bump fails with that same message naming it: add it to the carve-out. Transforming pixi.js
costs ~20 s on the first run (jest caches it afterwards). jsdom has no canvas backend and logs a
"Not implemented: getContext" error whenever pixi.js probes for one, so `test/jest-setup.ts` stubs
`HTMLCanvasElement.prototype.getContext` to return `null`; nothing in the suite draws.

`test/contract/pixi-contract.spec.ts` runs the shared 2D visual contract (see
`gg-engine-visual-adapter`) against the real `PixiFactory` - meter-sized primitives (a 0.1x0.2 m
box) with bounds allowed 0.02 m of padding, a pixel or two at the default 100 px/m (its optional
third argument `{ tolerance }` changes that). The contract only sees the factory, so the
meters-to-pixels mapping itself (a marker at 1 m sits 100 screen pixels from a top-left camera at
zoom 1, 200 at zoom 2; a 48x72 px atlas frame measures 0.48x0.72 m; text and clones keep scale 1)
is checked in `test/pixi-ui-world.spec.ts` with real containers and `Container.toGlobal`, and the
camera's `worldToScreen` arithmetic in `test/pixi-factory-textures.spec.ts`. The unit specs under `test/components/`
still replace `pixi.js` with small stand-ins (`jest.mock('pixi.js', () => ({ ... }))`, or a plain
fake object cast to a type imported with `import type`), because they assert exactly what a
component writes to its native object. A stand-in needs every field the code under test reads -
`PixiDisplayObjectComponent`'s constructor reads `scale`, so every fake container has
`scale: { x: 1, y: 1 }`, and the components that set a base scale write `scale.x`/`scale.y` by
assignment (not `scale.set`), so a plain `{ x, y }` object serves as a fake scale. A spec that needs the real scene graph and a real `Gg2dWorld` but no GPU
(`test/pixi-ui-world.spec.ts`: a physics-less world at `pixelsPerMeter: 1`, a top-left camera, raw
pixi objects in `nativeContainer`) mocks only `Application` over `jest.requireActual('pixi.js')`, with a real
`Container` as `stage`, a `renderer` whose `resize` records `width`/`height`, and an `init` that
resolves at once; it asserts screen positions with `Container.toGlobal`, which updates transforms
itself, and drives frames with `world.worldClock.step(ms)` on a started, then paused world.
Anything that needs a real draw call is verified in
`examples/2d/primitives` or by rendering in headless Chromium.

## Keep this skill current

This file is read by future agents fixing or extending `packages/pixi`, not by end users and not by
agents building a new rendering adapter (they read `gg-engine-visual-adapter`). When a pixi.js API
quirk, a version-bump break, a build/typing/jest gotcha or a leak bites you here and isn't covered
above, fold a short note (what went wrong, why, the fix) into the relevant section. If the lesson is
about the *general* contract any rendering adapter would hit, it belongs in
`gg-engine-visual-adapter` instead. Describe the resulting state, not the change.
