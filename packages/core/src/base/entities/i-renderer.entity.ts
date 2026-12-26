import { IEntity, TickOrder } from './i-entity';
import { GgWorld, GgWorldTypeDocVPatch, VisualTypeDocRepo } from '../gg-world';
import { BehaviorSubject, Observable, takeUntil } from 'rxjs';
import { distinctUntilChanged, filter } from 'rxjs/operators';
import { Point2 } from '../models/points';
import { RendererOptions } from '../components/rendering/i-renderer.component';
import { viewportSize$ } from '../components/rendering/viewport';
import { IPositionable } from '../interfaces/i-positionable';
import { markCanvasReleased } from '../components/rendering/canvas-reuse';

/**
 * Represents a base class for a renderer entity.
 * @class
 */
export abstract class IRendererEntity<D, R, VTypeDoc extends VisualTypeDocRepo<D, R> = VisualTypeDocRepo<D, R>>
  extends IEntity<D, R, GgWorldTypeDocVPatch<D, R, VTypeDoc>>
  implements IPositionable<D, R>
{
  public readonly tickOrder = TickOrder.RENDERING;
  /** Represents the current size of the renderer. */
  protected _rendererSize$: BehaviorSubject<Point2 | null> = new BehaviorSubject<Point2 | null>(null);
  /**
   * Gets the observable that represents the current size of the renderer.
   * @returns {Observable<Point2 | null>} - An observable that represents the size of the renderer.
   */
  public get rendererSize$(): Observable<Point2 | null> {
    return this._rendererSize$.asObservable();
  }

  /**
   Gets the current size of the renderer.
   @returns {Point2 | null} - The size of the renderer.
   */
  public get rendererSize(): Point2 | null {
    return this._rendererSize$.getValue();
  }

  /**
   * The renderer's options - the renderer component's own object, so a live option written here
   * (`redrawWhenPaused`) applies to it.
   */
  public get rendererOptions(): RendererOptions {
    return this.renderer.rendererOptions;
  }

  /** The camera the renderer draws from; this entity's `position`/`rotation` are the camera's. */
  public get camera(): VTypeDoc['camera'] {
    return this.renderer.camera;
  }

  public get position(): D {
    return this.camera.position;
  }

  set position(value: D) {
    this.renderer.camera.position = value;
  }

  public get rotation(): R {
    return this.renderer.camera.rotation;
  }

  set rotation(value: R) {
    this.renderer.camera.rotation = value;
  }

  /**
   * Whether this renderer draws one frame while its world is paused when it is added to the world
   * and right after it takes a new size or resolution (only while it is `active`): proxies to the
   * `redrawWhenPaused` renderer option, true by default.
   */
  get redrawWhenPaused(): boolean {
    return this.rendererOptions.redrawWhenPaused;
  }

  set redrawWhenPaused(value: boolean) {
    this.rendererOptions.redrawWhenPaused = value;
  }

  /** get flag whether renderer shows physics debugger view */
  get physicsDebugViewActive(): boolean {
    return this.renderer.physicsDebugViewActive;
  }

  /** turns on/off physics debugger view for this renderer */
  set physicsDebugViewActive(value: boolean) {
    this.renderer.physicsDebugViewActive = value;
  }

  /**
   * @param renderer - The renderer component, added as this entity's component. It draws a frame on
   * every tick of the entity.
   */
  constructor(public readonly renderer: VTypeDoc['renderer']) {
    super();
    this.addComponents(renderer);
    this.tick$.subscribe(() => {
      this.renderer.render();
    });
  }

  /**
   * Spawns the renderer and starts following its size and resolution: `RendererOptions.size`
   * (`'fullscreen'` and the function form follow the viewport, an observable is followed as it
   * emits) becomes `resizeRenderer` calls and an observable `forceResolution` becomes
   * `setResolution` calls (values that are not a positive finite number dropped, repeats skipped),
   * both until the entity is removed. With `'fullscreen'` or the function form the canvas gets
   * `position: absolute`. Ends with a redraw when the world is paused (see `redrawWhenPaused`).
   */
  onSpawned(world: GgWorld<D, R, GgWorldTypeDocVPatch<D, R, VTypeDoc>>) {
    this._rendererSize$.next(null);
    const size = this.rendererOptions.size;
    if (size == 'fullscreen' || typeof size === 'function') {
      if (this.renderer.canvas) {
        this.renderer.canvas.style.position = 'absolute';
      }
      viewportSize$()
        .pipe(takeUntil(this._onRemoved$))
        .subscribe(pageSize => {
          this._rendererSize$.next(typeof size === 'function' ? size(pageSize) : pageSize);
        });
    } else if (isObservableLike<Point2>(size)) {
      size.pipe(takeUntil(this._onRemoved$)).subscribe(newSize => {
        this._rendererSize$.next(newSize);
      });
    } else {
      this._rendererSize$.next(size);
    }
    const resolution = this.rendererOptions.forceResolution;
    if (isObservableLike<number>(resolution)) {
      resolution
        .pipe(
          takeUntil(this._onRemoved$),
          filter(value => typeof value === 'number' && value > 0 && isFinite(value)),
          distinctUntilChanged(),
        )
        .subscribe(value => {
          this.renderer.setResolution(value);
          this.redrawIfPaused();
        });
    }
    this._rendererSize$
      .pipe(
        takeUntil(this._onRemoved$),
        distinctUntilChanged((a, b) => a?.x == b?.x && a?.y == b?.y),
      )
      .subscribe(size => {
        if (size) {
          this.renderer.resizeRenderer(size);
          this.redrawIfPaused();
        }
      });
    super.onSpawned(world);
    this.redrawIfPaused();
  }

  /**
   * Draws one frame when `redrawWhenPaused` is on, this renderer is active and its world is paused:
   * called once the entity is spawned and after each new size or resolution. The size and
   * resolution applied while spawning are drawn by the call at the end of `onSpawned` (before it
   * the world isn't set, so those calls draw nothing).
   */
  protected redrawIfPaused(): void {
    if (this.rendererOptions.redrawWhenPaused && this.active && this.world?.isPaused) {
      this.renderer.render();
    }
  }

  /**
   * Disposes the renderer, which releases its canvas's WebGL context: that canvas can't host
   * another renderer (`addRenderer` throws for it) - use `replaceCanvas` for the next one.
   */
  dispose() {
    super.dispose();
    this._rendererSize$.complete();
    markCanvasReleased(this.renderer.canvas);
  }
}

/**
 * Whether `x` is an observable. Checked by shape rather than `instanceof`: an app can end up with two
 * copies of rxjs, and an observable of the other copy fails `instanceof Observable`.
 */
function isObservableLike<T>(x: unknown): x is Observable<T> {
  return (
    x instanceof Observable ||
    (!!x && typeof (x as any).subscribe === 'function' && typeof (x as any).pipe === 'function')
  );
}
