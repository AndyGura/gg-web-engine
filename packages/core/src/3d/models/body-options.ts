import { BodyOptions, DebugBodySettings, DebugBodyType } from '../../base';
import { Shape3DDescriptor } from './shapes';

/** `BodyOptions` for a 3D rigid body; the 3D factory's `createRigidBody` takes a `Partial` of it. */
export interface Body3DOptions extends BodyOptions {}

/**
 * `DebugBodySettings` with a 3D shape: what the physics debug view draws for a 3D body. Every 3D
 * body component exposes one as `debugBodySettings`.
 */
export class DebugBody3DSettings extends DebugBodySettings<Shape3DDescriptor> {
  constructor(
    type: DebugBodyType,
    shape: Shape3DDescriptor,
    ignoreTransform: boolean = false,
    color: number | undefined = undefined,
  ) {
    super(type, shape, ignoreTransform, color);
  }
}
