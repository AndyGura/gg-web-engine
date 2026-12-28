import { ParticleBlendMode, Point2, Point3 } from '../../../base';
import { IDisplayObject3dComponent } from './i-display-object-3d.component';
import { VisualTypeDocRepo3D } from '../../gg-3d-world';

/**
 * How a sprite, or every sprite of a sprite batch, is drawn: fixed when it is created.
 * @template Tex - The adapter's texture type
 */
export type SpriteMaterial3dOptions<Tex = unknown> = {
  /** The image. None: a plain white quad, tinted. Can be swapped later. */
  texture?: Tex | null;
  /** How the sprite is combined with what is behind it - see `ParticleBlendMode`. Default `'normal'`. */
  blending?: ParticleBlendMode;
  /**
   * Where a texel's alpha comes from: `'alpha'` (default) is the texture's alpha channel;
   * `'brightness'` is its brightest color channel (as stored in the image) times its alpha - for a
   * glow drawn on an opaque black background, which then becomes transparent.
   */
  textureAlpha?: 'alpha' | 'brightness';
  /**
   * Fragments whose final alpha is at or below this are discarded (no depth write, no blend). With
   * `depthWrite`, a cut-out sprite (`0.5`) hides what is behind its opaque part only. Default `0`.
   */
  alphaTest?: number;
  /**
   * Whether the sprite is hidden behind nearer geometry. Off for a label shown over everything
   * (with a high `renderOrder`, so it is drawn after the rest). Default `true`.
   */
  depthTest?: boolean;
  /** Whether the sprite writes depth, hiding what is drawn after it. Default `false`. */
  depthWrite?: boolean;
  /** Whether scene fog applies to the sprite. Default `true`. */
  fog?: boolean;
  /** Draw order among transparent objects: higher is drawn later (on top). Default `0`. */
  renderOrder?: number;
  /**
   * `'camera'` (default): the sprite faces the camera, parallel to the screen. `'vertical'`: it
   * turns only around the world's vertical (`Z`) axis to face the camera and stays upright - trees,
   * signs, flames. Screen-sized sprites always face the camera.
   */
  billboard?: 'camera' | 'vertical';
  /**
   * What `size` is measured in. `'world'` (default): meters - the sprite gets smaller with
   * distance. `'screen'`: pixels of the renderer's canvas (its CSS size, the unit of
   * `RendererOptions.size`) - the same size on screen at any distance, e.g. a name label.
   */
  sizeMode?: 'world' | 'screen';
};

/**
 * Part of a texture, normalized: `x`, `y` the top-left corner (image coordinates, `y` down),
 * `width`, `height` its size - `{ x: 0, y: 0, width: 1, height: 1 }` is the whole image. A negative
 * `width` or `height` mirrors: the region runs left (or up) from `x`, `y`, so
 * `{ x: 1, y: 0, width: -1, height: 1 }` is the whole image flipped left to right, and `{ x: 0.5,
 * y: 0.25, width: 0.25, height: -0.25 }` the atlas frame from `0.5, 0` to `0.75, 0.25` upside down.
 * The quad stays where it is: `anchor` and `size` refer to the sprite as drawn.
 * @property x - Left edge, as a fraction of the image's width (`0` the left edge of the image); the
 * right edge for a negative `width`.
 * @property y - Top edge, as a fraction of the image's height (`0` the top of the image); the bottom
 * edge for a negative `height`.
 * @property width - Width of the region, as a fraction of the image's width; negative mirrors it left
 * to right.
 * @property height - Height of the region, as a fraction of the image's height; negative mirrors it
 * upside down.
 */
export type SpriteRegion = { x: number; y: number; width: number; height: number };

/**
 * Settings of a sprite, for `IDisplayObject3dComponentFactory.createSprite`: how it is drawn (fixed)
 * and its initial look (every one of these can be changed later on the component).
 * @template Tex - The adapter's texture type
 */
export type Sprite3dOptions<Tex = unknown> = SpriteMaterial3dOptions<Tex> & {
  /** Width and height, or one number for both, in meters or pixels (`sizeMode`). Default `1`. */
  size?: number | Point2;
  /**
   * The point of the sprite placed at its position, which its `angle` turns it around: fractions
   * of the sprite as its image shows it (`0, 0` the top-left corner, `0.5, 0.5` the center, `0.5,
   * 1` the middle of the bottom edge). Values outside `0`..`1` put the sprite beside its position:
   * `y` = `1 + 4 / height` stands a screen-sized sprite 4 pixels above it. Default the center.
   */
  anchor?: Point2;
  /** The part of the texture drawn (an atlas frame). Default the whole image. */
  region?: SpriteRegion;
  /** Tint, `0xRRGGBB` (sRGB), multiplied with the texture. Default white. */
  color?: number;
  /** `0`..`1`. Default `1`. */
  opacity?: number;
  /** Turn in its own plane in radians, counter-clockwise as seen by the viewer. Default `0`. */
  angle?: number;
  /**
   * Meters the sprite is drawn nearer the camera than it is, keeping its place and size on screen:
   * a glow in a lamp stays in front of the lamp's housing, whatever the view angle. It is never
   * pulled nearer than the camera's near plane, so a camera closer than that still sees it.
   * Default `0`.
   */
  depthBias?: number;
  /**
   * Screen-sized sprites only: the sprite's edges land on whole pixels, for a crisp pixel font or
   * pixel-art icon. Default `false`.
   */
  pixelSnap?: boolean;
};

