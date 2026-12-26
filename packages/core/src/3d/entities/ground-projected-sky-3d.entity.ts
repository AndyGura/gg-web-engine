import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { Pnt3, Point3, Point4, Qtrn, TickOrder } from '../../base';
import { IRenderable3dEntity } from './i-renderable-3d.entity';
import { Gg3dWorldTypeDocVPatch, VisualTypeDocRepo3D } from '../gg-3d-world';
import { IFrameSwitchable, switchPoseFrame } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';

/**
 * A positioned entity wrapping a ground-projected sky (`VTypeDoc['groundProjectedSky']`, see
 * `IGroundProjectedSky3dComponent`), created by `Gg3dWorld.addGroundProjectedSky` or the
 * `"GroundProjectedSky"` level-JSON class, or by hand from
 * `visualScene.factory.createGroundProjectedSky(...)`. Its position is the point on the ground
 * right below the panorama's camera; its rotation turns the panorama. Hiding it (`visible`) hides
 * the sky.
 *
 * In a world with backdrops, add it as a child of the farthest backdrop instead (see
 * `IGroundProjectedSky3dComponent` for why and how it is sized there).
 * @template VTypeDoc - The visual type document repository (parametrize it the same way the app's
 * world type is, so `.sky` comes back as the adapter-specific type)
 *
 * @example
 * ```ts
 * const panorama = await world.loader.loadTexture('assets/city.jpg', { mapping: 'equirectangular' });
 * world.visualScene.setEnvironment({ environmentMap: panorama }); // what lit materials reflect
 * // the panorama's ground under the car, its camera having been 1.7 m above it
 * world.addGroundProjectedSky({ texture: panorama, height: 1.7, radius: 200 }, car.position);
 * ```
 */
export class GroundProjectedSky3dEntity<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D>
  extends IRenderable3dEntity<Gg3dWorldTypeDocVPatch<VTypeDoc>>
  implements IPositionable3d, IFrameSwitchable
{
  static readonly entityTypeName: string = 'GroundProjectedSky3dEntity';
  public readonly tickOrder = TickOrder.OBJECTS_BINDING;

  private _position: Point3 = Pnt3.O;
  public get position(): Point3 {
    return this._position;
  }

  set position(value: Point3) {
    this.sky.position = value;
    this._position = value;
  }

  private _rotation: Point4 = Qtrn.O;
  public get rotation(): Point4 {
    return this._rotation;
  }

  set rotation(value: Point4) {
    this.sky.rotation = value;
    this._rotation = value;
  }

  /** `IFrameSwitchable`: moves the sky by `delta`, its ground and the way the panorama faces both keeping their global place. */
  public onFrameSwitch(delta: Frame3d): void {
    switchPoseFrame(this.sky, delta);
    this._position = delta.toGlobalPoint(this._position);
    this._rotation = delta.toGlobalRotation(this._rotation);
  }

  /**
   * Wraps `sky` in an entity, starting from the sky's current position and rotation.
   * @param sky - The ground-projected sky component this entity owns, from
   * `visualScene.factory.createGroundProjectedSky`; added as the entity's component, so it joins
   * and leaves the scene with the entity and is disposed with it. Its `height`, `radius` and
   * texture are changed on it directly.
   */
  constructor(public readonly sky: VTypeDoc['groundProjectedSky']) {
    super();
    this.addComponents(this.sky);
    this._position = this.sky.position;
    this._rotation = this.sky.rotation;
  }

  /** Shows or hides the sky according to `worldVisible`, then updates the children. */
  public updateVisibility(): void {
    this.sky.visible = this.worldVisible;
    super.updateVisibility();
  }
}
