import { BodyShape3DDescriptor, Shape3DDescriptor, Shape3DMeshDescriptor } from './models/shapes';
import { IAudioSourceComponentFactory, Point3, Point4 } from '../base';
import { LoadTextureOptions } from './models/environment';
import { AudioTypeDocRepo3D, PhysicsTypeDocRepo3D, VisualTypeDocRepo3D } from './gg-3d-world';
import { AudioSource3dDescriptor } from './components/audio/i-audio-source-3d.component';
import { CharacterController3dOptions } from './models/character-controller-options';
import { Light3dDescriptor } from './models/lights';
import { ParticleSystem3dRenderOptions } from './components/rendering/i-particle-system-3d.component';
import { Sprite3dOptions } from './components/rendering/i-sprite-3d.component';
import { SpriteBatch3dOptions } from './components/rendering/i-sprite-batch-3d.component';
import { GroundProjectedSky3dOptions } from './components/rendering/i-ground-projected-sky-3d.component';
import { ReflectionProbe3dOptions } from './components/rendering/i-reflection-probe-3d.component';

/**
 * The look of a primitive mesh, for `IDisplayObject3dComponentFactory.createPrimitive` and its
 * shortcuts (`createBox`, `createSphere`, ...). Every field is optional.
 * @typeParam Tex - The adapter's texture type (`VTypeDoc['texture']`)
 */
export type DisplayObject3dOpts<Tex> = {
  /**
   * Color of the material, `0xRRGGBB`. Left out, the mesh gets a random color (`randomColor`),
   * unless `diffuse` is set: the texture then shows in its own colors.
   */
  color?: number;
  /**
   * How the material reacts to light:
   * - `'unlit'` (default): flat `color`/`diffuse`, ignoring every light.
   * - `'standart'`: physically based, lit by lights and by the scene's `environmentMap`.
   * - `'phong'`: classic lit shading, cheaper than `'standart'`; no `environmentMap`.
   * - `'wireframe'`: the triangle edges only, unlit, without `diffuse`.
   */
  shading?: 'unlit' | 'standart' | 'phong' | 'wireframe';
  /**
   * Texture drawn on the surface (from `IDisplayObject3dComponentLoader.loadTexture` or
   * `IDisplayObject3dComponentFactory.createTextureFromCanvas`), multiplied by `color` when one is
   * set. The mesh doesn't own it: disposing the mesh never frees it.
   */
  diffuse?: Tex;
  /**
   * Whether the mesh casts shadows from lights that have `castShadow` on - see
   * `IDisplayObject3dComponent.castShadow`. Left out: off.
   */
  castShadow?: boolean;
  /**
   * Whether shadows of other meshes are drawn on this one - see
   * `IDisplayObject3dComponent.receiveShadow`. Left out: off.
   */
  receiveShadow?: boolean;
  /**
   * Opacity from `0` (invisible) to `1` (opaque, the default). Anything below `1` makes the
   * material render as transparent.
   */
  opacity?: number;
};

/**
 * The factory of a 3D visual scene (`world.visualScene.factory`): creates primitive meshes,
 * cameras, lights, particle systems, sprites, skies, reflection probes and canvas textures for
 * one visual adapter. Nothing it creates is in a world yet: wrap it in an entity (`Entity3d`,
 * `Light3dEntity`, ...) or use the matching `Gg3dWorld` helper (`addPrimitiveRigidBody`,
 * `addLight`, ...). Every size is in meters, in the Z-up world.
 */
export abstract class IDisplayObject3dComponentFactory<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D> {
  /**
   * Creates a mesh of the given shape. The built-in solids are centered on the local origin and
   * oriented for the Z-up world: the axis of a `CAPSULE`, `CYLINDER` and `CONE` is local `Z` (a
   * cone's tip towards `+Z`), and a `PLANE` lies in the XY plane facing `+Z` (`10000` × `10000` m
   * when `dimensions` is left out). A `MESH` uses its vertices as given, and a `COMPOUND` gives
   * every child the same `material`. `packages/three` has no `CONVEX_HULL` mesh and throws for it.
   * @param descriptor - Shape and size; the optional `segments`-style fields set how finely curved
   * surfaces are tessellated
   * @param material - Look of the mesh; `{}` when left out
   */
  abstract createPrimitive(
    descriptor: Shape3DMeshDescriptor,
    material?: DisplayObject3dOpts<VTypeDoc['texture']>,
  ): VTypeDoc['displayObject'];

