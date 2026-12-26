import { Point2 } from '../../base';
import { Body2DOptions } from './body-options';

/**
 * A 2D shape, used for both display objects (`IDisplayObject2dComponentFactory.createPrimitive`) and
 * bodies (`IPhysicsBody2dComponentFactory.createRigidBody`/`createTrigger`), in the object's local
 * coordinates; every length is in meters:
 * - `BOX`: `dimensions` is the full width and height, centered on the origin.
 * - `CIRCLE`: `radius`, centered on the origin.
 * - `CAPSULE`: centered on the origin, standing along the local `y` axis; `radius` of the round ends
 *   and `centersDistance` between their centers, so it is `centersDistance + 2 * radius` tall.
 * - `CONVEX_HULL`: the convex hull of `vertices`.
 * - `POLYGON`: the outline through `vertices` in order, which may be concave (physics adapters
 *   decompose it into convex parts).
 * - `COMPOUND`: `children`, each placed at its own `position` and `rotation` (radians) in the
 *   compound's frame; one body or display object made of all of them.
 *
 * `collisionMargin` is an optional collision margin for engines that use one; no 2D adapter in this
 * repository reads it.
 */
export type Shape2DDescriptor = { collisionMargin?: number } & (
  | { shape: 'BOX'; dimensions: Point2 }
  | { shape: 'CIRCLE'; radius: number }
  | { shape: 'CAPSULE'; radius: number; centersDistance: number }
  | { shape: 'CONVEX_HULL'; vertices: Point2[] }
  | { shape: 'POLYGON'; vertices: Point2[] }
  | { shape: 'COMPOUND'; children: { position?: Point2; rotation?: number; shape: Shape2DDescriptor }[] }
);

/**
 * What `IPhysicsBody2dComponentFactory.createRigidBody` and `Gg2dWorld.addPrimitiveRigidBody` take:
 * a `shape`, and the `body` options that differ from the adapter's defaults.
 * @property shape - The body's collision shape
 * @property body - Body type, mass, friction and the other `BodyOptions`; any left out get the
 * adapter's defaults
 */
export type BodyShape2DDescriptor = { shape: Shape2DDescriptor; body: Partial<Body2DOptions> };
