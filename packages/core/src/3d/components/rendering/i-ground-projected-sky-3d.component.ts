import { IDisplayObject3dComponent } from './i-display-object-3d.component';
import { VisualTypeDocRepo3D } from '../../gg-3d-world';

/**
 * Settings of a ground-projected sky, for `IDisplayObject3dComponentFactory.createGroundProjectedSky`.
 * @template Tex - The adapter's texture type
 */
export type GroundProjectedSky3dOptions<Tex = unknown> = {
  /**
   * The panorama: an equirectangular (2:1) texture, e.g. from
   * `IDisplayObject3dComponentLoader.loadTexture(url, { mapping: 'equirectangular' })`. Can be
   * swapped later.
   */
  texture: Tex;
  /**
   * How high the panorama's camera was above its ground, in meters (a photo taken from a tripod:
   * about `1.7`). A larger value magnifies the ground. Must be positive, and less than `radius /
   * 1.5`.
   */
  height: number;
  /**
   * Radius of the sphere the panorama is drawn on, in meters. The cameras that see it have to stay
   * within it: from outside, the sphere is seen inside out. Must be more than `1.5 * height`: the
   * ground is made of the part of the sphere lower than that below its center, and the larger the
   * radius, the wider the ground. Default `100`.
   */
  radius?: number;
  /** How finely the sphere is divided; higher is smoother at the edge of the ground. Default `128`. */
  resolution?: number;
};

/**
 * A ground-projected sky: an equirectangular panorama drawn on a sphere whose lower half is
 * flattened into a ground at the height the panorama's camera was. Objects placed on it stand on
 * the photo's ground instead of floating in front of it, which a `background` (drawn infinitely
 * far away) can't do. Created by `IDisplayObject3dComponentFactory.createGroundProjectedSky`; wrap
 * it in a `GroundProjectedSky3dEntity` (or use `Gg3dWorld.addGroundProjectedSky`) to show it.
 *
 * Its position is the point on the ground right below the panorama's camera, and its rotation
 * turns the panorama: at no rotation the panorama faces the way the same texture faces as the
 * scene's `Environment3dOpts.background` (its center towards `+X`), so the two line up. Normally
 * only a yaw (about `Z`) is wanted.
 *
 * It is drawn before anything else in its scene, over the scene's background, writes no depth and
 * is unlit, so it hides nothing: every other object is drawn over it, wherever it is. Fog doesn't
 * apply to it and it never casts or receives shadows. It doesn't light the scene - set the same
 * panorama (or any texture) as the scene's `environmentMap` for that.
 *
 * In a world with backdrops (`Backdrop3dEntity`), add it to the farthest backdrop instead of the
 * world: the backdrops are drawn before the world, so in the world's scene it would cover them.
 * There it is placed and sized in backdrop units (`height` and `radius` times the backdrop's
 * `scale`, at the backdrop point its ground maps to), and looks the same from the world's cameras.
 * @template VTypeDoc - The visual type document repository
 */
export interface IGroundProjectedSky3dComponent<
  VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D,
> extends IDisplayObject3dComponent<VTypeDoc> {
  /** The panorama. */
  texture: VTypeDoc['texture'];

  /**
   * How high the panorama's camera was above its ground, in meters - see
   * `GroundProjectedSky3dOptions.height`. Setting it to `radius / 1.5` or more throws: raise
   * {@link radius} first.
   */
  height: number;

  /**
   * Radius of the sphere, in meters - see `GroundProjectedSky3dOptions.radius`. Setting it to
   * `1.5 * height` or less throws: lower {@link height} first.
   */
  radius: number;

  /**
   * The current settings as complete options - passing them back to `createGroundProjectedSky`
   * reproduces an equivalent sky. Reflects later changes to {@link texture}/{@link height}/
   * {@link radius}.
   */
  readonly skyOptions: Required<GroundProjectedSky3dOptions<VTypeDoc['texture']>>;

  /** Narrows `IDisplayObject3dComponent.clone()`'s return type: a cloned sky is still a sky. */
  clone(): IGroundProjectedSky3dComponent<VTypeDoc>;
}

/** `GroundProjectedSky3dOptions.radius` when it is left out. */
export const DEFAULT_GROUND_PROJECTED_SKY_RADIUS = 100;

/** `GroundProjectedSky3dOptions.resolution` when it is left out. */
export const DEFAULT_GROUND_PROJECTED_SKY_RESOLUTION = 128;

/**
 * How many times `height` a ground-projected sky's `radius` has to exceed: the ground bends into the
 * sphere from `1.5 * height` below the sphere's center, so a smaller sphere has no ground at all.
 */
export const GROUND_PROJECTED_SKY_MIN_RADIUS_PER_HEIGHT = 1.5;

/**
 * Fills in the defaults of `options` and checks them, so every adapter agrees on both: throws when
 * `height`, `radius` or `resolution` is not a positive finite number, or when `radius` is not more
 * than `1.5 * height`.
 */
export function resolveGroundProjectedSky3dOptions<Tex>(
  options: GroundProjectedSky3dOptions<Tex>,
): Required<GroundProjectedSky3dOptions<Tex>> {
  const resolved = {
    texture: options.texture,
    height: options.height,
    radius: options.radius ?? DEFAULT_GROUND_PROJECTED_SKY_RADIUS,
    resolution: options.resolution ?? DEFAULT_GROUND_PROJECTED_SKY_RESOLUTION,
  };
  for (const key of ['height', 'radius', 'resolution'] as const) {
    assertGroundProjectedSkySize(key, resolved[key]);
  }
  assertGroundProjectedSkyShape(resolved.height, resolved.radius);
  return resolved;
}

/** Throws unless `value` is a positive finite number - for an adapter's `height`/`radius` setters. */
export function assertGroundProjectedSkySize(key: string, value: number): void {
  if (!(typeof value === 'number' && value > 0 && Number.isFinite(value))) {
    throw new Error(`Ground-projected sky: "${key}" must be a positive number, got ${value}`);
  }
}

/**
 * Throws unless `radius` is more than `1.5 * height` (see
 * {@link GROUND_PROJECTED_SKY_MIN_RADIUS_PER_HEIGHT}) - for an adapter's `height`/`radius` setters,
 * with the other value as it stands.
 */
export function assertGroundProjectedSkyShape(height: number, radius: number): void {
  if (!(radius > GROUND_PROJECTED_SKY_MIN_RADIUS_PER_HEIGHT * height)) {
    throw new Error(
      `Ground-projected sky: "radius" (${radius}) must be more than ${GROUND_PROJECTED_SKY_MIN_RADIUS_PER_HEIGHT} * "height" (${height}), or the sphere has no ground`,
    );
  }
}
