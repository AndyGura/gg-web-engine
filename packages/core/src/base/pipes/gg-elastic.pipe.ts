import { filter, map, Observable, OperatorFunction, scan, switchMap } from 'rxjs';

/**
 * RxJS operator that smooths a stream of target values over time: on every tick of `tick$` it
 * emits a value moved towards the latest source value by `1 - exp(-delta / elasticity)` of the
 * remaining gap, so the result is frame-rate independent. Once `equals` reports the target reached
 * it emits the exact target and goes quiet until the source emits again. The first source value
 * is also the starting value; nothing is emitted before a tick arrives.
 * @param tick$ - Clock ticks as `[elapsed, delta]`, e.g. an entity's `tick$`
 * @param elasticity - Time constant of the smoothing, in the unit of the tick delta (milliseconds
 * for the engine's clocks); `0` follows the target at once
 * @param mix - Returns the value `factor` (`0`..`1`) of the way from `a` to `b`
 * @param equals - Whether two values are close enough to count as equal
 *
 * @example
 * ```ts
 * import { ggElastic, Pnt3, Point3 } from '@gg-web-engine/core';
 *
 * target$
 *   .pipe(ggElastic<Point3>(entity.tick$, 150, Pnt3.lerp, (a, b) => Pnt3.dist(a, b) < 0.001))
 *   .subscribe(p => (camera.position = p));
 * ```
 */
export function ggElastic<T>(
  tick$: Observable<[number, number]>, // [elapsed, delta]
  elasticity: number, // Elasticity parameter
  mix: (a: T, b: T, factor: number) => T, // Mixing function
  equals: (a: T, b: T) => boolean, // Equality check function
): OperatorFunction<T, T> {
  return (source$: Observable<T>): Observable<T> => {
    return source$.pipe(
      // Track the target value
      scan(
        (acc, newValue) => ({
          targetValue: newValue,
          currentValue: acc.currentValue ?? newValue, // Initialize to the first value on startup
          hasReachedTarget: false, // Reset reach status on new target
        }),
        { targetValue: null as T | null, currentValue: null as T | null, hasReachedTarget: false },
      ),
      // Switch to using tick$ for timing, emitting interpolated values with each tick
      switchMap(state =>
        tick$.pipe(
          map(([_, delta]) => {
            if (state.targetValue === null || state.currentValue === null) {
              return state.currentValue as T; // If we have no values, output nothing
            }

            // Skip processing if we’ve reached the target and stop emitting
            if (state.hasReachedTarget) {
              return undefined as unknown as T; // Stop emitting by returning `undefined`
            }

            // Adjust factor based on elasticity and delta time
            const factor = 1 - Math.exp(-delta / elasticity);

            // Blend halfway towards the target on each tick
            const newInterpolatedValue = mix(state.currentValue, state.targetValue, factor);

            // Update the currentValue to the new interpolated position
            state.currentValue = newInterpolatedValue;

            // Check if the interpolated value is "close enough" to the target
            if (equals(newInterpolatedValue, state.targetValue)) {
              state.hasReachedTarget = true; // Mark as reached
              return state.targetValue; // Emit exact target value
            }

            return newInterpolatedValue as any;
          }),
        ),
      ),
      // Filter out `undefined` emissions (to stop emitting when settled)
      map(value => (value !== undefined ? value : null)),
      // Remove `null` values (after stopping)
      filter(value => value !== null),
    );
  };
}
