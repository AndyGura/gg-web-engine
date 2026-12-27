import { IRenderer2dComponent, Point2, RendererOptions } from '@gg-web-engine/core';
import { Application, ApplicationOptions, Container, Sprite, Texture } from 'pixi.js';
import type { WebGLRenderer } from 'pixi.js';
import { PixiSceneComponent } from './pixi-scene.component';
import { PixiCameraComponent } from './pixi-camera.component';
import { PixiGgWorld, PixiVisualTypeDocRepo2D } from '../types';
import { AsyncSubject, Observable, take } from 'rxjs';
import { PixiPhysicsDebugView } from './pixi-physics-debug-view';
import { invalidateViewsChangedSince } from '../utils/shared-world-container';

/**
 * Wraps a pixi.js `Application` as an `IRenderer2dComponent`: draws a `PixiSceneComponent` through
 * a `PixiCameraComponent` onto a canvas. Each frame it scales the scene's world container by
 * `camera.zoom * scene.pixelsPerMeter`, pivots it on the camera's position, turns it by the
 * camera's rotation and places it at the screen point the camera's `origin` names; it also positions
 * the scene's parallax layers for this camera and applies the scene's background. pixi's own ticker
 * is stopped: the engine calls `render()` on world ticks.
 *
 * Several renderers can draw one scene (a split screen), each through its own camera onto its own
 * canvas: a pixi container has one parent, so each renderer puts the scene's world container on its
 * own stage right before drawing.
 *
 * pixi initializes asynchronously: see `initialized`/`initialized$`. `render`, `resizeRenderer` and
 * `setResolution` called before that are applied once it is done, and never after a failed init.
 * Nothing is drawn while the WebGL context is lost.
 */
export class PixiRendererComponent extends IRenderer2dComponent<PixiVisualTypeDocRepo2D> {
  /**
   * The underlying pixi.js `Application`, initialized asynchronously from the renderer options (any
   * pixi `ApplicationOptions` given with them are passed through). Its `renderer`, `canvas` and
   * event system exist only once `initialized` is `true`. Its ticker is destroyed.
   */
  public readonly application: Application;
  private _initialized: boolean = false;
  /** Set by a `dispose()` that came before pixi's async `init` finished; init then destroys. */
  private disposed: boolean = false;
  /**
   * Emits once pixi's init has finished, also to late subscribers; errors with pixi's error when init
   * failed; completes empty on an earlier dispose.
   */
  private readonly onInitialized$: AsyncSubject<void> = new AsyncSubject();
  protected world: PixiGgWorld | null = null;

  /**
   * `true` once pixi's asynchronous `Application.init` has finished: from then on `application`'s
   * `renderer`, `canvas` and event system exist. Never `true` for a renderer disposed before that,
   * nor for one whose init failed (see {@link initialized$}).
   */
  public get initialized(): boolean {
    return this._initialized;
  }

  /**
   * Emits once and completes when pixi's asynchronous `Application.init` has finished - right away
   * for a subscriber that comes later. Errors with pixi's error when that init fails (a lazily
   * imported pixi chunk that didn't download, a renderer that couldn't start on the device's
   * WebGL): the renderer then never draws, and the app can show the failure or offer a retry:
   * remove the failed renderer and add a new one on `replaceCanvas(canvas)`. Completes without
   * emitting when the renderer is disposed before init finished. Wait for it before using
   * `application.renderer` (its event system, a render texture, a bitmap font installed against it).
   * Drawing and resizing don't need it: a `render()` or `resizeRenderer()` before init runs once init
   * is done, and never after a failed one.
   *
   * @example
   * ```ts
   * const renderer = world.addRenderer(camera, canvas, { transparent: true });
   * await firstValueFrom(renderer.renderer.initialized$); // rejects with pixi's error if init failed
   * renderer.renderer.application.renderer.events.cursorStyles.default = 'none';
   * ```
   */
  public get initialized$(): Observable<void> {
    return this.onInitialized$.asObservable();
  }

