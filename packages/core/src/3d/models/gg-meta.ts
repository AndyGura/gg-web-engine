import { Point3, Point4 } from '../../base';
import { BodyShape3DDescriptor } from './shapes';

/**
 * An empty (a Blender "Empty" object) of a GG `.meta` file: its `name`, its Blender location
 * (`position`) and rotation, plus every custom property set on it in Blender. `is_prop` with
 * `prop_id`, or `is_scene` with `scene_id`, make `Gg3dLoader.loadGgGlb` load another pair at it
 * (see `LoadOptions.loadProps`); apps read their own properties to place things.
 */
export type GgDummy = { name: string; position: Point3; rotation: Point4 } & any;
/**
 * A curve of a GG `.meta` file: its `name`, whether it is `cyclic` (closed), the `points` of its
 * first spline - offset by the object's location, but not rotated or scaled with it - plus every
 * custom property set on it in Blender.
 */
export type GgCurve = { name: string; cyclic: boolean; points: Point3[] } & any;
/**
 * A rigid body of a GG `.meta` file: the Blender object's `name` (the part of the model that moves
 * with it carries the same name), its pose, and its shape and body options.
 */
export type GgRigidBody = { name: string; position: Point3; rotation: Point4 } & BodyShape3DDescriptor;

/**
 * The `.meta` half of a GG `.glb`/`.meta` pair, written by the GG Web Engine Exporter Blender
 * add-on: what glTF has no slot for - empties, curves and rigid-body shapes. `Gg3dLoader.loadGgGlb`
 * returns it parsed, next to the entities it built.
 */
export type GgMeta = {
  /**
   * Written by the Blender exporter (`GG_META_FORMAT_VERSION` in
   * `blender-addon/gg_web_engine_exporter/exporter.py`) since it started declaring one. Absent on
   * `.meta` files exported before that - treated the same as `1` (the format those exports
   * actually wrote), not as "unknown"; see `IPhysicsBody3dComponentLoader.loadFromGgGlb`
   * (`packages/core/src/3d/loaders.ts`) for the one migration this currently needs.
   *
   * Format history:
   * - 1 (or absent): each `rigidBodies[].body` has `dynamic: boolean`.
   * - 2: `dynamic` replaced by `bodyType: 'dynamic' | 'static' | 'kinematic_pos' | 'kinematic_vel'`
   *   (`kinematic_vel` is never actually written by the exporter - Blender has no velocity-driven
   *   authoring concept, only `type`/`kinematic`, which map onto `dynamic`/`static`/`kinematic_pos`
   *   - see `get_body_type` in `exporter.py`).
   */
  formatVersion?: number;
  /** Every empty of the exported Blender file, see `GgDummy`. */
  dummies: GgDummy[];
  /** Every curve of the exported Blender file, see `GgCurve`. */
  curves: GgCurve[];
  /**
   * Every rigid body of the exported scene, see `GgRigidBody`: each becomes one body, and one
   * entity, when loaded. The children of a `COMPOUND` body are part of its shape, not entries of
   * their own.
   */
  rigidBodies: GgRigidBody[];
};

/** Highest `.meta` `formatVersion` this loader understands - see `GgMeta.formatVersion`. */
export const GG_META_SUPPORTED_FORMAT_VERSION = 2;
