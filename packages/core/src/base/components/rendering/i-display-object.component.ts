import { GgBox, GgWorld, GgWorldTypeDocVPatch, VisualTypeDocRepo } from '../../../base';
import { IWorldComponent } from '../i-world-component';

/**
 * Something a visual adapter draws - a mesh, a sprite, a loaded model, a group of them - created by
 * the visual scene's factory. An entity owning it (`Entity3d`/`Entity2d` and the like) adds it to
 * the world's visual scene and, when the entity has a physics body, keeps it in sync with it.
 * @template D - The position type
 * @template R - The rotation type
 * @template VTypeDoc - The visual type document repository
 */
export interface IDisplayObjectComponent<
  D,
  R,
  VTypeDoc extends VisualTypeDocRepo<D, R> = VisualTypeDocRepo<D, R>,
> extends IWorldComponent<D, R, GgWorldTypeDocVPatch<D, R, VTypeDoc>> {
  /** Position in world coordinates, or relative to the parent object when nested with `addChild`. */
  position: D;
  /** Rotation, in world space - or relative to the parent object when nested with `addChild`. */
  rotation: R;
  /** Scale factor per axis, `1` being the size the object was built or loaded at. */
  scale: D;

  /** Whether the object is drawn. An `IRenderableEntity` owning it sets it to its `worldVisible`. */
  visible: boolean;

  /** Name of the native object: `''` unless it was named, e.g. by the model file it came from. */
  name: string;

  /**
   * Whether the object is an empty container: a group with no children left. An object that draws
   * something itself (a mesh, a sprite) is never empty.
   */
  isEmpty(): boolean;

  /**
   * Detaches the direct child named `name` and returns it as a display object of its own, or `null`
   * when there is no such child. The child keeps its transform values, which are no longer relative
   * to this object. The loader uses it to take each physics-bound part out of a loaded model.
   */
  popChild(name: string): IDisplayObjectComponent<D, R, VTypeDoc> | null;

  /**
   * Nests `child` inside this display object: from now on the child's `position`/`rotation`/`scale`
   * are relative to this object, so it follows every move, turn and rescale of this object (and is
   * hidden together with it). `child` must come from the same visual adapter and must not be added
   * to a world on its own - it is rendered as part of this object instead. A child that already has
   * another parent is moved here. Children are carried along by `clone()` and disposed together
   * with this object.
   */
  addChild(child: IDisplayObjectComponent<D, R, VTypeDoc>): void;

  /**
   * Undoes `addChild`: detaches `child` from this object, without disposing it. A no-op if `child`
   * isn't a direct child of this object.
   */
  removeChild(child: IDisplayObjectComponent<D, R, VTypeDoc>): void;

  /**
   * Axis-aligned bounds of this object and everything nested in it, in world coordinates: they
   * follow its position, and grow when it is rotated (the box of the turned object, along the
   * world axes). See {@link getLocalBoundings} for its size in its own frame.
   */
  getBoundings(): GgBox<D>;

  /**
   * Bounds of this object and everything nested in it, in the object's own frame: as if `position`
   * were the origin, `rotation` the identity and `scale` 1, i.e. the object at the size it was
   * built (or loaded) at, whatever its transform. Children count with their transforms relative to
   * this object; a nested child hidden with `visible = false` is left out (this object itself
   * counts even while hidden). Multiply by `scale` for the size as drawn. The way to measure a
   * model in its own axes - a car's footprint along its forward axis, a door's height - which
   * `getBoundings` can't give once the object has been turned.
   */
  getLocalBoundings(): GgBox<D>;

  /**
   * A copy that can be placed and shown on its own. It shares the heavy resources (geometry,
   * materials, textures) with this object and never frees them: disposing the copy frees only what
   * is its own, disposing this object frees the shared resources. So the source has to stay alive
   * for as long as any copy is in use, and is the one to dispose last.
   */
  clone(): IDisplayObjectComponent<D, R, VTypeDoc>;

  /**
   * Adds the object to the world's visual scene (in 3D, to the scene of an owning backdrop instead
   * - see `resolveVisualScene`). Called when the owning entity is spawned.
   */
  addToWorld(world: GgWorld<D, R, GgWorldTypeDocVPatch<D, R, VTypeDoc>>): void;

  removeFromWorld(world: GgWorld<D, R, GgWorldTypeDocVPatch<D, R, VTypeDoc>>, dispose?: boolean): void;
}
