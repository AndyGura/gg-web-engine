import { ITriggerComponent, Point2 } from '../../../base';
import { Observable } from 'rxjs';
import { PhysicsTypeDocRepo2D } from '../../gg-2d-world';
import { DebugBody2DSettings } from '../../models/body-options';

/**
 * A trigger volume in a 2D physics world, created by `IPhysicsBody2dComponentFactory.createTrigger`:
 * it detects rigid bodies and character controllers overlapping its shape without colliding with
 * them. Wrap it in a `Trigger2dEntity` to add it to a world; that entity also calls
 * `checkOverlaps()` every tick, which some adapters need to report overlaps on time.
 * @typeParam PTypeDoc - The physics type document repository
 */
export interface ITrigger2dComponent<
  PTypeDoc extends PhysicsTypeDocRepo2D = PhysicsTypeDocRepo2D,
> extends ITriggerComponent<Point2, number, PTypeDoc> {
  /** body info for physics debugger view */
  readonly debugBodySettings: DebugBody2DSettings;

  /**
   * Fires when a rigid body or a character controller starts overlapping this trigger, with that
   * body's component (its `entity` is the owning entity, if any). Each enter is matched by one
   * `onEntityLeft`.
   */
  get onEntityEntered(): Observable<PTypeDoc['rigidBody'] | PTypeDoc['characterController']>;

  get onEntityLeft(): Observable<PTypeDoc['rigidBody'] | PTypeDoc['characterController'] | null>;
}
