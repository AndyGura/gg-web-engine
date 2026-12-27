import {
  Gg2dWorld,
  Gg2dWorldSceneTypeDocAPatch,
  Gg2dWorldTypeDocAPatch,
  Gg3dWorld,
  Gg3dWorldSceneTypeDocAPatch,
  Gg3dWorldTypeDocAPatch,
} from '@gg-web-engine/core';
import { WebAudioSource3dComponentFactory, WebAudioSource2dComponentFactory } from './web-audio-factory';
import { WebAudioSource3dComponent } from './components/web-audio-source-3d.component';
import { WebAudioSource2dComponent } from './components/web-audio-source-2d.component';
import { WebAudioScene3dComponent } from './components/web-audio-scene-3d.component';
import { WebAudioScene2dComponent } from './components/web-audio-scene-2d.component';

/**
 * The Web Audio types filling core's `AudioTypeDocRepo` slots in a 3D world: what its audio scene's
 * factory creates and loads.
 */
export type WebAudioTypeDocRepo3D = {
  /** The source factory: `WebAudioSource3dComponentFactory`. */
  factory: WebAudioSource3dComponentFactory;
  /** A positional source: `WebAudioSource3dComponent` (a `PannerNode` chain). */
  source: WebAudioSource3dComponent;
  /** A decoded clip: a Web Audio `AudioBuffer`. */
  clip: AudioBuffer;
};

/**
 * The Web Audio types filling core's `AudioTypeDocRepo` slots in a 2D world: what its audio scene's
 * factory creates and loads.
 */
export type WebAudioTypeDocRepo2D = {
  /** The source factory: `WebAudioSource2dComponentFactory`. */
  factory: WebAudioSource2dComponentFactory;
  /** A positional source: `WebAudioSource2dComponent` (a `StereoPannerNode` chain). */
  source: WebAudioSource2dComponent;
  /** A decoded clip: a Web Audio `AudioBuffer`. */
  clip: AudioBuffer;
};

// Mirrors ThreeTypeDoc/ThreeSceneTypeDoc/ThreeGgWorld in packages/three (and their
// Ammo/Rapier/Matter counterparts) so `TypedGg3dWorld<VW, PW, WebAudioGgWorld3D>`/
// `TypedGg2dWorld<VW, PW, WebAudioGgWorld2D>` can compose a fully-typed world the same way an app
// already composes its visual/physics halves.
/** The 3D world type doc with its audio slot (`aTypeDoc`) set to `WebAudioTypeDocRepo3D`. */
export type WebAudioTypeDoc3D = Gg3dWorldTypeDocAPatch<WebAudioTypeDocRepo3D>;
/** The 3D world scene type doc with `audioScene` set to `WebAudioScene3dComponent`. */
export type WebAudioSceneTypeDoc3D = Gg3dWorldSceneTypeDocAPatch<WebAudioTypeDocRepo3D, WebAudioScene3dComponent>;
/**
 * A `Gg3dWorld` with Web Audio sound. Pass it as the third argument of `TypedGg3dWorld`, e.g.
 * `TypedGg3dWorld<ThreeGgWorld, AmmoGgWorld, WebAudioGgWorld3D>`.
 */
export type WebAudioGgWorld3D = Gg3dWorld<WebAudioTypeDoc3D, WebAudioSceneTypeDoc3D>;

/** The 2D world type doc with its audio slot (`aTypeDoc`) set to `WebAudioTypeDocRepo2D`. */
export type WebAudioTypeDoc2D = Gg2dWorldTypeDocAPatch<WebAudioTypeDocRepo2D>;
/** The 2D world scene type doc with `audioScene` set to `WebAudioScene2dComponent`. */
export type WebAudioSceneTypeDoc2D = Gg2dWorldSceneTypeDocAPatch<WebAudioTypeDocRepo2D, WebAudioScene2dComponent>;
/**
 * A `Gg2dWorld` with Web Audio sound. Pass it as the third argument of `TypedGg2dWorld`, e.g.
 * `TypedGg2dWorld<PixiGgWorld, MatterGgWorld, WebAudioGgWorld2D>`.
 */
export type WebAudioGgWorld2D = Gg2dWorld<WebAudioTypeDoc2D, WebAudioSceneTypeDoc2D>;
