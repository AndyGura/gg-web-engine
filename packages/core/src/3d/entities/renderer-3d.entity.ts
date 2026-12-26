import { IRendererEntity, Point3, Point4, RenderLayer } from '../../base';
import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { VisualTypeDocRepo3D } from '../gg-3d-world';
import { IFrameSwitchable, switchPoseFrame } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';

/**
 * The 3D renderer entity: draws the world onto a canvas through a camera, on every world tick at
 * `TickOrder.RENDERING`. Created by `Gg3dWorld.addRenderer`. Its `position`/`rotation` are the
 * camera's, in the world's local space (3D is Z-up).
 * @template VTypeDoc - The visual type document repository (parametrize it the same way the app's
 * world type is, so `renderer` and `camera` come back as the adapter-specific types)
 */
export class Renderer3dEntity<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D>
  extends IRendererEntity<Point3, Point4, VTypeDoc>
  implements IPositionable3d, IFrameSwitchable
{
  static readonly entityTypeName: string = 'Renderer3dEntity';

  /**
   * `IFrameSwitchable`: moves the camera by `delta` (once, also when a `Camera3dEntity` wraps the
   * same camera), so the next frame is drawn from the same global viewpoint.
   */
  public onFrameSwitch(delta: Frame3d): void {
    switchPoseFrame(this.camera, delta);
  }

  /**
   * Whether this renderer draws the world's backdrops behind the world: proxies to
   * `renderer.drawBackdrops` (see `IRenderer3dComponent`), the `drawBackdrops` renderer option.
   * Turn it off for a view that must show the world alone, such as a rear-view mirror; the next
   * frame follows a change.
   */
  get drawBackdrops(): boolean {
    return this.renderer.drawBackdrops;
  }

  set drawBackdrops(value: boolean) {
    this.renderer.drawBackdrops = value;
  }

  /**
   * Proxies to `this.camera.enableRenderLayer`/`disableRenderLayer`/`isRenderLayerEnabled` - see
   * `ICamera3dComponent`'s own doc for what enabling/disabling a render layer on a camera means.
   * Mirrors the inherited `position`/`rotation` accessors (`IRendererEntity`), which proxy to the
   * same underlying `camera` for the same reason: call sites driving a renderer/its camera (e.g.
   * `PlayerCharacterController`) shouldn't need to reach through `this.camera.camera` just because
   * this one concept doesn't already have its own top-level accessor the way position/rotation do.
   */
  enableRenderLayer(layer: RenderLayer): void {
    this.camera.enableRenderLayer(layer);
  }

  /** See `enableRenderLayer`'s own doc. */
  disableRenderLayer(layer: RenderLayer): void {
    this.camera.disableRenderLayer(layer);
  }

  /** See `enableRenderLayer`'s own doc. */
  isRenderLayerEnabled(layer: RenderLayer): boolean {
    return this.camera.isRenderLayerEnabled(layer);
  }
}
