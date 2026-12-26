import { Pnt3, Point3, Point4, Qtrn, TickOrder } from '../../base';
import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { Gg3dWorldTypeDocVPatch, VisualTypeDocRepo3D } from '../gg-3d-world';
import { IRenderable3dEntity } from './i-renderable-3d.entity';
import { IFrameSwitchable, switchPoseFrame } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';

/**
 * Wraps one sprite batch (`ISpriteBatch3dComponent`, from `visualScene.factory.createSpriteBatch`)
 * as a world entity: its position and rotation are the batch's, which its sprites' positions are
 * relative to. Shown and hidden with its parent entity; removing it removes the batch. Create one
 * with `Gg3dWorld.addSpriteBatch`, or construct it and add it to a world (or to an entity - a
 * streamed map chunk - to dispose it with that entity).
 *
 * @example
 * ```ts
 * // the glows of a section's street lamps, in one draw call
 * const glows = world.addSpriteBatch({ capacity: lamps.length, texture: glow, blending: 'additive', sort: false });
 * glows.batch.setSprites(lamps.map(lamp => ({ position: lamp, size: 1.5, color: 0xffd9a0, depthBias: 0.5 })));
 * ```
 * @template VTypeDoc - The visual type document repository (as the app's world is parametrized)
 */
export class SpriteBatch3dEntity<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D>
  extends IRenderable3dEntity<Gg3dWorldTypeDocVPatch<VTypeDoc>>
  implements IPositionable3d, IFrameSwitchable
{
  static readonly entityTypeName: string = 'SpriteBatch3dEntity';
  public readonly tickOrder = TickOrder.OBJECTS_BINDING;

  private _position: Point3 = Pnt3.O;
  public get position(): Point3 {
    return this._position;
  }

  set position(value: Point3) {
    this._position = value;
    this.batch.position = value;
  }

  private _rotation: Point4 = Qtrn.O;
  public get rotation(): Point4 {
    return this._rotation;
  }

  set rotation(value: Point4) {
    this._rotation = value;
    this.batch.rotation = value;
  }

  /**
   * Wraps `batch` in an entity, starting from the batch's current position and rotation.
   * @param batch - The sprite batch component this entity owns, from
   * `visualScene.factory.createSpriteBatch`; added as the entity's component, so it joins and
   * leaves the scene with the entity and is disposed with it. Its sprites are set on it directly
   * (`batch.setSprites`).
   */
  constructor(public readonly batch: VTypeDoc['spriteBatch']) {
    super();
    this.addComponents(this.batch);
    this._position = this.batch.position;
    this._rotation = this.batch.rotation;
  }

  /**
   * `IFrameSwitchable`: moves the batch by `delta`, and its sprites with it (their positions are
   * relative to the batch): they keep their global place.
   */
  public onFrameSwitch(delta: Frame3d): void {
    switchPoseFrame(this.batch, delta);
    this._position = this.batch.position;
    this._rotation = this.batch.rotation;
  }

  /** Shows or hides the batch according to `worldVisible`, then updates the children. */
  public updateVisibility(): void {
    this.batch.visible = this.worldVisible;
    super.updateVisibility();
  }
}
