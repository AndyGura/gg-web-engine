---
name: gg-engine-visual-adapter-three
description: Known, already-solved implementation pitfalls specific to packages/three (the three.js 3D rendering adapter) - Y-up-to-Z-up re-orientation of native primitives and sky textures, Object3D.traverse semantics for render layers and shadows, light target/HemisphereLight handling, resourceOwnership on clone, SkeletonUtils.clone for skinned meshes, the LoadGlbOptions.offset wrapper Group, decode-from-blob and prepare() paths, forceContextLoss on renderer dispose, the shared particle/sprite shader (single sprites' per-camera uniforms, depth bias clamped at the near plane, screen-pixel sizing and snapping per viewport and pixel ratio, cached batch sorting), the ground-projected sky's Z-up geometry, draw order and background-matched colors, the reflection probe's per-renderer capture in prepareFrame (faces in turn, every render layer, targets hidden, shadow maps reused, its own PMREM prefilter), and the jest setup needed for three's ESM-only build (babel-jest transform, moduleNameMapper to three.module.js, @babel peer pins). Use when fixing or extending packages/three itself, not when building a new rendering adapter from scratch (see gg-engine-visual-adapter for the general contract every adapter implements).
---

# packages/three implementation notes

This file is `three.js`-specific history: real issues hit and fixed while building and maintaining
`packages/three`, so the next agent touching this package doesn't rediscover them. The general
contract every rendering adapter satisfies (which interfaces to implement, the TypeDocRepo, the
`removeFromWorld(dispose)` rule, `package.json` conventions, how a new adapter is wired into the
repo) lives in `gg-engine-visual-adapter`; read that first if you're new to the adapter pattern,
then come here for what is particular to three.js.

## Z-up world on a Y-up library

Every 3D world in this engine is Z-up (see the root `CLAUDE.md`), and three.js's own primitives
assume Y-up. `ThreeFactory.createPrimitive` compensates once, at geometry creation, with
`geometry.rotateX(PI / 2)` on `CapsuleGeometry`/`CylinderGeometry`/`ConeGeometry` (the primitives
whose axis matters), so the engine-level shape API is Z-up-consistent and nothing downstream needs
to know. Don't rotate the mesh or its parent instead of the geometry: the display object's
`rotation` setter overwrites the node's rotation every tick.

Sky textures are sampled Y-up too. `ThreeSceneComponent.setEnvironment` sets
`scene.backgroundRotation`/`environmentRotation` to `+PI/2` around X for both cube maps and
equirectangular textures. For a cube map that rotation alone is not enough: `ThreeLoader.
loadCubeTexture` fills three's slots to match it (`pz` into `py`, `nz` into `ny`, `ny` into `pz`,
`py` into `nz`) and swaps `px`/`nx`, because three.js samples cube maps with X mirrored. Moving
faces between slots alone can never produce the orientation `CubeTextureFaces` documents (side
images' top edge towards `+Z`, `pz`'s towards `+Y`, `nz`'s towards `-Y`): a face's slot fixes which
way its top edge points, so the side images would lie on their side. Verify any change to this by
rendering in headless Chromium (ANGLE/SwiftShader) and reading pixels back looking along each axis,
with faces that carry a marker on their top and left edges (solid-colored faces show the direction
but not a rotated or mirrored image), and, for the environment map, the reflection on a
mirror-like sphere.

A frame switch's yaw (`onFrameSwitch`) is accumulated in `frameYaw` and goes into the same two
Eulers as `Rz(frameYaw) * Rx(PI/2)`: Euler order `'ZYX'`, since three.js multiplies an Euler's
matrices in the order its order string lists them (`'XYZ'` would turn the sky about its own Y-up
axis instead). three.js samples at `rotation^T * viewDirection` (plus a constant X mirror for cube
maps), so the sky turns with the world's axes and stays put globally;
`three-light.component.spec.ts` checks that with the transposed matrix.

## Procedural sky

`ThreeProceduralSky` (`components/three-procedural-sky.ts`) is one `ShaderMaterial` on a unit
`BoxGeometry` (`BackSide`). The vertex shader writes `projectionMatrix * vec4(mat3(viewMatrix) *
position, 1.0)` as `.xyww`, so the box sits at the far plane around any camera, whatever its
`near`/`far` and position, and the mesh needs no per-camera update. `depthTest`/`depthWrite` off,
`renderOrder` the lowest safe integer, `frustumCulled` false, `layers.enableAll()` (every camera
draws it) and a no-op `raycast`. A pass that draws the scene with `scene.overrideMaterial` (depth or
normals for SSAO, depth of field) would draw the box as a 1 m cube around the camera, so the mesh's
`onBeforeRender` sets the geometry's draw range to zero when the material three.js is about to use
isn't the sky's own, and `onAfterRender` restores it (three.js reads the draw range between the
two). `ThreeSceneComponent` keeps one instance for a procedural
`background` (added to `nativeScene` as `gg-procedural-sky` in `'DYNAMIC'` mode) and one for a
procedural `environmentMap`, and updates their uniforms on every `setEnvironment`.

- **Baking needs a renderer, so it happens in `ThreeSceneComponent.prepareFrame(renderer, time)`**,
  which `ThreeRendererComponent.render` and `ThreeComposerRendererComponent.render` call first.
  Doing it from `Scene.onBeforeRender` would nest a `CubeCamera.update` inside the outer render
  call. Each `WebGLRenderer` gets a bake of its own (cube target, `PMREMGenerator`, prefiltered
  target), since a texture lives in one WebGL context: a scene drawn by two renderers sets the
  background to that renderer's cube right before it renders, and `prepareFrame` frees the bakes of
  renderers no longer in `renderers` (a replaced renderer). A bake listens for its canvas's
  `webglcontextrestored`: three.js re-creates its GPU state on a restore, so the cube comes back
  empty and is drawn again, with a new `PMREMGenerator`. The settings key that decides a redraw
  (everything but `mode` and the wind speeds, plus the frame yaw) is a string built once per
  `setOptions`/`setFrameYaw`, never per frame.
- **A cube render target is sampled in the scene's own space**: `CubeCamera` renders the Z-up
  scene as it is, and three.js doesn't X-flip a render-target cube the way it does a `CubeTexture`
  from images, so a baked background or environment gets `backgroundRotation`/
  `environmentRotation` `0`, not the quarter turn image skies need, and no frame yaw either.
- **Frame switches**: the sky's settings (sun path, winds) are global, so `setFrameYaw(frameYaw)`
  (from `applyEnvironmentRotation`) sets `uFrameRotation = Rz(-frameYaw)`, which the fragment
  shader applies to the view direction before anything else; the yaw is part of the bake key, so
  a baked sky is redrawn after a switch that turns the world.
- **The environment map is prefiltered with the component's own `PMREMGenerator.fromCubemap`**
  into a target it owns and disposes (a `WebGLCubeRenderTarget`: three.js's PMREM output is a
  mipmapped half-float cube, one mip level per roughness step, and `fromCubemap` takes and returns
  that type). Handing the raw cube render target to `scene.environment`
  makes the renderer prefilter it itself (keyed by `pmremVersion`), but that path never registers a
  dispose listener, so its PMREM target would outlive the sky.
- **Cloud drift and star twinkle advance on the world clock**: the renderer passes
  `world.worldClock.elapsedTime` (milliseconds) to `prepareFrame`, which hands it to `advance`, so
  pausing the world or changing its `timeScale` pauses or slows the clouds; a renderer outside a
  world falls back to `performance.now()`. Steps are capped at 0.1 s, for a clock that jumps. Each layer's offset accumulates `wind * dt`, so
  changing `wind` changes the speed without moving the clouds.
- **Cirrus** is a second plane above the main layer, sampled in a frame turned to its wind
  (`uCirrusAxis`, `+X` for a zero wind) and stretched across it, with a low-frequency warp for
  wisps and a high-frequency fibre noise on top; it is lit through less air than the main layer, so
  it stays colored after sunset. It costs about a sixth more than the sky without it; off, the
  shader skips it on a uniform branch.
- **Output**: the shader applies its own `1 - exp(-color * exposure)` curve, then
  `tonemapping_fragment`/`colorspace_fragment`, so a renderer with tone mapping on treats the
  dynamic sky like the baked one, whose half-float cube is linear and goes through three.js's own
  background material.
- **Noise detail fades with distance instead of stepping**: `fbm(p, detail)` takes a fractional
  octave count and weights the last octave by its fraction (and normalizes by the weights' sum), so
  the main layer can lose detail towards the horizon without ring seams around the zenith where
  an integer octave count would switch.
- **Derivatives come before any branch**: `starLayer` takes `fwidth` of its cell coordinate before
  its per-pixel early return. Inside non-uniform control flow, derivatives are undefined, and
  some GPUs then make stars flicker or vanish along cell borders.
- Light that is the same for every pixel (sun and moon light at cloud height, the zenith sky used as
  ambient) is computed in the vertex shader and passed as varyings; the moon, twilight and stars
  branch on uniforms so a daytime sky skips them. In SwiftShader at 400x260 the dynamic sky costs
  about 14 ms against 1.4 ms for a trivial full-screen shader and 3-4 ms baked; a real GPU is far
  faster, but the ratios hold.
- Verified by rendering in headless Chromium (SwiftShader) and looking at the images: noon,
  sunset, dusk, full overcast, night with moon and stars, high haze, a baked sky matching the
  dynamic one view for view, and `'standart'` meshes lit by it. Repeat that for any shader change:
  a GLSL error only shows up in a real context.

## Backdrops

A backdrop scene (`ThreeSceneComponent.createBackdropScene()`, `isBackdrop` true) is an ordinary
`ThreeSceneComponent` whose `setEnvironment` refuses a non-`null` `background`.

- **Pass order in `ThreeRendererComponent.render`**: `prepareFrame` on the world scene, then (only
  when core's `backdropsToDraw(world)` - `world.backdrops`, or none with `drawBackdrops` off - is
  non-empty) `renderer.clear()`, `autoClear = false`, the sky lent to the first backdrop, and per
  backdrop `poseBackdropCamera` (the main camera's projection, below, then core's
  `poseCameraFor`), `prepareFrame` on the backdrop scene, `render(backdropScene, backdropCamera)`,
  `clearDepth()`; then the world scene; in a `finally`, the sky taken back and `autoClear`
  restored. The physics debug view draws after that, unchanged. A `WebGLRenderer.render` with
  `autoClear` off and `scene.background` `null` draws no background at all, which is what keeps
  the world pass from painting over the backdrops.
- **`drawBackdrops` off** (core's `IRenderer3dComponent` accessor over the `drawBackdrops`
  renderer option) gives the plain one-pass render a world without backdrops gets. Every lend is
  taken back within its own render call, so a renderer drawing after one with backdrops (a
  rear-view mirror) finds the world scene's sky in place, a dynamic sky's mesh included.
- **A renderer joins a backdrop's scene (`renderers`) only while it draws backdrops**:
  `attachBackdrop` runs for `backdropsToDraw(world)` in `addToWorld`, for a backdrop spawned while
  `drawBackdrops` is on, and from `onDrawBackdropsChanged` when it is turned on; turning it off
  detaches them all (`releaseRenderer` frees the backdrop skies baked with this renderer, and the
  renderer's camera for each backdrop is disposed).
  `ThreeLoader.prepare` uploads to a scene's `renderers`, so a permanent mirror on a canvas of its
  own would otherwise hold a second copy of every backdrop texture and program in its WebGL
  context. The price: turning it on compiles and uploads the backdrops on the next frame.
- **Each renderer has a camera of its own per backdrop** (`backdropCamera(backdrop)`, from
  `Backdrop3dEntity.createCamera()` in `attachBackdrop`, disposed in `detachBackdrop`), never one
  shared by every renderer. A shared camera would carry whatever one renderer set to the next:
  every lens setting a renderer doesn't overwrite (an orthographic renderer's backdrop drawn with a
  perspective renderer's view window), and the depth mode, since `WebGLRenderer` sets
  `camera._reversedDepth = true` (and recomputes) on any camera it draws with a reversed depth
  buffer and never sets it back - so a renderer built with `reversedDepthBuffer: true` would leave
  the shared camera reversed for a second, standard-depth renderer, inverting the backdrop's
  occlusion there. It also never touches `coordinateSystem`, which stays `WebGLCoordinateSystem`.
- **The backdrop camera takes the main camera's whole projection but its planes.**
  `poseBackdropCamera` copies, for a `PerspectiveCamera` main camera, everything
  `updateProjectionMatrix` reads: `fov`, `aspect`, `zoom`, `filmGauge`/`filmOffset` and the view
  offset (`view`, copied into the backdrop camera's own object, never shared, since
  `setViewOffset` changes it in place; a disabled `view` and `null` count as the same). `near`/`far`
  stay the backdrop's `frustum`, in backdrop units: near and far only scale a perspective
  projection's depth terms, so the x/y scale and the off-centre shift (where the horizon is) match
  the world's either way. `focus` is left alone (only `StereoCamera` reads it). Apps set `zoom` (a
  widescreen crop) and `setViewOffset` (a horizon moved up or down, a view window) on the
  renderer's native camera, so without this the backdrop's horizon and scale drift off the world's.
  An orthographic main camera has no lens to copy, so the backdrop camera takes the canvas's aspect
  ratio (`getSize`) and keeps its default fov. `updateProjectionMatrix` runs only when a copied
  setting differs from the backdrop camera's own, so a steady view recomputes never. The copy runs
  before core's `poseCameraFor`, which copies `fov` through `ThreeCameraComponent`'s `fov` setter
  (an `updateProjectionMatrix` of its own) only when it differs: run after it, a fov change together
  with any other setting would recompute twice.
- **`lendBackgroundTo(target, extraYaw)`/`takeBackgroundBack()`** move the sky for one frame:
  `background`, `backgroundIntensity`, `backgroundBlurriness` and `backgroundRotation` go to the
  backdrop's native scene (the world scene's `background` is set to `null`), and a `'DYNAMIC'`
  procedural sky's box mesh is reparented there (`Object3D.add` reparents) with `setFrameYaw(frameYaw
  + extraYaw)`. `extraYaw` is `world.frame.yaw`: the backdrop camera's rotation is global, the
  world's cameras local. Adding it to the Euler's `z` is exactly `Rz(extraYaw) * R` because the
  order is `'ZYX'` - for an image sky (`Rz(frameYaw) * Rx(PI/2)`) that cancels the frame-switch yaw
  for a world that started at identity, for a baked cube (rotation `0`, content baked in local
  space) it is `Rz(frame.yaw)`. A baked sky's `setFrameYaw` is never touched by the lend: its yaw
  is part of the bake key and would trigger a re-bake every frame.
- **`ThreeComposerRendererComponent`** keeps one `RenderPass` per backdrop (created in
  `attachBackdrop` with its `backdropCamera`, disposed in `detachBackdrop`) and re-inserts them in
  front of `mainPass` only when the order changed: the first `clear = true`, the others and
  `mainPass` `clear = false`,
  `clearDepth = true` (`RenderPass.render` calls `clearDepth()` before `setRenderTarget`, which
  works because consecutive render passes share `readBuffer`). With no backdrops `mainPass` is back
  to `clear = true, clearDepth = false`. The inserted list is owned by that sync alone: a detach
  removes the pass from the composer but leaves the list as it was, or the next sync would see no
  change and leave `mainPass` clearing only depth. Cameras are posed and the sky lent around the
  whole `nativeComposer.render()`. With `drawBackdrops` off the backdrops are detached (their passes
  disposed) and the sync gets an empty list, which puts `mainPass` back to `clear = true,
  clearDepth = false`. `mainPass` itself is inserted at index 0 in `addToWorld` and taken out and
  disposed in `removeFromWorld`: left in, a renderer removed and added again would have two world
  passes, the stale one last, clearing everything the new one and the backdrop passes drew.
- **Display objects remember their scene** (`attachedScene`) for `removeFromWorld`, and particle
  systems the scene whose `beforeRenderHooks` they joined: by removal time the entity may already be
  off its backdrop (see `gg-engine-visual-adapter`).
- `test/components/three-backdrop.spec.ts` drives a recording fake `WebGLRenderer` (draw and clear
  order, each drawn scene's `background`/rotation/children and the drawn camera's `projectionMatrix`
  at draw time: compare a backdrop pass with the world pass through the near/far-independent
  elements `[0]`, `[5]`, `[8]`, `[9]`, and pass cameras by identity (`toBe`); a main camera whose
  `zoom` the test sets needs its own `updateProjectionMatrix` first, or the world pass draws with
  the stale one; count recomputes with a spy on the backdrop camera's `updateProjectionMatrix`) and
  stubs `ThreeProceduralSky.prototype.bake` for the baked case; its `drawBackdrops off` block covers
  both renderers, a mirror drawing after a renderer with backdrops, runtime toggles, scene
  membership and backdrops added or removed while it is off. The composer is driven through
  `addToWorld`/`removeFromWorld` directly, so a remove and re-add is one line each. The sky lending
  was verified in headless Chromium (SwiftShader): with a dynamic procedural sky, a baked one and an
  equirectangular texture with vertical marker stripes, a frame switch with a yaw of about 1 rad
  left every pixel of the sky in place (under 0.5% of pixels differing, all from the scene itself).
  Re-run that comparison after any change to the lend or to `applyEnvironmentRotation`.

## Display objects

- **`Object3D.traverse()` fires on the root node itself first, then recursively on children.**
  `ThreeDisplayObjectComponent.enableRenderLayer`/`disableRenderLayer` and the
  `castShadow`/`receiveShadow` setters rely on this to cover the whole subtree with one call; a
  traversal written as if it only visited descendants silently skips the root and leaves it on the
  wrong layer. The `castShadow` write skips lights embedded in the subtree (a loaded model can carry
  them): on a light that flag turns shadow map rendering on or off, which is the light's own setting.
- **`getLocalBoundings()`** walks the subtree carrying local matrices (`node.matrix`, refreshed
  with `updateMatrix()` where `matrixAutoUpdate` is on) from each node up to `nativeMesh`, never
  `matrixWorld`: inverting the root's world matrix fails for a zero scale and drags in whatever the
  object is parented to. Each node contributes what `Box3.expandByObject` would: its own
  `boundingBox` when it has one (`InstancedMesh`, `SkinnedMesh` - all instances / the posed skin),
  else its geometry's. Children with `visible = false` are skipped; `getBoundings()` (plain
  `Box3.setFromObject`) still counts them.
- **`name` is the native `Object3D.name`**, `''` until something names the object - never the
  mesh's `uuid`. Core's `Entity3d` adopts a named display object's `name` as its own world-unique
  entity name, so any always-truthy fallback there (a generated id, a class name) replaces the
  readable `entityTypeName`-based default (`Entity3d_N`) with noise. `popChild(name)` matches a
  child on its `name` or `userData.name`.
- **Render layers** are three.js `Layers` bitmasks: `ThreeSceneComponent.mainRenderLayer` is `0`
  (a fresh `Object3D`'s default layer), `registerRenderLayer`/`deregisterRenderLayer` hand out
  indices from `lockedRenderLayers`, and a new camera calls `nativeCamera.layers.enableAll()` so it
  renders every layer until an app deliberately excludes one.
- **`resourceOwnership`** decides what `dispose()` frees: `'meshes'` by default (geometry and
  materials, never textures - a primitive's `diffuse` belongs to whoever loaded it), `'all'` for what
  `ThreeLoader` returns (a model's textures came with its file; `popChild` passes it on to the parts
  a model is split into), `'none'` for every `clone()`. Core's loader caches one original per loaded
  file and hands out a `clone()` per use, so a copy that freed shared geometry would pull it out
  from under its siblings. A subclass overriding `clone()` (`ThreeAnimatedDisplayObjectComponent`)
  has to set `'none'` on its copy too.
- **`makeUnique(resources)` raises `resourceOwnership` along `none < materials < meshes < all`**
  (`ThreeResourceOwnership`; `'materials'` frees materials only, not geometry) and copies exactly
  the categories between the current and the wanted level: materials when below `'materials'`,
  geometry when below `'meshes'`, textures for `'all'`. That ordering is what makes a second call a
  no-op and lets `dispose()` keep reading one field. Copies go through a `Map` per kind, so a
  material shared by several meshes (or appearing in several material arrays) becomes one copy;
  textures are found by value on the material's own properties, like `materialTextures`. Safe for a
  `SkinnedMesh`: `BufferGeometry.clone()` copies `skinIndex`/`skinWeight` and `morphAttributes`,
  and the skeleton, bind matrix and `morphTargetInfluences` live on the mesh, which is kept.
  `Texture.clone()` shares `Texture.source`, and `WebGLTextures` reference-counts the GPU texture
  per source and sampling settings, so disposing either the copy or the original never frees the
  other's upload. Known gaps, both documented on the method: an `AnimationMixer` property binding
  to `.material.*` holds the material it resolved when the action was created, and textures in a
  `ShaderMaterial`'s `uniforms` are copied by three's own `ShaderMaterial.clone()` and owned by
  nothing. `ThreeParticleSystemComponent` overrides it as a no-op: its geometry holds the attribute
  buffers the component writes to, and is always its own anyway.
- **Cloning a `SkinnedMesh` needs `SkeletonUtils.clone()`**
  (`three/examples/jsm/utils/SkeletonUtils.js`), never the inherited plain `Object3D.clone()` - the
  latter clones the bone hierarchy but leaves the mesh's own `skeleton.bones` array pointing at the
  *original* bones, silently breaking skinning on the clone (visually: the clone either doesn't
  deform at all under animation, or deforms using the original's live pose).
  `ThreeAnimatedDisplayObjectComponent.clone()` routes through it.
- **`ThreeAnimatedDisplayObjectComponent`** keeps one `THREE.AnimationMixer` per instance rooted at
  `nativeMesh`, a `Map<clipName, AnimationClip>`, and drives `playAnimation`/`stopAnimation` with
  `AnimationAction.crossFadeTo`. The mixer works whether `nativeMesh` is the loaded model's own
  scene root or a wrapping `Group` one level up (next point): clip tracks address bones by name via
  `root.getObjectByName(...)`, found the same way regardless of how many ancestors sit above the
  named node.
- **`LoadGlbOptions.offset`** (`ThreeLoader.loadFromGlb`) wraps the loaded scene one level deeper in
  a plain `THREE.Group` and applies the offset to the *inner* node, leaving the outer `Group`
  (returned as `nativeMesh`) at identity. Never apply such an offset to the node whose `position`
  the component's own setter writes: `Entity3d`/`CharacterController3dEntity` overwrite it
  wholesale every tick, silently discarding the offset.
- **Vertex primitives**: a `'MESH'` is a `BufferGeometry` from the descriptor's vertices and
  faces, with `computeVertexNormals()` (a lit material reads a zero normal without it and draws
  the mesh black); faces sharing a vertex are smoothed there, and there are no UVs. A
  `'CONVEX_HULL'` is `ConvexGeometry`, which writes flat normals itself. Its `ConvexHull` leaves
  fewer than 4 points empty and throws a `TypeError` (`_computeInitialHull`, reading `.point` of
  `undefined`) when every point is on one line, coincident points included; coplanar points give a
  flat, two-sided hull. `createConvexHullGeometry` catches the throw, falls back to an empty
  `ConvexGeometry` (an empty `position` attribute, which draws nothing, rather than none at all)
  and warns once.
- **`materialOptions`**: `ThreeFactory.createPrimitive` passes its own `material` parameter
  verbatim into every `ThreeDisplayObjectComponent` it constructs (not the fully-resolved material -
  an auto-picked random color reads back as `{}`), and only when given, so `isMaterialReadable3d`'s
  field-presence check reports "no capability" for a loaded `.glb` mesh. `createMaterial` picks
  that random color only when `color` is `undefined` and there is no `diffuse`; test material
  fields with `!== undefined` or `??`, never for truthiness, since `0` is black (and `0` a valid
  `opacity`).

## Lights

three.js aims `DirectionalLight`/`SpotLight` at a separate `target` object that defaults to the
world origin, and both light types start at `(0, 1, 0)`. `ThreeLightComponent` resets the light to
the origin and parents the target to the light one unit along `-Z`, so the light shines along the
component's local `-Z` and follows the rotation the engine sets. A `HemisphereLight` takes its sky
direction from its *position*, so the component's position setter is ignored for it and the native
position is kept at the rotated `+Z` unit vector instead. `clone()` rebuilds from `lightOptions`
rather than `Object3D.clone()`, which would leave the clone's `target` pointing at an object outside
its hierarchy.

## Particle systems and sprites

Particles, sprite batches and single sprites are drawn by one shader pair in
`components/three-sprite-shader.ts` (`THREE_PARTICLE_VERTEX_SHADER`/`THREE_PARTICLE_FRAGMENT_SHADER`,
built into a `ShaderMaterial` by `createThreeSpriteMaterial`; `createThreeParticleMaterial` is that
for particle options). `ThreeSpriteInstancesComponent` (`components/three-sprite-instances.ts`)
holds what particles and batches share: it extends `ThreeDisplayObjectComponent` around one `Mesh`
of an `InstancedBufferGeometry` - a unit quad (`position.xy` in `-0.5..0.5`, `uv`) plus
per-instance `particleCenter`/`particleSize`/`particleRotation`/`particleColor`/`particleUv`/
`particleAnchor`/`particleExtra` attributes (and `particleDepthBias` for a batch;
`DynamicDrawUsage`, `addUpdateRange` over the live count), `instanceCount` = quads drawn (three
skips the draw call at `0`) - and the per-camera fill (`prepareForCamera(camera, renderer)`: the
subclass's `beforeUpload` hook, then the sort and upload). `ThreeParticleSystemComponent` and
`ThreeSpriteBatchComponent` subclass it; `ThreeSpriteComponent` is a plain `Mesh` (see "Sprites"
below). Not named `instanceColor`: three.js gives that name a meaning of its own for
`InstancedMesh`. `frustumCulled = false` (the bounds change every frame, and the quads are made in
the shader), `raycast` is a no-op, and the `castShadow`/`receiveShadow` setters are ignored. The
material switches features with defines (`GG_USE_MAP`, `GG_BILLBOARD_VERTICAL`,
`GG_TEXTURE_ALPHA_BRIGHTNESS`, `GG_PREMULTIPLIED_INPUT`, `GG_FOG_FADE`, and for sprites
`GG_SCREEN_SIZE`, `GG_PIXEL_SNAP`, `GG_DEPTH_BIAS`, `GG_SINGLE_SPRITE`); a particle system's
`material` extra option receives it and returns the material to use. App code that adjusts
the built-in vertex shader goes through `extendThreeParticleVertexShader`, which inserts GLSL before
the two marker comments of `THREE_PARTICLE_VERTEX_HOOKS` (file scope after the declarations, and
the end of `main()`); keep both markers, at those places, in any rewrite of the shader - they are
the stable contract that lets an app stop matching the shader's text. Pitfalls met:

- **The anchor offsets the quad before the rotation.** `corner = (position.xy + vec2(0.5 -
  anchor.x, anchor.y - 0.5)) * particleSize`, then rotated: the quad's `y` is up while the anchor
  (image coordinates, like `particleUv`) is `y` down, and offsetting first is what makes a rotating
  sprite turn around its anchor rather than its center. The same `corner` feeds both billboard
  modes, so a vertical billboard anchored at `y = 1` stands on its point.

- **Sorting can't happen in the mesh's own `onBeforeRender`.** `WebGLRenderer.render` uploads
  changed attributes in `projectObject` (`objects.update`, once per render call) *before* it calls
  any `Object3D.onBeforeRender`, so buffers rewritten there reach the GPU one frame late and with
  the previous camera's order. `Scene.onBeforeRender` runs before projection, with the render's
  camera: `ThreeSceneComponent` installs it on its native scene and runs `beforeRenderHooks`, which
  the particle component joins in `addToWorld` (and leaves in `removeFromWorld`/`dispose`). It
  sorts there per camera (render calls each bump `info.render.frame`, so a second camera re-uploads
  its own order) and otherwise copies the buffers only when `setParticles` gave new ones. An app
  replacing `nativeScene.onBeforeRender` breaks this; the scene's `dispose()` recreates the hook.
- **Premultiplied output for every blend mode.** Three's `MultiplyBlending`/`SubtractiveBlending`
  require `premultipliedAlpha: true`, so the material always sets it and the shader multiplies the
  color by alpha itself, *after* tone mapping, color space conversion and fog (three's own order) -
  then `NormalBlending` is classic alpha blending, `AdditiveBlending` is `ONE, ONE` on a color
  already weighted by alpha, and `'premultiplied'` multiplies by opacity only. For the modes that
  add or darken, fog fades the sprite out (`GG_FOG_FADE`) instead of mixing towards the fog color.
- **Color spaces.** The tint arrives as sRGB floats and is decoded with `sRGBTransferEOTF` in the
  fragment shader (available there through the fragment prefix's `colorspace_pars_fragment`, not in
  the vertex shader). `textureAlpha: 'brightness'` takes the brightest channel *after*
  `linearToOutputTexel`, i.e. as stored in the image: of a linearized texel a mid grey `0x80` would
  give alpha 0.22 instead of 0.5.
- **Atlas orientation.** `particleUv` is in image coordinates (top-left origin); the vertex shader
  flips `v` through the `uFlipY` uniform, set from `texture.flipY` before each render, so
  `TextureLoader`/canvas textures (`flipY = true`) and `ImageBitmap`/GLTF textures (`false`) both
  map right. The `imageUv` line is `x + u * width`, `y + (1 - v) * height` with no clamp, which is
  what makes a sprite region with a negative `width`/`height` mirror (`SpriteRegion`):
  `three-sprite.component.spec.ts` evaluates that very line of `THREE_PARTICLE_VERTEX_SHADER` at the
  quad's corners, so keep its `vec2 imageUv = vec2(..., ...);` shape or update the spec's regex.

The jest spec (`test/components/three-particle-system.component.spec.ts`) covers material options,
the scene hook, sorting order (anchors included), the shader hooks and clone. Shader compilation and blending were verified by rendering in
headless Chromium (SwiftShader) and reading pixels back: blend formulas over known backgrounds,
sorted vs unsorted overlap, atlas regions (both axes), rotation of a non-square sprite, vertical
billboards, fog fade, local space, anchors (bottom/top-left/per frame, with a rotation, on both
billboard modes) and code inserted at the hooks. Repeat that for any shader change: a GLSL error only shows up
in a real context.

### Sprites

- **A single sprite keeps its look in uniforms, written in the mesh's own `onBeforeRender`.**
  `GG_SINGLE_SPRITE` turns the `particle*` attributes into uniforms of the same names, so one shader
  body serves both. Uniforms (unlike attributes) can be set there: `WebGLRenderer.renderObject`
  calls `onBeforeRender` first and computes `modelViewMatrix` and uploads the material afterwards,
  and the component also sets `uniformsNeedUpdate`. That hook is also where the draw hook runs, per
  camera, and where `setSpriteDrawUniforms` writes the per-draw uniforms (see "Screen size" and
  "Depth bias" below). A draw left out by the hook gets an empty draw range, put back in
  `onAfterRender` - the object is already in the render list by then, so `visible` can't be used.
  The quad's center uniform stays at the origin: the mesh's position is the anchor point.
- **A batch's hook runs in the scene hook**, before its sort and upload, for the reason particles
  sort there (attributes are uploaded before any `Object3D.onBeforeRender`). The view it gets is in
  the batch's own space (camera position and direction through the inverse world matrix), the space
  of its buffers. Sizes and depth biases stay meters under a batch's scale (the shader adds them in
  view space), so `ThreeSpriteView.unitScale` - the world length of one own-space unit along the
  view, `1 / |M⁻¹ · worldDirection|`, measured before `transformDirection` normalizes it - turns
  the hook's own-space depths into meters in `metersPerPixel`.
- **Sorting is cached per camera pose**: `prepareForCamera` keeps the own-space camera position and
  direction it last sorted for, and sorts and uploads again only when the buffers are dirty (new
  particles, `changed()`, a hook that ran) or that pose differs. A static batch under a parked
  camera then costs nothing per frame. An unsorted upload clears the cache. Two cameras drawing the
  same batch in one frame still re-sort for each other, as before.
- **Depth bias scales the view-space quad towards the camera** (`ggDepthBias`: by `biased / depth`
  for a perspective projection, detected as `projectionMatrix[2][3] == -1.0`, which keeps every
  vertex on its own view ray, i.e. the same place and size on screen; along `z` for an orthographic
  one), computed from the anchor's depth and applied in all three placements (camera-facing,
  vertical, screen-sized). `biased` is `depth - bias` clamped to just beyond the near plane
  (`uCameraNear`, the camera's `near`, plus a 0.1% and 1e-5 margin - an orthographic near can be 0
  or negative) and never beyond `depth` itself. Clamping to 0 instead would collapse the quad onto
  the eye (`w = 0`) or in front of the near plane, so a glow would vanish whenever the camera came
  within `bias + near` of it. The near plane is a uniform, not derived from `projectionMatrix`: the
  formula differs with a reversed depth buffer.
- **Screen size**: `uViewport` is the viewport being drawn in drawing-buffer pixels
  (`renderer.getCurrentViewport`, which follows `setViewport` and the render target - an
  `EffectComposer` pass included) and `uPixelRatio` the renderer's pixel ratio, both written by
  `setSpriteDrawUniforms` per draw. The anchor is projected, then the corner (CSS pixels, times
  `uPixelRatio`) is added in clip space as `offset * 2 / uViewport * w`. `GG_PIXEL_SNAP` rounds
  the unturned sprite's top-left corner to a whole drawing-buffer pixel: snapping CSS pixels would put
  edges on half device pixels at a ratio of 1.5. The pixel ratio is the renderer's even inside a
  render target (where three's own `setViewport` counts target pixels): the composer's targets are
  canvas size times that ratio, and dividing by 1 there would draw labels at half size on a high-DPI
  screen. `renderer.getSize` (the whole canvas) is the wrong source for both. `ThreeSpriteView`
  reports the same viewport in CSS pixels (`/ getPixelRatio()`).

The jest specs (`test/components/three-particle-system.component.spec.ts`,
`test/components/three-sprite.component.spec.ts`) cover material options, the scene hook, sorting
order (anchors included), the shader hooks, uniforms, the draw hook (view values, overrides, a
skipped draw) and clone. The sprite shader was verified the same way as the particle one, in
`chrome-headless-shell` from the Playwright browser cache (`~/Library/Caches/ms-playwright/
chromium_headless_shell-*`, run with `--use-angle=swiftshader --enable-unsafe-swiftshader
--virtual-time-budget=5000 --dump-dom file://.../page.html` on a page bundled with esbuild, aliasing
`three` to one `three.module.js` so the page and the adapter share a copy, writing its results as
JSON into the DOM): world and screen sizes in pixels, anchors, pixel snapping, depth bias in front
of a wall in each placement, the hook's resize and skip, and a batch with a biased sprite.

