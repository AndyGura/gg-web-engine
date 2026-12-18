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

export type ThreeVisualTypeDocRepo = {
  factory: ThreeFactory;
  loader: ThreeLoader;
  displayObject: ThreeDisplayObjectComponent;
  renderer: ThreeRendererComponent;
  rendererExtraOpts: WebGLRendererParameters;
  camera: ThreeCameraComponent;
  light: ThreeLightComponent;
  particleSystem: ThreeParticleSystemComponent;
  particleSystemExtraOpts: ThreeParticleSystemExtraOpts;
  sprite: ThreeSpriteComponent;
  spriteBatch: ThreeSpriteBatchComponent;
  groundProjectedSky: ThreeGroundProjectedSkyComponent;
  reflectionProbe: ThreeReflectionProbeComponent;
  texture: Texture;
};

export type ThreeTypeDoc = Gg3dWorldTypeDocVPatch<ThreeVisualTypeDocRepo>;
export type ThreeSceneTypeDoc = Gg3dWorldSceneTypeDocVPatch<ThreeVisualTypeDocRepo, ThreeSceneComponent>;

export type ThreeGgWorld = Gg3dWorld<ThreeTypeDoc, ThreeSceneTypeDoc>;
