/**
 * Returns the angle halfway between two angles along the shorter arc, in radians. The result is
 * not wrapped to a fixed range: it lies within PI / 2 of `angleA`.
 */
export const averageAngle = (angleA: number, angleB: number) => {
  while (Math.abs(angleA - angleB) > Math.PI) {
    angleB += Math.PI * (angleA > angleB ? 2 : -2);
  }
  return (angleA + angleB) / 2;
};

/**
 * Interpolates between two angles along the shorter arc, in radians: `factor` 0 gives `angleA`, 1
 * gives `angleB` or an angle equal to it modulo 2 PI. The result is not wrapped to a fixed range.
 */
export const lerpAngle = (angleA: number, angleB: number, factor: number) => {
  while (Math.abs(angleA - angleB) > Math.PI) {
    angleB += Math.PI * (angleA > angleB ? 2 : -2);
  }
  return angleA * (1 - factor) + angleB * factor;
};

/** Linear interpolation: returns `a + t * (b - a)`. `t` is not clamped. */
export const lerpNumber = (a: number, b: number, t: number) => {
  return a + t * (b - a);
};
