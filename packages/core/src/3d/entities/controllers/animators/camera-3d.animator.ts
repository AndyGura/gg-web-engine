import { AnimationFunction, AnimationMixer, lerpNumber, Pnt3, Point3, Point4, Qtrn } from '../../../../base';
import { takeUntil } from 'rxjs';
import { Gg3dWorld, Gg3dWorldTypeDocVPatch, VisualTypeDocRepo3D } from '../../../gg-3d-world';
import { Renderer3dEntity } from '../../renderer-3d.entity';

/**
 * One frame of a `Camera3dAnimator`'s animation: where the camera is, what it looks at and its field
 * of view, in the world's local coordinates. Transitions between two animation functions
 * interpolate every field linearly.
 */
export type Camera3dAnimationArgs = {
  /** Camera position. */
  position: Point3;
  /** The point the camera looks at. */
  target: Point3;
  /** Which way is up on screen (the camera's roll). Default `Pnt3.Z`: 3D worlds are Z-up. */
  up?: Point3;
  /** Field of view in degrees. Default `65`. */
  fov?: number;
};

const defaultUp = Pnt3.Z;
const defaultFov = 65;

/**
 * Drives a renderer's camera from an animation function returning its position, look-at target, up
 * vector and field of view.
 *
 * The animation function answers in the world's current local coordinates, and is called again on
 * every tick: one that reads live entity positions (a camera following a car) keeps following them
 * through a frame switch (`Gg3dWorld.switchFrame`). A path fixed in space is best written in global
 * coordinates and mapped each tick with `world.toLocalPoint`/`world.toLocalRotation`, so it stays in
 * place when the world's frame changes.
 */
export class Camera3dAnimator<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D> extends AnimationMixer<
  Camera3dAnimationArgs,
  Point3,
  Point4,
  Gg3dWorldTypeDocVPatch<VTypeDoc>
> {
  static readonly entityTypeName: string = 'Camera3dAnimator';
  /**
   * @param entity - The renderer whose camera is driven: on every tick of the animator (at
   * `TickOrder.ANIMATION_MIXERS`) it gets the function's position, a rotation looking at `target`
   * with `up`, and the field of view
   * @param _animationFunction - The initial animation function, called with the world clock's
   * elapsed time and the tick's delta (milliseconds); replace it later with `animationFunction` or
   * `transitAnimationFunction`
   */
  constructor(
    public entity: Renderer3dEntity<VTypeDoc>,
    protected _animationFunction: AnimationFunction<Camera3dAnimationArgs>,
  ) {
    super(_animationFunction, (a, b, t) => ({
      position: Pnt3.lerp(a.position, b.position, t),
      target: Pnt3.lerp(a.target, b.target, t),
      up: Pnt3.lerp(a.up || defaultUp, b.up || defaultUp, t),
      fov: lerpNumber(a.fov || defaultFov, b.fov || defaultFov, t),
    }));
  }

  /** Starts applying the animation's value to the camera on every tick, until the animator is removed. */
  onSpawned(world: Gg3dWorld<Gg3dWorldTypeDocVPatch<VTypeDoc>>) {
    super.onSpawned(world);
    this.value$.pipe(takeUntil(this._onRemoved$)).subscribe(value => this.applyPositioning(value));
  }

  protected applyPositioning(value: Camera3dAnimationArgs) {
    this.entity.position = value.position;
    this.entity.rotation = Qtrn.lookAt(value.position, value.target, value.up || defaultUp);
    this.entity.camera.fov = value.fov || defaultFov;
  }
}
