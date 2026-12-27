import { BodyOptions, DebugBodySettings, DebugBodyType } from '../../base';
import { Shape2DDescriptor } from './shapes';

/**
 * Construction settings of a 2D rigid body - the same fields as `BodyOptions`, which documents them.
 * `IPhysicsBody2dComponentFactory.createRigidBody` takes a `Partial` of it.
 */
export interface Body2DOptions extends BodyOptions {}

/**
 * What the physics debug view draws for one 2D body: `DebugBodySettings` with a `Shape2DDescriptor`
 * shape. Every 2D body component carries one as `debugBodySettings`.
 */
export class DebugBody2DSettings extends DebugBodySettings<Shape2DDescriptor> {
  /**
   * @param type - The kind of body, which picks the default color
   * @param shape - The shape drawn, placed at the body's position and rotation
   * @param ignoreTransform - `true` when `shape` is already in world coordinates
   * @param color - A fixed `0xRRGGBB` color instead of the default by `type`
   */
  constructor(
    type: DebugBodyType,
    shape: Shape2DDescriptor,
    ignoreTransform: boolean = false,
    color: number | undefined = undefined,
  ) {
    super(type, shape, ignoreTransform, color);
  }
}