## Ground-projected sky

`ThreeGroundProjectedSkyComponent` is a single `Mesh` with a `MeshBasicMaterial({ map, depthWrite:
false, fog: false })`. Its geometry (`createGroundProjectedSkyGeometry`) is three's
`GroundedSkybox` geometry ported rather than the addon class used: a `SphereGeometry` mirrored in
`z` (seen from inside), its lower half pulled in to a flat floor at `-height`, then turned
`rotateX(PI / 2)` and lifted by `height` in the geometry itself. Baking the Z-up turn and the lift
into the geometry leaves the mesh's own transform to the display object's setters, which overwrite
it (see "Z-up world on a Y-up library"); a `GroundedSkybox` would have needed a wrapper node. The
geometry is rebuilt (the old one disposed) when `height` or `radius` changes.

- **Orientation**: the floor is made by scaling vertices towards the sphere's center, so every
  vertex keeps the direction it has from the panorama's camera, and the sphere's UVs are an
  equirectangular panorama's (`u = 0.5` on three's `+X`, `v = 1` at `+Y`). With the geometry's
  `rotateX(PI / 2)` that equals the background's sampling at `Rx(PI/2)^T * direction`, so the sky
  lines up with the same texture as `background`. The spec checks every vertex's UV against three's
  `equirectUv` of that direction. Verified in headless Chromium (the setup described under
  "Sprites"): from the sky's center, the sky and the same panorama as background render the same
  (mean channel difference 2-5 of 255, from filtering along a checker's edges), in the world, after
  a frame switch with a yaw, and in a 1/16 backdrop.
- **Draw order**: `renderOrder` is `-Number.MAX_SAFE_INTEGER + 1`, right after a dynamic procedural
  sky's box (the lowest safe integer), so with no depth write it is drawn over the background and
  under everything else. `frustumCulled` is off and `raycast` a no-op; the shadow setters are
  ignored.
- **Colors match the background's**: three.js's `WebGLBackground` sets `toneMapped =
  getTransfer(colorSpace) !== SRGBTransfer` and scales by `scene.backgroundIntensity`. The sky's
  `MeshBasicMaterial` does the same: `toneMapped` from the map's color space (constructor and
  `texture` setter, with `needsUpdate` - it is a program define) and `color.setScalar(scene
  .backgroundIntensity)` in the mesh's `onBeforeRender`, which runs before three.js refreshes the
  material's uniforms (`_currentMaterialId` is reset at the end of every `render`, so the sky's
  first draw in a render always refreshes). Under ACES/AgX tone mapping a default
  `MeshBasicMaterial` would draw an sRGB panorama darker and less saturated than the same
  background.
