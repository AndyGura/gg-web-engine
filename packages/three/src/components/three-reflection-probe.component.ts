import {
  assertReflectionProbeFacesPerFrame,
  assertReflectionProbeIntensity,
  assertReflectionProbeRange,
  IReflectionProbe3dComponent,
  ReflectionProbe3dOptions,
  resolveReflectionProbe3dOptions,
  resolveVisualScene,
} from '@gg-web-engine/core';
import {
  Camera,
  CubeCamera,
  Group,
  HalfFloatType,
  LinearFilter,
  Material,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Texture,
  Vector3,
  WebGLCubeRenderTarget,
  WebGLRenderer,
} from 'three';
import { ThreeDisplayObjectComponent } from './three-display-object.component';
import type { ThreeSceneComponent } from './three-scene.component';
import { ThreeGgWorld, ThreeVisualTypeDocRepo } from '../types';

/** One renderer's capture: each WebGL context has its own textures. */
type ThreeProbeCapture = {
  cubeTarget: WebGLCubeRenderTarget;
  cubeCamera: CubeCamera;
  /** The face drawn next. */
  nextFace: number;
  /** Whether all six faces were drawn since the target was made (or its context restored). */
  complete: boolean;
  /** Faces drawn since the cube was last prefiltered for the materials. */
  facesSincePrefilter: number;
  pmremGenerator: PMREMGenerator | null;
  /** The cube prefiltered for roughness (PMREM): what the targets' materials reflect. */
  pmremTarget: WebGLCubeRenderTarget | null;
  /** Listener for the canvas's `webglcontextrestored`: a restored context has lost the capture. */
  onContextRestored: () => void;
};

/** What a target's material reflected before the probe took it over. */
type ReflectedBefore = { envMap: Texture | null; envMapIntensity: number };

const isStandardMaterial = (material: Material): material is MeshStandardMaterial =>
  (material as MeshStandardMaterial).isMeshStandardMaterial === true;

/**
 * three.js implementation of `IReflectionProbe3dComponent`: an empty `Group` (`nativeMesh`) marking
 * where the cube is captured from, and per renderer a `CubeCamera` rendering the scene (every render
 * layer) into a half-float `WebGLCubeRenderTarget`. `ThreeSceneComponent.prepareFrame` asks every
 * probe in its scene to {@link capture} before the renderer draws the frame; the capture hides the
 * targets, keeps the shadow maps of the frame before (they are not drawn again for each face), draws
 * `facesPerFrame` faces and points the targets' `MeshStandardMaterial`s (PBR, `'standart'`
 * primitives) at the cube prefiltered for roughness (PMREM) by a `PMREMGenerator` of its own, into a
 * target it owns and disposes - only once all six faces are new, since prefiltering costs much more
 * than drawing a face. Materials are looked up again on every capture, so a target's `makeUnique` or a model
 * swap is followed; the `envMap`/`envMapIntensity` each had before is put back when it stops being a
 * target's, when the probe leaves the world, and on `dispose`.
 */
