import { IPositionable, Point3, Point4 } from '../../base';

/**
 * Anything with a 3D pose: a `Point3` position (meters, `+Z` up) and a unit-quaternion rotation -
 * `IPositionable` for 3D worlds.
 */
export interface IPositionable3d extends IPositionable<Point3, Point4> {}