  private debugView: PixiPhysicsDebugView | null = null;
  /** Screen-fixed sprite showing the scene's background texture, when it has one. */
  private backgroundSprite: Sprite | null = null;
  /** The environment color currently overriding the renderer's clear color, `null` when none is. */
  private appliedClearColor: number | null = null;
  /** The clear color and alpha the renderer was created with, captured when first overridden. */
  private initialClear: { color: number; alpha: number } | null = null;
  /**
   * The view change count of each display object of the world container when this renderer last
   * took the container from another renderer (see `invalidateViewsChangedSince`).
   */
  private readonly drawnViewTicks: WeakMap<Container, number> = new WeakMap();
  private _physicsDebugViewActive: boolean = false;
  public get physicsDebugViewActive(): boolean {
    return this._physicsDebugViewActive;
  }

  public set physicsDebugViewActive(value: boolean) {
    if (this._physicsDebugViewActive == value) {
      return;
    }
    this._physicsDebugViewActive = value;
    if (this.world) {
      if (value) {
        this.debugView = new PixiPhysicsDebugView(this.world);
        const stage = this.application.stage;
        const worldContainer = this.scene.nativeContainer!;
        // right above the world container; when another renderer of the scene drew last, where the
        // world container goes back to before the next draw
        stage.addChildAt(
          this.debugView.debugContainer,
          worldContainer.parent === stage ? stage.getChildIndex(worldContainer) + 1 : this.worldContainerIndex,
        );
      } else {
        this.debugView!.dispose();
        this.debugView = null;
      }
    }
  }

  constructor(
    public readonly scene: PixiSceneComponent,
    public camera: PixiCameraComponent,
    public readonly canvas?: HTMLCanvasElement,
    options: Partial<RendererOptions & ApplicationOptions> = {},
  ) {
    super(scene, canvas, options);
    // the camera's screen conversions and this renderer's drawing share the scene's one value
    camera.pixelsPerMeter = scene.pixelsPerMeter;
    this.application = new Application();
    this.application
      .init({
        canvas,
        backgroundAlpha: this.rendererOptions.transparent ? 0 : 1,
        // the canvas keeps its CSS size whatever the resolution
        autoDensity: true,
        resolution: this.initialResolution,
        width: 0,
        height: 0,
        backgroundColor: this.rendererOptions.background,
        // preventing ticks
        autoStart: false,
        sharedTicker: false,
        ...this.rendererOptions,
      })
      .then(() => {
        // GG uses own ticker, disable pixi ticker for this renderer
        this.application.ticker.stop();
        this.application.ticker.destroy();
        (this.application as any)._ticker = null!;
        if (this.disposed) {
          // disposed while initializing: what init just created (a GL context) is freed now
          this.application.destroy(this.nativeDestroyOptions, true);
          return;
        }
        this._initialized = true;
        this.onInitialized$.next();
        this.onInitialized$.complete();
      })
      .catch((error: unknown) => {
        // init failed (seen: pixi's lazily imported environment chunk not downloaded, the renderer
        // throwing on a lost WebGL test context), or the callback above threw. The error goes to
        // whoever waits on initialized$ instead of staying an unhandled rejection; a renderer
        // disposed meanwhile has already completed it, so nobody hears of it. Both failures seen come
        // from `autoDetectRenderer`, before pixi assigns `application.renderer` and sets up its
        // plugins, so there is nothing to destroy, and `Application.destroy()` would throw.
        this.onInitialized$.error(error);
      });
  }

  /**
   * Runs `action` once pixi's init has finished, in call order. Never runs after a failed init or
   * an earlier `dispose()`; a failed init's error reaches the app through `initialized$` only, not
   * as an rxjs unhandled error from here.
   */
  private afterInit(action: () => void): void {
    this.onInitialized$.pipe(take(1)).subscribe({ next: action, error: () => {} });
  }

