// Shared constants for the data scripts. astro.config.mjs reads SITE/BASE from here too, so the
// generated links and the built site always agree on where the site lives.
import { fileURLToPath } from 'node:url';

export const DOCS_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '');
export const GENERATED = `${DOCS_ROOT}/.generated`;

export const SITE = 'https://andygura.github.io';
export const BASE = '/gg-web-engine';
export const REPO_URL = 'https://github.com/AndyGura/gg-web-engine';
export const DEMOS_URL = 'https://gg-web-demos.guraklgames.com';
export const STACKBLITZ_URL = 'https://stackblitz.com/github/AndyGura/gg-web-engine/tree/main/examples';

/**
 * Every published package, in the order the site lists them. `role` and `dimension` drive the
 * backend matrices and the package cards; `library` is the third-party library an adapter wraps.
 */
export const PACKAGES = [
  { name: 'core', role: 'core', dimension: 'both', library: null, title: 'Core' },
  { name: 'three', role: 'renderer', dimension: '3d', library: 'three.js', libraryPackage: 'three', title: 'Three.js renderer' },
  { name: 'pixi', role: 'renderer', dimension: '2d', library: 'pixi.js', libraryPackage: 'pixi.js', title: 'Pixi.js renderer' },
  { name: 'rapier3d', role: 'physics', dimension: '3d', library: 'Rapier 3D', libraryPackage: '@dimforge/rapier3d-compat', title: 'Rapier 3D physics' },
  { name: 'ammo', role: 'physics', dimension: '3d', library: 'Ammo.js (Bullet)', title: 'Ammo.js physics' },
  { name: 'rapier2d', role: 'physics', dimension: '2d', library: 'Rapier 2D', libraryPackage: '@dimforge/rapier2d-compat', title: 'Rapier 2D physics' },
  { name: 'matter', role: 'physics', dimension: '2d', library: 'Matter.js', libraryPackage: 'matter-js', title: 'Matter.js physics' },
  { name: 'audio', role: 'addon', dimension: 'both', library: 'Web Audio API', title: 'Audio' },
  { name: 'multiplayer', role: 'addon', dimension: 'both', library: 'WebRTC', title: 'Multiplayer' },
  { name: 'mobile-controls', role: 'addon', dimension: 'both', library: null, title: 'Mobile controls' },
];

/** The git ref source links point at: the release tag at release time, `main` otherwise. */
export const SOURCE_REF = process.env.DOCS_SOURCE_REF || 'main';
