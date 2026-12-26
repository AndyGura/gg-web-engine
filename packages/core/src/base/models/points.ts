/** A writable 2D vector or point. Use {@link Point2} unless the value is changed in place. */
export type MutablePoint2 = {
  /** X component. */
  x: number;
  /** Y component. */
  y: number;
};
/** A writable 3D vector or point (Z-up). Use {@link Point3} unless the value is changed in place. */
export type MutablePoint3 = {
  /** X component. */
  x: number;
  /** Y component. */
  y: number;
  /** Z component; up in the engine's 3D worlds. */
  z: number;
};
/**
 * A writable quaternion or other four-component value. Use {@link Point4} unless the value is
 * changed in place.
 */
export type MutablePoint4 = {
  /** X component (of a quaternion's vector part). */
  x: number;
  /** Y component (of a quaternion's vector part). */
  y: number;
  /** Z component (of a quaternion's vector part). */
  z: number;
  /** W component (a quaternion's scalar part; 1 for the identity rotation). */
  w: number;
};

/** Writable 2D polar coordinates; see {@link Polar}. */
export type MutablePolar = {
  /** Distance from the origin. */
  radius: number;
  /** Angle from the `+X` axis towards `+Y`, in radians. */
  phi: number;
};
/** Writable spherical coordinates; see {@link Spherical}. */
export type MutableSpherical = {
  /** Distance from the origin. */
  radius: number;
  /** Inclination from the `+Z` axis (up), radians: 0 points up, PI / 2 lies in the ground plane. */
  phi: number;
  /** Azimuth in the ground plane, from the `+X` axis towards `+Y`, in radians. */
  theta: number;
};

/**
 * A 2D vector or point as plain `{ x, y }` data. Any object with those fields satisfies it, so an
 * adapter's native vector can be passed directly. Helpers: `Pnt2`.
 */
export type Point2 = Readonly<MutablePoint2>;
/**
 * A 3D vector or point as plain `{ x, y, z }` data. 3D worlds are Z-up: `{x, y}` is the ground
 * plane. Helpers: `Pnt3`.
 */
export type Point3 = Readonly<MutablePoint3>;
/**
 * Four components as plain `{ x, y, z, w }` data - in practice a rotation quaternion, `w` being the
 * scalar part. Helpers: `Qtrn`.
 */
export type Point4 = Readonly<MutablePoint4>;

/** 2D polar coordinates, as used by `Pnt2.toPolar`/`fromPolar`. */
export type Polar = Readonly<MutablePolar>;
/** Spherical coordinates (Z-up), as used by `Pnt3.toSpherical`/`fromSpherical`. */
export type Spherical = Readonly<MutableSpherical>;
