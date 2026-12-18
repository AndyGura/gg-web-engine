import { IParticleSystem3dComponent, ParticleRenderBuffers, ParticleSystem3dRenderOptions } from '@gg-web-engine/core';
import { Material, ShaderMaterial, Texture } from 'three';
import { ThreeVisualTypeDocRepo } from '../types';
import { createThreeSpriteMaterial, setSpriteMaterialTexture } from './three-sprite-shader';
import { ThreeSpriteInstancesComponent } from './three-sprite-instances';

/**
 * three.js-only particle system options, merged into `ParticleSystem3dRenderOptions` when creating a
 * system (`factory.createParticleSystem` / `world.addParticleSystem`).
 */
export type ThreeParticleSystemExtraOpts = {
  /**
   * Replaces or adjusts the material the particles are drawn with: receives the built-in
   * `ShaderMaterial`, already set up from the render options, and returns the material to use - the
   * same one changed (e.g. `blending = CustomBlending` with the app's own `blendSrc`/`blendDst`/
   * `blendEquation`, a different `fragmentShader` reusing `THREE_PARTICLE_VERTEX_SHADER`), or a new
   * one. A custom shader reads the attributes described on `ThreeParticleSystemComponent`. The
   * built-in material is disposed if another one is returned; the returned one is disposed with the
   * system.
   *
   * @example
   * ```ts
   * // a muzzle flash drawn on top of everything
   * world.addParticleSystem(
   *   { capacity: 16, blending: 'additive', material: m => { m.depthTest = false; return m; } },
   *   { lifetime: 0.05 },
   * );
   * ```
   */
  material?: (defaultMaterial: ShaderMaterial) => Material;
};

/**
 * The built-in particle material for `options`: a `ShaderMaterial` with `THREE_PARTICLE_VERTEX_SHADER`
 * and `THREE_PARTICLE_FRAGMENT_SHADER`, the blend mode as three.js blending with `premultipliedAlpha`
 * (the shader outputs premultiplied color), `transparent`, depth test/write and fog from the options.
 */
export function createThreeParticleMaterial(options: ParticleSystem3dRenderOptions<Texture>): ShaderMaterial {
  return createThreeSpriteMaterial({ ...options, sizeMode: 'world', name: 'GgParticleMaterial' });
}

/**
 * The three.js `IParticleSystem3dComponent`: one `Mesh` of an `InstancedBufferGeometry` - a unit
 * quad drawn once per particle in a single draw call (see `ThreeSpriteInstancesComponent` for the
 * per-instance attributes a custom material reads; `particleExtra` is `Particle.shaderData`),
 * filled from core's `ParticleRenderBuffers` right before each camera renders the scene (sorted
 * back to front for that camera unless `sort: false`).
 *
 * The mesh is never frustum-culled, casts no shadows and is ignored by three.js raycasting. Sorting
 * runs in the scene's `onBeforeRender` (see `ThreeSceneComponent.beforeRenderHooks`): an app must
 * not replace `nativeScene.onBeforeRender`.
 */
export class ThreeParticleSystemComponent
  extends ThreeSpriteInstancesComponent
  implements IParticleSystem3dComponent<ThreeVisualTypeDocRepo>
{
  private readonly _renderOptions: ParticleSystem3dRenderOptions<Texture> & ThreeParticleSystemExtraOpts;
  public get renderOptions(): Readonly<ParticleSystem3dRenderOptions<Texture>> {
    return this._renderOptions;
  }

  constructor(options: ParticleSystem3dRenderOptions<Texture> & ThreeParticleSystemExtraOpts) {
    const capacity = options.capacity;
    if (!(capacity > 0) || !Number.isInteger(capacity)) {
      throw new Error(`Particle system capacity must be a positive integer, got ${capacity}`);
    }
    const defaultMaterial = createThreeParticleMaterial(options);
    const material = options.material ? options.material(defaultMaterial) : defaultMaterial;
    if (material !== defaultMaterial) {
      defaultMaterial.dispose();
    }
    super(capacity, material, { name: 'GgParticleSystem', renderOrder: options.renderOrder });
    this._renderOptions = { ...options };
  }

  public get texture(): Texture | null {
    return this._renderOptions.texture ?? null;
  }

  public set texture(value: Texture | null) {
    this._renderOptions.texture = value;
    setSpriteMaterialTexture(this.nativeMaterial as ShaderMaterial, value);
  }

  protected get sortEnabled(): boolean {
    return this._renderOptions.sort !== false;
  }

  setParticles(buffers: ParticleRenderBuffers): void {
    if (buffers.capacity > this.capacity) {
      throw new Error(
        `Particle buffers for ${buffers.capacity} particles don't fit a system of capacity ${this.capacity}`,
      );
    }
    if (buffers.dimensions !== 3) {
      throw new Error('A 3D particle system needs 3D particle buffers');
    }
    this.buffers = buffers;
    this.dirty = true;
  }

  clone(): ThreeParticleSystemComponent {
    const copy = new ThreeParticleSystemComponent(this._renderOptions);
    copy.position = this.position;
    copy.rotation = this.rotation;
    copy.visible = this.visible;
    copy.nativeMesh.layers.mask = this.nativeMesh.layers.mask;
    return copy;
  }
}
