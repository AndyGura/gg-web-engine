import { CollisionEvent, IRigidBodyComponent, Point2 } from '../../../base';
import { Observable } from 'rxjs';
import { PhysicsTypeDocRepo2D } from '../../gg-2d-world';
import { DebugBody2DSettings } from '../../models/body-options';

/**
 * A rigid body in a 2D physics world, created by `IPhysicsBody2dComponentFactory.createRigidBody`:
 * `IRigidBodyComponent` with `Point2` positions and velocities (meters, m/s) and a scalar rotation
 * in radians. A positive angle turns from `+x` towards `+y`, which is clockwise on screen, since
 * `+y` points down in every 2D adapter. Wrap it in an `Entity2d` (or use
 * `Gg2dWorld.addPrimitiveRigidBody`) to add it to a world.
 * @typeParam PTypeDoc - The physics type document repository
 */
export interface IRigidBody2dComponent<
  PTypeDoc extends PhysicsTypeDocRepo2D = PhysicsTypeDocRepo2D,
> extends IRigidBodyComponent<Point2, number, PTypeDoc> {
  /**
   * Angular velocity in radians per second, with the sign of `rotation`: positive turns from `+x`
   * towards `+y` (clockwise on screen).
   */
  angularVelocity: number;

  /**
   * See `IRigidBodyComponent.applyTorque`: a signed scalar, in N·m, positive turning the way a
   * positive `rotation` does (clockwise on screen).
   */
  applyTorque(torque: number): void;

  /** See `IRigidBodyComponent.applyTorqueImpulse`: a signed scalar, in N·m·s. */
  applyTorqueImpulse(torqueImpulse: number): void;

  /** body info for physics debugger view */
  readonly debugBodySettings: DebugBody2DSettings;

  get onCollisionStart(): Observable<CollisionEvent<Point2, PTypeDoc['rigidBody']>>;

  get onCollisionEnd(): Observable<PTypeDoc['rigidBody'] | null>;
}