  /**
   * Creates a perspective camera, looking along its local `-Z`. `fov` is the vertical field of
   * view in degrees, `aspectRatio` width / height (a renderer sets it to its canvas's shape), and
   * `frustrum` the near and far clipping distances in meters. `packages/three` defaults: `75`,
   * `1`, near `1`, far `10000`.
   */
  abstract createPerspectiveCamera(settings?: {
    fov?: number;
    aspectRatio?: number;
    frustrum?: { near: number; far: number };
  }): VTypeDoc['camera'];

  /**
   * Creates a light. Wrap it in a `Light3dEntity` (or use `Gg3dWorld.addLight`) to add it to a world.
   */
  abstract createLight(descriptor: Light3dDescriptor): VTypeDoc['light'];

  /**
   * Creates the visual half of a particle system (see `IParticleSystem3dComponent`), merging in the
   * adapter's own `particleSystemExtraOpts` (e.g. a custom material). Wrap it in a
   * `ParticleSystem3dEntity` (or use `Gg3dWorld.addParticleSystem`) to simulate and show it.
   */
  abstract createParticleSystem(
    options: ParticleSystem3dRenderOptions<VTypeDoc['texture']> & Partial<VTypeDoc['particleSystemExtraOpts']>,
  ): VTypeDoc['particleSystem'];

  /**
   * Creates a sprite: a textured quad facing the camera, sized in meters or in pixels (see
   * `ISprite3dComponent`). Wrap it in a `Sprite3dEntity` (or use `Gg3dWorld.addSprite`) to show it,
   * on its own or following another entity.
   */
  abstract createSprite(options?: Sprite3dOptions<VTypeDoc['texture']>): VTypeDoc['sprite'];

  /**
   * Creates a sprite batch: up to `options.capacity` sprites of one texture in a single draw call
   * (see `ISpriteBatch3dComponent`). Wrap it in a `SpriteBatch3dEntity` (or use
   * `Gg3dWorld.addSpriteBatch`) to show it.
   */
  abstract createSpriteBatch(options: SpriteBatch3dOptions<VTypeDoc['texture']>): VTypeDoc['spriteBatch'];

  /**
   * Creates a ground-projected sky: a panorama drawn on a sphere flattened into a ground (see
   * `IGroundProjectedSky3dComponent`). Wrap it in a `GroundProjectedSky3dEntity` (or use
   * `Gg3dWorld.addGroundProjectedSky`) to show it.
   */
  abstract createGroundProjectedSky(
    options: GroundProjectedSky3dOptions<VTypeDoc['texture']>,
  ): VTypeDoc['groundProjectedSky'];

  /**
   * Creates a reflection probe: a point the surroundings are drawn from into a cube texture every
   * frame, for the materials of its targets to reflect (see `IReflectionProbe3dComponent`). Wrap it
   * in a `ReflectionProbe3dEntity` (or use `Gg3dWorld.addReflectionProbe`) to capture, on its own
   * or following another entity.
   */
  abstract createReflectionProbe(options?: ReflectionProbe3dOptions): VTypeDoc['reflectionProbe'];

  /**
   * Creates a texture from a canvas the app has drawn on, e.g. a procedurally generated pattern,
   * for `DisplayObject3dOpts.diffuse`. The canvas is read once, now: drawing on it afterwards
   * doesn't update the texture. To load an image file instead, see
   * `IDisplayObject3dComponentLoader.loadTexture`.
   */
  abstract createTextureFromCanvas(canvas: HTMLCanvasElement, options?: LoadTextureOptions): VTypeDoc['texture'];

  /** A random opaque color, `0xRRGGBB` - what a primitive gets when its material sets no color. */
  randomColor(): number {
    return (
      (Math.floor(Math.random() * 256) << 16) | (Math.floor(Math.random() * 256) << 8) | Math.floor(Math.random() * 256)
    );
  }

