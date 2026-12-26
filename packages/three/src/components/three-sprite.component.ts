import {
  ISprite3dComponent,
  Point2,
  Sprite3dOptions,
  SpriteDrawHook,
  SpriteMaterial3dOptions,
  SpriteRegion,
  UniqueResources3d,
  writeTintRgba,
} from '@gg-web-engine/core';
import { BufferGeometry, Camera, Mesh, ShaderMaterial, Texture, Vector3, WebGLRenderer } from 'three';
import { ThreeDisplayObjectComponent } from './three-display-object.component';
import { ThreeVisualTypeDocRepo } from '../types';
import {
  createSpriteQuadGeometry,
  createThreeSpriteMaterial,
  setSpriteDrawUniforms,
  setSpriteMaterialTexture,
} from './three-sprite-shader';
import { ThreeSpriteView } from './three-sprite-view';

const FULL_REGION: SpriteRegion = { x: 0, y: 0, width: 1, height: 1 };
/** Scratch space for the tint uniform. */
const TINT = new Float32Array(4);

/**
 * The three.js `ISprite3dComponent`: a `Mesh` of a unit quad with the material
 * `createThreeSpriteMaterial` builds for one sprite (`GG_SINGLE_SPRITE`: its size, anchor, region,
 * tint, angle and depth bias are uniforms, the quad expanded around the mesh's position in the
 * vertex shader). The uniforms are written in the mesh's `onBeforeRender`, for each camera drawing
 * it, after the draw hook: an app must not replace `nativeMesh.onBeforeRender`/`onAfterRender`. A
 * draw the hook leaves out draws nothing (an empty draw range, put back in `onAfterRender`). The
 * mesh is never frustum-culled (its quad is made in the shader), casts no shadows and is ignored by
 * three.js raycasting.
 */
