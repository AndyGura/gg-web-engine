import { IRenderableEntity, Point3, Point4 } from '../../base';
import { Gg3dWorld, Gg3dWorldTypeDocRepo } from '../gg-3d-world';

/**
 * Base class of 3D entities that can be shown and hidden (`visible`, inherited from
 * `IRenderableEntity`), such as `Entity3d`; narrows `world` to a `Gg3dWorld`.
 */
export abstract class IRenderable3dEntity<
  TypeDoc extends Gg3dWorldTypeDocRepo = Gg3dWorldTypeDocRepo,
> extends IRenderableEntity<Point3, Point4, TypeDoc> {
  protected _world: Gg3dWorld<TypeDoc> | null = null;
  /** The world this entity is spawned in; `null` while it is not in a world. */
  get world(): Gg3dWorld<TypeDoc> | null {
    return this._world;
  }
}
