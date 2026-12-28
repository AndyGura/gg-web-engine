import { Point2, Point3, Point4, warnOnce } from '../../base';
import { Body3DOptions } from './body-options';

/**
 * A cylinder's cross-section radius: either a single `radius` (circular cross-section), or
 * independent `radiusX`/`radiusY` (elliptical cross-section, with `radiusX` along the local X
 * axis and `radiusY` along the local Y axis of the cylinder's ground plane). Passing equal
 * `radiusX`/`radiusY` is equivalent to passing that value as `radius`.
 */
export type CylinderRadius = { radius: number } | { radiusX: number; radiusY: number };

/**
 * A `MESH` shape's triangles, in either of two forms (each field on its own): `Point3`s and index
 * triples, or flat typed arrays - the form a loaded model's buffers already have, with no object per
 * vertex, which a large static mesh (a level's road) needs to build fast. Adapters read it through
 * {@link meshShapeArrays} and may keep the typed arrays (a clone is built from them again, a mesh
 * drawn from them), so leave them unchanged once a body or display object is built from them.
 */
export type MeshShapeGeometry = {
  /** The vertices: `Point3`s, or a `Float32Array` of `x, y, z` per vertex. */
  vertices: Point3[] | Float32Array;
  /**
   * The triangles as indices into `vertices`: index triples, or a `Uint32Array` of three indices per
   * triangle. Shared vertices stay shared: nothing is welded or split.
   */
  faces: [number, number, number][] | Uint32Array;
};

/**
 * A collision shape, for the 3D physics factory's `createRigidBody` and `createTrigger`. Sizes are
 * in meters, around the body's origin, oriented like the visual primitives (Z-up):
 * - `PLANE`: an infinite plane through the origin, facing `+Z` - for static ground (Rapier makes
 *   it a half-space, solid below the plane).
 * - `BOX`: `dimensions` is the full size along X, Y and Z.
 * - `CONE`, `CYLINDER`, `CAPSULE`: along local `Z`, centered on the origin (a cone's tip towards
 *   `+Z`); a capsule's `centersDistance` is the distance between its hemisphere centers.
 * - `SPHERE`: `radius` around the origin.
 * - `COMPOUND`: several shapes, each at an optional `position`/`rotation` relative to the body.
 * - `CONVEX_HULL`: the convex hull of `vertices`.
 * - `MESH`: triangles (`faces` index into `vertices`, see {@link MeshShapeGeometry} for the typed
 *   array form), a surface with no inside - meant for static level geometry.
 *
 * `collisionMargin` is the shape's collision margin in meters, used by `packages/ammo` only
 * (Bullet's `setMargin`).
 */
export type Shape3DDescriptor = { collisionMargin?: number } & (
  | { shape: 'PLANE' }
  | { shape: 'BOX'; dimensions: Point3 }
  | { shape: 'CONE'; radius: number; height: number }
  | ({ shape: 'CYLINDER'; height: number } & CylinderRadius)
  | { shape: 'CAPSULE'; radius: number; centersDistance: number }
  | { shape: 'SPHERE'; radius: number }
  | { shape: 'COMPOUND'; children: { position?: Point3; rotation?: Point4; shape: Shape3DDescriptor }[] }
  | { shape: 'CONVEX_HULL'; vertices: Point3[] }
  | ({ shape: 'MESH' } & MeshShapeGeometry)
);

/**
 * The shape of a primitive mesh, for `IDisplayObject3dComponentFactory.createPrimitive`: the
 * shapes of `Shape3DDescriptor` with the same size fields and orientation, plus how finely curved
 * surfaces are tessellated (`segments`, `radialSegments`, ...). A mesh can't be infinite, so a
 * `PLANE` is `dimensions` (X × Y) in size, `10000` × `10000` m in `packages/three` when left out.
 */
export type Shape3DMeshDescriptor =
  | { shape: 'PLANE'; dimensions?: Point2; segments?: Point2 }
  | { shape: 'BOX'; dimensions: Point3; segments?: Point3 }
  | { shape: 'CONE'; radius: number; height: number; radialSegments?: number; heightSegments?: number }
  | ({ shape: 'CYLINDER'; height: number; radialSegments?: number; heightSegments?: number } & CylinderRadius)
  | { shape: 'CAPSULE'; radius: number; centersDistance: number; capSegments?: number; radialSegments?: number }
  | { shape: 'SPHERE'; radius: number; widthSegments?: number; heightSegments?: number }
  | { shape: 'COMPOUND'; children: { position?: Point3; rotation?: Point4; shape: Shape3DMeshDescriptor }[] }
  | { shape: 'CONVEX_HULL'; vertices: Point3[] }
  | ({ shape: 'MESH' } & MeshShapeGeometry);

/**
 * A rigid body's shape and body options, for `IPhysicsBody3dComponentFactory.createRigidBody`.
 * @property shape - The collision shape.
 * @property body - Body options merged over the adapter's defaults (see `BodyOptions`).
 */
export type BodyShape3DDescriptor = { shape: Shape3DDescriptor; body: Partial<Body3DOptions> };

/**
 * Normalizes a {@link CylinderRadius} to explicit `radiusX`/`radiusY`. When `radiusX === radiusY`
 * (including the plain-`radius` case), every adapter must produce the exact same circular
 * cylinder it did before this field existed.
 */
