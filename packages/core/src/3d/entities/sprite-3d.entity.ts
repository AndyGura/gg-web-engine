import { Pnt3, Point3, Point4, Qtrn, TickOrder } from '../../base';
import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { Gg3dWorldTypeDocVPatch, VisualTypeDocRepo3D } from '../gg-3d-world';
import { IRenderable3dEntity } from './i-renderable-3d.entity';
import { IFrameSwitchable, switchPoseFrame } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';

/** Where a `Sprite3dEntity` is: on its own, or following another entity. */
export type Sprite3dPlacement = {
  /**
   * Something to follow (any entity, or anything with a `position` and `rotation`): the sprite sits
   * at `offset` in its frame, re-read on every tick. Can be changed later with `attachTo()`/`detach()`.
   */
  attachTo?: IPositionable3d | null;
  /** The sprite's position in the frame of `attachTo`. Default: its origin. */
  offset?: Point3;
};

/**
 * Wraps one sprite (`ISprite3dComponent`, from `visualScene.factory.createSprite`) as a world entity:
 * standing where it is put, or following another entity (`attachTo`) at a local `offset` - a marker
 * over a car, the glow of one of its lamps. It is shown and hidden with its parent entity, and
 * removing it removes the sprite. Create one with `Gg3dWorld.addSprite`, or construct it and add it
 * to a world (or to an entity, with `addChildren`, to dispose it with that entity).
 *
 * @example
 * ```ts
 * // a marker 2 m over a car (3D worlds are Z-up), removed with the car
 * const marker = new Sprite3dEntity(world.visualScene.factory.createSprite({ texture, size: 0.75, alphaTest: 0.5, depthWrite: true }), {
 *   attachTo: car,
 *   offset: { x: 0, y: 0, z: 2 },
 * });
 * car.addChildren(marker);
 * ```
 * @template VTypeDoc - The visual type document repository (as the app's world is parametrized)
 */
export class Sprite3dEntity<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D>
  extends IRenderable3dEntity<Gg3dWorldTypeDocVPatch<VTypeDoc>>
  implements IPositionable3d, IFrameSwitchable
{
  static readonly entityTypeName: string = 'Sprite3dEntity';
  // after every controller, animator and physics sync of the frame, so an attached sprite reads its
  // target's final transform, and before the renderers draw it
  public readonly tickOrder = TickOrder.RENDERING - 10;

  private _attachTo: IPositionable3d | null = null;
  private _offset: Point3 = Pnt3.O;

  private _position: Point3 = Pnt3.O;
  /** The sprite's position (with `attachTo`, where the target and offset put it at the last update). */
  public get position(): Point3 {
    return this._position;
  }

  /** Moves the sprite. Ignored while attached (it follows the target then). */
  set position(value: Point3) {
    if (this._attachTo) {
      return;
    }
    this._position = value;
    this.sprite.position = value;
  }

  private _rotation: Point4 = Qtrn.O;
  /**
   * The rotation (with `attachTo`, the target's). It turns the `offset` of an attached sprite, never
   * the sprite itself, which faces the camera.
   */
  public get rotation(): Point4 {
    return this._rotation;
  }

  /** Ignored while attached (it follows the target then). */
  set rotation(value: Point4) {
    if (this._attachTo) {
      return;
    }
    this._rotation = value;
    this.sprite.rotation = value;
  }

  constructor(
    public readonly sprite: VTypeDoc['sprite'],
    placement: Sprite3dPlacement = {},
  ) {
    super();
    this.addComponents(this.sprite);
    this._position = this.sprite.position;
    this._rotation = this.sprite.rotation;
    if (placement.attachTo) {
      this.attachTo(placement.attachTo, placement.offset);
    }
    this.tick$.subscribe(() => this.syncAttachment());
  }

  /** Makes the sprite follow `target` (an entity, or anything with a `position` and `rotation`), at `offset` in the target's frame. */
  public attachTo(target: IPositionable3d, offset: Point3 = Pnt3.O): void {
    this._attachTo = target;
    this._offset = offset;
    this.syncAttachment();
  }

  /** Stops following the target; the sprite stays where it was. */
  public detach(): void {
    this.syncAttachment();
    this._attachTo = null;
  }

  /** What the sprite follows, if anything. */
  public get attachedTo(): IPositionable3d | null {
    return this._attachTo;
  }

  /** The sprite's position in the frame of what it follows. */
  public get offset(): Point3 {
    return this._offset;
  }

  public set offset(value: Point3) {
    this._offset = value;
    this.syncAttachment();
  }

  /**
   * `IFrameSwitchable`: moves the sprite by `delta`. An attached one also follows its target again
   * on its next tick.
   */
  public onFrameSwitch(delta: Frame3d): void {
    switchPoseFrame(this.sprite, delta);
    this._position = delta.toGlobalPoint(this._position);
    this._rotation = delta.toGlobalRotation(this._rotation);
  }

  public updateVisibility(): void {
    this.sprite.visible = this.worldVisible;
    super.updateVisibility();
  }

  private syncAttachment(): void {
    const target = this._attachTo;
    if (!target) {
      return;
    }
    const rotation = target.rotation;
    this._rotation = rotation;
    this._position = Pnt3.add(target.position, Pnt3.rot(this._offset, rotation));
    this.sprite.position = this._position;
    this.sprite.rotation = rotation;
  }
}
