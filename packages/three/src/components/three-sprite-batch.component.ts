import {
  createSpriteBatchBuffers,
  ISpriteBatch3dComponent,
  SpriteBatch3dOptions,
  SpriteBatchBuffers,
  SpriteBatchDrawHook,
  SpriteBatchItem,
  writeBatchSprite,
} from '@gg-web-engine/core';
import { Camera, ShaderMaterial, Texture, WebGLRenderer } from 'three';
import { ThreeVisualTypeDocRepo } from '../types';
import { createThreeSpriteMaterial, setSpriteMaterialTexture } from './three-sprite-shader';
import { ThreeSpriteInstancesComponent } from './three-sprite-instances';
import { ThreeSpriteView } from './three-sprite-view';

/**
 * The three.js `ISpriteBatch3dComponent`: one `Mesh` of an `InstancedBufferGeometry`, a unit quad
 * drawn once per sprite in a single draw call (see `ThreeSpriteInstancesComponent` for the
 * per-instance attributes, `particleDepthBias` included), with the material
 * `createThreeSpriteMaterial` builds. The draw hook runs in the scene's `onBeforeRender`, once per
 * render call (camera) that shows the batch's layers, before the sprites are sorted and uploaded.
 * Without a hook, a sorted batch is sorted and uploaded again only when its sprites changed or the
 * camera moved relative to it.
 */
export class ThreeSpriteBatchComponent
  extends ThreeSpriteInstancesComponent
  implements ISpriteBatch3dComponent<ThreeVisualTypeDocRepo>
{
  /** The batch's sprite `ShaderMaterial`, built by `createThreeSpriteMaterial` with depth bias on. */
  declare public readonly nativeMaterial: ShaderMaterial;
  public readonly sprites: SpriteBatchBuffers;
  public onBeforeDraw: SpriteBatchDrawHook | null = null;

  private readonly _spriteOptions: SpriteBatch3dOptions<Texture>;
  public get spriteOptions(): Readonly<SpriteBatch3dOptions<Texture>> {
    return this._spriteOptions;
  }

  private readonly view = new ThreeSpriteView();

  constructor(options: SpriteBatch3dOptions<Texture>) {
    const material = createThreeSpriteMaterial({ ...options, depthBias: true, name: 'GgSpriteBatchMaterial' });
    super(options.capacity, material, { name: 'GgSpriteBatch', renderOrder: options.renderOrder, depthBias: true });
    this._spriteOptions = { ...options };
    this.sprites = createSpriteBatchBuffers(this.capacity);
    this.buffers = this.sprites;
  }

  public get texture(): Texture | null {
    return this._spriteOptions.texture ?? null;
  }

  public set texture(value: Texture | null) {
    this._spriteOptions.texture = value;
    setSpriteMaterialTexture(this.nativeMaterial as ShaderMaterial, value);
  }

  protected get sortEnabled(): boolean {
    return this._spriteOptions.sort !== false;
  }

  public changed(): void {
    this.dirty = true;
  }

  public setSprites(items: readonly SpriteBatchItem[]): void {
    const count = Math.min(items.length, this.capacity);
    for (let i = 0; i < count; i++) {
      writeBatchSprite(this.sprites, i, items[i]);
    }
    this.sprites.count = count;
    this.changed();
  }

  protected beforeUpload(camera: Camera, renderer: WebGLRenderer | null): boolean {
    if (!this.onBeforeDraw) {
      return false;
    }
    const view = this.view;
    view.setCamera(camera, renderer);
    view.cameraPosition.copy(this.cameraPosition);
    view.cameraDirection.copy(this.cameraDirection).normalize();
    view.unitScale = this.viewUnitScale;
    this.onBeforeDraw(view, this.sprites);
    this.sprites.count = Math.min(Math.max(Math.floor(this.sprites.count), 0), this.capacity);
    return true;
  }

  clone(): ThreeSpriteBatchComponent {
    const copy = new ThreeSpriteBatchComponent(this._spriteOptions);
    const from = this.sprites;
    const to = copy.sprites;
    for (const key of ['position', 'size', 'rotation', 'color', 'uv', 'anchor', 'extra', 'depthBias'] as const) {
      to[key].set(from[key]);
    }
    to.count = from.count;
    copy.changed();
    copy.onBeforeDraw = this.onBeforeDraw;
    copy.position = this.position;
    copy.rotation = this.rotation;
    copy.visible = this.visible;
    copy.nativeMesh.layers.mask = this.nativeMesh.layers.mask;
    return copy;
  }
}
