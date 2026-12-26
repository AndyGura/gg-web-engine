import { AudioSourceDescriptor, IAudioSceneComponent } from '@gg-web-engine/core';
import { Subscription } from 'rxjs';

interface Voice<D, R> {
  source: ReturnType<IAudioSceneComponent<D, R>['factory']['createSource']>;
  busy: boolean;
  lastUsed: number;
  /** The current play() call's self-cleanup subscription on `source.ended$` - tracked so a steal
   * (see `play()` below) can unsubscribe it explicitly, since `source.stop()` never fires `ended$`
   * itself (an explicit stop isn't a natural end - see `WebAudioSourceComponentBase.stop()`). */
  endedSubscription: Subscription | null;
}

/**
 * A fixed-size pool of reusable `IAudioSourceComponent` "voices" for high-frequency
 * transient sounds (a debris field, a crowd of impacts). What's actually bounded/reused here is
 * each voice's own gain/panner node chain, not the underlying `AudioBufferSourceNode` (which the
 * Web Audio spec only allows starting once per instance regardless - `IAudioSourceComponent.
 * play()` always creates a fresh one internally): without a pool, a debris field playing dozens of
 * impacts per second would keep allocating a fresh `PannerNode`+`GainNode` chain per hit; with
 * one, at most `size` such chains ever exist for this pool's clip. It bounds allocations for one
 * effect, not how many sources the whole scene renders at once - that's the scene's `maxVoices`.
 *
 * Every voice in one pool shares the same `descriptor` (clip, volume, spatial, bus, ...) -
 * position (and, if given, rotation) are the only things that vary per `play()` call. Use a
 * separate pool per distinct sound effect.
 */
export class AudioSourcePool<D, R> {
  private readonly voices: Voice<D, R>[] = [];

  /**
   * @param scene - the audio scene whose factory creates the voices
   * @param descriptor - settings every voice is created with; `loop` and `autoplay` are forced off
   * @param size - most voices the pool ever creates; once all are busy, the least recently started
   * one is stolen
   */
  constructor(
    private readonly scene: IAudioSceneComponent<D, R>,
    private readonly descriptor: AudioSourceDescriptor<unknown>,
    private readonly size: number = 16,
  ) {}

  /**
   * Play this pool's sound once at `position` (and `rotation`, if given): reuses a free voice,
   * grows the pool (up to `size`) if none is free, or steals the least-recently-used busy voice
   * once the pool is full.
   */
  public play(position: D, rotation?: R): void {
    let voice = this.voices.find(v => !v.busy);
    if (!voice) {
      if (this.voices.length < this.size) {
        voice = {
          source: this.scene.factory.createSource({ ...this.descriptor, loop: false, autoplay: false }),
          busy: false,
          lastUsed: 0,
          endedSubscription: null,
        };
        this.voices.push(voice);
      } else {
        voice = this.voices.reduce((oldest, candidate) => (candidate.lastUsed < oldest.lastUsed ? candidate : oldest));
        // stealing a still-busy voice: stop() won't fire ended$ (see the `endedSubscription` doc
        // above), so the subscription from whichever play() call last owned this voice would
        // otherwise never unsubscribe itself - explicitly tear it down here instead of leaking it.
        voice.endedSubscription?.unsubscribe();
        voice.source.stop();
      }
    }
    voice.busy = true;
    voice.lastUsed = Date.now();
    voice.source.position = position;
    if (rotation !== undefined) {
      voice.source.rotation = rotation;
    }
    const currentVoice = voice;
    currentVoice.endedSubscription = currentVoice.source.ended$.subscribe(() => {
      currentVoice.busy = false;
      currentVoice.endedSubscription?.unsubscribe();
      currentVoice.endedSubscription = null;
    });
    currentVoice.source.play();
  }

  /**
   * Disposes every voice the pool created (cutting off what they are playing) and empties it; a
   * later `play()` creates new voices.
   */
  public dispose(): void {
    for (const voice of this.voices) {
      voice.source.dispose();
    }
    this.voices.splice(0, this.voices.length);
  }
}
