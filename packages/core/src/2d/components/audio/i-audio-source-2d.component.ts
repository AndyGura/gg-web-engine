import { AudioDistanceModel, IAudioSourceComponent, Point2 } from '../../../base';
import { AudioTypeDocRepo2D } from '../../gg-2d-world';

/**
 * 2D audio source: distance-rolloff tuning over the flat `{x, y}` ground plane, no cone/elevation
 * - there's no `Z` in 2D, the same reason `Pnt2` has no `Z`/`nZ` axis constant. `packages/audio`'s
 * 2D implementation has no native distance-panning primitive to lean on (Web Audio's
 * `StereoPannerNode` is pan-only) - it computes gain/pan itself every `IAudioSceneComponent.update`
 * call from these fields, using the same distance-model formulas 3D gets natively from `PannerNode`.
 */
export interface IAudioSource2dComponent<
  ATypeDoc extends AudioTypeDocRepo2D = AudioTypeDocRepo2D,
> extends IAudioSourceComponent<Point2, number, ATypeDoc> {
  /**
   * Distance from the listener, in meters, up to which the source plays at full volume; the
   * `distanceModel` attenuation starts beyond it. `packages/audio` defaults to `1`.
   */
  refDistance: number;
  /**
   * Distance from the listener, in meters, where the `'linear'` model reaches its quietest level
   * (`1 - rolloffFactor`). `'inverse'` and `'exponential'` keep getting quieter past it, so it is
   * not a hard cut-off for them. `packages/audio` defaults to `10000`.
   */
  maxDistance: number;
  /**
   * How quickly the volume falls off with distance, a factor in the `distanceModel` formula; `0`
   * turns distance attenuation off. `packages/audio` defaults to `1`.
   */
  rolloffFactor: number;
  /**
   * The attenuation curve, see `AudioDistanceModel`. `packages/audio` defaults to `'linear'` rather
   * than the Web Audio default `'inverse'`, for the reason `AudioDistanceModel` gives.
   */
  distanceModel: AudioDistanceModel;
}
