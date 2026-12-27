import { IAudioSourceComponentFactory, Point2, TextureOptions } from '../base';
import { BodyShape2DDescriptor, Shape2DDescriptor } from './models/shapes';
import { AudioTypeDocRepo2D, PhysicsTypeDocRepo2D, VisualTypeDocRepo2D } from './gg-2d-world';
import { CharacterController2dOptions } from './models/character-controller-options';
import { ParallaxLayer2dOpts } from './models/environment';
import { Text2dStyle } from './models/text';
import { ParticleSystem2dRenderOptions } from './components/rendering/i-particle-system-2d.component';

/**
 * The look of a primitive display object built by `IDisplayObject2dComponentFactory.createPrimitive`
 * and its shortcuts (`createBox`, `createCircle`, ...): fill color, texture, outline and opacity.
 * Every field is optional.
 * @typeParam Tex - The adapter's texture type (`VTypeDoc['texture']`)
 */
export type DisplayObject2dOpts<Tex> = {
  /** Fill color of an untextured shape; with a `texture`, a tint multiplied over it instead. */
  color?: number;
  /**
   * An image to draw instead of a flat fill, e.g. from `world.loader.loadTexture`. A textured `BOX` or
   * `CIRCLE` shows the image stretched over the shape's bounding box (a circle's image is not
   * clipped to the circle); the pixi adapter ignores a texture on the other shapes.
   */
  texture?: Tex;
  /** An outline around an untextured shape. Ignored for a textured one. */
  stroke?: { color: number; width: number };
  /** Opacity from `0` (invisible) to `1` (opaque, the default), see `IDisplayObject2dComponent.opacity`. */
  opacity?: number;
};

/**
 * Creates the display objects, cameras, textures and other visual components of a 2D scene - an
 * adapter's implementation is `world.visualScene.factory`. Every size it takes is in meters; the
 * adapter decides how many screen pixels a meter covers (see `ICamera2dComponent.zoom`).
 * @typeParam VTypeDoc - The visual type document repository
 */
export abstract class IDisplayObject2dComponentFactory<VTypeDoc extends VisualTypeDocRepo2D = VisualTypeDocRepo2D> {
  /**
   * Creates a display object of the given shape, sizes in meters (see `Shape2DDescriptor`).
   * Not added to any world: wrap it in an `Entity2d` (or use `Gg2dWorld.addPrimitiveRigidBody`).
   * @param descriptor - The shape and its sizes, the same descriptor a physics body takes
   * @param material - Color, texture, outline and opacity; a shape without `color` or `texture` gets
   * a random color in the pixi adapter
   */
  abstract createPrimitive(
    descriptor: Shape2DDescriptor,
    material?: DisplayObject2dOpts<VTypeDoc['texture']>,
  ): VTypeDoc['displayObject'];

  /**
   * Creates a parallax layer (see `ParallaxLayer2dOpts`). Wrap it in a `ParallaxLayer2dEntity` (or
   * use `Gg2dWorld.addParallaxLayer`) to add it to a world.
   */
  abstract createParallaxLayer(options: ParallaxLayer2dOpts<VTypeDoc['texture']>): VTypeDoc['parallaxLayer'];

  /**
   * Creates the visual half of a particle system (see `IParticleSystem2dComponent`), merging in the
   * adapter's own `particleSystemExtraOpts`. Wrap it in a `ParticleSystem2dEntity` (or use
   * `Gg2dWorld.addParticleSystem`) to simulate and show it.
   */
  abstract createParticleSystem(
    options: ParticleSystem2dRenderOptions<VTypeDoc['texture']> & Partial<VTypeDoc['particleSystemExtraOpts']>,
  ): VTypeDoc['particleSystem'];

  /** Loads an image as a texture, for `DisplayObject2dOpts.texture`, a parallax layer or a background. */
  abstract loadTexture(url: string, options?: TextureOptions): Promise<VTypeDoc['texture']>;

  /**
   * Decodes a texture from an already-fetched image file - what `loadTexture` does after its own
   * fetch. `world.loader.loadTexture` fetches the file itself (reporting progress, cancellable) and
   * hands it over here. A factory without this method has its `loadTexture` called instead, and the
   * fetch then goes unreported.
   */
  textureFromData?(data: Blob, options?: TextureOptions): Promise<VTypeDoc['texture']>;

  /** Frees a texture made by `loadTexture`/`textureFromData`, once nothing shows it anymore. */
  disposeTexture?(texture: VTypeDoc['texture']): void;

  /**
   * Finishes whatever of a loaded texture would otherwise happen at its first render (GPU upload),
   * so `world.loader` can count it as part of the load. Resolves at once when there is nothing to
   * do it with yet (no renderer in the scene).
   */
  prepare?(texture: VTypeDoc['texture']): Promise<void>;

  /**
   * Creates a texture from a canvas the app has drawn on, e.g. a procedurally generated backdrop.
   * The canvas is read once, now: drawing on it afterwards doesn't update the texture.
   */
  abstract createTextureFromCanvas(canvas: HTMLCanvasElement, options?: TextureOptions): VTypeDoc['texture'];

