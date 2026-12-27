import { AudioDistanceModel, AudioSourceDescriptor, IAudioSource2dComponent, Pnt2, Point2 } from '@gg-web-engine/core';
import { rampParam, setParamNow } from '../utils/ramp';
import { computeDistanceGain } from '../utils/distance-gain';
import { WebAudioSourceComponentBase } from './web-audio-source-base.component';
import { WebAudioScene2dComponent } from './web-audio-scene-2d.component';

/**
 * 2D audio source: `StereoPannerNode` (pan only, no native distance falloff) plus a manually
 * driven `GainNode` for distance attenuation - see `IAudioSource2dComponent`'s own doc. Position
 * is stored directly rather than pushed into an `AudioParam` on every write (there's no native
 * distance-aware node to push it into); `WebAudioScene2dComponent.update` reads it back once per
 * tick, via `applySpatialUpdate`, to recompute pan/gain against the current listener position.
 */
export class WebAudioSource2dComponent
  extends WebAudioSourceComponentBase<Point2, number>
  implements IAudioSource2dComponent
{
  private readonly panner: StereoPannerNode;
  private readonly distanceGain: GainNode;
  private _position: Point2 = Pnt2.O;
  private _rotation = 0;
  /** Whether pan and distance gain were written while the scene was heard: until then (a new
   * source, one whose scene was silent meanwhile - `sourcesSilent`) the next update jumps them
   * into place instead of ramping from the nodes' defaults (centre, full volume) - see
   * `spatialWrite`. */
  private spatialPlaced = false;
  /** Whether `position` was ever set. Its first write clears `spatialPlaced`: what was written
   * until then (a `play()` before anything placed the source) was pan and gain as heard from the
   * origin, and the next update jumps from there instead of gliding. */
  private positioned = false;

  public refDistance = 1;
  public maxDistance = 10000;
  public rolloffFactor = 1;
  public distanceModel: AudioDistanceModel = 'linear';

  constructor(scene: WebAudioScene2dComponent, descriptor: AudioSourceDescriptor<AudioBuffer>) {
    super(scene, descriptor);
    this.panner = scene.context.createStereoPanner();
    this.distanceGain = scene.context.createGain();
    this.wireOutput();
  }

  protected wireOutput(): void {
    this.gainNode.disconnect();
    this.distanceGain.disconnect();
    this.panner.disconnect();
    if (this.spatial) {
      this.gainNode.connect(this.distanceGain);
      this.distanceGain.connect(this.panner);
      this.panner.connect(this.getBusNode());
    } else {
      this.gainNode.connect(this.getBusNode());
    }
  }

  protected disconnectSpatialNode(): void {
    this.distanceGain.disconnect();
    this.panner.disconnect();
  }

  public get position(): Point2 {
    return this._position;
  }

  public set position(value: Point2) {
    if (!this.positioned) {
      this.positioned = true;
      this.spatialPlaced = false;
    }
    this._position = value;
  }

  public get rotation(): number {
    return this._rotation;
  }

  public set rotation(value: number) {
    this._rotation = value;
  }

  /**
   * Recomputes pan/distance-gain against `listenerPosition` - called once per
   * `IAudioSceneComponent.update` tick by `WebAudioScene2dComponent`, for every 2D source added to a
   * world or playing. Not meant to be called by app code. Ramped, except the first write and every
   * write while nothing of the scene is heard (`spatialWrite`), and `write` when given.
   */
  public applySpatialUpdate(listenerPosition: Point2, write?: typeof rampParam): void {
    if (!this.spatial || !this.isOutputConnected) {
      // a virtual source's chain is cut off from the output: nothing to update until it is heard
      // again, when `resyncSpatialParams` catches up
      return;
    }
    const dx = this._position.x - listenerPosition.x;
    const gain = this.distanceGainAt(listenerPosition);
    // Pan is taken directly from the world-space horizontal offset, not rotated into the
    // listener's own facing direction - 2D worlds here are normally viewed straight-on (no
    // first-person notion of "which way the listener faces" the way a 3D camera has), so raw `dx`
    // reads correctly for the common top-down/side-scroller case.
    const panRange = Math.max(this.refDistance, 1);
    const pan = Math.max(-1, Math.min(1, dx / panRange));
    const ctx = this.scene.context;
    const writeParam = write ?? this.spatialWrite(this.spatialPlaced);
    writeParam(ctx, this.distanceGain.gain, gain);
    writeParam(ctx, this.panner.pan, pan);
    this.spatialPlaced = !this.scene.sourcesSilent;
  }

  protected resyncSpatialParams(): void {
    const listener = this.scene.activeListener;
    if (listener) {
      this.applySpatialUpdate(listener.position, setParamNow);
    }
  }

  protected distanceGainAt(listenerPosition: Point2): number {
    return computeDistanceGain(
      Pnt2.dist(this._position, listenerPosition),
      this.refDistance,
      this.maxDistance,
      this.rolloffFactor,
      this.distanceModel,
    );
  }

  public clone(): WebAudioSource2dComponent {
    return new WebAudioSource2dComponent(this.scene as WebAudioScene2dComponent, {
      clip: this.clip,
      loop: this.loop,
      loopStart: this.loopStart,
      loopEnd: this.loopEnd,
      volume: this.volume,
      playbackRate: this.playbackRate,
      spatial: this.spatial,
      bus: this.bus,
      priority: this.priority,
      autoplay: false,
    });
  }
}
