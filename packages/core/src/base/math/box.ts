import { GgBox } from '../models/geometry-nodes';

/**
 * Static helpers for axis-aligned bounding boxes (`GgBox`, `{ min, max }`), working on 2D and 3D
 * boxes alike. They never mutate their arguments.
 */
export class Box {
  /** Returns a copy of `box` with its own `min` and `max` objects. */
  static clone<T>(box: GgBox<T>): GgBox<T> {
    return { min: { ...box.min }, max: { ...box.max } };
  }
  /**
   * Returns a new box grown, per component, just enough to contain `point`. `box` itself is left
   * unchanged.
   */
  static expandByPoint<T>(box: GgBox<T>, point: T): GgBox<T> {
    const res: GgBox<T> = Box.clone(box);
    for (const c in point) {
      if (res.min[c] > point[c]) {
        res.min[c] = point[c];
      }
      if (res.max[c] < point[c]) {
        res.max[c] = point[c];
      }
    }
    return res;
  }
}