  resizeRenderer(newSize: Point2): void {
    if (this._initialized) {
      this.application.renderer.resize(newSize.x, newSize.y);
    } else {
      this.afterInit(() => this.resizeRenderer(newSize));
    }
  }

  /**
   * Sets the native renderer's resolution, resizing its drawing buffer and keeping its size in CSS
   * pixels. Before pixi's async init has finished, the change is applied once it has (never after a
   * failed init).
   */
  setResolution(resolution: number): void {
    if (this.initialized) {
      const renderer = this.application.renderer;
      renderer.resize(renderer.width, renderer.height, resolution);
    } else {
      this.afterInit(() => this.setResolution(resolution));
    }
  }

  /** The native renderer's texture system once the renderer is initialized, `null` before. */
  public get nativeTextureSystem(): unknown {
    return this._initialized ? (this.application.renderer as any).texture : null;
  }

  /**
   * Joins the scene's `renderers` (so `PixiFactory.prepare` uploads through it), puts the scene's
   * world container on this application's stage, and starts the physics debug view if it is
   * active. With several renderers on one scene, each takes the world container back onto its own
   * stage before it draws.
   */
  addToWorld(world: PixiGgWorld): void {
    this.world = world;
    this.scene.renderers.add(this);
    this.takeWorldContainer(this.scene.requireNativeContainer('adding a renderer to the world'));
    if (this.physicsDebugViewActive) {
      this.debugView = new PixiPhysicsDebugView(world);
      this.application.stage.addChild(this.debugView.debugContainer);
    }
  }

  removeFromWorld(world: PixiGgWorld, dispose?: boolean): void {
    if (this.physicsDebugViewActive) {
      this.debugView!.dispose();
      this.debugView = null;
    }
    this.releaseWorldContainer();
    this.scene.renderers.delete(this);
    this.world = null;
    if (dispose) {
      this.dispose();
    }
  }

  render(): void {
    if (this._initialized) {
      // no drawing while the WebGL context is lost (three.js skips it too): pixi would compile its
      // programs without uniforms then, and the uniform sync functions it keeps across the context
      // restore throw on every later frame. A WebGPU renderer has no `gl`.
      if ((this.application.renderer as WebGLRenderer).gl?.isContextLost()) {
        return;
      }
      if (this.debugView) {
        this.debugView.sync();
      }
      const width = this.application.renderer.width;
      const height = this.application.renderer.height;
      // the screen point the camera position is drawn at, which the view zooms and rotates around
      const topLeft = this.camera.origin === 'top-left';
      const originX = topLeft ? 0 : width / 2;
      const originY = topLeft ? 0 : height / 2;

      this.applyBackground(width, height);
      // screen pixels per meter of the world for this frame; the camera (possibly swapped in since
      // construction) converts with the same value
      this.camera.pixelsPerMeter = this.scene.pixelsPerMeter;
      const scale = this.camera.zoom * this.scene.pixelsPerMeter;
      // a square (in meters) around the camera position covering the whole view at any rotation:
      // from the view's center that is half its diagonal, from a corner the whole diagonal
      const halfExtent = Math.hypot(width, height) / (topLeft ? 1 : 2) / scale;
      for (const layer of this.scene.parallaxLayers) {
        layer.updateView(this.camera.position, { x: halfExtent, y: halfExtent });
      }
      if (this.scene.nativeContainer) {
        this.takeWorldContainer(this.scene.nativeContainer);
      }

      const containers = [this.scene.nativeContainer, this.debugView?.debugContainer].filter(x => !!x);
      for (const container of containers) {
        container.pivot.x = 0;
        container.pivot.y = 0;
        container.scale.x = scale;
        container.scale.y = scale;
        container.pivot.x = this.camera.position.x;
        container.pivot.y = this.camera.position.y;
        container.rotation = -this.camera.rotation;
        container.position.x = originX;
        container.position.y = originY;
      }
      this.application.render();
    } else {
      this.afterInit(() => this.render());
    }
  }