export function getCylinderRadii(shape: CylinderRadius): { radiusX: number; radiusY: number } {
  return 'radius' in shape ? { radiusX: shape.radius, radiusY: shape.radius } : shape;
}

/**
 * A `MESH`'s geometry as flat typed arrays, whichever form it holds: `positions` (`x, y, z` per
 * vertex) and `indices` (three per triangle). Typed arrays are returned as they are, not copied;
 * `Point3`s and index triples are converted. Every adapter builds its native mesh from this.
 * @throws Error when a length isn't a multiple of 3 or an index is past the vertices: a native
 * engine given those reads outside the mesh's memory.
 */
export function meshShapeArrays(geometry: MeshShapeGeometry): { positions: Float32Array; indices: Uint32Array } {
  let positions: Float32Array;
  if (geometry.vertices instanceof Float32Array) {
    positions = geometry.vertices;
    if (positions.length % 3 !== 0) {
      throw new Error(`MESH vertices: ${positions.length} numbers are not x, y, z per vertex`);
    }
  } else {
    const points = geometry.vertices;
    positions = new Float32Array(points.length * 3);
    for (let i = 0; i < points.length; i++) {
      positions[i * 3] = points[i].x;
      positions[i * 3 + 1] = points[i].y;
      positions[i * 3 + 2] = points[i].z;
    }
  }
  const vertexCount = positions.length / 3;
  const badIndex = (index: number) => new Error(`MESH faces: index ${index} is not one of the ${vertexCount} vertices`);
  let indices: Uint32Array;
  if (geometry.faces instanceof Uint32Array) {
    indices = geometry.faces;
    if (indices.length % 3 !== 0) {
      throw new Error(`MESH faces: ${indices.length} indices are not three per triangle`);
    }
    for (let i = 0; i < indices.length; i++) {
      if (indices[i] >= vertexCount) {
        throw badIndex(indices[i]);
      }
    }
  } else {
    const faces = geometry.faces;
    indices = new Uint32Array(faces.length * 3);
    for (let i = 0; i < faces.length; i++) {
      for (let j = 0; j < 3; j++) {
        const index = faces[i][j];
        // a plain number may be negative, fractional or NaN, which a Uint32Array would wrap or truncate
        if (!Number.isInteger(index) || index < 0 || index >= vertexCount) {
          throw badIndex(index);
        }
        indices[i * 3 + j] = index;
      }
    }
  }
  return { positions, indices };
}

/**
 * A `MESH`'s geometry as `Point3`s and index triples, whichever form it holds (the plain form is
 * returned as it is, typed arrays are converted) - for plain data such as level JSON.
 */
export function meshShapePoints(geometry: MeshShapeGeometry): {
  vertices: Point3[];
  faces: [number, number, number][];
} {
  let vertices: Point3[];
  if (geometry.vertices instanceof Float32Array) {
    const positions = geometry.vertices;
    vertices = new Array(Math.floor(positions.length / 3));
    for (let i = 0; i < vertices.length; i++) {
      vertices[i] = { x: positions[i * 3], y: positions[i * 3 + 1], z: positions[i * 3 + 2] };
    }
  } else {
    vertices = geometry.vertices;
  }
  let faces: [number, number, number][];
  if (geometry.faces instanceof Uint32Array) {
    const indices = geometry.faces;
    faces = new Array(Math.floor(indices.length / 3));
    for (let i = 0; i < faces.length; i++) {
      faces[i] = [indices[i * 3], indices[i * 3 + 1], indices[i * 3 + 2]];
    }
  } else {
    faces = geometry.faces;
  }
  return { vertices, faces };
}

/**
 * `true` when `descriptor` is one of `kinds`, or a `COMPOUND` with one of them anywhere among its
 * children, however deeply nested.
 */
export function shapeContains(descriptor: Shape3DDescriptor, kinds: readonly Shape3DDescriptor['shape'][]): boolean {
  if (kinds.includes(descriptor.shape)) {
    return true;
  }
  return descriptor.shape === 'COMPOUND' && descriptor.children.some(c => shapeContains(c.shape, kinds));
}

/**
 * `true` when `descriptor` is a `MESH`, or a `COMPOUND` with a `MESH` anywhere among its children.
 */
export function shapeHasMesh(descriptor: Shape3DDescriptor): boolean {
  return shapeContains(descriptor, ['MESH']);
}

/**
 * Logs a one-time warning when a trigger's shape contains a `MESH`. A triangle mesh is a surface
 * with no inside, so a `MESH` trigger reports a body crossing its triangles but not one fully
 * enclosed by them; a volume trigger is a `CONVEX_HULL` or a `COMPOUND` of convex shapes. Called
 * by every physics adapter's `createTrigger`.
 */
export function warnIfMeshTrigger(descriptor: Shape3DDescriptor): void {
  if (shapeHasMesh(descriptor)) {
    warnOnce(
      'A trigger with a MESH shape detects only bodies crossing its triangles, not bodies fully ' +
        'inside it. For a volume trigger use CONVEX_HULL or a COMPOUND of convex shapes.',
    );
  }
}
