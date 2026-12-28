import {
  DisplayObject3dOpts,
  LoadTextureOptions,
  getCylinderRadii,
  IDisplayObject3dComponentFactory,
  Light3dDescriptor,
  meshShapeArrays,
  ParticleSystem3dRenderOptions,
  Pnt3,
  Sprite3dOptions,
  SpriteBatch3dOptions,
  GroundProjectedSky3dOptions,
  ReflectionProbe3dOptions,
  Point3,
  Qtrn,
  Shape3DMeshDescriptor,
  warnOnce,
} from '@gg-web-engine/core';
import {
  BoxGeometry,
  CanvasTexture,
  SRGBColorSpace,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  SphereGeometry,
  Texture,
  Vector3,
} from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { ThreeDisplayObjectComponent } from './components/three-display-object.component';
import { ThreeVisualTypeDocRepo } from './types';
import { ThreeCameraComponent } from './components/three-camera.component';
import { ThreeLightComponent } from './components/three-light.component';
import { ThreeGroundProjectedSkyComponent } from './components/three-ground-projected-sky.component';
import { ThreeReflectionProbeComponent } from './components/three-reflection-probe.component';
import { applyTextureOptions } from './utils/texture-options';
import {
  ThreeParticleSystemComponent,
  ThreeParticleSystemExtraOpts,
} from './components/three-particle-system.component';
import { ThreeSpriteComponent } from './components/three-sprite.component';
import { ThreeSpriteBatchComponent } from './components/three-sprite-batch.component';

/** Material options of a three.js primitive: core's `DisplayObject3dOpts` with three's `Texture`. */
export type ThreeDisplayObject3dOpts = DisplayObject3dOpts<Texture>;

/**
 * The three.js `IDisplayObject3dComponentFactory` (`ThreeSceneComponent.factory`): builds
 * primitives, cameras, lights, particle systems, sprites, skies and reflection probes as three.js
 * objects wrapped in this package's components. Primitives whose three.js geometry is Y-up
 * (capsule, cylinder, cone, sphere) have the geometry turned to the engine's Z-up axis.
 */
export class ThreeFactory extends IDisplayObject3dComponentFactory<ThreeVisualTypeDocRepo> {
  /**
   * Builds the three.js material `descr.shading` names: `'unlit'` (default) a `MeshBasicMaterial`,
   * `'standart'` a `MeshStandardMaterial`, `'phong'` a `MeshPhongMaterial`, `'wireframe'` a
   * wireframe `MeshBasicMaterial` (which ignores `diffuse`). Without `color` or `diffuse` it gets a
   * random color; an `opacity` below 1 makes it transparent.
   * @throws Error for a `shading` not listed here.
   */
  createMaterial(descr: ThreeDisplayObject3dOpts): Material {
    let color: {} | { color: number } = {};
    if (descr.color !== undefined) {
      color = { color: descr.color };
    } else if (!descr.diffuse) {
      color = { color: super.randomColor() };
    }
    if (descr.opacity !== undefined && descr.opacity < 1) {
      color = { ...color, opacity: descr.opacity, transparent: true };
    }
    let shading = descr.shading || 'unlit';
    switch (shading) {
      case 'unlit':
        return new MeshBasicMaterial({
          ...color,
          map: descr.diffuse || null,
        });
      case 'standart':
        return new MeshStandardMaterial({
          ...color,
          map: descr.diffuse || null,
        });
      case 'phong':
        return new MeshPhongMaterial({
          ...color,
          map: descr.diffuse || null,
        });
      case 'wireframe':
        return new MeshBasicMaterial({
          ...color,
          wireframe: true,
        });
      default:
        throw new Error(`"${shading}" shading not implemented for three.js`);
    }
  }

  // most three.js primitives are designed to use Y as up coordinate, like cone, cylinder, capsule. GG uses Z-up
  private transformPrimitiveZUp(object: Mesh): void {
    object.geometry.rotateX(Math.PI / 2);
  }

  // three's ConvexHull leaves fewer than 4 points empty and throws for points all on one line
  private createConvexHullGeometry(vertices: Point3[]): BufferGeometry {
    const points = vertices.map(x => new Vector3(...Pnt3.spr(x)));
    let geometry: ConvexGeometry;
    try {
      geometry = new ConvexGeometry(points);
    } catch {
      geometry = new ConvexGeometry();
    }
    if (geometry.getAttribute('position').count === 0) {
      warnOnce('A CONVEX_HULL primitive needs at least 4 vertices not on one line: its mesh is empty.');
    }
    return geometry;
  }

