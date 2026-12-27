import {
  AudioSource3dDescriptor,
  AudioSourceDescriptor,
  IAudioSource2dComponentFactory,
  IAudioSource3dComponentFactory,
} from '@gg-web-engine/core';
import { WebAudioScene3dComponent } from './components/web-audio-scene-3d.component';
import { WebAudioScene2dComponent } from './components/web-audio-scene-2d.component';
import { WebAudioSource3dComponent } from './components/web-audio-source-3d.component';
import { WebAudioSource2dComponent } from './components/web-audio-source-2d.component';

/**
 * Creates the Web Audio sources of a {@link WebAudioScene3dComponent}: the scene's `factory`
 * (`world.audioScene.factory` in a 3D world). Clips load and decode through the scene, so every
 * source shares its `AudioContext`; each source is a {@link WebAudioSource3dComponent}.
 */
export class WebAudioSource3dComponentFactory implements IAudioSource3dComponentFactory {
  constructor(private readonly scene: WebAudioScene3dComponent) {}

  public loadClip(url: string): Promise<AudioBuffer> {
    return this.scene.loadClip(url);
  }

  public decodeClip(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.scene.decodeClip(data);
  }

  public createSource(descriptor: AudioSource3dDescriptor<AudioBuffer>): WebAudioSource3dComponent {
    return new WebAudioSource3dComponent(this.scene, descriptor);
  }
}

/**
 * Creates the Web Audio sources of a {@link WebAudioScene2dComponent}: the scene's `factory`
 * (`world.audioScene.factory` in a 2D world). Clips load and decode through the scene, so every
 * source shares its `AudioContext`; each source is a {@link WebAudioSource2dComponent}.
 */
export class WebAudioSource2dComponentFactory implements IAudioSource2dComponentFactory {
  constructor(private readonly scene: WebAudioScene2dComponent) {}

  public loadClip(url: string): Promise<AudioBuffer> {
    return this.scene.loadClip(url);
  }

  public decodeClip(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.scene.decodeClip(data);
  }

  public createSource(descriptor: AudioSourceDescriptor<AudioBuffer>): WebAudioSource2dComponent {
    return new WebAudioSource2dComponent(this.scene, descriptor);
  }
}
