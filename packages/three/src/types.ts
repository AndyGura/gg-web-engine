import { ThreeFactory } from './three-factory';
import { ThreeLoader } from './three-loader';
import { ThreeDisplayObjectComponent } from './components/three-display-object.component';
import { ThreeRendererComponent } from './components/three-renderer.component';
import { ThreeCameraComponent } from './components/three-camera.component';
import { Texture, WebGLRendererParameters } from 'three';
import { Gg3dWorld, Gg3dWorldSceneTypeDocVPatch, Gg3dWorldTypeDocVPatch } from '@gg-web-engine/core';
import { ThreeSceneComponent } from './components/three-scene.component';
import { ThreeLightComponent } from './components/three-light.component';
import {
  ThreeParticleSystemComponent,
  ThreeParticleSystemExtraOpts,
} from './components/three-particle-system.component';
import { ThreeSpriteComponent } from './components/three-sprite.component';
import { ThreeSpriteBatchComponent } from './components/three-sprite-batch.component';
import { ThreeGroundProjectedSkyComponent } from './components/three-ground-projected-sky.component';
import { ThreeReflectionProbeComponent } from './components/three-reflection-probe.component';

/**
 * The three.js types filling core's `VisualTypeDocRepo3D` slots: what a world typed with it returns
 * from its factory, loader, renderers, cameras, lights and the other visual components.
 */
export type ThreeVisualTypeDocRepo = {
  /** The display object factory: `ThreeFactory`. */
  factory: ThreeFactory;
  /** The texture and model loader: `ThreeLoader`. */
  loader: ThreeLoader;
  /** A display object: `ThreeDisplayObjectComponent`. */
  displayObject: ThreeDisplayObjectComponent;
  /** A renderer: `ThreeRendererComponent`. */
  renderer: ThreeRendererComponent;
  /** Extra renderer options: three.js `WebGLRendererParameters`, passed to the `WebGLRenderer`. */
  rendererExtraOpts: WebGLRendererParameters;
  /** A camera: `ThreeCameraComponent`. */
  camera: ThreeCameraComponent;
  /** A light: `ThreeLightComponent`. */
  light: ThreeLightComponent;
  /** A particle system: `ThreeParticleSystemComponent`. */
  particleSystem: ThreeParticleSystemComponent;
  /** Extra particle system options: `ThreeParticleSystemExtraOpts` (a custom material). */
  particleSystemExtraOpts: ThreeParticleSystemExtraOpts;
  /** A single sprite: `ThreeSpriteComponent`. */
  sprite: ThreeSpriteComponent;
  /** A sprite batch: `ThreeSpriteBatchComponent`. */
  spriteBatch: ThreeSpriteBatchComponent;
  /** A ground-projected sky: `ThreeGroundProjectedSkyComponent`. */
  groundProjectedSky: ThreeGroundProjectedSkyComponent;
  /** A reflection probe: `ThreeReflectionProbeComponent`. */
  reflectionProbe: ThreeReflectionProbeComponent;
  /** A texture: three.js `Texture`. */
  texture: Texture;
};

/** The world type doc with its visual slot (`vTypeDoc`) set to `ThreeVisualTypeDocRepo`. */
export type ThreeTypeDoc = Gg3dWorldTypeDocVPatch<ThreeVisualTypeDocRepo>;
/** The world scene type doc with `visualScene` set to `ThreeSceneComponent`. */
export type ThreeSceneTypeDoc = Gg3dWorldSceneTypeDocVPatch<ThreeVisualTypeDocRepo, ThreeSceneComponent>;

/**
 * A `Gg3dWorld` rendered with three.js. Combine it with a physics adapter's world type through
 * `TypedGg3dWorld`, e.g. `TypedGg3dWorld<ThreeGgWorld, AmmoGgWorld>`.
 */
export type ThreeGgWorld = Gg3dWorld<ThreeTypeDoc, ThreeSceneTypeDoc>;
