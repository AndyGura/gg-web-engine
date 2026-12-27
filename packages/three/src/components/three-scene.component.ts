import {
  Environment3dOpts,
  Frame3d,
  isProceduralSky,
  IVisualScene3dComponent,
  MAIN_RENDER_LAYER,
  notInitializedError,
  RenderLayer,
  resolveProceduralSky,
  Renderer3dOptions,
  SELF_VIEW_HIDDEN_RENDER_LAYER,
} from '@gg-web-engine/core';
import { Camera, Color, Euler, Fog, FogExp2, Scene, Texture, WebGLRenderer, WebGLRendererParameters } from 'three';
import { ThreeFactory } from '../three-factory';
import { ThreeLoader } from '../three-loader';
import { ThreeCameraComponent } from './three-camera.component';
import { ThreeRendererComponent } from './three-renderer.component';
import { ThreeVisualTypeDocRepo } from '../types';
import { ThreeComposerRendererComponent } from './three-composer-renderer.component';
import { ThreeProceduralSky } from './three-procedural-sky';
import type { ThreeReflectionProbeComponent } from './three-reflection-probe.component';

/**
 * The three.js visual scene of a `Gg3dWorld`: pass a new one as `visualScene`. Its `factory`
 * creates meshes, cameras and lights, its `loader` textures and models; the three.js `Scene` itself
 * is `nativeScene` once the world is initialized. Native three.js primitives are Y-up, but every
 * shape, camera and sky this adapter creates is re-oriented to the engine's Z-up world.
 *
 * @example
 * ```ts
 * import { Gg3dWorld } from '@gg-web-engine/core';
 * import { ThreeGgWorld, ThreeSceneComponent } from '@gg-web-engine/three';
 *
 * const world: ThreeGgWorld = new Gg3dWorld({ visualScene: new ThreeSceneComponent() }); // rendering only
 * await world.init();
 * world.visualScene.setEnvironment({ background: 0x88bbee });
 * world.addLight({ type: 'HEMISPHERE', intensity: 2 });
 * const scene = world.visualScene.nativeScene!; // the THREE.Scene, for what the engine doesn't wrap
 * ```
 */
export class ThreeSceneComponent implements IVisualScene3dComponent<ThreeVisualTypeDocRepo> {
  public readonly backendName: string = 'three';

  private _isBackdrop: boolean = false;
  /**
   * Whether this is a backdrop's scene (`createBackdropScene`): it never has a background of its
   * own, and gets the world scene's sky lent for the farthest backdrop pass instead.
   */
  public get isBackdrop(): boolean {
    return this._isBackdrop;
  }

  /**
   * `IVisualScene3dComponent.createBackdropScene`: a new, uninitialized `ThreeSceneComponent` for
   * a `Backdrop3dEntity`. Its `setEnvironment` refuses a `background`.
   */
  createBackdropScene(): ThreeSceneComponent {
    const scene = new ThreeSceneComponent();
    scene._isBackdrop = true;
    return scene;
  }

  private _nativeScene: Scene | null = null;
  /**
   * The underlying three.js `Scene`; `null` until `init()` (which `world.init()` calls).
   * `dispose()` replaces it with a fresh, empty one. Its `onBeforeRender` runs `beforeRenderHooks`
   * and must not be replaced.
   */
  public get nativeScene(): Scene | null {
    return this._nativeScene;
  }

  /**
   * The native scene, for code that needs it to exist: throws an error naming the fix (await
   * `world.init()`) instead of silently dropping whatever was meant to go into it before `init()`.
   */
  public requireNativeScene(action: string): Scene {
    if (!this._nativeScene) {
      throw notInitializedError('ThreeSceneComponent', 'visualScene', action);
    }
    return this._nativeScene;
  }

  public readonly factory: ThreeFactory = new ThreeFactory();
  public readonly loader: ThreeLoader = new ThreeLoader(this);

  /** The renderers currently drawing this scene - what `ThreeLoader.prepare` uploads to. */
  public readonly renderers: Set<ThreeRendererComponent> = new Set();

  public readonly mainRenderLayer: RenderLayer = MAIN_RENDER_LAYER;

  /**
   * Run at the start of every `WebGLRenderer.render` of this scene, with that render's camera -
   * before three.js uploads changed geometry, so a hook can still rewrite buffers for this camera
   * (`ThreeParticleSystemComponent` sorts its sprites here). Installed as the native scene's
   * `onBeforeRender`: an app must not replace that, and adds a hook here instead.
   */
  public readonly beforeRenderHooks: Set<(camera: Camera, renderer: WebGLRenderer) => void> = new Set();

