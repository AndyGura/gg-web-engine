import { Observable } from 'rxjs';
import { IBodyComponent } from './i-body.component';
import { PhysicsTypeDocRepo } from '../../gg-world';

/**
 * A volume that reports bodies overlapping it without colliding with them, created by the physics
 * world factory's `createTrigger` and usually owned by a `Trigger3dEntity`/`Trigger2dEntity`.
 * @template D - The position type
 * @template R - The rotation type
 * @template PTypeDoc - The physics type document repository
 */
export interface ITriggerComponent<
  D,
  R,
  PTypeDoc extends PhysicsTypeDocRepo<D, R> = PhysicsTypeDocRepo<D, R>,
> extends IBodyComponent<D, R, PTypeDoc> {
  /**
   * Fires when a body starts overlapping this trigger, with that body's component. Typed as the
   * plain `IBodyComponent` here; the 2D/3D interfaces narrow it to rigid bodies and character
   * controllers.
   */
  get onEntityEntered(): Observable<IBodyComponent<D, R, PTypeDoc>>;

  /**
   * Fires when a body stops overlapping this trigger. That includes a body removed from the world
   * (or removed and disposed) while still inside: every adapter emits that body's component, so an
   * enter/leave count stays balanced. When its whole entity was removed, `entity.world` is already
   * `null` by the time this fires, which is how a handler tells "left the area" from "was removed".
   * `null` means the adapter could not tell which body it was.
   */
  get onEntityLeft(): Observable<IBodyComponent<D, R, PTypeDoc> | null>;

  /** Creates a trigger with the same shape and collision groups, not added to any world. */
  clone(): ITriggerComponent<D, R, PTypeDoc>;

  /**
   * Lets the adapter report overlap changes it has pending (e.g. a body that was removed from the
   * world while inside). `Trigger3dEntity`/`Trigger2dEntity` call it on every tick; some adapters
   * need it to report on time, others do nothing in it.
   */
  checkOverlaps(): void;
}
