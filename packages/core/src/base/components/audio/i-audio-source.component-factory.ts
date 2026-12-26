import { AudioTypeDocRepo } from '../../gg-world';
import { AudioSourceDescriptor } from './i-audio-source.component';

/**
 * Builds `IAudioSourceComponent`s. Unlike the rendering/physics factories, this contract is
 * identical across dimensions (a clip in, a positioned source out - no shape descriptor to
 * specialize the way `Shape2DDescriptor`/`Shape3DDescriptor` differ), so it's defined once here
 * rather than duplicated in `2d/factories.ts`/`3d/factories.ts` - those instead declare an
 * `IAudioSource(2d|3d)ComponentFactory` that only narrows `D`/`R`, matching how
 * `IAudioScene(2d|3d)Component` narrows `IAudioSceneComponent`.
 * @template D - The position type
 * @template R - The rotation type
 * @template ATypeDoc - The type document repository
 */
export interface IAudioSourceComponentFactory<D, R, ATypeDoc extends AudioTypeDocRepo<D, R> = AudioTypeDocRepo<D, R>> {
  /**
   * Fetch + decode a clip from a URL into whatever native representation this adapter's
   * `createSource` expects (e.g. a decoded Web Audio `AudioBuffer`). Adapters are expected to
   * cache the resolved value per URL, so calling this repeatedly for the same clip doesn't
   * re-fetch/re-decode every time - but never a load that failed: the next call for that URL has
   * to fetch again, or one moment without a connection breaks the clip for good. A non-2xx answer
   * rejects rather than being decoded.
   */
  loadClip(url: string): Promise<ATypeDoc['clip']>;

  /**
   * Decodes a clip from the bytes of an already-fetched audio file. `world.loader.loadClip` fetches
   * the file itself (reporting progress, cancellable) and hands it over here; a factory without
   * this method has its `loadClip` called instead, and the fetch then goes unreported.
   */
  decodeClip?(data: ArrayBuffer): Promise<ATypeDoc['clip']>;

  /**
   * Creates a source playing `descriptor.clip` with the given settings. It starts playing on its own
   * unless `descriptor.autoplay` is `false`; to place it in a world, wrap it in an
   * `AudioSource(2d|3d)Entity`.
   */
  createSource(descriptor: AudioSourceDescriptor<ATypeDoc['clip']>): ATypeDoc['source'];
}
