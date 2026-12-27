import { IEntity } from './i-entity';
import { GgWorldTypeDocRepo } from '../gg-world';

const updateRecv = (item: IEntity) => {
  if (!!(item as any).updateVisibility) {
    (item as any).updateVisibility();
  } else {
    updateChildrenRecv(item);
  }
};

const updateChildrenRecv = (item: IEntity) => {
  for (const child of item.children) {
    updateRecv(child);
  }
};

/**
 * An entity with a `visible` flag that applies to its whole subtree: an entity is drawn only when it
 * and every ancestor are visible ({@link IRenderableEntity.worldVisible}). A subclass with something
 * to show overrides `updateVisibility` to apply `worldVisible` to its display object, then calls
 * `super.updateVisibility()` to pass the change on to its children.
 */
export abstract class IRenderableEntity<
  D = any,
  R = any,
  TypeDoc extends GgWorldTypeDocRepo<D, R> = GgWorldTypeDocRepo<D, R>,
> extends IEntity<D, R, TypeDoc> {
  private _visible: boolean = true;

  /**
   * This entity's own visibility flag. Setting it updates the visibility of the entity and its
   * descendants (`updateVisibility`). Defaults to `true`.
   */
  public get visible(): boolean {
    return this._visible;
  }

  /**
   * Whether the entity is actually shown: `false` when it or any ancestor has `visible` set to
   * `false`.
   */
  public get worldVisible(): boolean {
    let item: IEntity = this;
    while (true) {
      if ((item as any).visible === false) {
        return false;
      }
      if (!item.parent) {
        break;
      }
      item = item.parent;
    }
    return true;
  }

  set visible(value: boolean) {
    this._visible = value;
    this.updateVisibility();
  }

  /**
   * Re-applies visibility after `visible` changed here or on an ancestor. The base implementation
   * passes the update on to the children (through entities that aren't renderable, to their
   * descendants); a subclass applies `worldVisible` to its own display object first.
   */
  public updateVisibility(): void {
    updateChildrenRecv(this);
  }

  /** Adds children as {@link IEntity.addChildren} does, then updates their visibility to match. */
  addChildren(...entities: IEntity[]) {
    super.addChildren(...entities);
    for (const entity of entities) {
      updateRecv(entity);
    }
  }

  /**
   * Removes children as {@link IEntity.removeChildren} does, then (unless they are disposed) updates
   * their visibility, which no longer depends on this entity's.
   */
  removeChildren(entities: IEntity[], dispose: boolean = false) {
    super.removeChildren(entities, dispose);
    if (!dispose) {
      for (const entity of entities) {
        updateRecv(entity);
      }
    }
  }
}
