import { Observable } from 'rxjs';
import { IWorldComponent } from '../i-world-component';
import { AudioTypeDocRepo, GgWorldTypeDocAPatch } from '../../gg-world';
import { IPositionable } from '../../interfaces/i-positionable';

/**
 * How a positional audio source's gain falls off with distance from the listener - the same
 * three curves the Web Audio `PannerNode` itself offers, so `packages/audio` (and any future
 * adapter built on the same primitive) can map this straight through. `'inverse'`'s slope is
 * steepest close to `refDistance`, which is the main amplifier of otherwise-inaudible per-tick
 * position jitter into an audible volume swing for a source sitting close to the listener (e.g. a
 * chase-cammed vehicle's own engine), which is why `IAudioSource3dComponent`/
 * `IAudioSource2dComponent` default to `'linear'` instead.
 */
export type AudioDistanceModel = 'linear' | 'inverse' | 'exponential';

/**
 * Settings for a new audio source, handed to `IAudioSceneComponent['factory'].createSource`.
 * `clip` is whatever decoded/loadable representation the adapter's own factory produces from
 * `loadClip` (e.g. a Web Audio `AudioBuffer`) - never a raw URL, so a level JSON's `"Sound"` class
 * and the `"PlaySound"` blueprint node both resolve a clip via `loadClip` first.
 */
export interface AudioSourceDescriptor<Clip = unknown> {
  /** The clip to play, as the adapter's factory `loadClip` returned it. */
  clip: Clip;
  /** Whether playback restarts at the end of the clip (or loop region). Defaults to `false`. */
  loop?: boolean;
  /**
   * Loop region, in seconds from the start of the clip - for a clip authored with a lead-in
   * before its seamless loop point (a common pattern for engine/ambience loops: play the intro
   * once, then loop only the sustain portion). Ignored when `loop` is `false`. `loopEnd` of `0`
   * (the default, matching `AudioBufferSourceNode.loopEnd`'s own default) means "the end of the
   * clip" rather than a literal zero-length loop.
   */
  loopStart?: number;
  /** End of the loop region, in seconds from the clip's start (`0`: the clip's end). See `loopStart`. */
  loopEnd?: number;
  /** Linear gain: `1` plays the clip at its own level, `0` is silent. Defaults to `1`. */
  volume?: number;
  /** Playback speed factor, which also shifts the pitch: `2` plays twice as fast. Defaults to `1`. */
  playbackRate?: number;
  /**
   * Positional (spatialized relative to the active listener) vs. flat/non-positional audio.
   * Defaults to `true`. Set `false` for ambient/music/UI sounds, or for a source whose distance
   * to the listener can't meaningfully change (e.g. the player's own chase-cammed vehicle, whose
   * engine sound sits at a roughly fixed distance/angle from the camera every frame) - turning
   * spatialization off avoids wasting a pan/distance calculation on a position delta that's
   * already near-zero, and sidesteps the jitter `AudioDistanceModel`'s doc describes for that same
   * scenario.
   */
  spatial?: boolean;
  /**
   * Output bus/category name (e.g. `"sfx"`, `"music"`, `"ambient"`) - see
   * `IAudioSceneComponent.setBusVolume`. Defaults to `"sfx"`. Bus names don't need to be declared
   * up front; an unset bus behaves as if its volume were `1`.
   */
  bus?: string;
  /** Whether to start playing immediately once created. Defaults to `true`. */
  autoplay?: boolean;
  /**
   * How important this sound is when more sources are playing than the audio scene's voice budget
   * allows (`IAudioSceneComponent.maxVoices`): higher is more important, and the lowest-ranked
   * sources are the ones made virtual (silent, but still advancing in time). Any number,
   * negatives included; `Infinity` always ranks first. Defaults to `0`, so an app that only marks
   * its important sounds (`> 0`) or its expendable ones (`< 0`) leaves everything else in the
   * middle. Has no effect while the budget is unlimited (the default).
   */
  priority?: number;
}

/**
 * One audio-emitting component: a single sound instance, positioned in the world like a display
 * object (`IPositionable`) and lifecycle-managed like any other world component
 * (`IWorldComponent`). Wrapped by the dimension-specific `AudioSource(2d|3d)Entity` in app-facing
 * code - see `gg-engine-audio-adapter` for the contract an adapter's own implementation must
 * satisfy.
 * @template D - The position type
 * @template R - The rotation type
 * @template ATypeDoc - The type document repository
 */
