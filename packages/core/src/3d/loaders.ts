import { GgMeta, GgRigidBody } from './models/gg-meta';
import { IPhysicsWorld3dComponent } from './components/physics/i-physics-world-3d.component';
import { PhysicsTypeDocRepo3D, VisualTypeDocRepo3D } from './gg-3d-world';
import { Point3, TextureOptions } from '../base';
import { CubeTextureFaces, LoadTextureOptions } from './models/environment';
import { UniqueResources3d } from './components/rendering/i-display-object-3d.component';

/**
 * `.meta` format 1 (or no `formatVersion` at all - see `GgMeta.formatVersion`'s own doc) wrote
 * `body.dynamic: boolean` instead of format 2's `body.bodyType`; migrate it in place so every
 * adapter's `createRigidBody` only ever has to understand the current shape. Mutates `d.body`
 * (cheap, and the caller doesn't need the pre-migration value for anything else) rather than
 * copying the whole descriptor. The `(d.body as any).dynamic !== undefined` check (on top of the
 * version check) is defensive, not load-bearing: a stray hand-edited or malformed `.meta` with a
 * mismatched `formatVersion` still migrates correctly, or the field is left untouched instead of
 * writing `bodyType: 'static'` in from `dynamic: undefined`.
 */
function migrateLegacyBodyType(d: GgRigidBody, formatVersion: number | undefined): void {
  if ((formatVersion ?? 1) >= 2) {
    return;
  }
  if (!d.body.bodyType && (d.body as any).dynamic !== undefined) {
    d.body.bodyType = (d.body as any).dynamic ? 'dynamic' : 'static';
  }
}

/**
 * The loader of a 3D physics world (`physicsWorld.loader`): builds the rigid bodies a GG `.meta`
 * file declares. Each adapter subclasses it; apps load through `world.loader.loadGgGlb`, which
 * calls it.
 */
export abstract class IPhysicsBody3dComponentLoader<PTypeDoc extends PhysicsTypeDocRepo3D = PhysicsTypeDocRepo3D> {
  protected constructor(protected readonly world: IPhysicsWorld3dComponent) {}

  /**
   * Creates one rigid body per `meta.rigidBodies` entry, with that entry's shape, body options,
   * pose and `name`, through the world's factory. A `.meta` older than format 2 has its
   * `body.dynamic` flag turned into `bodyType` first. The bodies are not added to any world.
   * @param glbFile - The `.glb` file's contents; unused by the base implementation
   * @param meta - The parsed `.meta` file
   */
  async loadFromGgGlb(glbFile: ArrayBuffer, meta: GgMeta): Promise<PTypeDoc['rigidBody'][]> {
    return (meta?.rigidBodies || []).map(d => {
      migrateLegacyBodyType(d, meta.formatVersion);
      const body = this.world.factory.createRigidBody(
        { shape: d.shape, body: d.body },
        { position: d.position, rotation: d.rotation },
      );
      body.name = d.name;
      return body;
    });
  }
}

/**
 * Options for {@link IDisplayObject3dComponentLoader.loadFromGlb}.
 */
export interface LoadGlbOptions {
  /**
   * Local offset applied to the loaded model, independent of whatever world position/rotation the
   * returned display object is subsequently moved to (e.g. by `Entity3d`/`CharacterController3dEntity`
   * syncing it from a driving body every tick, which otherwise overwrites the object's position
   * outright rather than composing with it). Mainly for a model authored with its origin somewhere
   * other than the point that should track the entity's own position - e.g. a character rig
   * authored with its origin at the feet, offset to align with a `CharacterController3dEntity`
   * capsule's center. Left unset, the loaded model's own authored origin is used as-is.
   */
  offset?: Point3;
}

/**
 * Options for `world.loader.loadModel`: the `LoadGlbOptions` the file is parsed with, plus what
 * applies to the copy each call returns.
 */