/**
 * The camera a sprite is about to be drawn for, as handed to a draw hook (`ISprite3dComponent
 * .onBeforeDraw`, `ISpriteBatch3dComponent.onBeforeDraw`). Every renderer drawing the sprite's scene
 * calls the hook once per frame, with its own camera: a rear-view mirror gets a call of its own.
 * The object is reused between calls - read it during the call, don't keep it.
 */
export type SpriteView = {
  /** The camera's position. */
  readonly cameraPosition: Point3;
  /** The direction the camera looks in, unit length. */
  readonly cameraDirection: Point3;
  /** Whether the camera is a perspective one (else an orthographic one). */
  readonly perspective: boolean;
  /**
   * The size of the area being drawn, in the pixels screen-sized sprites are measured in: the
   * renderer's canvas in CSS pixels, whatever its resolution - or the part of it the renderer draws
   * into, when an app draws a view into part of the canvas.
   */
  readonly viewportSize: Point2;
  /**
   * Meters that one pixel covers at `depth` meters in front of the camera (along
   * `cameraDirection`) - the same at any depth for an orthographic camera.
   */
  metersPerPixel(depth: number): number;
};

/** A {@link SpriteView} with where the one sprite being drawn is, for `ISprite3dComponent.onBeforeDraw`. */
export type SpriteDrawView = SpriteView & {
  /** The sprite's position (its anchor point) in the world. */
  readonly position: Point3;
  /** The direction from the sprite to the camera, unit length (zero when they are at one point). */
  readonly toCamera: Point3;
  /** The distance from the sprite to the camera. */
  readonly distance: number;
  /** How far in front of the camera the sprite is, along `cameraDirection` (negative: behind). */
  readonly depth: number;
};

/**
 * What a draw hook changes for the one draw it was called for, replacing the sprite's own value
 * (`size` in the sprite's `sizeMode` unit). The sprite's own values are left as they are.
 */
export type SpriteDrawOverride = {
  /** Width and height for this draw, in meters or pixels (the sprite's `sizeMode`). */
  size?: Point2;
  /** Tint for this draw, `0xRRGGBB` (sRGB). */
  color?: number;
  /** Opacity for this draw, `0` to `1`. */
  opacity?: number;
  /** Turn in its own plane for this draw, in radians, counter-clockwise as seen by the viewer. */
  angle?: number;
  /** Meters drawn nearer the camera for this draw - see `Sprite3dOptions.depthBias`. */
  depthBias?: number;
};

/**
 * Called before a sprite is drawn for a camera (see {@link SpriteView}). Returns what to change for
 * that draw, `false` to leave the sprite out of it, or nothing to draw it as it is. For a glow that
 * fades and grows by the angle it is seen at, a label shown in the main view only, a size clamped
 * between a number of pixels and a number of meters.
 */
export type SpriteDrawHook = (view: SpriteDrawView) => SpriteDrawOverride | false | void;

/**
 * A sprite: a textured quad facing the camera (a billboard), created by
 * `IDisplayObject3dComponentFactory.createSprite` - a racer's marker, a name label, a light's glow.
 * It is a display object: it is added to a world in an entity (`Sprite3dEntity`, which can also
 * follow another entity, or `Gg3dWorld.addSprite`), shown and hidden with it and disposed with it.
 * Its position is where its `anchor` point is drawn; its rotation and scale (and those of what it is
 * attached to) never turn or scale it - only `angle` and `size` do. It casts and receives no
 * shadows and is never hit by raycasts.
 *
 * One sprite is one draw call: for many sprites of one texture (the street lights of a city), use a
 * sprite batch (`ISpriteBatch3dComponent`).
 */
export interface ISprite3dComponent<
  VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D,
> extends IDisplayObject3dComponent<VTypeDoc> {
  /** How the sprite is drawn, as created (`texture` reflects later changes). */
  readonly spriteOptions: Readonly<SpriteMaterial3dOptions<VTypeDoc['texture']>>;
  /**
   * The image drawn, or `null` for a plain white quad (tinted by `color`). Can be swapped at any
   * time; the sprite doesn't own it, so swapping or disposing the sprite never frees it.
   */
  texture: VTypeDoc['texture'] | null;
  /** Width and height in meters or pixels (`spriteOptions.sizeMode`). */
  size: Point2;
  /**
   * The point of the sprite drawn at its position, in fractions of the sprite as its image shows
   * it (`0.5, 0.5` the center) - see `Sprite3dOptions.anchor`.
   */
  anchor: Point2;
  /** The part of the texture drawn (an atlas frame); `{ x: 0, y: 0, width: 1, height: 1 }` is all of it. */
  region: SpriteRegion;
  /** Tint, `0xRRGGBB` (sRGB). */
  color: number;
  /** Opacity, `0` (invisible) to `1`. */
  opacity: number;
  /** Turn in its own plane in radians, counter-clockwise as seen by the viewer. */
  angle: number;
  /** Meters drawn nearer the camera (no nearer than its near plane), keeping its place and size on screen. */
  depthBias: number;
  /** Screen-sized sprites only: edges on whole pixels. */
  pixelSnap: boolean;
  /** Called before every draw, per camera - see {@link SpriteDrawHook}. `null` (default): none. */
  onBeforeDraw: SpriteDrawHook | null;
  /** A copy with the same options and current look (sharing the texture and hook), not in any world. */
  clone(): ISprite3dComponent<VTypeDoc>;
}