export class ThreeSpriteComponent
  extends ThreeDisplayObjectComponent
  implements ISprite3dComponent<ThreeVisualTypeDocRepo>
{
  /** The sprite's `Mesh`: a unit quad, placed at the sprite's anchor point. */
  declare public nativeMesh: Mesh<BufferGeometry, ShaderMaterial>;
  /**
   * The sprite's `ShaderMaterial`, built by `createThreeSpriteMaterial` for a single sprite: size,
   * anchor, region, tint, angle and depth bias are its uniforms, written before each draw.
   */
  public readonly nativeMaterial: ShaderMaterial;
  public onBeforeDraw: SpriteDrawHook | null = null;

  private readonly _spriteOptions: SpriteMaterial3dOptions<Texture>;
  public get spriteOptions(): Readonly<SpriteMaterial3dOptions<Texture>> {
    return this._spriteOptions;
  }

  private _size: Point2;
  private _anchor: Point2;
  private _region: SpriteRegion;
  private _color: number;
  private _opacity: number;
  private _angle: number;
  private _depthBias: number;
  private _pixelSnap: boolean;
  /** Whether the last draw was left out by the hook (its draw range emptied). */
  private skipped = false;
  private readonly view = new ThreeSpriteView();
  private readonly worldPosition = new Vector3();

  constructor(options: Sprite3dOptions<Texture> = {}) {
    const material = createThreeSpriteMaterial({ ...options, single: true, depthBias: true });
    const mesh = new Mesh(createSpriteQuadGeometry(false), material);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = options.renderOrder ?? 0;
    mesh.raycast = () => {};
    super(mesh);
    this.nativeMaterial = material;
    const {
      size = 1,
      anchor = { x: 0.5, y: 0.5 },
      region = FULL_REGION,
      color = 0xffffff,
      opacity = 1,
      angle = 0,
      depthBias = 0,
      pixelSnap = false,
      ...spriteOptions
    } = options;
    this._spriteOptions = spriteOptions;
    this._size = typeof size === 'number' ? { x: size, y: size } : { x: size.x, y: size.y };
    this._anchor = { x: anchor.x, y: anchor.y };
    this._region = { ...region };
    this._color = color;
    this._opacity = opacity;
    this._angle = angle;
    this._depthBias = depthBias;
    this._pixelSnap = pixelSnap;
    mesh.onBeforeRender = (renderer, _scene, camera) => this.beforeRender(renderer, camera);
    mesh.onAfterRender = () => {
      if (this.skipped) {
        this.skipped = false;
        this.nativeMesh.geometry.setDrawRange(0, Infinity);
      }
    };
    this.writeUniforms(this._size, this._color, this._opacity, this._angle, this._depthBias);
  }

  public get texture(): Texture | null {
    return this._spriteOptions.texture ?? null;
  }

  public set texture(value: Texture | null) {
    this._spriteOptions.texture = value;
    setSpriteMaterialTexture(this.nativeMaterial, value);
  }

  public get size(): Point2 {
    return this._size;
  }

  public set size(value: Point2) {
    this._size = { x: value.x, y: value.y };
  }

  public get anchor(): Point2 {
    return this._anchor;
  }

  public set anchor(value: Point2) {
    this._anchor = { x: value.x, y: value.y };
  }

  public get region(): SpriteRegion {
    return this._region;
  }

  public set region(value: SpriteRegion) {
    this._region = { ...value };
  }

  public get color(): number {
    return this._color;
  }

  public set color(value: number) {
    this._color = value;
  }

  public get opacity(): number {
    return this._opacity;
  }

  public set opacity(value: number) {
    this._opacity = value;
  }

  public get angle(): number {
    return this._angle;
  }

  public set angle(value: number) {
    this._angle = value;
  }

  public get depthBias(): number {
    return this._depthBias;
  }

  public set depthBias(value: number) {
    this._depthBias = value;
  }

  public get pixelSnap(): boolean {
    return this._pixelSnap;
  }

  public set pixelSnap(value: boolean) {
    if (value === this._pixelSnap) {
      return;
    }
    this._pixelSnap = value;
    if (this._spriteOptions.sizeMode === 'screen') {
      if (value) {
        this.nativeMaterial.defines.GG_PIXEL_SNAP = '';
      } else {
        delete this.nativeMaterial.defines.GG_PIXEL_SNAP;
      }
      this.nativeMaterial.needsUpdate = true;
    }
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

  private beforeRender(renderer: WebGLRenderer, camera: Camera): void {
    const uniforms = this.nativeMaterial.uniforms;
    uniforms.uFlipY.value = this.texture?.flipY === false ? 0 : 1;
    setSpriteDrawUniforms(uniforms, camera, renderer);
    let size = this._size;
    let color = this._color;
    let opacity = this._opacity;
    let angle = this._angle;
    let depthBias = this._depthBias;
    if (this.onBeforeDraw) {
      const view = this.view;
      view.setCamera(camera, renderer);
      camera.getWorldPosition(view.cameraPosition);
      camera.getWorldDirection(view.cameraDirection);
      view.setSprite(this.worldPosition.setFromMatrixPosition(this.nativeMesh.matrixWorld));
      const override = this.onBeforeDraw(view);
      if (override === false) {
        this.skipped = true;
        this.nativeMesh.geometry.setDrawRange(0, 0);
        return;
      }
      if (override) {
        size = override.size ?? size;
        color = override.color ?? color;
        opacity = override.opacity ?? opacity;
        angle = override.angle ?? angle;
        depthBias = override.depthBias ?? depthBias;
      }
    }
    this.writeUniforms(size, color, opacity, angle, depthBias);
  }

  private writeUniforms(size: Point2, color: number, opacity: number, angle: number, depthBias: number): void {
    const uniforms = this.nativeMaterial.uniforms;
    uniforms.particleSize.value.set(size.x, size.y);
    writeTintRgba(TINT, 0, color, opacity);
    uniforms.particleColor.value.fromArray(TINT);
    uniforms.particleRotation.value = angle;
    uniforms.particleDepthBias.value = depthBias;
    uniforms.particleAnchor.value.set(this._anchor.x, this._anchor.y);
    const r = this._region;
    uniforms.particleUv.value.set(r.x, r.y, r.width, r.height);
    // the material's uniforms are uploaded again for this draw, also when it is drawn twice in a row
    this.nativeMaterial.uniformsNeedUpdate = true;
  }

  clone(): ThreeSpriteComponent {
    const copy = new ThreeSpriteComponent({
      ...this._spriteOptions,
      size: this._size,
      anchor: this._anchor,
      region: this._region,
      color: this._color,
      opacity: this._opacity,
      angle: this._angle,
      depthBias: this._depthBias,
      pixelSnap: this._pixelSnap,
    });
    copy.onBeforeDraw = this.onBeforeDraw;
    copy.position = this.position;
    copy.rotation = this.rotation;
    copy.visible = this.visible;
    copy.nativeMesh.layers.mask = this.nativeMesh.layers.mask;
    return copy;
  }

  popChild(): null {
    return null;
  }

  /** Does nothing: a sprite's geometry and material are always its own (see `clone()`). */
  makeUnique(_resources?: UniqueResources3d): void {}

  dispose(): void {
    if (this.resourceOwnership === 'none') {
      return;
    }
    // geometry and material are this sprite's own; the texture belongs to whoever loaded it
    this.nativeMesh.geometry.dispose();
    this.nativeMaterial.dispose();
  }
}