  /** Creates a text object, see `IText2dComponent` and `Text2dStyle`. */
  abstract createText(text: string, style?: Text2dStyle): VTypeDoc['text'];

  /**
   * Creates a camera, to pass to `Gg2dWorld.addRenderer`. Its `position` is the world point shown
   * at the center of the renderer's view, and `zoom` scales the view around it; its `origin` set to
   * `'top-left'` makes `position` the view's top-left corner instead (see `ICamera2dComponent`).
   */
  abstract createCamera(): VTypeDoc['camera'];

  /** A random opaque color, as a `0xRRGGBB` number. */
  randomColor(): number {
    return (
      (Math.floor(Math.random() * 256) << 16) | (Math.floor(Math.random() * 256) << 8) | Math.floor(Math.random() * 256)
    );
  }

  // shortcuts
  /**
   * Creates a box display object, `createPrimitive({ shape: 'BOX', dimensions }, material)`.
   * @param dimensions - Full width (`x`) and height (`y`) in meters
   */
  createBox(dimensions: Point2, material: DisplayObject2dOpts<VTypeDoc['texture']> = {}): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'BOX', dimensions }, material);
  }

  /** Creates a circle display object, `createPrimitive({ shape: 'CIRCLE', radius }, material)`. */
  createCircle(radius: number, material: DisplayObject2dOpts<VTypeDoc['texture']> = {}): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'CIRCLE', radius }, material);
  }

  /**
   * Creates a capsule display object standing along the local `y` axis,
   * `createPrimitive({ shape: 'CAPSULE', radius, centersDistance }, material)`.
   * @param radius - Radius of the two round ends, in meters
   * @param centersDistance - Distance between the centers of the two round ends, in meters: the
   * capsule is `centersDistance + 2 * radius` tall
   */
  createCapsule(
    radius: number,
    centersDistance: number,
    material: DisplayObject2dOpts<VTypeDoc['texture']> = {},
  ): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'CAPSULE', radius, centersDistance }, material);
  }

  /**
   * Creates a display object of the convex hull of `vertices` (local coordinates, in meters),
   * `createPrimitive({ shape: 'CONVEX_HULL', vertices }, material)`.
   */
  createConvexHull(
    vertices: Point2[],
    material: DisplayObject2dOpts<VTypeDoc['texture']> = {},
  ): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'CONVEX_HULL', vertices }, material);
  }

  /**
   * Creates a display object of the polygon outlined by `vertices` in order (local coordinates, in
   * meters; it may be concave), `createPrimitive({ shape: 'POLYGON', vertices }, material)`.
   */
  createPolygon(
    vertices: Point2[],
    material: DisplayObject2dOpts<VTypeDoc['texture']> = {},
  ): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'POLYGON', vertices }, material);
  }
}

/**
 * Creates the bodies of a 2D physics world - an adapter's implementation is
 * `world.physicsWorld.factory`. Sizes and positions are in meters, rotations in radians. The
 * components it returns are not in any world yet: wrap them in an entity and add that.
 * @typeParam PTypeDoc - The physics type document repository
 */
export interface IPhysicsBody2dComponentFactory<PTypeDoc extends PhysicsTypeDocRepo2D = PhysicsTypeDocRepo2D> {
  /**
   * Creates a rigid body. Wrap it in an `Entity2d` (or use `Gg2dWorld.addPrimitiveRigidBody`).
   * @param descriptor - The shape and the body options; options left out get the adapter's defaults
   * (see `BodyOptions`)
   * @param transform - Initial position (meters) and rotation (radians); the origin and `0` by default
   */
  createRigidBody(
    descriptor: BodyShape2DDescriptor,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): PTypeDoc['rigidBody'];

  /**
   * Creates a trigger volume of the given shape, which reports overlapping bodies without colliding
   * with them. Wrap it in a `Trigger2dEntity`.
   * @param transform - Initial position (meters) and rotation (radians); the origin and `0` by default
   */
  createTrigger(
    descriptor: Shape2DDescriptor,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): PTypeDoc['trigger'];

  /**
   * Creates a capsule-shaped kinematic character mover. Wrap it in a `CharacterController2dEntity`,
   * which adds walking, running, crouching, jumping and gravity on top.
   * @param options - Capsule size and mover settings; anything left out gets the defaults listed on
   * `CharacterController2dOptions`
   * @param transform - Initial position of the capsule's center (meters) and rotation (radians);
   * the origin and `0` by default
   */
  createCharacterController(
    options: CharacterController2dOptions,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): PTypeDoc['characterController'];
}

/**
 * Creates audio sources and loads clips for a 2D audio scene - `world.audioScene.factory`. The same
 * contract as `IAudioSourceComponentFactory`, narrowed to 2D.
 * @typeParam ATypeDoc - The audio type document repository
 */
export interface IAudioSource2dComponentFactory<
  ATypeDoc extends AudioTypeDocRepo2D = AudioTypeDocRepo2D,
> extends IAudioSourceComponentFactory<Point2, number, ATypeDoc> {}
