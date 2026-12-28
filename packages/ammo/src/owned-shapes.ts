import Ammo from './ammo.js/ammo';

/**
 * A native shape `AmmoFactory` built from a descriptor, with the native objects that belong to it
 * and how many native bodies use it.
 */
type OwnedShape = {
  shape: Ammo.btCollisionShape;
  /** A `MESH`'s triangles, which its `btBvhTriangleMeshShape` reads but doesn't free. */
  mesh: Ammo.btTriangleMesh | null;
  /** A `COMPOUND`'s child shapes, which `btCompoundShape` doesn't free either. */
  children: OwnedShape[];
  users: number;
};

/**
 * The shapes `AmmoFactory` built from descriptors, by native pointer. Bullet shapes are shared by
 * the bodies built on them (a clone shares its original's), and an app may hand the factory a shape
 * of its own (`createRigidBodyFromShape`/`createTriggerFromShape`), so a body can't tell alone
 * whether to free its shape: the factory registers what it built (`ownShape`), every native body
 * built on a shape takes a use of it (`useShape`) and gives it back when it is destroyed
 * (`releaseShape`), and the last one frees it. A shape that isn't registered is the app's and is left alone. An entry lives only as
 * long as its shape, since a freed pointer can be reused.
 */
const ownedShapes = new Map<number, OwnedShape>();

/**
 * Records a shape the factory built from a descriptor, unused so far, with its `mesh` (a `MESH`'s
 * triangles) or its `children` (a `COMPOUND`'s child shapes, which must come from earlier
 * `ownShape` calls: they move into this entry, and live and die with the compound).
 */
export function ownShape(
  shape: Ammo.btCollisionShape,
  parts: { mesh?: Ammo.btTriangleMesh; children?: Ammo.btCollisionShape[] } = {},
): void {
  const children = (parts.children ?? []).map(child => {
    const pointer = Ammo.getPointer(child);
    const owned = ownedShapes.get(pointer) ?? { shape: child, mesh: null, children: [], users: 0 };
    ownedShapes.delete(pointer);
    return owned;
  });
  ownedShapes.set(Ammo.getPointer(shape), { shape, mesh: parts.mesh ?? null, children, users: 0 });
}

/** A native body was built on `shape`: if the factory owns it, it now has one more user. */
export function useShape(shape: Ammo.btCollisionShape): void {
  const owned = ownedShapes.get(Ammo.getPointer(shape));
  if (owned) {
    owned.users++;
  }
}

/**
 * A native body built on `shape` is being destroyed: if the factory owns the shape and that was its
 * last user, frees it and everything that belongs to it.
 */
export function releaseShape(shape: Ammo.btCollisionShape): void {
  const pointer = Ammo.getPointer(shape);
  const owned = ownedShapes.get(pointer);
  if (!owned || --owned.users > 0) {
    return;
  }
  ownedShapes.delete(pointer);
  freeOwned(owned);
}

/**
 * Frees a shape the factory built that no body uses yet, with everything that belongs to it: what a
 * `COMPOUND` built before one of its children failed. Leaves a shape in use, or not the factory's.
 */
export function discardShape(shape: Ammo.btCollisionShape): void {
  const pointer = Ammo.getPointer(shape);
  const owned = ownedShapes.get(pointer);
  if (!owned || owned.users > 0) {
    return;
  }
  ownedShapes.delete(pointer);
  freeOwned(owned);
}

/** How many shapes the factory owns right now (compound children not counted), for leak specs. */
export function ownedShapeCount(): number {
  return ownedShapes.size;
}

/** The shape first: a BVH shape reads its mesh and a compound its children until it is gone. */
function freeOwned(owned: OwnedShape): void {
  Ammo.destroy(owned.shape);
  if (owned.mesh) {
    Ammo.destroy(owned.mesh);
  }
  owned.children.forEach(freeOwned);
}
