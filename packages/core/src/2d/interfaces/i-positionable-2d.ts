import { IPositionable, Point2 } from '../../base';

/**
 * Anything with a 2D pose: a `Point2` position (meters, `+y` pointing down on screen) and a rotation
 * angle in radians (positive turning from `+x` towards `+y`, clockwise on screen) - `IPositionable`
 * for 2D worlds.
 */
export interface IPositionable2d extends IPositionable<Point2, number> {}