  /**
   * Builds a `Mesh` for `descriptor` with a material from `createMaterial(material)`, wrapped in a
   * `ThreeDisplayObjectComponent` that keeps `material` as its `materialOptions`. A `'PLANE'` lies
   * in the XY ground plane facing `+Z`, 10000 m square when `dimensions` is not given. Capsules,
   * cylinders, cones and spheres have their axis along `Z`. A `'COMPOUND'` becomes a `Group` with
   * one child mesh per part, each with a material of its own. A `'CONVEX_HULL'` is three's
   * `ConvexGeometry` of the vertices, with flat normals; fewer than 4 vertices, or vertices all on
   * one line, give an empty mesh and a warning. A `'MESH'` gets normals from `computeVertexNormals()`:
   * faces that share a vertex are smoothed into each other there, so a hard edge needs vertices of
   * its own on each side. It gets no UVs, so a `diffuse` texture doesn't map onto it.
   * `castShadow`/`receiveShadow` in `material` are applied to the whole result.
   * @throws Error for a shape this factory has no mesh for.
   */
  createPrimitive(
    descriptor: Shape3DMeshDescriptor,
    material: ThreeDisplayObject3dOpts = {},
  ): ThreeDisplayObjectComponent {
    let mesh: Object3D | null = null;
    let threeMat = this.createMaterial(material);
    switch (descriptor.shape) {
      case 'PLANE':
        mesh = new Mesh(
          new PlaneGeometry(
            descriptor.dimensions?.x || 10000,
            descriptor.dimensions?.y || 10000,
            descriptor.segments?.x,
            descriptor.segments?.y,
          ),
          threeMat,
        );
        break;
      case 'BOX':
        mesh = new Mesh(
          new BoxGeometry(
            ...Pnt3.spr(descriptor.dimensions),
            ...(descriptor.segments ? Pnt3.spr(descriptor.segments) : []),
          ),
          threeMat,
        );
        break;
      case 'CAPSULE':
        mesh = new Mesh(
          new CapsuleGeometry(
            descriptor.radius,
            descriptor.centersDistance,
            descriptor.capSegments,
            descriptor.radialSegments,
          ),
          threeMat,
        );
        this.transformPrimitiveZUp(mesh as Mesh);
        break;
      case 'CYLINDER': {
        const { radiusX, radiusY } = getCylinderRadii(descriptor);
        const cylinderGeometry = new CylinderGeometry(
          1,
          1,
          descriptor.height,
          descriptor.radialSegments,
          descriptor.heightSegments,
        );
        cylinderGeometry.scale(radiusX, 1, radiusY);
        mesh = new Mesh(cylinderGeometry, threeMat);
        this.transformPrimitiveZUp(mesh as Mesh);
        break;
      }
      case 'CONE':
        mesh = new Mesh(
          new ConeGeometry(descriptor.radius, descriptor.height, descriptor.radialSegments, descriptor.heightSegments),
          threeMat,
        );
        this.transformPrimitiveZUp(mesh as Mesh);
        break;
      case 'SPHERE':
        mesh = new Mesh(
          new SphereGeometry(descriptor.radius, descriptor.widthSegments, descriptor.heightSegments),
          threeMat,
        );
        this.transformPrimitiveZUp(mesh as Mesh);
        break;
      case 'COMPOUND':
        mesh = new Group();
        for (const { position, rotation, shape } of descriptor.children) {
          const submesh = this.createPrimitive(shape, material).nativeMesh;
          if (position) {
            submesh.position.set(...Pnt3.spr(position));
          }
          if (rotation) {
            submesh.quaternion.set(...Qtrn.spr(rotation));
          }
          mesh.add(submesh);
        }
        break;
      case 'MESH': {
        // typed arrays are drawn as they are, with no object per vertex (a physics debug view of a
        // large level mesh draws the body's own arrays)
        const { positions, indices } = meshShapeArrays(descriptor);
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(positions, 3));
        geometry.setIndex(new BufferAttribute(indices, 1));
        geometry.computeVertexNormals();
        mesh = new Mesh(geometry, threeMat);
        break;
      }
      case 'CONVEX_HULL':
        mesh = new Mesh(this.createConvexHullGeometry(descriptor.vertices), threeMat);
        break;
    }
    if (!mesh) {
      throw new Error(`Primitive with shape "${descriptor.shape}" not implemented`);
    }
    const result = new ThreeDisplayObjectComponent(mesh, material);
    if (material.castShadow !== undefined) {
      result.castShadow = material.castShadow;
    }
    if (material.receiveShadow !== undefined) {
      result.receiveShadow = material.receiveShadow;
    }
    return result;
  }

  /**
   * Builds a `PerspectiveCamera` wrapped in a `ThreeCameraComponent`. Unset (or zero) settings
   * default to `fov` 75 (vertical, degrees), `aspectRatio` 1 (a renderer replaces it with its
   * canvas's on resize), `near` 1 and `far` 10000 (meters).
   */
  createPerspectiveCamera(
    settings: {
      fov?: number;
      aspectRatio?: number;
      frustrum?: { near: number; far: number };
    } = {},
  ): ThreeCameraComponent {
    return new ThreeCameraComponent(
      new PerspectiveCamera(
        settings.fov || 75,
        settings.aspectRatio || 1,
        settings.frustrum ? settings.frustrum.near : 1,
        settings.frustrum ? settings.frustrum.far : 10000,
      ),
    );
  }

  createLight(descriptor: Light3dDescriptor): ThreeLightComponent {
    return ThreeLightComponent.create(descriptor);
  }

  createParticleSystem(
    options: ParticleSystem3dRenderOptions<Texture> & Partial<ThreeParticleSystemExtraOpts>,
  ): ThreeParticleSystemComponent {
    return new ThreeParticleSystemComponent(options);
  }

  createSprite(options: Sprite3dOptions<Texture> = {}): ThreeSpriteComponent {
    return new ThreeSpriteComponent(options);
  }

  createSpriteBatch(options: SpriteBatch3dOptions<Texture>): ThreeSpriteBatchComponent {
    return new ThreeSpriteBatchComponent(options);
  }

  createGroundProjectedSky(options: GroundProjectedSky3dOptions<Texture>): ThreeGroundProjectedSkyComponent {
    return new ThreeGroundProjectedSkyComponent(options);
  }

  createReflectionProbe(options: ReflectionProbe3dOptions = {}): ThreeReflectionProbeComponent {
    return new ThreeReflectionProbeComponent(options);
  }

  createTextureFromCanvas(canvas: HTMLCanvasElement, options: LoadTextureOptions = {}): Texture {
    const texture = new CanvasTexture(canvas);
    // canvas pixels are sRGB, same as an image file's
    texture.colorSpace = SRGBColorSpace;
    return applyTextureOptions(texture, options);
  }
}
