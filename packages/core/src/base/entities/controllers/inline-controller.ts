import { GgWorld } from '../../gg-world';
import { IEntity, TickOrder } from '../i-entity';
import { Observable } from 'rxjs';

class InlineTickController extends IEntity {
  static readonly entityTypeName: string = 'InlineTickController';
  constructor(public readonly tickOrder: TickOrder | number) {
    super();
  }
}

/**
 * Returns the tick stream of a bare entity at `tickOrder` in `world`: a way to run code at a chosen
 * point of the tick loop without writing an entity class. The entity is added on the first
 * subscription and every subscriber shares it; when the last one unsubscribes, it is removed and
 * disposed. A later subscription adds a new one under the same name. A `name` already in use in
 * `world` errors the subscription that would add the entity.
 * @param world - The world to tick in
 * @param tickOrder - Where in the tick loop to run, see {@link TickOrder}. Defaults to
 * `TickOrder.CONTROLLERS`.
 * @param name - Name for the entity, unique within the world; an auto-generated one when omitted
 * @returns The entity's `tick$`: `[elapsed, delta]` of each world tick, in milliseconds
 *
 * @example
 * ```ts
 * // keep a marker 2 m above the car, after the physics step has moved it
 * const ticks$ = createInlineTickController(world, TickOrder.CONTROLLERS, 'MarkerFollow');
 * const sub = ticks$.subscribe(() => {
 *   marker.position = Pnt3.add(car.position, Pnt3.scalarMult(Pnt3.Z, 2));
 * });
 * // later: removes the helper entity from the world
 * sub.unsubscribe();
 * ```
 */
export function createInlineTickController(
  world: GgWorld<any, any>,
  tickOrder: number = TickOrder.CONTROLLERS,
  name?: string,
): Observable<[number, number]> {
  // the entity in the world now and how many subscribers share it
  let shared: { controller: InlineTickController; subscribers: number } | null = null;
  return new Observable<[number, number]>(subscriber => {
    // a disposed one was taken away by someone else (the world's dispose)
    if (!shared || shared.controller.disposed) {
      const controller = new InlineTickController(tickOrder);
      if (name) {
        controller.name = name;
      }
      world.addEntity(controller);
      shared = { controller, subscribers: 0 };
    }
    const current = shared;
    current.subscribers++;
    const subscription = current.controller.tick$.subscribe(subscriber);
    return () => {
      subscription.unsubscribe();
      if (--current.subscribers === 0) {
        if (shared === current) {
          shared = null;
        }
        world.removeEntity(current.controller, true);
      }
    };
  });
}