  async init(): Promise<void> {
    this._nativeScene = this.createNativeScene();
    this.applyEnvironment();
  }

  private createNativeScene(): Scene {
    const scene = new Scene();
    scene.onBeforeRender = (renderer, _scene, camera) => {
      for (const hook of this.beforeRenderHooks) {
        hook(camera, renderer);
      }
    };
    return scene;
  }

  private _environment: Environment3dOpts<Texture> = { background: null, environmentMap: null, fog: null };
  /** The procedural sky of `environment.background`, when it is one. */
  private backgroundSky: ThreeProceduralSky | null = null;
  /** The procedural sky of `environment.environmentMap`, when it is one. */
  private environmentSky: ThreeProceduralSky | null = null;
  /** Pixels per cube side of a procedural sky baked for image-based lighting. */
  private static readonly ENVIRONMENT_SKY_RESOLUTION = 128;
  /** The reflection probes in this scene, captured before every frame (see `prepareFrame`). */
  private readonly reflectionProbes: Set<ThreeReflectionProbeComponent> = new Set();

  /** @internal called by a `ThreeReflectionProbeComponent` entering this scene's world */
  addReflectionProbe(probe: ThreeReflectionProbeComponent): void {
    this.reflectionProbes.add(probe);
  }

  /** @internal called by a `ThreeReflectionProbeComponent` leaving it */
  removeReflectionProbe(probe: ThreeReflectionProbeComponent): void {
    this.reflectionProbes.delete(probe);
  }
  public get environment(): Readonly<Environment3dOpts<Texture>> {
    return this._environment;
  }

  setEnvironment(environment: Partial<Environment3dOpts<Texture>>): void {
    if (this._isBackdrop && environment.background != null) {
      throw new Error(
        "A backdrop's scene has no background of its own: the world's sky (world.visualScene.setEnvironment({ background })) " +
          'is drawn behind the farthest backdrop automatically. Set only fog and environmentMap on a backdrop',
      );
    }
    this._environment = { ...this._environment, ...environment };
    this.applyEnvironment();
  }

  /**
   * three.js samples sky textures Y-up - an equirectangular panorama's top edge and a cube map's
   * `py` slot are both towards `+Y` - so they're turned a quarter around X to put that overhead in
   * the engine's Z-up world (`ThreeLoader.loadCubeTexture` fills the cube slots to match).
   */
  private static zUpRotationX(texture: Texture | null): number {
    return texture ? Math.PI / 2 : 0;
  }

  /** The sum of the yaws of every frame switch so far - see `onFrameSwitch`. */
  private frameYaw: number = 0;

  /**
   * `IVisualScene3dComponent.onFrameSwitch`: turns the sky and the environment map about `+Z` by
   * `delta.yaw` (on top of their Z-up quarter turn), so they keep their global orientation.
   */
  onFrameSwitch(delta: Frame3d): void {
    if (delta.yaw === 0) {
      return;
    }
    this.frameYaw = (this.frameYaw + delta.yaw) % (2 * Math.PI);
    this.applyEnvironmentRotation();
  }

  /**
   * Both rotations are `Rz(frameYaw) * Rx(zUpRotationX)`: three.js multiplies the Euler angles'
   * matrices in the order the order string lists them, so `'ZYX'` is that product.
   */
  private applyEnvironmentRotation(): void {
    const scene = this._nativeScene;
    if (!scene) {
      return;
    }
    const { background, environmentMap } = this._environment;
    // a procedural sky turns itself (`ThreeProceduralSky.setFrameYaw`), its baked cube is in local space
    const sky = typeof background === 'number' || isProceduralSky(background) ? null : background;
    const map = isProceduralSky(environmentMap) ? null : environmentMap;
    scene.backgroundRotation.set(ThreeSceneComponent.zUpRotationX(sky), 0, sky ? this.frameYaw : 0, 'ZYX');
    scene.environmentRotation.set(ThreeSceneComponent.zUpRotationX(map), 0, map ? this.frameYaw : 0, 'ZYX');
    this.backgroundSky?.setFrameYaw(this.frameYaw);
    this.environmentSky?.setFrameYaw(this.frameYaw);
  }

