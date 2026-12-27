/**
 * One component of `Pnt2.norm`/`Pnt3.norm`: `component / length`, or `0` when `length` is `0` - a
 * zero vector has no direction, so it normalizes to a new zero vector instead of `NaN` components.
 * Internal: not exported from the package root.
 */
export const unitComponent = (component: number, length: number): number => (length === 0 ? 0 : component / length);
