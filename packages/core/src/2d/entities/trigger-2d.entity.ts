import { Observable } from 'rxjs';
import { ITrigger2dComponent } from '../components/physics/i-trigger-2d.component';
import { IEntity, Pnt2, Point2, TickOrder } from '../../base';
import { IPositionable2d } from '../interfaces/i-positionable-2d';
import { map } from 'rxjs/operators';
import { Gg2dWorldTypeDocPPatch, Gg2dWorldTypeDocRepo, PhysicsTypeDocRepo2D } from '../gg-2d-world';

/**
 * Wraps an `ITrigger2dComponent` as a world entity: reports the entities whose bodies (rigid bodies
 * or character controllers) enter and leave its shape, without colliding with them. Created from a
 * trigger built by `world.physicsWorld.factory.createTrigger(...)`, or by the level loader's
 * `"Trigger"` class. Calls `objectBody.checkOverlaps()` on every tick it gets.
 *
 * @example
 * ```ts
 * const goal = new Trigger2dEntity(
 *   world.physicsWorld.factory.createTrigger({ shape: 'BOX', dimensions: { x: 1, y: 2 } }),
 * );
 * goal.position = { x: 12, y: -1 };
 * world.addEntity(goal);
 * goal.onEntityEntered.subscribe(entity => {
 *   if (entity === player) showLevelComplete();
 * });
 * ```
 * @typeParam PTypeDoc - The physics type document repository
 */
export class Trigger2dEntity<PTypeDoc extends PhysicsTypeDocRepo2D = PhysicsTypeDocRepo2D>
  extends IEntity<Point2, number, Gg2dWorldTypeDocPPatch<PTypeDoc>>
  implements IPositionable2d
{
  static readonly entityTypeName: string = 'Trigger2dEntity';
  public readonly tickOrder = TickOrder.OBJECTS_BINDING;

  /**
   * Fires when a body starts overlapping the trigger, with the body's owning entity (`null` for a
   * body that belongs to no entity). See `ITrigger2dComponent.onEntityEntered`.
   */
  get onEntityEntered(): Observable<
    | (IEntity<
        Point2,
        number,
        Gg2dWorldTypeDocRepo & {
          pTypeDoc: PTypeDoc;
        }
      > &
        IPositionable2d)
    | null
  > {
    return this.objectBody.onEntityEntered.pipe(
      map(
        c => (c.entity ?? null) as (IEntity<Point2, number, Gg2dWorldTypeDocPPatch<PTypeDoc>> & IPositionable2d) | null,
      ),
    );
  }

  /**
   * Fires when a body stops overlapping the trigger, with its owning entity - also when that body is
   * removed from the world while inside (see `ITrigger2dComponent.onEntityLeft`). Emits `null` for
   * a body that belongs to no entity, or when the adapter can't tell which body it was.
   */
  get onEntityLeft(): Observable<
    | (IEntity<
        Point2,
        number,
        Gg2dWorldTypeDocRepo & {
          pTypeDoc: PTypeDoc;
        }
      > &
        IPositionable2d)
    | null
  > {
    return this.objectBody.onEntityLeft.pipe(
      map(
        c =>
          (c?.entity ?? null) as (IEntity<Point2, number, Gg2dWorldTypeDocPPatch<PTypeDoc>> & IPositionable2d) | null,
      ),
    );
  }

  private _position = Pnt2.O;
  public get position(): Point2 {
    return this._position;
  }

  set position(value: Point2) {
    this.objectBody.position = value;
    this._position = value;
  }

  private _rotation = 0;
  public get rotation(): number {
    return this._rotation;
  }

  set rotation(value: number) {
    this.objectBody.rotation = value;
    this._rotation = value;
  }

  /**
   * Wraps `objectBody` in an entity. The entity's `position`/`rotation` start at the trigger's pose
   * (a transform given to `createTrigger`, say).
   * @param objectBody - The wrapped trigger component: added to the world and disposed with this
   * entity, and moved by its `position`/`rotation`
   */
  constructor(public readonly objectBody: ITrigger2dComponent) {
    super();
    this.tick$.subscribe(() => {
      this.objectBody.checkOverlaps();
    });
    this.addComponents(this.objectBody);
    this._position = this.objectBody.position;
    this._rotation = this.objectBody.rotation;
  }
}
