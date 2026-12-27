import { Point2, TextureOptions } from '../../base';
import { ProceduralSky3dOpts } from './procedural-sky';

/**
 * Fog fading distant objects into `color`. `LINEAR` fog starts at `near` and is opaque at `far`;
 * `EXPONENTIAL` fog thickens with distance at the given `density`.
 */
export type Fog3dOpts =
  | { type: 'LINEAR'; color: number; near: number; far: number }
  | { type: 'EXPONENTIAL'; color: number; density: number };

/**
 * Scene-wide environment settings - see `IVisualScene3dComponent.setEnvironment`.
 * @template Tex - The adapter's texture type (`VTypeDoc['texture']`)
 */
export type Environment3dOpts<Tex> = {
  /**
   * What is drawn behind everything: a `0xRRGGBB` color, a sky texture (a cube texture from
   * `IDisplayObject3dComponentLoader.loadCubeTexture`, or an equirectangular panorama from
   * `loadTexture(url, { mapping: 'equirectangular' })`), or a sky drawn by a shader
   * (`ProceduralSky3dOpts`). `null` shows the renderer's own clear color
   * (`RendererOptions.background`).
   */
  background: number | Tex | ProceduralSky3dOpts | null;
  /**
   * What lit materials reflect and are lit by (image-based lighting) - same kinds of texture as
   * `background`, or a `ProceduralSky3dOpts` (usually the same one as `background`). Affects
   * `'standart'`-shaded primitives and PBR materials of loaded models. `null` disables it.
   */
  environmentMap: Tex | ProceduralSky3dOpts | null;
  /** Fog settings, `null` for no fog. */
  fog: Fog3dOpts | null;
};

/**
 * The six images of a cube-map sky, each named after the world direction it is seen in (the
 * engine is Z-up, so `pz` is the sky overhead and `nz` the ground below). Every image is drawn as
 * seen from inside the cube. The four side images (`px`, `nx`, `py`, `ny`) have their top edge
 * towards `+Z`; the top edge of `pz` is towards `+Y` and the top edge of `nz` towards `-Y`.
 */
export type CubeTextureFaces = {
  /** URL of the image seen looking towards `+X`. */
  px: string;
  /** URL of the image seen looking towards `-X`. */
  nx: string;
  /** URL of the image seen looking towards `+Y`. */
  py: string;
  /** URL of the image seen looking towards `-Y`. */
  ny: string;
  /** URL of the image overhead, seen looking up (`+Z`): the sky. */
  pz: string;
  /** URL of the image below, seen looking down (`-Z`): the ground. */
  nz: string;
};

/**
 * Options for `IDisplayObject3dComponentLoader.loadTexture` and
 * `IDisplayObject3dComponentFactory.createTextureFromCanvas`.
 */
export type LoadTextureOptions = TextureOptions & {
  /**
   * How the texture is projected. `'uv'` (default) is an ordinary texture for a mesh's `diffuse`;
   * `'equirectangular'` is a 2:1 panorama usable as `Environment3dOpts.background`/`environmentMap`,
   * with its horizon along the world's horizontal (XY) plane.
   */
  mapping?: 'uv' | 'equirectangular';
  /**
   * How many times the texture tiles across a surface along each UV axis, e.g. `{ x: 5, y: 5 }` to
   * cover a big floor with a small tile. Setting it makes the texture wrap around (repeat) instead
   * of stretching its edge pixels. Default `{ x: 1, y: 1 }`.
   */
  repeat?: Point2;
};
