import {
  ParticleRenderBuffers,
  resolveVisualScene,
  sortParticlesBackToFront,
  UniqueResources3d,
} from '@gg-web-engine/core';
import {
  Camera,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Material,
  Matrix3,
  Matrix4,
  Mesh,
  ShaderMaterial,
  Texture,
  Vector3,
  WebGLRenderer,
} from 'three';
import { ThreeDisplayObjectComponent } from './three-display-object.component';
import { ThreeGgWorld } from '../types';
import type { ThreeSceneComponent } from './three-scene.component';
import { createSpriteQuadGeometry, setSpriteDrawUniforms } from './three-sprite-shader';

/** Sprite buffers as the instanced quads read them: a sprite batch's also have a depth bias. */
export type ThreeSpriteInstanceBuffers = ParticleRenderBuffers & { readonly depthBias?: Float32Array };

/**
 * What particle systems and sprite batches share: one `Mesh` of an `InstancedBufferGeometry` - a
 * unit quad drawn once per sprite in a single draw call - whose per-instance attributes are filled
 * from core's buffers right before each camera renders the scene (sorted back to front for that
 * camera when sorting is on). Attributes:
 * - `particleCenter` (vec3), `particleSize` (vec2), `particleRotation` (float, radians),
 * - `particleColor` (vec4: sRGB tint and opacity), `particleUv` (vec4: atlas region `x, y, width,
 *   height`, top-left origin), `particleAnchor` (vec2: the point of the sprite at `particleCenter`,
 *   in fractions of the sprite, `y` down), `particleExtra` (vec4: free floats for custom materials),
 * - with a depth bias, `particleDepthBias` (float, meters).
 *
 * The mesh is never frustum-culled, casts no shadows and is ignored by three.js raycasting. The
 * buffers are written to the attributes in the scene's `onBeforeRender` (see
 * `ThreeSceneComponent.beforeRenderHooks`): an app must not replace `nativeScene.onBeforeRender`.
 */
export abstract class ThreeSpriteInstancesComponent extends ThreeDisplayObjectComponent {
  /** The most sprites drawn at once: every instance attribute's length, fixed at construction. */
  public readonly capacity: number;
  /**
   * The instanced quad geometry holding the per-instance attributes listed above. Its
   * `instanceCount` is the number of sprites drawn, set on each upload.
   */
  public readonly nativeGeometry: InstancedBufferGeometry;
  /** The material the quads are drawn with (by default the built-in sprite `ShaderMaterial`). */
  public readonly nativeMaterial: Material;
  /** The `Mesh` of `nativeGeometry` and `nativeMaterial`. */
  declare public nativeMesh: Mesh<InstancedBufferGeometry, Material>;

  private readonly attributes: {
    center: InstancedBufferAttribute;
    size: InstancedBufferAttribute;
    rotation: InstancedBufferAttribute;
    color: InstancedBufferAttribute;
    uv: InstancedBufferAttribute;
    anchor: InstancedBufferAttribute;
    extra: InstancedBufferAttribute;
    depthBias?: InstancedBufferAttribute;
  };
  /** The sprites drawn: set by the subclass. */
  protected buffers: ThreeSpriteInstanceBuffers | null = null;
  /** Whether `buffers` changed since the attributes were last filled. */
  protected dirty = false;
  private readonly sortIndices: Uint32Array;
  private readonly sortDepths: Float32Array;
  /** The scene whose `beforeRenderHooks` this object joined in `addToWorld`. */
  private hookedScene: ThreeSceneComponent | null = null;
  private readonly inverseMatrix = new Matrix4();
  private readonly inverseRotationScale = new Matrix3();
  private readonly scratch = new Vector3();
  /** The camera's position in this object's own space, for `prepareForCamera`. */
  protected readonly cameraPosition = new Vector3();
  /** The camera's direction in this object's own space, for `prepareForCamera`. */
  protected readonly cameraDirection = new Vector3();
  /**
   * World meters per unit of this object's own space along the camera's direction (the object's
   * scale, `1` unless it or a parent is scaled), for `prepareForCamera`.
   */
  protected viewUnitScale = 1;
  /** The camera position and direction (own space) the attributes were last sorted for; `null`: not sorted. */
  private sortedFor: { position: Vector3; direction: Vector3 } | null = null;

