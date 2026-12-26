import { createParticleRenderBuffers, ParticleRenderBuffers, Point2, Point3, writeTintRgba } from '../../../base';
import { IDisplayObject3dComponent } from './i-display-object-3d.component';
import { VisualTypeDocRepo3D } from '../../gg-3d-world';
import { SpriteMaterial3dOptions, SpriteRegion, SpriteView } from './i-sprite-3d.component';

/**
 * Settings of a sprite batch, for `IDisplayObject3dComponentFactory.createSpriteBatch`: how every
 * sprite of it is drawn, plus how many it holds.
 * @template Tex - The adapter's texture type
 */
export type SpriteBatch3dOptions<Tex = unknown> = SpriteMaterial3dOptions<Tex> & {
  /** Most sprites drawn at once. The buffers are sized for it up front. */
  capacity: number;
  /**
   * Whether the sprites are drawn back to front from each camera's point of view, which `'normal'`
   * blending needs to look right. Order-independent modes (`'additive'`) can turn it off to save
   * the sort. Default `true`.
   */
  sort?: boolean;
};

/**
 * The sprites of a batch: the layout of `ParticleRenderBuffers` (`position` where each sprite's
 * anchor is drawn, `size` in meters or pixels by the batch's `sizeMode`, `rotation` its `angle`,
 * `color` sRGB tint and opacity, `uv` its texture region, `anchor`, `extra` four free floats for a
 * custom material) plus each sprite's `depthBias` in meters. Only the first `count` are drawn.
 */
export type SpriteBatchBuffers = ParticleRenderBuffers & {
  /** Meters each sprite is drawn nearer the camera (see `Sprite3dOptions.depthBias`), 1 float per sprite. */
  readonly depthBias: Float32Array;
};

/**
 * Allocates the buffers of a sprite batch holding up to `capacity` sprites: `count` is `0` and
 * every array is zero-filled. What a visual adapter creates `ISpriteBatch3dComponent.sprites` with.
 */
export function createSpriteBatchBuffers(capacity: number): SpriteBatchBuffers {
  return { ...createParticleRenderBuffers(capacity, 3), depthBias: new Float32Array(capacity) };
}

/** One sprite of a batch, for {@link writeBatchSprite} and `ISpriteBatch3dComponent.setSprites`. */
export type SpriteBatchItem = {
  /** Where its anchor is drawn, in the batch's own space. */
  position: Point3;
  /** Width and height, or one number for both, in meters or pixels (the batch's `sizeMode`). Default `1`. */
  size?: number | Point2;
  /** Tint, `0xRRGGBB` (sRGB). Default white. */
  color?: number;
  /** Default `1`. */
  opacity?: number;
  /** Turn in its own plane in radians, counter-clockwise as seen by the viewer. Default `0`. */
  angle?: number;
  /** Default the whole texture. */
  region?: SpriteRegion;
  /** See `Sprite3dOptions.anchor`. Default the center. */
  anchor?: Point2;
  /** See `Sprite3dOptions.depthBias`. Default `0`. */
  depthBias?: number;
};

/**
 * Writes `sprite` into entry `index` of `buffers`, filling in the defaults of what it leaves out.
 * Doesn't touch `buffers.count`. Code writing thousands of sprites every frame can write the arrays
 * directly instead.
 */
export function writeBatchSprite(buffers: SpriteBatchBuffers, index: number, sprite: SpriteBatchItem): void {
  const size = sprite.size ?? 1;
  const color = sprite.color ?? 0xffffff;
  const region = sprite.region;
  const anchor = sprite.anchor;
  buffers.position.set([sprite.position.x, sprite.position.y, sprite.position.z], index * 3);
  buffers.size.set(typeof size === 'number' ? [size, size] : [size.x, size.y], index * 2);
  buffers.rotation[index] = sprite.angle ?? 0;
  writeTintRgba(buffers.color, index * 4, color, sprite.opacity ?? 1);
  buffers.uv.set(region ? [region.x, region.y, region.width, region.height] : [0, 0, 1, 1], index * 4);
  buffers.anchor.set(anchor ? [anchor.x, anchor.y] : [0.5, 0.5], index * 2);
  buffers.depthBias[index] = sprite.depthBias ?? 0;
}

/**
 * Called before a batch is drawn for a camera, with the view in the batch's own space (the space of
 * `sprites.position`: the world's, unless the batch was moved, turned or scaled) and the batch's
 * sprites. Depths measured there are in the batch's own units; `view.metersPerPixel` takes such a
 * depth and answers in meters, the unit of sprite sizes and depth biases, which a batch's scale
 * doesn't change. The hook may rewrite any sprite, and `count`, for that draw: what it writes is
 * drawn for this camera and stays in the buffers. For glows faded by the angle they are seen at, or
 * sized in pixels between a least and a largest number of meters.
 */
export type SpriteBatchDrawHook = (view: SpriteView, sprites: SpriteBatchBuffers) => void;

/**
 * Many sprites of one texture drawn in a single draw call, created by
 * `IDisplayObject3dComponentFactory.createSpriteBatch`: street lights, the glows of a track's lamps,
 * markers. Each sprite is drawn like an `ISprite3dComponent` (camera-facing or vertical, in meters or
 * pixels, with its own size, tint, opacity, angle, texture region, anchor and depth bias); the
 * settings in `spriteOptions` are shared.
 *
 * The batch owns its buffers ({@link sprites}): write sprites into them (`writeBatchSprite`, or the
 * arrays directly), set `count` and call {@link changed}, or hand a list to {@link setSprites}. As a
 * display object it has a position and rotation: sprite positions are relative to them. Add it to a
 * world in a `SpriteBatch3dEntity` (or with `Gg3dWorld.addSpriteBatch`). It casts and receives no
 * shadows and is never hit by raycasts.
 */
export interface ISpriteBatch3dComponent<
  VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D,
> extends IDisplayObject3dComponent<VTypeDoc> {
  /** Most sprites drawn at once. */
  readonly capacity: number;
  /** How the sprites are drawn, as created (`texture` reflects later changes). */
  readonly spriteOptions: Readonly<SpriteBatch3dOptions<VTypeDoc['texture']>>;
  /**
   * The image every sprite of the batch draws a region of, or `null` for plain white quads (tinted
   * by each sprite's color). Can be swapped at any time; the batch doesn't own it, so swapping or
   * disposing the batch never frees it.
   */
  texture: VTypeDoc['texture'] | null;
  /** The sprites drawn: the first `sprites.count`. Call {@link changed} after writing them. */
  readonly sprites: SpriteBatchBuffers;
  /** Tells the batch its `sprites` were changed, so the next draw shows them. */
  changed(): void;
  /** Replaces every sprite with `items` (at most `capacity`, the rest are left out) and calls {@link changed}. */
  setSprites(items: readonly SpriteBatchItem[]): void;
  /** Called before every draw, per camera - see {@link SpriteBatchDrawHook}. `null` (default): none. */
  onBeforeDraw: SpriteBatchDrawHook | null;
  /** A copy with the same options and sprites (sharing the texture and hook), not in any world. */
  clone(): ISpriteBatch3dComponent<VTypeDoc>;
}
