import { Pnt3, Point3, Point4, Qtrn, TickOrder } from '../../base';
import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { Gg3dWorldTypeDocVPatch, VisualTypeDocRepo3D } from '../gg-3d-world';
import { IRenderable3dEntity } from './i-renderable-3d.entity';
import { IFrameSwitchable, switchPoseFrame } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';
import { Attachment } from '../../base/entities/attachment';

/** Where a `Sprite3dEntity` is: on its own, or following another entity. */
export type Sprite3dPlacement = {
  /**
   * Something to follow (any entity, or anything with a `position` and `rotation`): the sprite sits
   * at `offset` in its frame, re-read on every tick. Can be changed later with `attachTo()`/`detach()`.
   * While it is an entity outside any world (removed, or not added yet), the sprite is hidden.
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
 * Following an entity doesn't tie the sprite's lifetime to it: while the target is outside any world
 * (removed, or not added yet) the sprite is hidden, and it shows again when the target is back. Make
 * the sprite a child of the entity it follows (`addChildren`) to have it removed and disposed with it.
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

  private readonly attachment = new Attachment<Point3, Point4>(
    Pnt3.O,
    (position, rotation, offset) => Pnt3.add(position, Pnt3.rot(offset, rotation)),
    () => this.updateVisibility(),
  );

  private _position: Point3 = Pnt3.O;
  /** The sprite's position (with `attachTo`, where the target and offset put it at the last update). */
  public get position(): Point3 {
    return this._position;
  }

  /** Moves the sprite. Ignored while attached (it follows the target then). */
  set position(value: Point3) {
    if (this.attachment.target) {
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
    if (this.attachment.target) {
      return;
    }
    this._rotation = value;
    this.sprite.rotation = value;
  }

  /**
   * Wraps `sprite` in an entity, starting from the sprite's current position and rotation, or
   * following `placement.attachTo`.
   * @param sprite - The sprite component this entity owns, from `visualScene.factory.createSprite`;
   * added as the entity's component, so it joins and leaves the scene with the entity and is
   * disposed with it. Its look (texture, size, color, region) is changed on it directly.
   * @param placement - What to follow and at which offset; by default nothing
   */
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
    this.attachment.attach(target, offset);
    this.syncAttachment();
  }

  /** Stops following the target; the sprite stays where it was (and is shown again, if hidden for it). */
  public detach(): void {
    this.syncAttachment();
    this.attachment.detach();
  }

  /** What the sprite follows, if anything. */
  public get attachedTo(): IPositionable3d | null {
    return this.attachment.target;
  }

  /** The sprite's position in the frame of what it follows. */
  public get offset(): Point3 {
    return this.attachment.offset;
  }

  public set offset(value: Point3) {
    this.attachment.offset = value;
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

  /**
   * Shows or hides the sprite according to `worldVisible`, hiding it also while the entity it
   * follows is outside any world, then updates the children.
   */
  public updateVisibility(): void {
    this.sprite.visible = this.worldVisible && !this.attachment.away;
    super.updateVisibility();
  }

  private syncAttachment(): void {
    const pose = this.attachment.update();
    if (!pose) {
      return;
    }
    this._position = pose.position;
    this._rotation = pose.rotation;
    this.sprite.position = pose.position;
    this.sprite.rotation = pose.rotation;
  }
}