  // shortcuts
  /**
   * Shortcut for `createPrimitive({ shape: 'PLANE' }, material)`: a large plane in the XY plane,
   * facing `+Z`.
   */
  createPlane(material: DisplayObject3dOpts<VTypeDoc['texture']> = {}): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'PLANE' }, material);
  }

  /** Shortcut for a `BOX` primitive: `dimensions` is the full size along X, Y and Z, in meters. */
  createBox(dimensions: Point3, material: DisplayObject3dOpts<VTypeDoc['texture']> = {}): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'BOX', dimensions }, material);
  }

  /**
   * Shortcut for a `CAPSULE` primitive along local `Z`: `centersDistance` is the distance between
   * the centers of its two hemispheres, so its full height is `centersDistance + 2 * radius`.
   */
  createCapsule(
    radius: number,
    centersDistance: number,
    material: DisplayObject3dOpts<VTypeDoc['texture']> = {},
  ): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'CAPSULE', radius, centersDistance }, material);
  }

  /** Shortcut for a `CYLINDER` primitive along local `Z`, `height` meters tall, centered on its origin. */
  createCylinder(
    radius: number,
    height: number,
    material: DisplayObject3dOpts<VTypeDoc['texture']> = {},
  ): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'CYLINDER', radius, height }, material);
  }

  /** Shortcut for a `CONE` primitive along local `Z`, centered on its origin, its tip towards `+Z`. */
  createCone(
    radius: number,
    height: number,
    material: DisplayObject3dOpts<VTypeDoc['texture']> = {},
  ): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'CONE', radius, height }, material);
  }

  /** Shortcut for a `SPHERE` primitive. */
  createSphere(radius: number, material: DisplayObject3dOpts<VTypeDoc['texture']> = {}): VTypeDoc['displayObject'] {
    return this.createPrimitive({ shape: 'SPHERE', radius }, material);
  }
}

/**
 * The factory of a 3D physics world (`world.physicsWorld.factory`): creates rigid bodies,
 * triggers, raycast vehicles and character controllers for one physics adapter. Nothing it creates
 * is in a world yet: wrap it in an entity (`Entity3d`, `Trigger3dEntity`, ...) or use a
 * `Gg3dWorld` helper such as `addPrimitiveRigidBody`. A body belongs to the world whose factory
 * made it. Shapes are in meters, oriented like the visual primitives (Z-up).
 */
export interface IPhysicsBody3dComponentFactory<PTypeDoc extends PhysicsTypeDocRepo3D = PhysicsTypeDocRepo3D> {
  /**
   * Creates a rigid body of the given shape. `descriptor.body` is merged over the adapter's
   * defaults (see `BodyOptions`); `transform` is the initial pose, the origin and no rotation when
   * left out.
   */
  createRigidBody(
    descriptor: BodyShape3DDescriptor,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): PTypeDoc['rigidBody'];

  /**
   * A trigger of the given shape. It reports a body whose shape overlaps the trigger's: touching it
   * or fully inside it. A `MESH` shape (alone or in a `COMPOUND`) is a surface with no inside, so it
   * reports only bodies crossing its triangles; implementations call `warnIfMeshTrigger`.
   */
  createTrigger(
    descriptor: Shape3DDescriptor,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): PTypeDoc['trigger'];

  /**
   * Creates a raycast vehicle on `chassis`, a (normally dynamic) rigid body made by this factory.
   * The vehicle takes the chassis over: never add the chassis to a world or dispose it on its own,
   * the vehicle does both. It has no wheels until `addWheel` is called. See
   * `IRaycastVehicleComponent`.
   */
  createRaycastVehicle(chassis: PTypeDoc['rigidBody']): PTypeDoc['raycastVehicle'];

  /**
   * Creates a capsule-shaped kinematic character controller (see
   * `ICharacterController3dComponent`); options left out take the defaults documented on
   * `CharacterController3dOptions`. `transform` is the initial pose of the capsule's center.
   * Usually created for you by `CharacterController3dEntity`.
   */
  createCharacterController(
    options: CharacterController3dOptions,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): PTypeDoc['characterController'];
}

/**
 * Creates the audio sources of a 3D audio scene (`world.audioScene.factory`): the base factory
 * contract, with a `createSource` that also takes the 3D-only `panningModel`.
 */
export interface IAudioSource3dComponentFactory<
  ATypeDoc extends AudioTypeDocRepo3D = AudioTypeDocRepo3D,
> extends IAudioSourceComponentFactory<Point3, Point4, ATypeDoc> {
  /** Narrows the base `createSource` to take the 3D-only `panningModel` as well. */
  createSource(descriptor: AudioSource3dDescriptor<ATypeDoc['clip']>): ATypeDoc['source'];
}