  private applyEnvironment(): void {
    const scene = this._nativeScene;
    if (!scene) {
      return;
    }
    const { background, environmentMap, fog } = this._environment;
    if (isProceduralSky(background)) {
      const options = resolveProceduralSky(background);
      this.backgroundSky ??= new ThreeProceduralSky();
      this.backgroundSky.setOptions(options);
      // a baked sky is set as the background by `prepareFrame`, once there is a renderer to draw it
      if (options.mode === 'BAKED') {
        this.backgroundSky.mesh.removeFromParent();
      } else {
        scene.background = null;
        if (this.backgroundSky.mesh.parent !== scene) {
          scene.add(this.backgroundSky.mesh);
        }
      }
    } else {
      this.backgroundSky?.dispose();
      this.backgroundSky = null;
      scene.background = typeof background === 'number' ? new Color(background) : background;
    }
    if (isProceduralSky(environmentMap)) {
      this.environmentSky ??= new ThreeProceduralSky();
      this.environmentSky.setOptions(resolveProceduralSky(environmentMap));
    } else {
      this.environmentSky?.dispose();
      this.environmentSky = null;
      scene.environment = environmentMap;
    }
    this.applyEnvironmentRotation();
    if (!fog) {
      scene.fog = null;
    } else if (fog.type === 'LINEAR') {
      scene.fog = new Fog(fog.color, fog.near, fog.far);
    } else {
      scene.fog = new FogExp2(fog.color, fog.density);
    }
  }

  /**
   * Called by a renderer of this scene before each render: advances the clouds of a `'DYNAMIC'`
   * procedural sky to `time` (the world clock's elapsed time in milliseconds; wall-clock time when
   * the renderer isn't in a world), and draws a baked procedural sky (background or environment
   * map) into that renderer's cube texture when its settings changed since its last bake. Each
   * renderer keeps a bake of its own, so a replaced renderer or a restored WebGL context gets a
   * fresh one (see `releaseRenderer`).
   */
  prepareFrame(renderer: WebGLRenderer, time: number = performance.now()): void {
    const scene = this._nativeScene;
    if (!scene) {
      return;
    }
    const backgroundOptions = this.backgroundSky?.options;
    if (this.backgroundSky && backgroundOptions) {
      if (backgroundOptions.mode === 'BAKED') {
        // a cube render target is sampled in the scene's own space: `applyEnvironmentRotation` leaves it unturned
        scene.background = this.backgroundSky.bake(renderer, backgroundOptions.bakeResolution);
      } else {
        this.backgroundSky.advance(time);
      }
    }
    if (this.environmentSky) {
      scene.environment = this.environmentSky.bakeEnvironment(renderer, ThreeSceneComponent.ENVIRONMENT_SKY_RESOLUTION);
    }
    // after the sky is in place, so the probes capture it
    for (const probe of this.reflectionProbes) {
      probe.capture(renderer, scene);
    }
  }

  /** What `lendBackgroundTo` moved, for `takeBackgroundBack` to put back. */
  private lent: {
    target: Scene;
    background: Scene['background'];
    intensity: number;
    blurriness: number;
    targetRotation: Euler;
    dynamicSky: boolean;
  } | null = null;

  /**
   * Lends this scene's sky to `target`, a backdrop scene drawn first: `background` (color, cube or
   * panorama texture, baked procedural sky) with its rotation, intensity and blurriness, and the box
   * mesh of a `'DYNAMIC'` procedural sky, which is reparented into `target`. This scene draws no sky
   * until `takeBackgroundBack`. Called by a renderer around its passes, after `prepareFrame`.
   *
   * The backdrop camera's rotation is global while this scene's cameras are in the world's local
   * frame, so the sky is turned by `extraYaw` - the world frame's yaw - on top of its own rotation
   * (texture skies: the Z-up quarter turn and the frame switches' yaw; a dynamic sky: its frame yaw).
   * @param target - The farthest backdrop's scene
   * @param extraYaw - `world.frame.yaw`
   */
  lendBackgroundTo(target: ThreeSceneComponent, extraYaw: number): void {
    const main = this._nativeScene;
    const dst = target._nativeScene;
    if (!main || !dst || this.lent || target === this) {
      return;
    }
    const rotation = main.backgroundRotation;
    const sky = this.backgroundSky;
    const dynamicSky = !!sky && sky.mesh.parent === main;
    this.lent = {
      target: dst,
      background: main.background,
      intensity: main.backgroundIntensity,
      blurriness: main.backgroundBlurriness,
      targetRotation: dst.backgroundRotation.clone(),
      dynamicSky,
    };
    dst.background = main.background;
    dst.backgroundIntensity = main.backgroundIntensity;
    dst.backgroundBlurriness = main.backgroundBlurriness;
    // the Euler order is 'ZYX' (see applyEnvironmentRotation): adding to `z` turns about the global +Z
    dst.backgroundRotation.set(rotation.x, rotation.y, rotation.z + extraYaw, rotation.order);
    main.background = null;
    if (dynamicSky) {
      dst.add(sky!.mesh);
      sky!.setFrameYaw(this.frameYaw + extraYaw);
    }
  }

