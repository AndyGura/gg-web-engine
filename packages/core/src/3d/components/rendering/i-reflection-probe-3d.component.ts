import { IDisplayObject3dComponent } from './i-display-object-3d.component';
import { VisualTypeDocRepo3D } from '../../gg-3d-world';

/**
 * Settings of a reflection probe, for `IDisplayObject3dComponentFactory.createReflectionProbe`.
 * Every field is optional; all but `resolution` can be changed later on the component.
 */
export type ReflectionProbe3dOptions = {
  /** Pixels per side of each of the six faces of the captured cube. Default `128`. */
  resolution?: number;
  /** Distance from the probe, in meters, from which things are captured. Default `0.5`. */
  near?: number;
  /**
   * Distance from the probe, in meters, up to which things are captured; the sky behind them always
   * is. A smaller distance draws fewer objects per capture. Default `100`.
   */
  far?: number;
  /**
   * How many of the cube's six faces are drawn again per frame, `1` to `6`. Less spreads one
   * capture over several frames - `2` redraws each face every third frame - and the targets'
   * reflections change once all six faces are new, so the costly preparation of the cube for the
   * materials (filtering it for rough surfaces) happens that much less often too. Default `6`:
   * every frame.
   */
  facesPerFrame?: number;
  /** Strength of the reflections on the targets' materials. Default `1`. */
  intensity?: number;
};

/**
 * A reflection probe: a point from which the surroundings are drawn into a cube texture, every
 * frame, for the materials of its targets to reflect - a car reflecting the city it drives through,
 * which an environment map that only holds the sky can't show. Created by
 * `IDisplayObject3dComponentFactory.createReflectionProbe`; it is added to a world in a
 * `ReflectionProbe3dEntity` (or with `Gg3dWorld.addReflectionProbe`), which can make it follow an
 * entity. Its position is where the cube is drawn from; its rotation is ignored (the cube is aligned
 * with the world's axes). It captures every render layer, like a camera that leaves none out.
 *
 * Targets (`addTarget`) are display objects, e.g. a car's chassis: the lit (PBR, `'standart'`)
 * materials in them reflect the captured cube instead of the scene's environment map, and the
 * targets are left out of the capture, so a probe placed inside its car doesn't capture the car
 * from within. Every renderer drawing the scene draws its own capture, before its frame. A probe
 * that is hidden (or outside any world) captures nothing, and its targets reflect what it captured
 * last.
 *
 * A capture costs six more small views of the scene, plus preparing the cube for the materials
 * (filtering it for rough surfaces), which costs more than the views: keep `resolution` and `far`
 * small, and lower `facesPerFrame` - it spreads the views over several frames and prepares the cube
 * only once per full turn - when the frame rate matters.
 */
export interface IReflectionProbe3dComponent<
  VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D,
> extends IDisplayObject3dComponent<VTypeDoc> {
  /** Pixels per side of each cube face, as created. */
  readonly resolution: number;
  /** Distance in meters from which things are captured. */
  near: number;
  /** Distance in meters up to which things are captured. */
  far: number;
  /** How many cube faces are drawn again per frame, `1` to `6`. */
  facesPerFrame: number;
  /** Strength of the reflections on the targets' materials. */
  intensity: number;
  /** The display objects reflecting this probe's capture, in the order they were added. */
  readonly targets: ReadonlyArray<VTypeDoc['displayObject']>;
  /**
   * Makes the lit materials of `target` reflect this probe's capture, and leaves `target` out of
   * the capture. Materials shared with other objects (a model loaded once and shown many times)
   * reflect it wherever they are used. Adding a target twice does nothing.
   */
  addTarget(target: VTypeDoc['displayObject']): void;
  /** Gives `target`'s materials back the reflections they had before `addTarget`. */
  removeTarget(target: VTypeDoc['displayObject']): void;
  /**
   * The current settings as complete options - passing them back to `createReflectionProbe`
   * reproduces an equivalent probe.
   */
  readonly probeOptions: Required<ReflectionProbe3dOptions>;
  /** A probe with the same settings and no targets, not in any world. */
  clone(): IReflectionProbe3dComponent<VTypeDoc>;
}

/** The value of every `ReflectionProbe3dOptions` field that is left out. */
export const REFLECTION_PROBE_DEFAULTS: Required<ReflectionProbe3dOptions> = {
  resolution: 128,
  near: 0.5,
  far: 100,
  facesPerFrame: 6,
  intensity: 1,
};

/**
 * Fills in the defaults of `options` and checks them, so every adapter agrees on both: throws when
 * `resolution` or `facesPerFrame` (`1` to `6`) is not a positive whole number, `near` is not
 * positive, `far` is not more than `near`, or `intensity` is negative.
 */
export function resolveReflectionProbe3dOptions(
  options: ReflectionProbe3dOptions = {},
): Required<ReflectionProbe3dOptions> {
  const resolved: Required<ReflectionProbe3dOptions> = { ...REFLECTION_PROBE_DEFAULTS };
  for (const [key, value] of Object.entries(options) as [keyof ReflectionProbe3dOptions, number | undefined][]) {
    if (value !== undefined) {
      resolved[key] = value;
    }
  }
  if (!(Number.isInteger(resolved.resolution) && resolved.resolution > 0)) {
    throw new Error(`Reflection probe: "resolution" must be a positive whole number, got ${resolved.resolution}`);
  }
  assertReflectionProbeFacesPerFrame(resolved.facesPerFrame);
  assertReflectionProbeRange(resolved.near, resolved.far);
  assertReflectionProbeIntensity(resolved.intensity);
  return resolved;
}

/** Throws unless `value` is a whole number from `1` to `6` - for an adapter's `facesPerFrame` setter. */
export function assertReflectionProbeFacesPerFrame(value: number): void {
  if (!(Number.isInteger(value) && value >= 1 && value <= 6)) {
    throw new Error(`Reflection probe: "facesPerFrame" must be a whole number from 1 to 6, got ${value}`);
  }
}

/**
 * Throws unless `near` is a positive number and `far` a larger finite one - for an adapter's
 * `near`/`far` setters, with the other value as it stands.
 */
export function assertReflectionProbeRange(near: number, far: number): void {
  if (!(near > 0 && far > near && Number.isFinite(far))) {
    throw new Error(`Reflection probe: "near" (${near}) must be positive and "far" (${far}) a larger finite number`);
  }
}

/** Throws unless `value` is a finite number of at least `0` - for an adapter's `intensity` setter. */
export function assertReflectionProbeIntensity(value: number): void {
  if (!(value >= 0 && Number.isFinite(value))) {
    throw new Error(`Reflection probe: "intensity" must be a number of at least 0, got ${value}`);
  }
}
