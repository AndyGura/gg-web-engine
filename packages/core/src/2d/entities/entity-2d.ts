import { EMPTY, Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import {
  IEntity,
  INetworkSyncable,
  CorrectionOutcome,
  NetworkApplyContext,
  Pnt2,
  Point2,
  RigidBodyCorrection,
  RigidBodyNetState,
  TickOrder,
} from '../../base';
import { IPositionable2d } from '../interfaces/i-positionable-2d';
import { IRenderable2dEntity } from './i-renderable-2d.entity';
import { Gg2dWorldTypeDocPPatch, Gg2dWorldTypeDocRepo, PhysicsTypeDocRepo2D } from '../gg-2d-world';

/**
 * The basic 2D world object: a display object, a rigid body, or both, kept in sync. With a body, the
 * body leads: on every tick (at `TickOrder.OBJECTS_BINDING`, after the physics step) its position
 * and rotation are copied to the display object and to this entity. Setting `position`/`rotation`
 * moves both, which teleports the body. Positions are in meters, `+y` pointing down on screen;
 * rotations in radians, positive turning clockwise on screen.
 *
 * Created by `Gg2dWorld.addPrimitiveRigidBody` and the level loader's `"Primitive"` class, or by
 * hand. The entity takes its `name` from the body (or, without one, the display object) when that
 * native name is non-empty.
 *
 * @example
 * ```ts
 * const ball = new Entity2d({
 *   object2D: world.visualScene.factory.createCircle(0.25, { color: 0xff8800 }),
 *   objectBody: world.physicsWorld.factory.createRigidBody({
 *     shape: { shape: 'CIRCLE', radius: 0.25 },
 *     body: { mass: 0.5, restitution: 0.6 },
 *   }),
 * });
 * ball.position = { x: 0, y: -3 }; // 3 m above the origin
 * world.addEntity(ball);
 * ```
 * @typeParam TypeDoc - The world type document repository
 */
export class Entity2d<TypeDoc extends Gg2dWorldTypeDocRepo = Gg2dWorldTypeDocRepo>
  extends IRenderable2dEntity<TypeDoc>
  implements IPositionable2d, INetworkSyncable<RigidBodyNetState<Point2, number>>
{
  static readonly entityTypeName: string = 'Entity2d';
  public readonly tickOrder = TickOrder.OBJECTS_BINDING;

  /**
   * Fires each time this entity's body begins touching another rigid body it wasn't already
   * touching - see `IRigidBodyComponent.onCollisionStart`. `entity` is the other body's owning
   * entity, if it has one (same convention `Trigger2dEntity.onEntityEntered` uses). Entities with
   * no physics body (`objectBody` unset) never emit.
   */
  get onCollisionStart(): Observable<{
    entity:
      (IEntity<Point2, number, Gg2dWorldTypeDocRepo & { pTypeDoc: TypeDoc['pTypeDoc'] }> & IPositionable2d) | null;
    otherBody: TypeDoc['pTypeDoc']['rigidBody'];
    position: Point2;
    normal: Point2;
    relativeVelocity: Point2;
    impulse: number;
  }> {
    if (!this.objectBody) {
      return EMPTY;
    }
    return this.objectBody.onCollisionStart.pipe(
      map(evt => ({
        ...evt,
        entity: (evt.otherBody.entity ?? null) as
          (IEntity<Point2, number, Gg2dWorldTypeDocPPatch<PhysicsTypeDocRepo2D>> & IPositionable2d) | null,
      })),
    );
  }

  /**
   * Fires each time this entity's body stops touching a rigid body it was previously touching -
   * see `IRigidBodyComponent.onCollisionEnd`. `null` when the other body was removed from the
   * world while still in contact, or when it (or its entity) can't be resolved.
   */
  get onCollisionEnd(): Observable<
    (IEntity<Point2, number, Gg2dWorldTypeDocRepo & { pTypeDoc: TypeDoc['pTypeDoc'] }> & IPositionable2d) | null
  > {
    if (!this.objectBody) {
      return EMPTY;
    }
    return this.objectBody.onCollisionEnd.pipe(
      map(
        otherBody =>
          (otherBody?.entity ?? null) as
            (IEntity<Point2, number, Gg2dWorldTypeDocPPatch<PhysicsTypeDocRepo2D>> & IPositionable2d) | null,
      ),
    );
  }

  private _position = Pnt2.O;
  public get position(): Point2 {
    return this._position;
  }

  set position(value: Point2) {
    if (this.object2D) {
      this.object2D.position = value;
    }
    if (this.objectBody) {
      this.objectBody.position = value;
    }
    this._position = value;
  }

  private _rotation = 0;
  public get rotation(): number {
    return this._rotation;
  }

  set rotation(value: number) {
    if (this.object2D) {
      this.object2D.rotation = value;
    }
    if (this.objectBody) {
      this.objectBody.rotation = value;
    }
    this._rotation = value;
  }

  /** The display object drawn for this entity, or `null` for a physics-only entity. */
  public readonly object2D: TypeDoc['vTypeDoc']['displayObject'] | null = null;
  /** The rigid body simulated for this entity, or `null` for a purely visual entity. */
  public readonly objectBody: TypeDoc['pTypeDoc']['rigidBody'] | null = null;

  /**
   * Shows or hides `object2D` according to `worldVisible` (this entity's `visible` and every
   * ancestor's), then updates the children. Called whenever `visible` changes here or on an
   * ancestor; app code sets `visible` instead.
   */
  public updateVisibility(): void {
    if (this.object2D) {
      this.object2D.visible = this.worldVisible;
    }
    super.updateVisibility();
  }

  /**
   * Synchronize physics body transform with entity (and object2d if defined)
   * */
  protected runTransformBinding(
    objectBody: TypeDoc['pTypeDoc']['rigidBody'],
    object2D: TypeDoc['vTypeDoc']['displayObject'] | null,
  ): void {
    const pos = objectBody.position;
    const quat = objectBody.rotation;
    if (object2D) {
      object2D.position = pos;
      object2D.rotation = quat;
    }
    this._position = pos;
    this._rotation = quat;
  }

  /**
   * @param options - `object2D` and/or `objectBody`, both added to the world and disposed with this
   * entity. With a body, the entity starts at the body's pose and moves the display object there;
   * without one, it starts at the display object's pose
   */
  constructor(options: {
    object2D?: TypeDoc['vTypeDoc']['displayObject'];
    objectBody?: TypeDoc['pTypeDoc']['rigidBody'];
  }) {
    super();
    if (options.objectBody) {
      this.objectBody = options.objectBody;
      if (this.objectBody.name) {
        this.name = this.objectBody.name;
      }
      this.addComponents(this.objectBody);
    }
    if (options.object2D) {
      this.object2D = options.object2D;
      if (!options.objectBody) {
        this._position = this.object2D.position;
        this._rotation = this.object2D.rotation;
        if (this.object2D.name) {
          this.name = this.object2D.name;
        }
      }
      this.addComponents(this.object2D);
    }
    if (this.objectBody) {
      this.tick$.subscribe(() => {
        this.runTransformBinding(this.objectBody!, this.object2D);
      });
      this.runTransformBinding(this.objectBody, this.object2D);
    }
  }

  /**
   * `INetworkSyncable`: only an entity with a non-static rigid body takes part in networking - a
   * purely visual entity, or a static body that never moves, has nothing to synchronize.
   */
  public get isNetworkSyncEnabled(): boolean {
    return !!this.objectBody && this.objectBody.bodyOptions.bodyType !== 'static';
  }

  /** `INetworkSyncable`: owner-side snapshot of `objectBody` - see `RigidBodyCorrection`. */
  public captureNetworkState(): RigidBodyNetState<Point2, number> {
    if (!this.objectBody) {
      return { p: this.position, r: this.rotation, lv: Pnt2.O, av: 0, s: true };
    }
    return RigidBodyCorrection.capture(this.objectBody);
  }

  /** `INetworkSyncable`: replica-side correction of `objectBody` - see `RigidBodyCorrection`. No-op without a body. */
  public applyNetworkState(target: RigidBodyNetState<Point2, number>, ctx: NetworkApplyContext): CorrectionOutcome {
    return this.objectBody ? RigidBodyCorrection.correct(this.objectBody, target, ctx) : 'none';
  }
}
