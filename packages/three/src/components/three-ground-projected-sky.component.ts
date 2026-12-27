import {
  assertGroundProjectedSkyShape,
  assertGroundProjectedSkySize,
  GroundProjectedSky3dOptions,
  IGroundProjectedSky3dComponent,
  resolveGroundProjectedSky3dOptions,
} from '@gg-web-engine/core';
import {
  BufferGeometry,
  ColorManagement,
  Mesh,
  MeshBasicMaterial,
  Scene,
  SphereGeometry,
  SRGBTransfer,
  Texture,
  Vector3,
} from 'three';
import { ThreeDisplayObjectComponent } from './three-display-object.component';
import { ThreeVisualTypeDocRepo } from '../types';

/**
 * The sphere of a ground-projected sky, in the engine's Z-up space with its ground at the origin:
 * three.js' `GroundedSkybox` geometry (a sphere seen from inside, its lower half flattened at
 * `-height` with a smooth bend into the sides), turned so its `+Y` is `+Z` and lifted by `height`.
 * The sphere's UVs are an equirectangular panorama's, centered on `+X`, so its `map` lines up with
 * the same texture as the scene's background (which `ThreeSceneComponent` turns the same way).
 */
export function createGroundProjectedSkyGeometry(height: number, radius: number, resolution: number): BufferGeometry {
  const geometry = new SphereGeometry(radius, 2 * resolution, resolution);
  // seen from inside: mirrored, so the panorama isn't
  geometry.scale(1, 1, -1);
  const position = geometry.getAttribute('position');
  const vertex = new Vector3();
  // the bend from the flat ground into the sphere starts this far below the center
  const bendStart = (-height * 3) / 2;
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i);
    if (vertex.y < 0) {
      const factor =
        vertex.y < bendStart ? -height / vertex.y : 1 - (vertex.y * vertex.y) / (3 * bendStart * bendStart);
      vertex.multiplyScalar(factor);
      position.setXYZ(i, vertex.x, vertex.y, vertex.z);
    }
  }
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, 0, height);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * three.js implementation of `IGroundProjectedSky3dComponent`: one unlit `Mesh` (`nativeSky`, also
 * `nativeMesh`) whose geometry is rebuilt when `height` or `radius` changes. It is drawn right
 * after a procedural sky's box (`renderOrder` one above the lowest safe integer) and before
 * everything else, writes no depth, ignores fog, never casts or receives shadows, is never frustum
 * culled and is skipped by raycasts.
 *
 * It is colored the way three.js draws the same texture as a background: scaled by the scene's
 * `backgroundIntensity` (set on the material's `color` in the mesh's `onBeforeRender`, which an app
 * must not replace) and tone-mapped only when the texture isn't sRGB - so an sRGB panorama looks
 * the same as the background whatever the renderer's tone mapping.
 */
export class ThreeGroundProjectedSkyComponent
  extends ThreeDisplayObjectComponent
  implements IGroundProjectedSky3dComponent<ThreeVisualTypeDocRepo>
{
  /** Drawn after a procedural sky (`ThreeProceduralSky`, the lowest safe integer), before anything else. */
  static readonly RENDER_ORDER = -Number.MAX_SAFE_INTEGER + 1;

  /**
   * The sky's three.js `Mesh` (the same object as `nativeMesh`), with a `MeshBasicMaterial` whose
   * `map` is the panorama. Its geometry is replaced (and the old one disposed) when `height` or
   * `radius` changes, so don't keep a reference to `nativeSky.geometry`.
   */
  public readonly nativeSky: Mesh<BufferGeometry, MeshBasicMaterial>;
  private _height: number;
  private _radius: number;
  private readonly resolution: number;

  constructor(options: GroundProjectedSky3dOptions<Texture>) {
    const { texture, height, radius, resolution } = resolveGroundProjectedSky3dOptions(options);
    const mesh = new Mesh(
      createGroundProjectedSkyGeometry(height, radius, resolution),
      new MeshBasicMaterial({ map: texture, depthWrite: false, fog: false }),
    );
    super(mesh);
    this.nativeSky = mesh;
    this._height = height;
    this._radius = radius;
    this.resolution = resolution;
    mesh.renderOrder = ThreeGroundProjectedSkyComponent.RENDER_ORDER;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    mesh.onBeforeRender = (_renderer, scene) => this.beforeRender(scene);
    this.matchBackgroundToneMapping();
  }

  public get texture(): Texture {
    return this.nativeSky.material.map!;
  }

  public set texture(value: Texture) {
    this.nativeSky.material.map = value;
    this.matchBackgroundToneMapping();
  }

  public get height(): number {
    return this._height;
  }

  public set height(value: number) {
    assertGroundProjectedSkySize('height', value);
    assertGroundProjectedSkyShape(value, this._radius);
    if (value !== this._height) {
      this._height = value;
      this.rebuildGeometry();
    }
  }

  public get radius(): number {
    return this._radius;
  }

  public set radius(value: number) {
    assertGroundProjectedSkySize('radius', value);
    assertGroundProjectedSkyShape(this._height, value);
    if (value !== this._radius) {
      this._radius = value;
      this.rebuildGeometry();
    }
  }

  public get skyOptions(): Required<GroundProjectedSky3dOptions<Texture>> {
    return { texture: this.texture, height: this._height, radius: this._radius, resolution: this.resolution };
  }

  public get castShadow(): boolean {
    return false;
  }

  public set castShadow(_: boolean) {}

  public get receiveShadow(): boolean {
    return false;
  }

  public set receiveShadow(_: boolean) {}

  /** A sky of its own (geometry and material), built from `skyOptions`: only the texture is shared. */
  clone(): ThreeGroundProjectedSkyComponent {
    const copy = new ThreeGroundProjectedSkyComponent(this.skyOptions);
    copy.position = this.position;
    copy.rotation = this.rotation;
    copy.scale = this.scale;
    copy.visible = this.visible;
    copy.nativeSky.layers.mask = this.nativeSky.layers.mask;
    return copy;
  }

  private beforeRender(scene: Scene): void {
    // the material's color multiplies the map; its uniforms are refreshed for this draw afterwards
    this.nativeSky.material.color.setScalar(scene.backgroundIntensity ?? 1);
  }

  /** three.js tone-maps a background texture only when it isn't sRGB: so is the sky's. */
  private matchBackgroundToneMapping(): void {
    const material = this.nativeSky.material;
    const toneMapped = ColorManagement.getTransfer(material.map?.colorSpace ?? '') !== SRGBTransfer;
    if (material.toneMapped !== toneMapped) {
      material.toneMapped = toneMapped;
      material.needsUpdate = true;
    }
  }

  private rebuildGeometry(): void {
    const old = this.nativeSky.geometry;
    this.nativeSky.geometry = createGroundProjectedSkyGeometry(this._height, this._radius, this.resolution);
    old.dispose();
  }
}
