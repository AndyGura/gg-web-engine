import { IComponent } from '../i-component';
import { VisualTypeDocRepo } from '../../gg-world';
import { RendererOptions } from './i-renderer.component';

/**
 * The rendering side of a world: owns a visual adapter's native scene and the factory for its
 * display objects, and creates renderers. A `GgWorld` is composed from it, a physics world and an
 * audio scene.
 * @template D - The position type
 * @template R - The rotation type
 * @template VTypeDoc - The visual type document repository
 */
export interface IVisualSceneComponent<
  D,
  R,
  VTypeDoc extends VisualTypeDocRepo<D, R> = VisualTypeDocRepo<D, R>,
> extends IComponent {
  /**
   * Short, stable name of the rendering library behind this scene (`'three'`, `'pixi'`, ...), the
   * same for every instance of an adapter. Shown in the dev console's world info and handy in logs
   * or bug reports; never meant for branching gameplay code on.
   */
  readonly backendName: string;

  /** Factory creating this adapter's display objects (primitives, cameras, ...). */
  readonly factory: VTypeDoc['factory'];

  /**
   * Prepares the native scene. `GgWorld.init()` calls it, together with the physics world's and
   * audio scene's `init()`.
   */
  init(): Promise<void>;

  /**
   * Creates a renderer drawing this scene from `camera`. The world's `addRenderer` calls it and
   * wraps the result in a renderer entity.
   * @param canvas - The canvas to draw into; without one the adapter creates a canvas of its own.
   * @param rendererOptions - Overrides of the {@link RendererOptions} defaults, plus the adapter's
   * own extra options.
   */
  createRenderer(
    camera: VTypeDoc['camera'],
    canvas?: HTMLCanvasElement,
    rendererOptions?: Partial<RendererOptions & VTypeDoc['rendererExtraOpts']>,
  ): VTypeDoc['renderer'];
}
