import { AudioOneShotDescriptor, IAudioScene2dComponent, playAudioOneShot, Point2 } from '@gg-web-engine/core';
import { WebAudioSceneComponentBase, WebAudioSceneOptions } from './web-audio-scene-base.component';
import { WebAudioSource2dComponent } from './web-audio-source-2d.component';
import { WebAudioSource2dComponentFactory } from '../web-audio-factory';

/**
 * 2D `IAudioSceneComponent`: since `StereoPannerNode` has no native distance model, `update()`
 * recomputes pan/gain against the current `activeListener` position each tick for every spatial
 * source added to a world, and every one playing without a world (an `AudioSourcePool` voice), on
 * top of the base class's shared context/bus/clip-cache machinery.
 */
export class WebAudioScene2dComponent
  extends WebAudioSceneComponentBase<Point2, number>
  implements IAudioScene2dComponent
{
  public readonly backendName: string = 'webaudio';

  public readonly factory: WebAudioSource2dComponentFactory;

  /**
   * @param options `context`: an existing `AudioContext` to build the scene on instead of creating
   * one - see `WebAudioSceneOptions`.
   */
  constructor(options: WebAudioSceneOptions = {}) {
    super(options);
    this.factory = new WebAudioSource2dComponentFactory(this);
  }

  /** See `IAudioSceneComponent.playOneShot` - a non-positional source from this scene's factory. */
  public playOneShot(descriptor: AudioOneShotDescriptor<AudioBuffer>): WebAudioSource2dComponent {
    return playAudioOneShot(this.factory, descriptor);
  }

  public update(_elapsed: number, _delta: number): void {
    this.endUpdateHold();
    const listener = this.activeListener;
    if (listener) {
      const living = this.livingSources;
      for (const source of living) {
        (source as WebAudioSource2dComponent).applySpatialUpdate(listener.position);
      }
      for (const source of this.playingSources) {
        if (!living.has(source)) {
          (source as WebAudioSource2dComponent).applySpatialUpdate(listener.position);
        }
      }
    }
    this.updateVoices();
    this.updateReverbs();
  }
}