export interface LoadModelOptions extends LoadGlbOptions {
  /**
   * Gives the returned copy its own copies of these resources (see
   * `IDisplayObject3dComponent.makeUnique`), for a model that is changed per copy - recolored,
   * re-textured, its geometry edited. Left out, the copy shares geometry, materials and textures
   * with the cached original and every other copy of the file. Not part of the cache key: all
   * loads of a file share one parsed original, whatever they ask for here.
   */
  unique?: UniqueResources3d;
}

/**
 * The loader of a 3D visual scene (`visualScene.loader`): turns already-fetched model and image
 * files into the adapter's display objects and textures. Apps load through `world.loader`
 * (`Gg3dLoader`), which fetches the files, caches the results and reports progress, and calls
 * this.
 */
export interface IDisplayObject3dComponentLoader<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D> {
  /**
   * Parses the `.glb` half of a GG `.glb`/`.meta` pair into one display object holding the whole
   * model (`null` produces no entities at all). When the `.meta` declares several rigid bodies,
   * `Gg3dLoader.loadGgGlb` splits the object, taking out each body's part by the body's name
   * (`popChild`); what is left becomes an entity without a body.
   */
  loadFromGgGlb(glbFile: ArrayBuffer, meta: GgMeta): Promise<VTypeDoc['displayObject'] | null>;

  /**
   * Loads a plain `.glb` file - no paired `.meta` (see `loadFromGgGlb`), no physics bodies, just
   * the visual mesh - and its animation clips, if it has any. Returns a display object
   * implementing {@link IAnimatedDisplayObject3dComponent} (checkable via
   * `isAnimatedDisplayObject3d`) when the file's own animations are non-empty, otherwise an
   * ordinary one, same as any other loaded model. The generic entry point for any visual-only
   * asset (a character model, a prop with no physics representation of its own, ...) that doesn't
   * need the GG meta/physics-body pipeline `loadFromGgGlb` provides.
   */
  loadFromGlb(glbFile: ArrayBuffer, options?: LoadGlbOptions): Promise<VTypeDoc['displayObject'] | null>;

  /**
   * Loads an image as a texture, e.g. for `DisplayObject3dOpts.diffuse`, or, with
   * `{ mapping: 'equirectangular' }`, a panorama for `IVisualScene3dComponent.setEnvironment`.
   */
  loadTexture(url: string, options?: LoadTextureOptions): Promise<VTypeDoc['texture']>;

  /**
   * Loads a six-image cube-map sky for `IVisualScene3dComponent.setEnvironment`'s `background`/
   * `environmentMap`. Each face is named after the world direction it is seen in (see
   * `CubeTextureFaces`). `options.filter` samples it the way `loadTexture`'s does (`'nearest'` for
   * a pixel-art sky).
   */
  loadCubeTexture(faces: CubeTextureFaces, options?: TextureOptions): Promise<VTypeDoc['texture']>;

  /**
   * Decodes a texture from an already-fetched image file - what `loadTexture` does after its own
   * fetch. `world.loader.loadTexture` fetches the file itself (reporting progress, cancellable) and
   * hands it over here; `options.url` is where it came from, for telling the format by extension.
   * A loader without this method has its `loadTexture` called instead, and the fetch then goes
   * unreported.
   */
  textureFromData?(data: Blob, options?: LoadTextureOptions & { url?: string }): Promise<VTypeDoc['texture']>;

  /** The `loadCubeTexture` counterpart of `textureFromData`: one already-fetched image per face. */
  cubeTextureFromData?(
    faces: Record<keyof CubeTextureFaces, Blob>,
    options?: TextureOptions,
  ): Promise<VTypeDoc['texture']>;

  /**
   * Finishes whatever of a loaded texture or display object would otherwise happen at its first
   * render (GPU upload, shader compilation), so `world.loader` can count it as part of the load.
   * Resolves at once when there is nothing to do it with yet (no renderer in the scene).
   */
  prepare?(resource: VTypeDoc['texture'] | VTypeDoc['displayObject']): Promise<void>;

  /**
   * Frees a texture returned by `loadTexture`/`loadCubeTexture`. Call it once nothing uses the
   * texture anymore (no scene environment, no material).
   */
  disposeTexture(texture: VTypeDoc['texture']): void;
}
