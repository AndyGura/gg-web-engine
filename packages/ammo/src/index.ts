/**
 * The bundled Ammo.js module (Bullet compiled to WebAssembly by Emscripten, the binary inlined in
 * the JavaScript glue: no `.wasm` file to serve), for calling Bullet's
 * API directly on the native objects the components expose (`nativeBody`, `dynamicAmmoWorld`,
 * ...). Its classes are usable once `AmmoWorldComponent.init()` (run by `world.init()`) has
 * resolved; every world in the page shares this one instance.
 */
export { default as Ammo } from './ammo.js/ammo';

export * from './components/ammo-rigid-body.component';
export * from './components/ammo-trigger.component';
export * from './components/ammo-raycast-vehicle.component';
export * from './components/ammo-character-controller.component';
export * from './components/ammo-world.component';
export * from './ammo-factory';
export * from './ammo-loader';
export * from './types';
