import { AnimationFunction, AnimationMixer, lerpNumber, Pnt2, Point2 } from '../../../base';
import { takeUntil } from 'rxjs';
import { Gg2dWorld, Gg2dWorldTypeDocRepo } from '../../gg-2d-world';
import { Entity2d } from '../entity-2d';

type Positioning2d = {
  position: Point2;
  rotation: number;
};

/**
 * Drives an entity's `position` and `rotation` from an animation function, called with the world
 * clock's elapsed time and tick delta (milliseconds) on every tick it gets. An `AnimationMixer`, so
 * `transitAnimationFunction` blends smoothly into another function over a given time: positions are
 * interpolated linearly, and so is the rotation angle (taken as a plain number, so a blend across
 * `±π` turns the long way round). Ticks at `TickOrder.ANIMATION_MIXERS`, after the physics step and
 * the entities' sync from their bodies: on an entity with a rigid body, each tick teleports the body.
 *
 * @example
 * ```ts
 * // a platform swinging 2 m left and right of x = 0 every 4 seconds
 * const animator = new Entity2dPositioningAnimator(platform, elapsed => ({
 *   position: { x: 2 * Math.sin((elapsed / 4000) * 2 * Math.PI), y: 1 },
 *   rotation: 0,
 * }));
 * world.addEntity(animator);
 * ```
 * @typeParam T - The type of the animated entity
 */
export class Entity2dPositioningAnimator<T extends Entity2d = Entity2d> extends AnimationMixer<
  Positioning2d,
  Point2,
  number,
  Gg2dWorldTypeDocRepo
> {
  static readonly entityTypeName: string = 'Entity2dPositioningAnimator';
  /**
   * @param entity - The entity to move; may be replaced later through the `entity` field
   * @param _animationFunction - Returns the `{ position, rotation }` to apply for the given elapsed
   * time and delta, in milliseconds
   */
  constructor(
    public entity: T,
    protected _animationFunction: AnimationFunction<Positioning2d>,
  ) {
    super(_animationFunction, (a, b, t) => ({
      position: Pnt2.lerp(a.position, b.position, t),
      rotation: lerpNumber(a.rotation, b.rotation, t),
    }));
  }

  /**
   * Starts applying the animation's value to `entity` on every tick, until the animator is removed.
   * Called by `GgWorld.addEntity`; not meant to be called directly.
   */
  onSpawned(world: Gg2dWorld) {
    super.onSpawned(world);
    this.value$.pipe(takeUntil(this._onRemoved$)).subscribe(value => this.applyPositioning(value));
  }

  protected applyPositioning(value: Positioning2d) {
    this.entity.position = value.position;
    this.entity.rotation = value.rotation;
  }
}
