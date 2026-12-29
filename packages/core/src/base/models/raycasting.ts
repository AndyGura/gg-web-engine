import { CollisionGroup } from './body-options';

/**
 * Interface representing the result of a raycast operation.
 *
 * @template D - Data type used for representing physics properties (Point3 for 3D, Point2 for 2D).
 * @template B - Type representing the physics engine's body object.
 */
export interface RaycastResult<D, B> {
  /**
   * Whether the ray hit something.
   */
  hasHit: boolean;

  /**
   * The body hit: a rigid body or a character controller (narrow it before using rigid-body
   * members such as `linearVelocity`). Absent when nothing was hit, or for a native body no
   * component of this engine owns.
   */
  hitBody?: B;

  /**
   * The hit point in world space, if any.
   */
  hitPoint?: D;

  /**
   * The hit normal in world space, if any.
   */
  hitNormal?: D;

  /**
   * The distance from the ray origin to the hit point, if any.
   */
  hitDistance?: number;
}

/**
 * Interface representing options for a raycast operation.
 *
 * @template D - Data type used for representing physics properties (typically Point3 for 3D).
 */
export interface RaycastOptions<D> {
  /**
   * The starting point of the ray.
   */
  from: D;

  /**
   * The end point of the ray.
   */
  to: D;

  /**
   * The groups the ray counts as belonging to: it hits only bodies that interact with one of them.
   * Leave both this and `collisionFilterMask` out to hit every body.
   */
  collisionFilterGroups?: CollisionGroup[];

  /**
   * The groups the ray interacts with: it hits only bodies in one of them. Leave both this and
   * `collisionFilterGroups` out to hit every body.
   */
  collisionFilterMask?: CollisionGroup[];
}
