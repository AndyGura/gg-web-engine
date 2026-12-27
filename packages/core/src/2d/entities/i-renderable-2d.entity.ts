import { IRenderableEntity, Point2 } from '../../base';
import { Gg2dWorld, Gg2dWorldTypeDocRepo } from '../gg-2d-world';

/**
 * Base class of 2D entities that have a visibility (`visible`, `worldVisible`): `IRenderableEntity`
 * with its `world` typed as a `Gg2dWorld`. Extended by `Entity2d`, `CharacterController2dEntity` and
 * `ParticleSystem2dEntity`; a custom 2D entity that shows something extends it too.
 * @typeParam TypeDoc - The world type document repository
 */
export abstract class IRenderable2dEntity<
  TypeDoc extends Gg2dWorldTypeDocRepo = Gg2dWorldTypeDocRepo,
> extends IRenderableEntity<Point2, number, TypeDoc> {
  protected _world: Gg2dWorld<TypeDoc> | null = null;
  /** The 2D world this entity is in, or `null` while it is not in one. */
  get world(): Gg2dWorld<TypeDoc> | null {
    return this._world;
  }
}
