import { Pnt3, Point3, Point4, Qtrn } from '@gg-web-engine/core';
import Ammo from './ammo.js/ammo';

let vector: Ammo.btVector3 | null = null;
let quaternion: Ammo.btQuaternion | null = null;

/**
 * One module-wide `btVector3`, set to `(x, y, z)`, for passing a value into a native call that
 * copies it (`setOrigin`, `setLinearVelocity`, the `btTransform` constructor, ...). Setters run
 * every tick for a moving body, and a `new Ammo.btVector3` per call is never freed by the garbage
 * collector - it piles up in the WASM heap until `Aborted(OOM)`. Never hold on to it: the next call
 * overwrites it. Created on first use, never freed.
 */
export function scratchVector(x: number, y: number, z: number): Ammo.btVector3 {
  if (!vector) {
    vector = new Ammo.btVector3();
  }
  vector.setValue(x, y, z);
  return vector;
}

/** `btQuaternion` counterpart of {@link scratchVector}. */
export function scratchQuaternion(q: Point4): Ammo.btQuaternion {
  if (!quaternion) {
    quaternion = new Ammo.btQuaternion(0, 0, 0, 1);
  }
  quaternion.setValue(q.x, q.y, q.z, q.w);
  return quaternion;
}

/**
 * A new `btTransform` (the caller destroys it) at `position` and `rotation`: the origin and the
 * identity when one is left out or `null` (level JSON can hold `null`). Built through the scratch
 * objects, which the constructor copies.
 */
export function newTransform(position?: Point3 | null, rotation?: Point4 | null): Ammo.btTransform {
  const origin = position ?? Pnt3.O;
  return new Ammo.btTransform(scratchQuaternion(rotation ?? Qtrn.O), scratchVector(origin.x, origin.y, origin.z));
}
