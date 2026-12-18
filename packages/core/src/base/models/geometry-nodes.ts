import { Point2, Point3 } from './points';

export type GgBox<T> = { min: T; max: T };
export type GgBox2d = GgBox<Point2>;
export type GgBox3d = GgBox<Point3>;

/** A line segment from `start` to `end`. Helpers: `Ln2`/`Ln3` */
export type GgLine<T> = { start: T; end: T };
export type Line2 = GgLine<Point2>;
export type Line3 = GgLine<Point3>;
