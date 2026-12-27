/**
 * Anything with a readable and writable pose: entities, display objects, cameras, bodies.
 * @typeParam D - Point type: `Point2` in 2D, `Point3` in 3D
 * @typeParam R - Rotation type: an angle in radians (`number`) in 2D, a quaternion (`Point4`) in 3D
 */
export interface IPositionable<D, R> {
  /** Position: `{x, y}` in 2D, `{x, y, z}` in 3D, where `+Z` is up. */
  position: D;
  /** Orientation: radians in 2D, a unit quaternion in 3D. */
  rotation: R;
}