export interface IAudioSourceComponent<D, R, ATypeDoc extends AudioTypeDocRepo<D, R> = AudioTypeDocRepo<D, R>>
  extends IWorldComponent<D, R, GgWorldTypeDocAPatch<D, R, ATypeDoc>>, IPositionable<D, R> {
  /** See `AudioSourceDescriptor.loop` - same semantics, readable/writable at runtime. */
  loop: boolean;
  /** See `AudioSourceDescriptor.loopStart`/`loopEnd` - same semantics, readable/writable at runtime. */
  loopStart: number;
  /** See `AudioSourceDescriptor.loopEnd` - same semantics, readable/writable at runtime. */
  loopEnd: number;
  /**
   * Linear gain, `1` being the clip's own level (see `AudioSourceDescriptor.volume`). Writing it
   * ends a running `fadeTo` and ramps to the new value over a short smoothing time.
   */
  volume: number;
  /** See `AudioSourceDescriptor.playbackRate` - same semantics, readable/writable at runtime. */
  playbackRate: number;
  /** See `AudioSourceDescriptor.spatial` - same semantics, readable/writable at runtime. */
  spatial: boolean;
  /** See `AudioSourceDescriptor.bus` - same semantics; writing it reroutes the source at once. */
  bus: string;
  /** See `AudioSourceDescriptor.priority` - same semantics, readable/writable at runtime. */
  priority: number;

  /**
   * Logically playing: between `play()` and `pause()`/`stop()`/the natural end of a non-looping
   * clip. Stays `true` while the source is virtual (see `isVirtual`).
   */
  readonly isPlaying: boolean;

  /**
   * Playing, but not rendered: the source ranks outside the audio scene's voice budget
   * (`IAudioSceneComponent.maxVoices`), so it is silent and costs no audio processing, while its
   * playback position keeps advancing as if it were heard. It becomes audible again, from the
   * position it would have reached, as soon as it ranks inside the budget. Always `false` while
   * not playing, and while the budget is unlimited (the default).
   */
  readonly isVirtual: boolean;

  /**
   * Fires once when playback reaches the end of a non-looping clip (never fires for a looping
   * source, since it never ends on its own). A virtual one-shot fires it when it would have ended. What `AudioSource(2d|3d)Entity.playOneShot` and the
   * `"PlaySound"` blueprint node subscribe to in order to remove/dispose the transient source
   * once it's done.
   */
  readonly ended$: Observable<void>;

  /**
   * Fades `volume` from where it is heard now to `volume` over `durationMs` milliseconds - a
   * deliberate, audible fade (a menu theme fading out, music crossfading into the next track), not
   * the short smoothing every `volume` write already gets. `volume` reads back the target at once,
   * like every other setter here.
   *
   * Runs on the audio clock, not on wall time or the world clock: while the backend is suspended
   * (the world paused, or the browser not yet allowing audio to start) the fade waits with it. It
   * keeps running whether or not the source is playing, and while the source is virtual (silent
   * under the voice budget), which then hears it at the level the fade has reached.
   *
   * Resolves `true` once the fade has reached `volume`, `false` when something took over first:
   * another `fadeTo` (which starts from the level reached so far), a `volume` write, or `dispose()`.
   * So `if (await source.fadeTo(0, 500)) source.stop();` stops a sound only if nothing faded it back
   * in meanwhile. A `durationMs` of 0 (or less) sets the volume and resolves `true` at once. On a
   * disposed source it changes nothing and resolves `false` at once.
   * @throws RangeError when `volume` or `durationMs` is not a finite number, or `volume` is negative
   */
  fadeTo(volume: number, durationMs: number): Promise<boolean>;

  /**
   * Starts playing, from where `pause()` left off, or from the start (after `stop()`, or the
   * natural end of a clip). Does nothing while already playing, and on a disposed source - an
   * `autoplay` source disposed before it started never starts.
   */
  play(): void;

  /** Stops playing and keeps the playback position, so the next `play()` resumes from it. */
  pause(): void;

  /** Stops playing and rewinds to the start of the clip. */
  stop(): void;

  /**
   * Creates a new source with the same clip and settings. The copy is not in any world and does not
   * start playing on its own.
   */
  clone(): IAudioSourceComponent<D, R, ATypeDoc>;
}