  /** Puts back what `lendBackgroundTo` lent; a no-op when nothing is lent. */
  takeBackgroundBack(): void {
    const lent = this.lent;
    const main = this._nativeScene;
    if (!lent) {
      return;
    }
    this.lent = null;
    lent.target.background = null;
    lent.target.backgroundRotation.copy(lent.targetRotation);
    if (!main) {
      return;
    }
    main.background = lent.background;
    main.backgroundIntensity = lent.intensity;
    main.backgroundBlurriness = lent.blurriness;
    if (lent.dynamicSky && this.backgroundSky) {
      main.add(this.backgroundSky.mesh);
      this.backgroundSky.setFrameYaw(this.frameYaw);
    }
  }

  /**
   * Frees what procedural skies baked with `renderer`. Called by a renderer of this scene when it
   * leaves the world or is disposed.
   */
  releaseRenderer(renderer: WebGLRenderer): void {
    this.backgroundSky?.releaseRenderer(renderer);
    this.environmentSky?.releaseRenderer(renderer);
    for (const probe of this.reflectionProbes) {
      probe.releaseRenderer(renderer);
    }
  }

  // Mirrors `AmmoWorldComponent.lockedCollisionGroups`/`registerCollisionGroup` exactly - see that
  // method's own doc. Three.js layers only go up to index 31 (a 32-bit mask); `31` itself
  // (`SELF_VIEW_HIDDEN_RENDER_LAYER`) is permanently excluded from this range rather than tracked in
  // `lockedRenderLayers` - it's reserved engine-wide, not something this one scene instance could
  // ever "free" by deregistering it.
  protected lockedRenderLayers: RenderLayer[] = [];

  registerRenderLayer(): RenderLayer {
    for (let i = 1; i < SELF_VIEW_HIDDEN_RENDER_LAYER; i++) {
      if (!this.lockedRenderLayers.includes(i)) {
        this.lockedRenderLayers.push(i);
        return i;
      }
    }
    throw new Error(
      `App tries to register too many render layers, three.js supports only ${SELF_VIEW_HIDDEN_RENDER_LAYER - 1}`,
    );
  }

  deregisterRenderLayer(layer: RenderLayer): void {
    this.lockedRenderLayers = this.lockedRenderLayers.filter(x => x !== layer);
  }

  createRenderer(
    camera: ThreeCameraComponent,
    canvas?: HTMLCanvasElement,
    rendererOptions?: Partial<Renderer3dOptions & WebGLRendererParameters>,
  ): ThreeRendererComponent {
    return new ThreeRendererComponent(this, camera, canvas, rendererOptions);
  }

  /**
   * Like `createRenderer`, but returns a `ThreeComposerRendererComponent`, which draws through an
   * `EffectComposer` for post-processing. `world.addRenderer` always uses `createRenderer`, so wrap
   * this one in a `Renderer3dEntity` and add that to the world yourself.
   */
  createComposerRenderer(
    camera: ThreeCameraComponent,
    canvas?: HTMLCanvasElement,
    rendererOptions?: Partial<Renderer3dOptions & WebGLRendererParameters>,
  ): ThreeComposerRendererComponent {
    return new ThreeComposerRendererComponent(this, camera, canvas, rendererOptions);
  }

  dispose(): void {
    this.takeBackgroundBack();
    this.beforeRenderHooks.clear();
    this.backgroundSky?.dispose();
    this.backgroundSky = null;
    this.environmentSky?.dispose();
    this.environmentSky = null;
    this._nativeScene = this.createNativeScene();
    this._environment = { background: null, environmentMap: null, fog: null };
    this.frameYaw = 0;
  }
}