- `clone()` builds a new sky from `skyOptions` (its own geometry and material, the texture shared)
  rather than sharing with `resourceOwnership: 'none'`: a copy's `height`/`radius` setters replace
  and dispose its geometry, which must never be the original's.

## Reflection probe

`ThreeReflectionProbeComponent` is an empty `Group` (`nativeMesh`) marking where the cube is
captured from; per `WebGLRenderer` it keeps a `CubeCamera`, a half-float `WebGLCubeRenderTarget`
(no mipmaps), and a `PMREMGenerator` with the prefiltered target it fills, since a texture lives in
one WebGL context. It joins its scene component in
`addToWorld` (`ThreeSceneComponent.addReflectionProbe`, resolved with `resolveVisualScene`, so a probe
in a backdrop captures the backdrop's scene) and leaves in `removeFromWorld`/`dispose`.

- **Captured in `ThreeSceneComponent.prepareFrame`, after the sky is set up**, like the sky's bake
  and for the same reason (a capture is a render; nesting one inside the frame's `render` call
  breaks three's state). The procedural sky's mesh and a baked background are in the scene by then,
  so the capture has the sky; `lendBackgroundTo` runs later, so backdrops aren't in the capture.
  `releaseRenderer` frees that renderer's capture (cube, prefiltered target and generator); a
  `webglcontextrestored` on its canvas makes the next capture draw all six faces again and
  prefilter with a new `PMREMGenerator`, into the same target.
- **The faces are drawn by hand, not with `CubeCamera.update`**, which always draws all six:
  `facesPerFrame` faces in turn from `nextFace` (all six the first time per renderer), saving and
  restoring the render target, active face and mipmap level, `xr.enabled`, and clearing each face
  when the app turned `autoClear` off. `renderer.shadowMap.autoUpdate` is off during the capture -
  six more renders would each draw every shadow map again; the frame's own render draws them, so
  the capture uses the previous frame's. The cube camera is kept out of the scene graph and placed at
  the probe's world position (`updateWorldMatrix(true, false)` first: in `prepareFrame` the scene's
  matrices are a frame old), never turned: the cube is sampled with world-space reflection vectors,
  so no Z-up correction applies (unlike sky textures authored Y-up). Its six cameras get
  `layers.enableAll()` like the engine's own cameras (`ThreeCameraComponent`): three.js's default
  of layer 0 alone would leave out anything moved off the main layer, e.g. a first-person
  character's own mesh on `SELF_VIEW_HIDDEN_RENDER_LAYER`.
- **Targets are hidden through `nativeMesh.visible` during the capture** and restored to whatever
  they were. Materials are looked up on every capture (only `isMeshStandardMaterial` ones - PBR and
  `'standart'` primitives - the kinds `scene.environment` lights), so a target's `makeUnique` or a
  swapped model is followed; each material's own `envMap`/`envMapIntensity` is remembered the first
  time and put back when no target uses it any more.
- **The materials reflect the cube prefiltered by the probe itself** (PMREM, for roughness):
  `PMREMGenerator.fromCubemap` into the capture's own target, whose texture (`isPMREMTexture`)
  becomes their `envMap`. Handing them the raw cube instead makes the renderer prefilter it
  itself, lazily on `pmremVersion`, through the path that never registers a dispose listener (see
  "Procedural sky"): its copy would stay allocated as long as the renderer, after the probe is
  gone. Prefiltering costs far more than drawing a face (measured in a streamed-city driving demo:
  a probe with targets took 15-30% of the frame rate at 2 faces per frame, the same probe with no
  target almost nothing, and the face count barely mattered), so a capture prefilters only once
  six faces were drawn since the last time (`facesSincePrefilter`) - every frame at
  `facesPerFrame: 6`, every third at 2 - and never while the probe has no targets. The spec stubs
  `PMREMGenerator.prototype.fromCubemap`, which needs a WebGL context.
- Sprites and particles are drawn into the capture with their per-camera hooks run for each cube
  face (`onBeforeRender` gets the face's camera): a glow facing away from the probe skips itself
  there like for any camera.

## Loading and `prepare()`

- `textureFromData(blob, options)` wraps the blob in an object url and runs it through the very
  loaders `loadTexture(url)` uses (so orientation, color space and HDR handling can't differ between
  the two paths), revoking the url whether decoding succeeds or throws. `options.url` is the original
  url, for anything decided by file extension - a blob has none.
- `loadCubeTexture(faces, { filter })`/`cubeTextureFromData(faces, { filter })` run the same
  `applyTextureOptions` as `loadTexture` after decoding (a `CubeTexture` takes `magFilter`/
  `minFilter` like any texture); `cubeTextureFromData` forwards its options to `loadCubeTexture`.
- `createTextureFromCanvas` returns a `CanvasTexture` with `colorSpace = SRGBColorSpace`, like an
  image file; `utils/texture-options.ts` holds the `mapping`/`filter`/`repeat` mapping shared with
  `loadTexture` (`repeat` sets the wrap mode to repeat as well as the repeat count).
- `prepare(resource)`: `renderer.initTexture(texture)` for a texture; for a model, `initTexture` on
  every texture its materials reference (found by value: any material property that is a `Texture`),
  then `compileAsync(object, camera, scene)`, which compiles against the scene's lights without the
  object being in it. It needs a renderer, so `ThreeSceneComponent.renderers` is the set each
  renderer joins in `addToWorld` and leaves in `removeFromWorld`/`dispose`; with none, `prepare`
  resolves at once.
- **Meshopt**: `ThreeLoader`'s `GLTFLoader` gets `lazyMeshoptDecoder` (`src/meshopt-decoder.ts`,
  exported for a `GLTFLoader` of an app's own), so `.glb` files with
  `EXT_meshopt_compression`/`KHR_meshopt_compression` load as they are (`KHR_mesh_quantization`
  needs no decoder; Draco and KTX2 are not wired). It has the full `MeshoptDecoder` shape and
  imports three's (`three/examples/jsm/libs/meshopt_decoder.module.js`) with a dynamic `import()`
  on the first decode: that module compiles its WebAssembly as soon as it is evaluated, with no
  handler on the result, so a static import cost every app a wasm compile at startup and an
  unhandled rejection under a Content Security Policy without `'wasm-unsafe-eval'`. Bundlers put
  the dynamic import in a chunk of its own; `module: es2020` in `tsconfig.base.json` is what
  allows `import()` (es6 rejects it with TS1323). A failed load is retried by the next file.
  - **Workers**: decoding runs in `useWorkers(n)` workers (half the cores, 1 to 4, where `Worker`
    exists). three's decoder starts them from a `blob:` url, and Chrome does not throw for a
    worker its CSP refuses (`worker-src` without `blob:`): `new Worker` returns, the script never
    runs, and every decode sent to it would hang. So after `useWorkers` the workers must answer one
    request (an empty, malformed buffer: any answer counts), or `useWorkers(0)` puts decoding back
    on the main thread with a `warnOnce`; a throwing `useWorkers` does the same. The wait ends at
    once on a `securitypolicyviolation` (`effectiveDirective` `worker-src`, `blockedURI` `blob`),
    which Chrome fires for the refused workers, else after `WORKER_ANSWER_TIMEOUT_MS`. Never call
    three's `useWorkers(0)` when no worker runs: it builds a blob url regardless, which throws where
    `URL.createObjectURL` is missing (jsdom) - `runningWorkers` guards it. Verified in headless
    Chrome (a page bundled with esbuild, served with each CSP, posting its result back): no CSP
    decodes in 4 workers; `worker-src 'none'` falls back in milliseconds; a CSP without
    `'wasm-unsafe-eval'` raises nothing at startup and fails the load itself with the CSP's
    `CompileError`. jsdom has no `Worker`, so only a real browser runs this path.
  - **Types**: @types/three re-exports the decoder's type from `meshoptimizer/decoder`, a package
    `exports` subpath that `moduleResolution: node` can't follow, so `MeshoptDecoderLike` spells
    the shape out and the imported module is cast to it. An app on `moduleResolution: bundler`
    sees the real type on `setMeshoptDecoder`, which is why the object implements every member,
    the synchronous decode functions included (they need `ready` first, as three's do).
  - **Tests**: `test/three-loader.spec.ts` decodes `test/fixtures/meshopt-quad.glb` for real
    (written by `meshopt-quad.mjs` next to it with the encoder of `meshoptimizer`, a devDependency
    on the decoder's minor version): WebAssembly works under jsdom, `TextDecoder` comes from
    `test/jest.polyfills.ts`, and the file is copied into an `ArrayBuffer` of the test's own realm,
    since GLTFLoader tells a `.glb` by `instanceof ArrayBuffer`, which a Node `Buffer`'s backing
    store fails under jsdom. Its `lazyMeshoptDecoder` block gets a fresh copy of the package per
    test with `jest.resetModules()` + `jest.doMock` of the decoder module (a stand-in over the real
    decoder recording `useWorkers`), not `jest.isolateModulesAsync`: the `import()` runs at the
    first decode, after an isolation callback has returned, and so resolves through the shared
    registry - whose cached mock would be the first test's. Assert on `isMesh`, not `instanceof
    Mesh`, for what such a copy loads: it has a three.js of its own. A fake-timer test of the
    answer timeout waits (on a `setTimeout` saved before `jest.useFakeTimers()`; jsdom has no
    `setImmediate`) until the probe request was made before advancing the clock: the decoder's
    WebAssembly compiles on no timer, so an early `advanceTimersByTimeAsync` passes before the
    timeout exists and the test hangs - only intermittently, when the whole file runs.
- Addons come straight from `three/examples/jsm/*` (`GLTFLoader`, `HDRLoader`, the postprocessing
  passes, `CopyShader`, `BufferGeometryUtils`, `SkeletonUtils`, `ConvexGeometry`): `three` and
  `@types/three` export that subpath, and `index.ts` re-exports what consumers need. Nothing is
  vendored under `src/`.
  Re-check `three`'s `package.json` `"exports"` map on a version bump before adding any import from
  a new addon path.

## Renderer resolution

`ThreeRendererComponent` starts at `initialResolution` and `setResolution` is
`WebGLRenderer.setPixelRatio`, which re-applies the last `setSize` itself (with `updateStyle`
false, so the CSS size stays). `ThreeComposerRendererComponent.setResolution` also calls
`EffectComposer.setPixelRatio`: the composer keeps a pixel ratio of its own (read from the
renderer once, at construction) for its render targets and passes, and would otherwise keep
rendering at the old resolution into a canvas of the new one. A new subclass owning more
pixel-sized targets resizes them there too.

`resizeRenderer` gives a perspective camera the aspect ratio of the canvas, except under a view
offset (`setViewOffset`): there `aspect` is the *full* view's (`setViewOffset` sets it to
`fullWidth / fullHeight`), and the drawn window is `width / fullWidth` of it across and `height /
fullHeight` down. So `view` is left as the app set it - offset and window keep their share of the
full view - and `aspect` becomes `canvasAspect * (fullWidth / width) / (fullHeight / height)`
(`aspectForCanvas`), which makes the window as wide as the canvas. The canvas's own aspect there
would squeeze a window narrower than the full view (a tile of a multi-screen view) by
`width / fullWidth`.

## Renderer disposal

`ThreeRendererComponent.dispose()` ends with `forceContextLoss()`. A browser allows a page about 16
WebGL contexts and frees a discarded one only at garbage collection, so an app that creates a world
per game session (menu → game → menu → ...) runs out without it. The price: a canvas whose context
was force-lost can't host another renderer, so each renderer gets a canvas of its own (core's
`replaceCanvas`). Skipping `forceContextLoss` to let a canvas be reused is not an option either: a
`WebGLRenderer` built on a canvas that already has a context gets that context back with its
original creation attributes (antialias, alpha), whatever the new renderer asked for. Anything a
subclass disposes that lives in the context (`ThreeComposerRendererComponent`'s render targets)
goes before `super.dispose()`. Verified in Chrome with more than 20 create/dispose round trips of a
full world: every old context reports `isContextLost()`, the live one keeps rendering.

## Testing (jest + jsdom)

`three` is ESM-only as of r186: its `package.json` `"type"` is `"module"`, and the `require` export
condition (`build/three.cjs`) is a shim that emits a `[THREE_CJS_DEPRECATED] DeprecationWarning`
and then `require`s `./three.module.js`. Jest's own "require() of ES modules on Node 24.9+" support
doesn't cover this case - that fallback only applies to files jest's transform pipeline has already
parsed, and node_modules files are excluded from transform by default - so a spec file that imports
from `'three'` fails with `Must use import to load ES Module: .../three/build/three.module.js` even
on a Node version that supports native `require(esm)` outside jest. The `jest` block in
`packages/three/package.json` therefore:

- gives `three`'s build files their own narrow transform instead of relying on jest's ESM interop:
  `babel-jest`, `@babel/core` and `@babel/plugin-transform-modules-commonjs` as devDependencies, a
  `babel.config.js` in the package root with just the commonjs-transform plugin, and a split
  `transform` - `"^.+\\.ts$"` to `ts-jest`, `"/node_modules/three/(build|examples/jsm)/.+\\.js$"` to
  `babel-jest` - paired with `"transformIgnorePatterns": ["/node_modules/(?!three/(build|examples/jsm)/)"]`
  so those paths aren't skipped. The `examples/jsm` half matters as soon as a spec imports anything
  that pulls in an addon (`ThreeLoader` imports `GLTFLoader`/`HDRLoader`, so any spec reaching
  `ThreeSceneComponent` does): those files are ESM too, and fail with the same error otherwise.
- maps `"^three$"` to `"<rootDir>/../../node_modules/three/build/three.module.js"` in
  `moduleNameMapper`, so jest loads the ESM build (through the transform above) without going
  through the deprecation shim, which otherwise prints its warning once per test file. The path goes
  through the repo-root `node_modules` because `three` is hoisted there by the workspace `npm
  install` (what CI and the local dev workflow run); it won't resolve after a standalone `npm
  install` inside `packages/three`, which isn't a supported workflow anyway.

Pin `@babel/core` and `@babel/plugin-transform-modules-commonjs` to the same `^7.x` major, not
`^8.x`. `babel-jest` and `ts-jest` accept Babel 8, but `babel-jest` brings `babel-preset-jest`, whose
`babel-preset-current-node-syntax` (1.2.0) is a set of Babel 7 syntax plugins each declaring a peer
`@babel/core@^7.0.0-0`: with `@babel/core` 8 a standalone install of this package overrides those
peers (15 "ERESOLVE overriding peer dependency" warnings) - it installs and the specs pass, but it
rests on peers npm reports as broken. Move to 8 once that preset's plugins accept it. Peer
conflicts here matter beyond warnings: `etc/publish_new_version.sh` installs each adapter
standalone (`npm i --workspaces=false`, no hoisting to fall back on), where a peer range that no
version satisfies is a hard `ERESOLVE` failure - which once shipped `three` to npm without a `dist/`
at all (see `gg-engine-release`'s "Known failure modes"). Local `npm run build`/`npm run test` passing is not
sufficient to catch this; when adding a devDependency, check its range against every other test
devDependency's peer constraints, or run a clean standalone install (`rm -rf node_modules
package-lock.json && npm i --workspaces=false` inside the package) to reproduce the release script's
install mode.

jsdom has no `URL.createObjectURL`/`revokeObjectURL`, no `createImageBitmap` and no WebGL: the spec
for the decode-from-data methods assigns fakes for the first three and spies on the native loader's
`loadAsync` (`test/three-loader.spec.ts`), and `prepare` is tested against fake renderer objects put
into the scene's `renderers` set. Anything that needs a real renderer is smoke-tested in
`examples/3d/primitives` or verified in headless Chromium.

## Keep this skill current

This file is read by future agents fixing or extending `packages/three`, not by end users and not
by agents building a new rendering adapter (they read `gg-engine-visual-adapter`). When a three.js
API quirk, a version-bump break, a build/typing/jest gotcha or a leak bites you here and isn't
covered above, fold a short note (what went wrong, why, the fix) into the relevant section. If the
lesson is about the *general* contract any rendering adapter would hit, it belongs in
`gg-engine-visual-adapter` instead. Describe the resulting state, not the change.