export class ThreeReflectionProbeComponent
  extends ThreeDisplayObjectComponent
  implements IReflectionProbe3dComponent<ThreeVisualTypeDocRepo>
{
  public readonly resolution: number;
  private _near: number;
  private _far: number;
  private _facesPerFrame: number;
  private _intensity: number;
  private readonly _targets: ThreeDisplayObjectComponent[] = [];
  private readonly reflectedBefore: Map<MeshStandardMaterial, ReflectedBefore> = new Map();
  private readonly captures: Map<WebGLRenderer, ThreeProbeCapture> = new Map();
  /** The scene this probe captures in while it is in a world. */
  private scene: ThreeSceneComponent | null = null;
  private readonly worldPosition = new Vector3();

  constructor(options: ReflectionProbe3dOptions = {}) {
    const { resolution, near, far, facesPerFrame, intensity } = resolveReflectionProbe3dOptions(options);
    super(new Group());
    this.resolution = resolution;
    this._near = near;
    this._far = far;
    this._facesPerFrame = facesPerFrame;
    this._intensity = intensity;
  }

  public get near(): number {
    return this._near;
  }

  public set near(value: number) {
    assertReflectionProbeRange(value, this._far);
    this._near = value;
    this.updateCameras();
  }

  public get far(): number {
    return this._far;
  }

  public set far(value: number) {
    assertReflectionProbeRange(this._near, value);
    this._far = value;
    this.updateCameras();
  }

  public get facesPerFrame(): number {
    return this._facesPerFrame;
  }

  public set facesPerFrame(value: number) {
    assertReflectionProbeFacesPerFrame(value);
    this._facesPerFrame = value;
  }

  public get intensity(): number {
    return this._intensity;
  }

  public set intensity(value: number) {
    assertReflectionProbeIntensity(value);
    this._intensity = value;
    for (const material of this.reflectedBefore.keys()) {
      material.envMapIntensity = value;
    }
  }

  public get targets(): ReadonlyArray<ThreeDisplayObjectComponent> {
    return this._targets;
  }

  public addTarget(target: ThreeDisplayObjectComponent): void {
    if (!this._targets.includes(target)) {
      this._targets.push(target);
    }
  }

  public removeTarget(target: ThreeDisplayObjectComponent): void {
    const index = this._targets.indexOf(target);
    if (index >= 0) {
      this._targets.splice(index, 1);
      this.syncMaterials(null);
    }
  }

  public get probeOptions(): Required<ReflectionProbe3dOptions> {
    return {
      resolution: this.resolution,
      near: this._near,
      far: this._far,
      facesPerFrame: this._facesPerFrame,
      intensity: this._intensity,
    };
  }

  public get castShadow(): boolean {
    return false;
  }

  public set castShadow(_: boolean) {}

  public get receiveShadow(): boolean {
    return false;
  }

  public set receiveShadow(_: boolean) {}

  addToWorld(world: ThreeGgWorld): void {
    super.addToWorld(world);
    this.scene = resolveVisualScene(this.entity, world) as ThreeSceneComponent;
    this.scene.addReflectionProbe(this);
  }

  removeFromWorld(world: ThreeGgWorld, dispose?: boolean): void {
    this.scene?.removeReflectionProbe(this);
    this.scene = null;
    this.releaseAll();
    super.removeFromWorld(world, dispose);
  }

  /** A probe with the same settings and transform, and no targets. */
  clone(): ThreeReflectionProbeComponent {
    const copy = new ThreeReflectionProbeComponent(this.probeOptions);
    copy.position = this.position;
    copy.rotation = this.rotation;
    copy.scale = this.scale;
    copy.visible = this.visible;
    copy.nativeMesh.layers.mask = this.nativeMesh.layers.mask;
    return copy;
  }

  dispose(): void {
    this.scene?.removeReflectionProbe(this);
    this.scene = null;
    this.releaseAll();
    super.dispose();
  }

  /**
   * Draws `facesPerFrame` faces of the cube (all six the first time for `renderer`) from the probe's
   * world position, with the targets hidden, and points the targets' materials at the cube,
   * prefiltered again once all six faces are new. Does nothing while the probe is hidden, and
   * prefilters nothing while it has no targets. Called by `ThreeSceneComponent.prepareFrame` for
   * every renderer drawing the scene, before its frame.
   */
  capture(renderer: WebGLRenderer, scene: Scene): void {
    if (!this.nativeMesh.visible) {
      return;
    }
    const capture = this.captureFor(renderer);
    const cubeCamera = capture.cubeCamera;
    this.nativeMesh.updateWorldMatrix(true, false);
    cubeCamera.position.copy(this.nativeMesh.getWorldPosition(this.worldPosition));
    cubeCamera.updateMatrixWorld();
    if (cubeCamera.coordinateSystem !== renderer.coordinateSystem) {
      cubeCamera.coordinateSystem = renderer.coordinateSystem;
      cubeCamera.updateCoordinateSystem();
    }

    const hidden = this._targets.map(target => target.nativeMesh.visible);
    this._targets.forEach(target => (target.nativeMesh.visible = false));
    const renderTarget = renderer.getRenderTarget();
    const activeFace = renderer.getActiveCubeFace();
    const activeMipmapLevel = renderer.getActiveMipmapLevel();
    const xrEnabled = renderer.xr.enabled;
    const shadowAutoUpdate = renderer.shadowMap.autoUpdate;
    renderer.xr.enabled = false;
    // the frame's own render draws the shadow maps; six more draws of them would be wasted
    renderer.shadowMap.autoUpdate = false;
    try {
      const faces = capture.complete ? this._facesPerFrame : 6;
      capture.facesSincePrefilter += faces;
      for (let i = 0; i < faces; i++) {
        renderer.setRenderTarget(capture.cubeTarget, capture.nextFace);
        if (!renderer.autoClear) {
          renderer.clear();
        }
        renderer.render(scene, cubeCamera.children[capture.nextFace] as Camera);
        capture.nextFace = (capture.nextFace + 1) % 6;
      }
      capture.complete = true;
    } finally {
      renderer.setRenderTarget(renderTarget, activeFace, activeMipmapLevel);
      renderer.xr.enabled = xrEnabled;
      renderer.shadowMap.autoUpdate = shadowAutoUpdate;
      this._targets.forEach((target, i) => (target.nativeMesh.visible = hidden[i]));
    }
    if (!this._targets.length) {
      return;
    }
    // prefiltering costs far more than drawing a face: only once all six faces are new. Done here
    // rather than by three.js itself (a raw cube as `envMap` is prefiltered lazily, on its
    // `pmremVersion`), which would keep its prefiltered copy for as long as the renderer lives
    if (capture.facesSincePrefilter >= 6 || !capture.pmremTarget) {
      capture.facesSincePrefilter = 0;
      capture.pmremGenerator ??= new PMREMGenerator(renderer);
      capture.pmremTarget = capture.pmremGenerator.fromCubemap(
        capture.cubeTarget.texture,
        capture.pmremTarget ?? undefined,
      );
    }
    this.syncMaterials(capture.pmremTarget.texture);
  }

  /** Frees the capture made for `renderer`, e.g. once it no longer renders this probe's scene. */
  releaseRenderer(renderer: WebGLRenderer): void {
    const capture = this.captures.get(renderer);
    if (!capture) {
      return;
    }
    renderer.domElement?.removeEventListener('webglcontextrestored', capture.onContextRestored);
    capture.cubeTarget.dispose();
    capture.pmremTarget?.dispose();
    capture.pmremGenerator?.dispose();
    this.captures.delete(renderer);
    if (this.captures.size === 0) {
      // nothing left to reflect: the materials get back what they had
      this.restoreMaterials();
    }
  }

  private releaseAll(): void {
    for (const renderer of [...this.captures.keys()]) {
      this.releaseRenderer(renderer);
    }
    this.restoreMaterials();
  }

  private captureFor(renderer: WebGLRenderer): ThreeProbeCapture {
    let capture = this.captures.get(renderer);
    if (!capture) {
      const cubeTarget = new WebGLCubeRenderTarget(this.resolution, {
        type: HalfFloatType,
        generateMipmaps: false,
        minFilter: LinearFilter,
      });
      const cubeCamera = new CubeCamera(this._near, this._far, cubeTarget);
      // every render layer, like the engine's own cameras (see `ThreeCameraComponent`)
      cubeCamera.children.forEach(camera => camera.layers.enableAll());
      const created: ThreeProbeCapture = {
        cubeTarget,
        cubeCamera,
        nextFace: 0,
        complete: false,
        facesSincePrefilter: 0,
        pmremGenerator: null,
        pmremTarget: null,
        onContextRestored: () => {
          created.complete = false;
          created.facesSincePrefilter = 0;
          created.pmremGenerator?.dispose();
          created.pmremGenerator = null;
        },
      };
      renderer.domElement?.addEventListener('webglcontextrestored', created.onContextRestored);
      this.captures.set(renderer, created);
      capture = created;
    }
    return capture;
  }

  private updateCameras(): void {
    for (const { cubeCamera } of this.captures.values()) {
      for (const camera of cubeCamera.children as PerspectiveCamera[]) {
        camera.near = this._near;
        camera.far = this._far;
        camera.updateProjectionMatrix();
      }
    }
  }

  /**
   * Points every `MeshStandardMaterial` of the targets at `cube` (none: leaves them as they are),
   * remembering what each reflected before, and gives that back to the materials no target uses
   * any more.
   */
  private syncMaterials(cube: Texture | null): void {
    const current = new Set<MeshStandardMaterial>();
    for (const target of this._targets) {
      target.nativeMesh.traverse(obj => {
        const material = (obj as Mesh).isMesh ? (obj as Mesh).material : null;
        for (const m of Array.isArray(material) ? material : material ? [material] : []) {
          if (isStandardMaterial(m)) {
            current.add(m);
          }
        }
      });
    }
    for (const [material, before] of this.reflectedBefore) {
      if (!current.has(material)) {
        material.envMap = before.envMap;
        material.envMapIntensity = before.envMapIntensity;
        this.reflectedBefore.delete(material);
      }
    }
    for (const material of current) {
      if (!this.reflectedBefore.has(material)) {
        this.reflectedBefore.set(material, { envMap: material.envMap, envMapIntensity: material.envMapIntensity });
      }
      if (cube) {
        material.envMap = cube;
        material.envMapIntensity = this._intensity;
      }
    }
  }

  private restoreMaterials(): void {
    for (const [material, before] of this.reflectedBefore) {
      material.envMap = before.envMap;
      material.envMapIntensity = before.envMapIntensity;
    }
    this.reflectedBefore.clear();
  }
}
