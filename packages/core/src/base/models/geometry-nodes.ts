import { Point2, Point3 } from './points';

/**
 * An axis-aligned box given by its two extreme corners. Helpers: `Box`.
 * @typeParam T - Point type (`Point2` or `Point3`)
 */
export type GgBox<T> = {
  /** Corner with the smallest coordinates. */
  min: T;
  /** Corner with the largest coordinates. */
  max: T;
};
/** A 2D axis-aligned box. */
export type GgBox2d = GgBox<Point2>;
/** A 3D axis-aligned box (Z-up). */
export type GgBox3d = GgBox<Point3>;

/** A line segment from `start` to `end`. Helpers: `Ln2`/`Ln3` */
export type GgLine<T> = {
  /** First end of the segment, at parameter `t = 0`. */
  start: T;
  /** Second end of the segment, at parameter `t = 1`. */
  end: T;
};
/** A 2D line segment. Helpers: `Ln2`. */
export type Line2 = GgLine<Point2>;
/** A 3D line segment. Helpers: `Ln3`. */
export type Line3 = GgLine<Point3>;
