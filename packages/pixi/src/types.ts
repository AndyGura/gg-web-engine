import { PixiFactory } from './pixi-factory';
import { PixiCameraComponent } from './components/pixi-camera.component';
import { PixiDisplayObjectComponent } from './components/pixi-display-object.component';
import { PixiRendererComponent } from './components/pixi-renderer.component';
import { ApplicationOptions, Texture } from 'pixi.js';
import { Gg2dWorld, Gg2dWorldSceneTypeDocVPatch, Gg2dWorldTypeDocVPatch } from '@gg-web-engine/core';
import { PixiSceneComponent } from './components/pixi-scene.component';
import { PixiParallaxLayerComponent } from './components/pixi-parallax-layer.component';
import { PixiTextComponent } from './components/pixi-text.component';
import { PixiParticleSystemComponent, PixiParticleSystemExtraOpts } from './components/pixi-particle-system.component';

/**
 * The pixi.js types filling core's `VisualTypeDocRepo2D` slots: what a world typed with it returns
 * from its factory, renderers, camera and the other visual components.
 */
export type PixiVisualTypeDocRepo2D = {
  /** The display object factory (it also loads textures): `PixiFactory`. */
  factory: PixiFactory;
  /** A display object: `PixiDisplayObjectComponent`. */
  displayObject: PixiDisplayObjectComponent;
  /** A camera: `PixiCameraComponent`. */
  camera: PixiCameraComponent;
  /** A parallax layer: `PixiParallaxLayerComponent`. */
  parallaxLayer: PixiParallaxLayerComponent;
  /** A text: `PixiTextComponent`. */
  text: PixiTextComponent;
  /** A particle system: `PixiParticleSystemComponent`. */
  particleSystem: PixiParticleSystemComponent;
  /** Extra particle system options: `PixiParticleSystemExtraOpts` (`roundPixels`). */
  particleSystemExtraOpts: PixiParticleSystemExtraOpts;
  /** A renderer: `PixiRendererComponent`. */
  renderer: PixiRendererComponent;
  /** Extra renderer options: pixi.js `ApplicationOptions`, passed to `Application.init`. */
  rendererExtraOpts: ApplicationOptions;
  /** A texture: pixi.js `Texture`. */
  texture: Texture;
};

/** The world type doc with its visual slot (`vTypeDoc`) set to `PixiVisualTypeDocRepo2D`. */
export type PixiTypeDoc = Gg2dWorldTypeDocVPatch<PixiVisualTypeDocRepo2D>;
/** The world scene type doc with `visualScene` set to `PixiSceneComponent`. */
export type PixiSceneTypeDoc = Gg2dWorldSceneTypeDocVPatch<PixiVisualTypeDocRepo2D, PixiSceneComponent>;

/**
 * A `Gg2dWorld` rendered with pixi.js. Combine it with a physics adapter's world type through
 * `TypedGg2dWorld`, e.g. `TypedGg2dWorld<PixiGgWorld, Rapier2dGgWorld>`.
 */
export type PixiGgWorld = Gg2dWorld<PixiTypeDoc, PixiSceneTypeDoc>;
