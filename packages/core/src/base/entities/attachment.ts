import { IPositionable } from '../interfaces/i-positionable';
import { IEntity } from './i-entity';

/** Where an attachment puts its follower: a position and the target's rotation. */
export type AttachmentPose<D, R> = { position: D; rotation: R };

/**
 * What a follower entity (`Sprite3dEntity`, `ParticleSystem3dEntity`, `ParticleSystem2dEntity`)
 * follows: a target with a position and a rotation (an entity, or any such object), and an offset
 * in the target's frame. The follower reads {@link update} on its tick and places itself at the
 * pose it returns.
 *
 * A target that is an entity outside any world - removed, disposed, or not added yet - is
 * {@link away}: its pose no longer says where anything is, so {@link update} returns `null` and the
 * follower hides (and stops whatever it does on its tick) until the target is in a world again.
 */
export class Attachment<D, R> {
  private _target: IPositionable<D, R> | null = null;
  private _offset: D;
  private _away = false;

  /**
   * @param origin - The offset when none is given
   * @param place - Where `offset`, a point in the frame of a target at `position` turned by
   * `rotation`, is in the world
   * @param onAwayChanged - Called whenever {@link away} changes, to show or hide the follower
   */
  constructor(
    private readonly origin: D,
    private readonly place: (position: D, rotation: R, offset: D) => D,
    private readonly onAwayChanged: () => void,
  ) {
    this._offset = origin;
  }

  /** What is followed, if anything. */
  public get target(): IPositionable<D, R> | null {
    return this._target;
  }

  /** The follower's position in the target's frame. */
  public get offset(): D {
    return this._offset;
  }

  public set offset(value: D) {
    this._offset = value;
  }

  /**
   * Whether the target is an entity outside any world, as of the last {@link update}. Always
   * `false` with no target, or with a target that is not an entity.
   */
  public get away(): boolean {
    return this._away;
  }

  /** Follows `target` from now on, at `offset` (default: the target's origin) in its frame. */
  public attach(target: IPositionable<D, R>, offset: D = this.origin): void {
    this._target = target;
    this._offset = offset;
  }

  /** Follows nothing from now on. */
  public detach(): void {
    this._target = null;
    this.setAway(false);
  }

  /**
   * Reads the target: the follower's pose (the offset placed in the target's frame, the target's
   * rotation), or `null` when nothing is followed or the target is {@link away}.
   */
  public update(): AttachmentPose<D, R> | null {
    const target = this._target;
    this.setAway(target instanceof IEntity && !target.world);
    if (!target || this._away) {
      return null;
    }
    const rotation = target.rotation;
    return { position: this.place(target.position, rotation, this._offset), rotation };
  }

  private setAway(value: boolean): void {
    if (value !== this._away) {
      this._away = value;
      this.onAwayChanged();
    }
  }
}
