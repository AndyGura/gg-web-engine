import { GgWorld } from '../../gg-world';
import { IEntity, TickOrder } from '../i-entity';
import { finalize, Observable } from 'rxjs';

class InlineTickController extends IEntity {
  static readonly entityTypeName: string = 'InlineTickController';
  constructor(public readonly tickOrder: TickOrder | number) {
    super();
  }
}

/**
 * Adds a bare entity to `world` at `tickOrder` and returns its tick stream: a way to run code at a
 * chosen point of the tick loop without writing an entity class. The entity is spawned at once;
 * unsubscribing removes and disposes it. Subscribe once: the first subscription to end takes the
 * entity away from every other subscriber too.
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
  const controller: InlineTickController = new InlineTickController(tickOrder);
  if (name) {
    controller.name = name;
  }
  world.addEntity(controller);
  return controller.tick$.pipe(
    finalize(() => {
      world.removeEntity(controller, true);
    }),
  );
}