  /** Where the world container goes on the stage: above the background sprite, below the rest. */
  private get worldContainerIndex(): number {
    return this.backgroundSprite ? 1 : 0;
  }

  /**
   * Puts the scene's world container on this application's stage, under the physics debug view,
   * unless it is there already. Taken from another renderer of the scene (or after this renderer was
   * away from it), the objects that changed since this renderer last drew them get pixi's change
   * flags raised again, see `invalidateViewsChangedSince`. With one renderer that happens once.
   */
  private takeWorldContainer(container: Container): void {
    const stage = this.application.stage;
    if (container.parent === stage) {
      return;
    }
    invalidateViewsChangedSince(container, this.drawnViewTicks);
    stage.addChildAt(container, this.worldContainerIndex);
  }

  /** Takes the scene's world container off this application's stage, when it is there. */
  private releaseWorldContainer(): void {
    const container = this.scene.nativeContainer;
    if (container && container.parent === this.application.stage) {
      this.application.stage.removeChild(container);
    }
  }

  /**
   * Shows the scene's `environment.background`: a color becomes the renderer's clear color, a
   * texture a sprite behind the world container scaled to cover the whole canvas. Without one the
   * renderer keeps the clear color it was created with.
   */
  private applyBackground(width: number, height: number): void {
    const background = this.scene.environment.background;
    if (background instanceof Texture) {
      this.setClearColor(null);
      if (!this.backgroundSprite) {
        this.backgroundSprite = new Sprite();
        this.application.stage.addChildAt(this.backgroundSprite, 0);
      }
      const sprite = this.backgroundSprite;
      sprite.texture = background;
      const scale = Math.max(width / background.width, height / background.height);
      sprite.scale.set(scale);
      sprite.position.set((width - background.width * scale) / 2, (height - background.height * scale) / 2);
      return;
    }
    if (this.backgroundSprite) {
      this.backgroundSprite.destroy({ texture: false });
      this.backgroundSprite = null;
    }
    this.setClearColor(background ?? null);
  }

  /**
   * Overrides the renderer's clear color with `color`, or with `null` puts back the one the
   * renderer was created with. The alpha the renderer was created with is kept either way.
   */
  private setClearColor(color: number | null): void {
    if (this.appliedClearColor === color) {
      return;
    }
    this.appliedClearColor = color;
    const background = this.application.renderer.background;
    if (!this.initialClear) {
      this.initialClear = { color: background.color.toNumber(), alpha: background.alpha };
    }
    // pixi's color setter resets alpha to opaque
    background.color = color ?? this.initialClear.color;
    background.alpha = this.initialClear.alpha;
  }

  /**
   * A canvas the app passed in stays in the page (its layout is the app's), only a canvas pixi
   * created itself is removed. Either way pixi loses the WebGL context on destroy, so the canvas
   * can't host another renderer.
   */
  private get nativeDestroyOptions(): { removeView: boolean } {
    return { removeView: !this.canvas };
  }

  /**
   * Destroys the pixi application and with it the WebGL context of its canvas, right away instead
   * of at garbage collection (a page gets only about 16 contexts). The canvas can't host another
   * renderer afterwards: core's `replaceCanvas` puts a blank copy in its place for the next one.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.scene.renderers.delete(this);
    // destroying the application destroys its stage's children; the world container is the scene's
    this.releaseWorldContainer();
    this.backgroundSprite?.destroy({ texture: false });
    this.backgroundSprite = null;
    // nothing waiting for init (a deferred render or resize) runs any more; no-op after a failed init
    this.onInitialized$.complete();
    if (this._initialized) {
      this.application.destroy(this.nativeDestroyOptions, true);
    }
    // otherwise pixi's Application can't be destroyed before its init resolves (its plugins
    // aren't set up yet), so the init callback does it; a failed init left nothing to destroy
  }
}
