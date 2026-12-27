import { IEntity } from '../../entities/i-entity';
import { IWorldComponent } from '../i-world-component';
import { GgWorld, GgWorldTypeDocPPatch, PhysicsTypeDocRepo } from '../../gg-world';
import { CollisionGroup, DebugBodySettings } from '../../models/body-options';

/**
 * Anything with a place in a physics world: the common part of rigid bodies, triggers and
 * character controllers, created by the physics world's factory.
 * @template D - The position type
 * @template R - The rotation type
 * @template PTypeDoc - The physics type document repository
 */
export interface IBodyComponent<
  D,
  R,
  PTypeDoc extends PhysicsTypeDocRepo<D, R> = PhysicsTypeDocRepo<D, R>,
> extends IWorldComponent<D, R, GgWorldTypeDocPPatch<D, R, PTypeDoc>> {
  /** The entity owning this body, or `null`. Set by `IEntity.addComponents`/`removeComponents`. */
  entity: IEntity | null;

  /** Position of the body in world coordinates, in meters. Writing it moves the body there. */
  position: D;
  /** Rotation of the body in world space. Writing it turns the body. */
  rotation: R;

  /** Name of the body: `''` unless it was named, e.g. by the model file it was loaded from. */
  name: string;

  /**
   * Collision groups the body belongs to, listed one by one (`'all'` reads back as every group).
   * Two bodies collide only when each one's own groups intersect the other's
   * `interactWithCollisionGroups`. The setter takes a list or `'all'`.
   */
  get ownCollisionGroups(): ReadonlyArray<CollisionGroup>;

  set ownCollisionGroups(value: ReadonlyArray<CollisionGroup> | 'all');

  /**
   * Collision groups the body collides with, listed one by one (`'all'` reads back as every group).
   * Two bodies collide only when each one's own groups intersect the other's
   * `interactWithCollisionGroups`. The setter takes a list or `'all'`.
   */
  get interactWithCollisionGroups(): ReadonlyArray<CollisionGroup>;

  set interactWithCollisionGroups(value: ReadonlyArray<CollisionGroup> | 'all');

  /** body info for physics debugger view */
  readonly debugBodySettings: DebugBodySettings<any>;

  /** Creates a body with the same shape and settings, not added to any world. */
  clone(): IBodyComponent<D, R, PTypeDoc>;

  /** Adds the body to the world's physics world. Called when the owning entity is spawned. */
  addToWorld(world: GgWorld<D, R, GgWorldTypeDocPPatch<D, R, PTypeDoc>>): void;

  removeFromWorld(world: GgWorld<D, R, GgWorldTypeDocPPatch<D, R, PTypeDoc>>, dispose?: boolean): void;
}