  protected constructor(
    capacity: number,
    material: Material,
    options: { name: string; renderOrder?: number; depthBias?: boolean },
  ) {
    if (!(capacity > 0) || !Number.isInteger(capacity)) {
      throw new Error(`Capacity must be a positive integer, got ${capacity}`);
    }
    const geometry = createSpriteQuadGeometry(true);
    const attribute = (name: string, itemSize: number) => {
      const attr = new InstancedBufferAttribute(new Float32Array(capacity * itemSize), itemSize);
      attr.setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, attr);
      return attr;
    };
    const attributes = {
      center: attribute('particleCenter', 3),
      size: attribute('particleSize', 2),
      rotation: attribute('particleRotation', 1),
      color: attribute('particleColor', 4),
      uv: attribute('particleUv', 4),
      anchor: attribute('particleAnchor', 2),
      extra: attribute('particleExtra', 4),
      ...(options.depthBias ? { depthBias: attribute('particleDepthBias', 1) } : {}),
    };
    geometry.instanceCount = 0;
    const mesh = new Mesh(geometry, material);
    mesh.name = options.name;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = options.renderOrder ?? 0;
    mesh.raycast = () => {};
    super(mesh);
    this.capacity = capacity;
    this.nativeGeometry = geometry;
    this.nativeMaterial = material;
    this.attributes = attributes;
    this.sortIndices = new Uint32Array(capacity);
    this.sortDepths = new Float32Array(capacity);
  }

  /** The texture (or atlas) the sprites sample; `null` draws them untextured. */
  public abstract get texture(): Texture | null;

  /** Whether the sprites are drawn back to front. */
  protected abstract get sortEnabled(): boolean;

  /**
   * Called by `prepareForCamera` once `cameraPosition`/`cameraDirection` hold the camera in this
   * object's own space, before sorting: returns whether it changed the buffers.
   */
  protected beforeUpload(_camera: Camera, _renderer: WebGLRenderer | null): boolean {
    return false;
  }

  /** Sprites cast no shadows: setting this is ignored. */
  public get castShadow(): boolean {
    return false;
  }

  public set castShadow(_: boolean) {}

  /** Sprites receive no shadows: setting this is ignored. */
  public get receiveShadow(): boolean {
    return false;
  }

  public set receiveShadow(_: boolean) {}

  /**
   * Fills the instance attributes from the current buffers for `camera`: sorted back to front from
   * its point of view when sorting is on. Nothing is sorted or uploaded again while neither the
   * buffers nor the camera (relative to this object) changed. Called by the scene before each
   * render; call it yourself only when rendering the native scene some other way.
   */
  public prepareForCamera(camera: Camera, renderer: WebGLRenderer | null = null): void {
    if (!this.buffers || !this.nativeMesh.visible) {
      return;
    }
    const material = this.nativeMaterial as ShaderMaterial;
    if (material.uniforms?.uFlipY) {
      material.uniforms.uFlipY.value = this.texture?.flipY === false ? 0 : 1;
    }
    setSpriteDrawUniforms(material.uniforms, camera, renderer);
    const seen = camera.layers.test(this.nativeMesh.layers);
    if (seen) {
      this.inverseMatrix.copy(this.nativeMesh.matrixWorld).invert();
      camera.getWorldPosition(this.cameraPosition).applyMatrix4(this.inverseMatrix);
      camera.getWorldDirection(this.cameraDirection);
      // a unit step along the view in world space is 1 / scale units in this object's own space
      const ownLength = this.scratch
        .copy(this.cameraDirection)
        .applyMatrix3(this.inverseRotationScale.setFromMatrix4(this.inverseMatrix))
        .length();
      this.viewUnitScale = ownLength > 0 ? 1 / ownLength : 1;
      this.cameraDirection.transformDirection(this.inverseMatrix);
      if (this.beforeUpload(camera, renderer)) {
        this.dirty = true;
      }
    }
    if (seen && this.sortEnabled && this.buffers.count > 1) {
      const sorted = this.sortedFor;
      if (
        this.dirty ||
        !sorted ||
        !sorted.position.equals(this.cameraPosition) ||
        !sorted.direction.equals(this.cameraDirection)
      ) {
        sortParticlesBackToFront(
          this.buffers,
          this.cameraPosition,
          this.cameraDirection,
          this.sortIndices,
          this.sortDepths,
        );
        this.upload(this.sortIndices);
        this.sortedFor = sorted ?? { position: new Vector3(), direction: new Vector3() };
        this.sortedFor.position.copy(this.cameraPosition);
        this.sortedFor.direction.copy(this.cameraDirection);
      }
    } else if (this.dirty) {
      this.upload(null);
      this.sortedFor = null;
    }
    this.dirty = false;
  }

  private upload(order: Uint32Array | null): void {
    const b = this.buffers!;
    const n = b.count;
    const a = this.attributes;
    const center = a.center.array as Float32Array;
    const size = a.size.array as Float32Array;
    const rotation = a.rotation.array as Float32Array;
    const color = a.color.array as Float32Array;
    const uv = a.uv.array as Float32Array;
    const anchor = a.anchor.array as Float32Array;
    const extra = a.extra.array as Float32Array;
    const depthBias = a.depthBias?.array as Float32Array | undefined;
    const bias = b.depthBias;
    if (!order) {
      center.set(b.position.subarray(0, n * 3));
      size.set(b.size.subarray(0, n * 2));
      rotation.set(b.rotation.subarray(0, n));
      color.set(b.color.subarray(0, n * 4));
      uv.set(b.uv.subarray(0, n * 4));
      anchor.set(b.anchor.subarray(0, n * 2));
      extra.set(b.extra.subarray(0, n * 4));
      if (depthBias && bias) {
        depthBias.set(bias.subarray(0, n));
      }
    } else {
      for (let i = 0; i < n; i++) {
        const j = order[i];
        center[i * 3] = b.position[j * 3];
        center[i * 3 + 1] = b.position[j * 3 + 1];
        center[i * 3 + 2] = b.position[j * 3 + 2];
        size[i * 2] = b.size[j * 2];
        size[i * 2 + 1] = b.size[j * 2 + 1];
        anchor[i * 2] = b.anchor[j * 2];
        anchor[i * 2 + 1] = b.anchor[j * 2 + 1];
        rotation[i] = b.rotation[j];
        for (let k = 0; k < 4; k++) {
          color[i * 4 + k] = b.color[j * 4 + k];
          uv[i * 4 + k] = b.uv[j * 4 + k];
          extra[i * 4 + k] = b.extra[j * 4 + k];
        }
        if (depthBias && bias) {
          depthBias[i] = bias[j];
        }
      }
    }
    for (const attr of Object.values(a)) {
      attr.clearUpdateRanges();
      if (n > 0) {
        attr.addUpdateRange(0, n * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
    this.nativeGeometry.instanceCount = n;
  }

  private readonly beforeRender = (camera: Camera, renderer: WebGLRenderer) => this.prepareForCamera(camera, renderer);

  addToWorld(world: ThreeGgWorld): void {
    super.addToWorld(world);
    // a backdrop's scene prepares for the backdrop camera
    this.hookedScene = resolveVisualScene(this.entity, world);
    this.hookedScene.beforeRenderHooks.add(this.beforeRender);
  }

  removeFromWorld(world: ThreeGgWorld, dispose?: boolean): void {
    this.hookedScene?.beforeRenderHooks.delete(this.beforeRender);
    this.hookedScene = null;
    super.removeFromWorld(world, dispose);
  }

  popChild(): null {
    return null;
  }

  /** Does nothing: the geometry and material are always this object's own (see `clone()`). */
  makeUnique(_resources?: UniqueResources3d): void {}

  /**
   * Leaves the scene's `beforeRenderHooks` and frees `nativeGeometry` and `nativeMaterial`, unless
   * `resourceOwnership` is `'none'`. The texture is never freed: it belongs to whoever loaded it.
   */
  dispose(): void {
    this.hookedScene?.beforeRenderHooks.delete(this.beforeRender);
    this.hookedScene = null;
    this.buffers = null;
    if (this.resourceOwnership === 'none') {
      return;
    }
    // geometry and material are this object's own; the texture belongs to whoever loaded it
    this.nativeGeometry.dispose();
    this.nativeMaterial.dispose();
  }
}
