import { AnimationFunction, AnimationMixer, Pnt3, Point3, Point4, Qtrn } from '../../../../base';
import { takeUntil } from 'rxjs';
import { Gg3dWorld, Gg3dWorldTypeDocRepo } from '../../../gg-3d-world';
import { IPositionable3d } from '../../../interfaces/i-positionable-3d';

type Positioning3d = {
  position: Point3;
  rotation: Point4;
};

/**
 * Drives an entity's position and rotation from an animation function.
 *
 * The animation function answers in the world's current local coordinates, and is called again on
 * every tick: one that reads live entity positions (a camera following a car) keeps following them
 * through a frame switch (`Gg3dWorld.switchFrame`). A path fixed in space is best written in global
 * coordinates and mapped each tick with `world.toLocalPoint`/`world.toLocalRotation`, so it stays in
 * place when the world's frame changes.
 */
export class Entity3dPositioningAnimator<T extends IPositionable3d = IPositionable3d> extends AnimationMixer<
  Positioning3d,
  Point3,
  Point4,
  Gg3dWorldTypeDocRepo
> {
  static readonly entityTypeName: string = 'Entity3dPositioningAnimator';
  /**
   * @param entity - What is driven (an entity, or anything with a writable `position` and
   * `rotation`): on every tick of the animator (at `TickOrder.ANIMATION_MIXERS`) it gets the
   * function's position and rotation
   * @param _animationFunction - The initial animation function, called with the world clock's
   * elapsed time and the tick's delta (milliseconds); replace it later with `animationFunction` or
   * `transitAnimationFunction`. Transitions interpolate the position linearly and the rotation
   * spherically.
   */
  constructor(
    public entity: T,
    protected _animationFunction: AnimationFunction<Positioning3d>,
  ) {
    super(_animationFunction, (a, b, t) => ({
      position: Pnt3.lerp(a.position, b.position, t),
      rotation: Qtrn.slerp(a.rotation, b.rotation, t),
    }));
  }

  /** Starts applying the animation's value to `entity` on every tick, until the animator is removed. */
  onSpawned(world: Gg3dWorld) {
    super.onSpawned(world);
    this.value$.pipe(takeUntil(this._onRemoved$)).subscribe(value => this.applyPositioning(value));
  }

  protected applyPositioning(value: Positioning3d) {
    this.entity.position = value.position;
    this.entity.rotation = value.rotation;
  }
}
