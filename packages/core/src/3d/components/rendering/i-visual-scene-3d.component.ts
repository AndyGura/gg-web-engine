import { IVisualSceneComponent, Point3, Point4, RenderLayer } from '../../../base';
import { VisualTypeDocRepo3D } from '../../gg-3d-world';
import { Environment3dOpts } from '../../models/environment';
import { Frame3d } from '../../models/frame-3d';
import type { Renderer3dOptions } from './i-renderer-3d.component';

/**
 * The rendering side of a 3D world: a visual adapter's native scene (`packages/three`), passed to
 * `Gg3dWorld` as `visualScene`. Adds to `IVisualSceneComponent` a loader for models and textures,
 * render layers, the scene-wide environment (sky, image-based lighting, fog) and backdrop scenes.
 * Z-up, measured in meters.
 */
export interface IVisualScene3dComponent<
  VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D,
> extends IVisualSceneComponent<Point3, Point4, VTypeDoc> {
  /**
   * Turns model and image files into this adapter's display objects and textures (see
   * `IDisplayObject3dComponentLoader`). Apps normally load through `world.loader`, which fetches,
   * caches and reports progress, and calls this.
   */
  readonly loader: VTypeDoc['loader'];

  /** Creates a renderer of this scene; the 3D options add `drawBackdrops` (see `Renderer3dOptions`). */
  createRenderer(
    camera: VTypeDoc['camera'],
    canvas?: HTMLCanvasElement,
    rendererOptions?: Partial<Renderer3dOptions & VTypeDoc['rendererExtraOpts']>,
  ): VTypeDoc['renderer'];

  /**
   * The render layer every display object and every camera in this scene belongs to/renders by
   * default - always `MAIN_RENDER_LAYER` (`0`), exposed here as a scene-level property purely for
   * symmetry with `IPhysicsWorldComponent.mainCollisionGroup` (this one never actually varies by
   * adapter the way `mainCollisionGroup` theoretically could, so reaching for the shared constant
   * directly is equally correct - this property exists so render-layer code can mirror
   * collision-group code's own shape without a special case).
   */
  readonly mainRenderLayer: RenderLayer;

  /**
   * Registers and returns a new render layer, analogous to `IPhysicsWorldComponent.registerCollisionGroup`
   * - use this instead of an app-chosen numeric literal so unrelated systems allocating their own
   * layers can never collide with each other. Never returns `MAIN_RENDER_LAYER` (already permanently
   * reserved) or `SELF_VIEW_HIDDEN_RENDER_LAYER` (reserved by `CharacterController3dEntity` - see its
   * own doc).
   */
  registerRenderLayer(): RenderLayer;

  /**
   * Deregisters a previously registered render layer (see `registerRenderLayer`), freeing it for
   * reuse. Does **not** itself change any object's/camera's current `enableRenderLayer` state -
   * exactly like `IPhysicsWorldComponent.deregisterCollisionGroup`, a caller that already
   * enabled/disabled this layer somewhere is responsible for undoing that first if it matters
   * (typically moot: the layer is normally deregistered only once nothing references it anymore).
   */
  deregisterRenderLayer(layer: RenderLayer): void;

  /**
   * The scene's current environment: background, environment map (image-based lighting) and fog.
   * A fresh scene has all three set to `null`, so the renderer's own clear color shows through.
   */
  readonly environment: Readonly<Environment3dOpts<VTypeDoc['texture']>>;

  /**
   * Changes the scene's environment. Only the fields present in `environment` change; a field set
   * to `null` is cleared. Directional textures (cube and equirectangular skies) are oriented for
   * the engine's Z-up world by the adapter, so the image named `pz` (or a panorama's top edge) is
   * overhead.
   */
  setEnvironment(environment: Partial<Environment3dOpts<VTypeDoc['texture']>>): void;

  /**
   * Frame switch (`Gg3dWorld.switchFrame`), after every entity moved: turns the directional parts of
   * the environment (a sky texture `background`, the `environmentMap`) about `+Z` by `delta.yaw`, so
   * the sky stays put globally while the world's local axes turn. The texture itself does not change
   * and `environment` reads back the same; the turn carries over to textures set later.
   */
  onFrameSwitch?(delta: Frame3d): void;

  /**
   * A fresh, empty scene of the same adapter for a `Backdrop3dEntity` (see `Gg3dWorld.addBackdrop`),
   * not yet initialized: the caller awaits its `init()`. This scene's renderers draw it behind this
   * scene, each through a camera of its own (`Backdrop3dEntity.createCamera`), with this scene's
   * `environment.background` drawn by the farthest backdrop instead of by this scene. The returned
   * scene has no background of its own: its `setEnvironment` throws on a `background` other than
   * `null`, and accepts `fog` and `environmentMap`.
   */
  createBackdropScene(): IVisualScene3dComponent<VTypeDoc>;
}
