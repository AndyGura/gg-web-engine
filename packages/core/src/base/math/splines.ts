/**
 * Evaluates the cubic Hermite segment through `(x0, y0)` and `(x1, y1)` with slopes `m0` and `m1`
 * (dy/dx) at its ends, at `x`. `x` outside `[x0, x1]` extrapolates the same cubic.
 * @param x - Where to evaluate
 * @param x0 - Start of the segment
 * @param x1 - End of the segment; must differ from `x0`
 * @param y0 - Value at `x0`
 * @param y1 - Value at `x1`
 * @param m0 - Slope at `x0`
 * @param m1 - Slope at `x1`
 */
export const cubicSplineInterpolation = (
  x: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  m0: number,
  m1: number,
) => {
  const h = x1 - x0;
  return (
    ((m0 + m1 - (2 * (y1 - y0)) / h) / h ** 2) * (x - x0) ** 3 +
    (((3 * (y1 - y0)) / h - 2 * m0 - m1) / h) * (x - x0) ** 2 +
    m0 * (x - x0) +
    y0
  );
};
