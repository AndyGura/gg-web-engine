/** One of the 2D axes, or its negative, named by its component. */
export type AxisDirection2 = 'x' | 'y' | '-x' | '-y';
/** One of the 3D axes, or its negative, named by its component. In 3D worlds `'z'` is up. */
export type AxisDirection3 = AxisDirection2 | 'z' | '-z';
/** One of the four components of a `Point4`, or its negative. */
export type AxisDirection4 = AxisDirection3 | 'w' | '-w';
