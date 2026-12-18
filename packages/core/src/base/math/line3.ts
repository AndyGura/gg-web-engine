import { Point3 } from '../models/points';
import { Line3 } from '../models/geometry-nodes';
import { Pnt3 } from './point3';

/**
 * Helpers for a 3D line segment. A position along the line is a parameter `t`: `0` at `start`, `1` at `end`. Functions
 * taking `clampToSegment` treat the line as the segment between its ends when it is `true` (the default), otherwise as
 * the infinite line through them
 */
export class Ln3 {
  /** vector from start to end */
  static dir(line: Line3): Point3 {
    return Pnt3.sub(line.end, line.start);
  }

  /** segment length (squared) */
  static lenSq(line: Line3): number {
    return Pnt3.lenSq(Pnt3.sub(line.end, line.start));
  }

  /** segment length */
  static len(line: Line3): number {
    return Pnt3.dist(line.start, line.end);
  }

  /** point at parameter t: `start` at 0, `end` at 1, extrapolated outside [0, 1] */
  static lerp(line: Line3, t: number): Point3 {
    return Pnt3.lerp(line.start, line.end, t);
  }

  /** parameter t of the point on the line closest to p. `0` for a zero-length line */
  static closestParam(line: Line3, p: Point3, clampToSegment: boolean = true): number {
    const d = Pnt3.sub(line.end, line.start);
    const lenSq = Pnt3.lenSq(d);
    if (!(lenSq > 0)) {
      return 0;
    }
    const t = Pnt3.dot(Pnt3.sub(p, line.start), d) / lenSq;
    return clampToSegment ? Math.max(0, Math.min(1, t)) : t;
  }

  /** point on the line closest to p */
  static closestPoint(line: Line3, p: Point3, clampToSegment: boolean = true): Point3 {
    return Ln3.lerp(line, Ln3.closestParam(line, p, clampToSegment));
  }

  /** distance from p to the line */
  static dist(line: Line3, p: Point3, clampToSegment: boolean = true): number {
    return Pnt3.dist(p, Ln3.closestPoint(line, p, clampToSegment));
  }
}
