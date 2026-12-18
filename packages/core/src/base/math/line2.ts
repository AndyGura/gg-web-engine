import { Point2 } from '../models/points';
import { Line2 } from '../models/geometry-nodes';
import { Pnt2 } from './point2';

/**
 * Helpers for a 2D line segment. A position along the line is a parameter `t`: `0` at `start`, `1` at `end`. Functions
 * taking `clampToSegment` treat the line as the segment between its ends when it is `true` (the default), otherwise as
 * the infinite line through them
 */
export class Ln2 {
  /** vector from start to end */
  static dir(line: Line2): Point2 {
    return Pnt2.sub(line.end, line.start);
  }

  /** segment length (squared) */
  static lenSq(line: Line2): number {
    return Pnt2.lenSq(Pnt2.sub(line.end, line.start));
  }

  /** segment length */
  static len(line: Line2): number {
    return Pnt2.dist(line.start, line.end);
  }

  /** point at parameter t: `start` at 0, `end` at 1, extrapolated outside [0, 1] */
  static lerp(line: Line2, t: number): Point2 {
    return Pnt2.lerp(line.start, line.end, t);
  }

  /** parameter t of the point on the line closest to p. `0` for a zero-length line */
  static closestParam(line: Line2, p: Point2, clampToSegment: boolean = true): number {
    const d = Pnt2.sub(line.end, line.start);
    const lenSq = Pnt2.lenSq(d);
    if (!(lenSq > 0)) {
      return 0;
    }
    const t = Pnt2.dot(Pnt2.sub(p, line.start), d) / lenSq;
    return clampToSegment ? Math.max(0, Math.min(1, t)) : t;
  }

  /** point on the line closest to p */
  static closestPoint(line: Line2, p: Point2, clampToSegment: boolean = true): Point2 {
    return Ln2.lerp(line, Ln2.closestParam(line, p, clampToSegment));
  }

  /** distance from p to the line */
  static dist(line: Line2, p: Point2, clampToSegment: boolean = true): number {
    return Pnt2.dist(p, Ln2.closestPoint(line, p, clampToSegment));
  }
}
