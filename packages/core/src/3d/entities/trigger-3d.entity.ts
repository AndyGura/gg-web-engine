import { Observable } from 'rxjs';
import { ITrigger3dComponent } from '../components/physics/i-trigger-3d.component';
import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { IEntity, Pnt3, Point3, Point4, Qtrn, TickOrder } from '../../base';
import { map } from 'rxjs/operators';
import { Gg3dWorldTypeDocPPatch, Gg3dWorldTypeDocRepo, PhysicsTypeDocRepo3D } from '../gg-3d-world';
import { IFrameSwitchable, switchBodyFrame } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';

/**
 * An entity wrapping a physics trigger (`ITrigger3dComponent`): a volume that reports bodies
 * entering and leaving it without colliding with them. Created by the `"Trigger"` level class, or
 * by hand from `physicsWorld.factory.createTrigger(...)`. Calls the trigger's `checkOverlaps()` on
 * each of its ticks, at `TickOrder.OBJECTS_BINDING` (after the physics step).
 * @template PTypeDoc - The physics type document repository (parametrize it the same way the app's
 * world type is, so the entered entities come back with the adapter-specific body types)
 */
export class Trigger3dEntity<PTypeDoc extends PhysicsTypeDocRepo3D = PhysicsTypeDocRepo3D>
  extends IEntity<Point3, Point4, Gg3dWorldTypeDocPPatch<PTypeDoc>>
  implements IPositionable3d, IFrameSwitchable
{
  static readonly entityTypeName: string = 'Trigger3dEntity';
  public readonly tickOrder = TickOrder.OBJECTS_BINDING;

  /**
   * Emits the entity of each body (a rigid body or a character controller) that starts overlapping
   * this trigger - see `ITriggerComponent.onEntityEntered`. A body that belongs to no entity emits
   * `null`.
   */
  get onEntityEntered(): Observable<
    | (IEntity<
        Point3,
        Point4,
        Gg3dWorldTypeDocRepo & {
          pTypeDoc: PTypeDoc;
        }
      > &
        IPositionable3d)
    | null
  > {
    return this.objectBody.onEntityEntered.pipe(
      map(
        c => (c.entity ?? null) as (IEntity<Point3, Point4, Gg3dWorldTypeDocPPatch<PTypeDoc>> & IPositionable3d) | null,
      ),
    );
  }

  /**
   * Emits the entity of each body that stops overlapping this trigger, including a body removed
   * from the world while inside (its entity's `world` is already `null` then) - see
   * `ITriggerComponent.onEntityLeft`. `null` when the adapter could not tell which body left, or
   * the body belongs to no entity.
   */
  get onEntityLeft(): Observable<
    | (IEntity<
        Point3,
        Point4,
        Gg3dWorldTypeDocRepo & {
          pTypeDoc: PTypeDoc;
        }
      > &
        IPositionable3d)
    | null
  > {
    return this.objectBody.onEntityLeft.pipe(
      map(
        c =>
          (c?.entity ?? null) as (IEntity<Point3, Point4, Gg3dWorldTypeDocPPatch<PTypeDoc>> & IPositionable3d) | null,
      ),
    );
  }

  private _position = Pnt3.O;
  public get position(): Point3 {
    return this._position;
  }

  set position(value: Point3) {
    this.objectBody.position = value;
    this._position = value;
  }

  private _rotation = Qtrn.O;
  public get rotation(): Point4 {
    return this._rotation;
  }

  set rotation(value: Point4) {
    this.objectBody.rotation = value;
    this._rotation = value;
  }

  /**
   * `IFrameSwitchable`: moves the trigger by `delta` (see `ITrigger3dComponent.onFrameSwitch`). What
   * is inside moves along, so the switch reports no leave or enter.
   */
  public onFrameSwitch(delta: Frame3d): void {
    switchBodyFrame(this.objectBody, delta);
    this._position = delta.toGlobalPoint(this._position);
    this._rotation = delta.toGlobalRotation(this._rotation);
  }

  /**
   * Wraps `objectBody` in an entity. The entity's `position`/`rotation` start at the trigger's pose
   * (a transform given to `createTrigger`, say); setting them moves the trigger.
   * @param objectBody - The trigger component this entity owns, from
   * `physicsWorld.factory.createTrigger`; added as the entity's component, so it joins and leaves
   * the physics world with the entity and is disposed with it
   */
  constructor(public readonly objectBody: ITrigger3dComponent) {
    super();
    this.tick$.subscribe(() => {
      this.objectBody.checkOverlaps();
    });
    this.addComponents(this.objectBody);
    this._position = this.objectBody.position;
    this._rotation = this.objectBody.rotation;
  }
}
