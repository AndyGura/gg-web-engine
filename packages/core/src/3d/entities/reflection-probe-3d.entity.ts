import { Pnt3, Point3, Point4, Qtrn, TickOrder } from '../../base';
import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { Gg3dWorldTypeDocVPatch, VisualTypeDocRepo3D } from '../gg-3d-world';
import { IRenderable3dEntity } from './i-renderable-3d.entity';
import { IFrameSwitchable, switchPoseFrame } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';
import { Attachment } from '../../base/entities/attachment';

/** Where a `ReflectionProbe3dEntity` is: on its own, or following another entity. */
export type ReflectionProbe3dPlacement = {
  /**
   * Something to follow (any entity, or anything with a `position` and `rotation`): the probe sits
   * at `offset` in its frame, re-read on every tick. Can be changed later with `attachTo()`/`detach()`.
   * While it is an entity outside any world (removed, or not added yet), the probe is hidden and
   * captures nothing.
   */
  attachTo?: IPositionable3d | null;
  /** The probe's position in the frame of `attachTo`. Default: its origin. */
  offset?: Point3;
};

/**
 * Wraps a reflection probe (`IReflectionProbe3dComponent`, from
 * `visualScene.factory.createReflectionProbe`) as a world entity: standing where it is put, or
 * following another entity (`attachTo`) at a local `offset` - usually the entity whose materials
 * reflect it, e.g. the middle of a car. Hiding it (`visible`) stops the capture. Create one with
 * `Gg3dWorld.addReflectionProbe`, or construct it and add it to a world (or to an entity, with
 * `addChildren`, to dispose it with that entity).
 *
 * @example
 * ```ts
 * // the car reflects the street around it; the probe rides 1 m above the chassis' origin
 * const reflections = world.addReflectionProbe({ resolution: 128, far: 60 }, { attachTo: car, offset: { x: 0, y: 0, z: 1 } });
 * reflections.probe.addTarget(car.object3D!);
 * ```
 * @template VTypeDoc - The visual type document repository (as the app's world is parametrized)
 */
export class ReflectionProbe3dEntity<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D>
  extends IRenderable3dEntity<Gg3dWorldTypeDocVPatch<VTypeDoc>>
  implements IPositionable3d, IFrameSwitchable
{
  static readonly entityTypeName: string = 'ReflectionProbe3dEntity';
  // after every controller, animator and physics sync of the frame, so an attached probe captures
  // from where its target ends up, before the renderers draw
  public readonly tickOrder = TickOrder.RENDERING - 10;

  private readonly attachment = new Attachment<Point3, Point4>(
    Pnt3.O,
    (position, rotation, offset) => Pnt3.add(position, Pnt3.rot(offset, rotation)),
    () => this.updateVisibility(),
  );

  private _position: Point3 = Pnt3.O;
  /** Where the probe captures from (with `attachTo`, where the target and offset put it at the last update). */
  public get position(): Point3 {
    return this._position;
  }

  /** Moves the probe. Ignored while attached (it follows the target then). */
  set position(value: Point3) {
    if (this.attachment.target) {
      return;
    }
    this._position = value;
    this.probe.position = value;
  }

  private _rotation: Point4 = Qtrn.O;
  /** The rotation (with `attachTo`, the target's): it turns the `offset` of an attached probe, never the captured cube. */
  public get rotation(): Point4 {
    return this._rotation;
  }

  /** Ignored while attached (it follows the target then). */
  set rotation(value: Point4) {
    if (this.attachment.target) {
      return;
    }
    this._rotation = value;
    this.probe.rotation = value;
  }

  /**
   * Wraps `probe` in an entity, starting from the probe's current position and rotation, or
   * following `placement.attachTo`.
   * @param probe - The reflection probe component this entity owns, from
   * `visualScene.factory.createReflectionProbe`; added as the entity's component, so it joins and
   * leaves the scene with the entity and is disposed with it. Targets are added on it directly
   * (`probe.addTarget`).
   * @param placement - What to follow and at which offset; by default nothing
   */
  constructor(
    public readonly probe: VTypeDoc['reflectionProbe'],
    placement: ReflectionProbe3dPlacement = {},
  ) {
    super();
    this.addComponents(this.probe);
    this._position = this.probe.position;
    this._rotation = this.probe.rotation;
    if (placement.attachTo) {
      this.attachTo(placement.attachTo, placement.offset);
    }
    this.tick$.subscribe(() => this.syncAttachment());
  }

  /** Makes the probe follow `target` (an entity, or anything with a `position` and `rotation`), at `offset` in the target's frame. */
  public attachTo(target: IPositionable3d, offset: Point3 = Pnt3.O): void {
    this.attachment.attach(target, offset);
    this.syncAttachment();
  }

  /** Stops following the target; the probe stays where it was (and captures again, if hidden for it). */
  public detach(): void {
    this.syncAttachment();
    this.attachment.detach();
  }

  /** What the probe follows, if anything. */
  public get attachedTo(): IPositionable3d | null {
    return this.attachment.target;
  }

  /** The probe's position in the frame of what it follows. */
  public get offset(): Point3 {
    return this.attachment.offset;
  }

  public set offset(value: Point3) {
    this.attachment.offset = value;
    this.syncAttachment();
  }

  /** `IFrameSwitchable`: moves the probe by `delta`. An attached one also follows its target again on its next tick. */
  public onFrameSwitch(delta: Frame3d): void {
    switchPoseFrame(this.probe, delta);
    this._position = delta.toGlobalPoint(this._position);
    this._rotation = delta.toGlobalRotation(this._rotation);
  }

  /**
   * Turns capturing on or off according to `worldVisible`, off also while the entity it follows is
   * outside any world (a hidden probe captures nothing; its targets keep the last capture), then
   * updates the children.
   */
  public updateVisibility(): void {
    this.probe.visible = this.worldVisible && !this.attachment.away;
    super.updateVisibility();
  }

  private syncAttachment(): void {
    const pose = this.attachment.update();
    if (!pose) {
      return;
    }
    this._position = pose.position;
    this._rotation = pose.rotation;
    this.probe.position = pose.position;
    this.probe.rotation = pose.rotation;
  }
}
