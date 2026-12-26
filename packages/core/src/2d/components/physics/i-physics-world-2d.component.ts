import { IPhysicsWorldComponent, Point2 } from '../../../base';
import { PhysicsTypeDocRepo2D } from '../../gg-2d-world';

/**
 * The physics world of a 2D world (`Gg2dWorld.physicsWorld`): the 2D specialization of
 * `IPhysicsWorldComponent`, with `Point2` positions, angle rotations and a `Point2` gravity
 * (`{ x: 0, y: 9.82 }` m/s² by default in every 2D adapter, `+y` pointing down). Implemented by
 * `packages/matter` and `packages/rapier2d`.
 * @typeParam PTypeDoc - The physics type document repository
 */
export interface IPhysicsWorld2dComponent<
  PTypeDoc extends PhysicsTypeDocRepo2D = PhysicsTypeDocRepo2D,
> extends IPhysicsWorldComponent<Point2, number, PTypeDoc> {}
