import { assertCanvasReusable } from '../base/components/rendering/canvas-reuse';
import { assertWorldDimensions, BodyType, GgConsoleHost, GgWorld, Pnt2, Point2, RendererOptions } from '../base';
import { Gg2dLoader } from './loader';
import { BodyShape2DDescriptor } from './models/shapes';
import { Entity2d } from './entities/entity-2d';
import { IPhysicsWorld2dComponent } from './components/physics/i-physics-world-2d.component';
import { IVisualScene2dComponent } from './components/rendering/i-visual-scene-2d.component';
import { Renderer2dEntity } from './entities/renderer-2d.entity';
import {
  DisplayObject2dOpts,
  IAudioSource2dComponentFactory,
  IDisplayObject2dComponentFactory,
  IPhysicsBody2dComponentFactory,
} from './factories';
import { IRenderer2dComponent } from './components/rendering/i-renderer-2d.component';
import { IDisplayObject2dComponent } from './components/rendering/i-display-object-2d.component';
import { ICamera2dComponent } from './components/rendering/i-camera-2d.component';
import { IParallaxLayer2dComponent } from './components/rendering/i-parallax-layer-2d.component';
import { ParallaxLayer2dOpts } from './models/environment';
import { IText2dComponent } from './components/rendering/i-text-2d.component';
import { ParallaxLayer2dEntity } from './entities/parallax-layer-2d.entity';
import { ITrigger2dComponent } from './components/physics/i-trigger-2d.component';
import { IRigidBody2dComponent } from './components/physics/i-rigid-body-2d.component';
import { ICharacterController2dComponent } from './components/physics/i-character-controller-2d.component';
import { IAudioScene2dComponent } from './components/audio/i-audio-scene-2d.component';
import { IAudioSource2dComponent } from './components/audio/i-audio-source-2d.component';
import { CharacterController2dEntity } from './entities/character-controller-2d.entity';
import { PlayerCharacterController2d } from './entities/controllers/input/player-character-2d.controller';
import {
  IParticleSystem2dComponent,
  ParticleSystem2dRenderOptions,
} from './components/rendering/i-particle-system-2d.component';
import { ParticleSystem2dEntity, ParticleSystem2dOptions } from './entities/particle-system-2d.entity';
import { entityClassName } from '../base/dev-text';

/**
 * The types a 2D visual adapter supplies, by role: what `world.visualScene.factory` returns, what a
 * display object or a texture is, and so on. Core interfaces are generic over it, so that with an
 * adapter's own repo (`PixiVisualTypeDocRepo2D`) they return the adapter's classes instead of these
 * base interfaces.
 */
export type VisualTypeDocRepo2D = {
  /** The display object factory, `visualScene.factory`. */
  factory: IDisplayObject2dComponentFactory;
  /** A display object, what `factory.createPrimitive` returns. */
  displayObject: IDisplayObject2dComponent;
  /** A renderer, what `Gg2dWorld.addRenderer` wraps. */
  renderer: IRenderer2dComponent;
  /** Adapter-specific renderer options, accepted by `Gg2dWorld.addRenderer` with `RendererOptions`. */
  rendererExtraOpts: {};
  /** A camera, what `factory.createCamera` returns. */
  camera: ICamera2dComponent;
  /** A parallax layer, what `factory.createParallaxLayer` returns. */
  parallaxLayer: IParallaxLayer2dComponent;
  /** A text object, what `factory.createText` returns. */
  text: IText2dComponent;
  /** The visual half of a particle system, what `factory.createParticleSystem` returns. */
  particleSystem: IParticleSystem2dComponent;
  /** Adapter-specific particle system options, merged into `ParticleSystem2dRenderOptions`. */
  particleSystemExtraOpts: {};
  /** The adapter's texture type, what `factory.loadTexture` resolves to. */
  texture: unknown;
};

/**
 * The types a 2D physics adapter supplies, by role - the physics counterpart of
 * {@link VisualTypeDocRepo2D} (`MatterPhysicsTypeDocRepo`, `Rapier2dPhysicsTypeDocRepo`).
 */
export type PhysicsTypeDocRepo2D = {
  /** The body factory, `physicsWorld.factory`. */
  factory: IPhysicsBody2dComponentFactory;
  /** A rigid body, what `factory.createRigidBody` returns. */
  rigidBody: IRigidBody2dComponent;
  /** A trigger, what `factory.createTrigger` returns. */
  trigger: ITrigger2dComponent;
  /** A character controller, what `factory.createCharacterController` returns. */
  characterController: ICharacterController2dComponent;
};

/**
 * The types a 2D audio adapter supplies, by role - the audio counterpart of
 * {@link VisualTypeDocRepo2D} (`WebAudioTypeDocRepo2D`).
 */
export type AudioTypeDocRepo2D = {
  /** The audio source factory, `audioScene.factory`. */
  factory: IAudioSource2dComponentFactory;
  /** An audio source, what `factory.createSource` returns. */
  source: IAudioSource2dComponent;
  /** The adapter's decoded clip type, what `factory.loadClip` resolves to. */
  clip: unknown;
};

/**
 * The visual, physics and audio type repos of a 2D world together - the `TypeDoc` parameter of
 * `Gg2dWorld`, entities and loaders. An app rarely writes one out: an adapter exports its own patch
 * (`PixiTypeDoc`, `MatterTypeDoc`), and {@link TypedGg2dWorld} combines them.
 */
export type Gg2dWorldTypeDocRepo = {
  /** The visual adapter's types. */
  vTypeDoc: VisualTypeDocRepo2D;
  /** The physics adapter's types. */
  pTypeDoc: PhysicsTypeDocRepo2D;
  /** The audio adapter's types. */
  aTypeDoc: AudioTypeDocRepo2D;
};
// utility types to create world type doc by defining either vTypeDoc, pTypeDoc or aTypeDoc only
/** {@link Gg2dWorldTypeDocRepo} with only the visual types replaced, the others at their base. */
export type Gg2dWorldTypeDocVPatch<VTypeDoc extends VisualTypeDocRepo2D> = Omit<Gg2dWorldTypeDocRepo, 'vTypeDoc'> & {
  vTypeDoc: VTypeDoc;
};
/** {@link Gg2dWorldTypeDocRepo} with only the physics types replaced, the others at their base. */
export type Gg2dWorldTypeDocPPatch<PTypeDoc extends PhysicsTypeDocRepo2D> = Omit<Gg2dWorldTypeDocRepo, 'pTypeDoc'> & {
  pTypeDoc: PTypeDoc;
};
/** {@link Gg2dWorldTypeDocRepo} with only the audio types replaced, the others at their base. */
export type Gg2dWorldTypeDocAPatch<ATypeDoc extends AudioTypeDocRepo2D> = Omit<Gg2dWorldTypeDocRepo, 'aTypeDoc'> & {
  aTypeDoc: ATypeDoc;
};

/**
 * The types of a 2D world's three scenes - the `SceneTypeDoc` parameter of `Gg2dWorld`, which types
 * `world.visualScene`, `world.physicsWorld` and `world.audioScene`. `null` in a member's type means
 * the world may lack that scene; an adapter's patch (`PixiSceneTypeDoc`) names its own scene class.
 * @typeParam TypeDoc - The world type document repository the scenes are typed with
 */
export type Gg2dWorldSceneTypeRepo<TypeDoc extends Gg2dWorldTypeDocRepo = Gg2dWorldTypeDocRepo> = {
  /** The visual scene, `null` for a world without rendering. */
  visualScene: IVisualScene2dComponent<TypeDoc['vTypeDoc']> | null;
  /** The physics world, `null` for a world without physics. */
  physicsWorld: IPhysicsWorld2dComponent<TypeDoc['pTypeDoc']> | null;
  /** The audio scene, `null` for a world without audio. */
  audioScene: IAudioScene2dComponent<TypeDoc['aTypeDoc']> | null;
};
// utility types to create world scene type doc by defining either visualScene, physicsWorld or audioScene only
/** {@link Gg2dWorldSceneTypeRepo} with only the visual scene's type replaced by `VS`. */
export type Gg2dWorldSceneTypeDocVPatch<
  VTypeDoc extends VisualTypeDocRepo2D,
  VS extends IVisualScene2dComponent<VTypeDoc> | null,
> = Omit<Gg2dWorldSceneTypeRepo, 'visualScene'> & { visualScene: VS };
/** {@link Gg2dWorldSceneTypeRepo} with only the physics world's type replaced by `PW`. */
export type Gg2dWorldSceneTypeDocPPatch<
  PTypeDoc extends PhysicsTypeDocRepo2D,
  PW extends IPhysicsWorld2dComponent<PTypeDoc> | null,
> = Omit<Gg2dWorldSceneTypeRepo, 'physicsWorld'> & { physicsWorld: PW };
/** {@link Gg2dWorldSceneTypeRepo} with only the audio scene's type replaced by `AS`. */
export type Gg2dWorldSceneTypeDocAPatch<
  ATypeDoc extends AudioTypeDocRepo2D,
  AS extends IAudioScene2dComponent<ATypeDoc> | null,
> = Omit<Gg2dWorldSceneTypeRepo, 'audioScene'> & { audioScene: AS };

// A helper type to build a full type for the world according to installed modules
// Each module provides its type, like "PixiGgWorld", "Rapier2dGgWorld" or "WebAudioGgWorld"
// Caller code can define type like this: world: TypedGg2dWorld<ThreeGgWorld, Rapier2dGgWorld, WebAudioGgWorld>
// Important: visual library world comes first, then physics library, then (optionally) audio library.
// See TypedGg3dWorld's own comment for why the audio slot needs one combined
// `AW extends Gg2dWorld<infer ATD, infer ASTD>` check rather than two separate ones.
/**
 * The full type of a 2D world built from adapters, each given by the world type it exports: the
 * visual adapter's first, then the physics adapter's, then (optionally) the audio adapter's. The
 * result types `world.visualScene`, `world.physicsWorld` and `world.audioScene` as those adapters'
 * own classes, never `null`; without an audio world type, the audio scene is the base
 * `IAudioScene2dComponent` or `null`.
 *
 * @example
 * ```ts
 * const world: TypedGg2dWorld<PixiGgWorld, Rapier2dGgWorld> = new Gg2dWorld({
 *   visualScene: new PixiSceneComponent(),
 *   physicsWorld: new Rapier2dWorldComponent(),
 * });
 * ```
 * @typeParam VW - The visual adapter's world type, e.g. `PixiGgWorld`
 * @typeParam PW - The physics adapter's world type, e.g. `MatterGgWorld` or `Rapier2dGgWorld`
 * @typeParam AW - The audio adapter's world type, e.g. `WebAudioGgWorld2D`; `null` (the default) for
 * none
 */
export type TypedGg2dWorld<
  VW extends Gg2dWorld<any> | null,
  PW extends Gg2dWorld<any> | null,
  AW extends Gg2dWorld<any> | null = null,
> = VW extends Gg2dWorld<infer VTD, infer VSTD> | null
  ? PW extends Gg2dWorld<infer PTD, infer PSTD> | null
    ? AW extends Gg2dWorld<infer ATD, infer ASTD>
      ? Gg2dWorld<
          { vTypeDoc: VTD['vTypeDoc']; pTypeDoc: PTD['pTypeDoc']; aTypeDoc: ATD['aTypeDoc'] },
          { visualScene: VSTD['visualScene']; physicsWorld: PSTD['physicsWorld']; audioScene: ASTD['audioScene'] }
        >
      : Gg2dWorld<
          { vTypeDoc: VTD['vTypeDoc']; pTypeDoc: PTD['pTypeDoc']; aTypeDoc: AudioTypeDocRepo2D },
          {
            visualScene: VSTD['visualScene'];
            physicsWorld: PSTD['physicsWorld'];
            audioScene: IAudioScene2dComponent | null;
          }
        >
    : never
  : never;

/**
 * `W` (a world type such as `PixiGgWorld`) with a physics world of whichever adapter, known to be
 * there: `world.physicsWorld` is a plain `IPhysicsWorld2dComponent`, never `null`. For an app that
 * picks its physics backend at runtime and so can't name an adapter's world type:
 * `const world: Gg2dWorldWithPhysics<PixiGgWorld> = new Gg2dWorld({ visualScene, physicsWorld })`.
 */
export type Gg2dWorldWithPhysics<W extends Gg2dWorld<any, any>> =
  W extends Gg2dWorld<infer TD, infer STD>
    ? Gg2dWorld<TD, Omit<STD, 'physicsWorld'> & { physicsWorld: IPhysicsWorld2dComponent<TD['pTypeDoc']> }>
    : never;

/**
 * The root object of a 2D game: a world clock plus one visual scene, one physics world and an
 * optional audio scene, all 2D. Positions are `{x, y}` in meters, exactly as in 3D (screen Y
 * points down; the visual adapter decides how many screen pixels a meter covers, see
 * `ICamera2dComponent.zoom`), and rotations are angles in radians. Either scene may be left out for a
 * rendering-only or physics-only world. Switching the physics adapter keeps the code compiling and
 * running, but each library simulates in its own way (Matter.js has no CCD and no kinematic bodies,
 * for one), so expect to retune after a switch.
 *
 * @example
 * ```ts
 * import { Gg2dWorld, TypedGg2dWorld } from '@gg-web-engine/core';
 * import { PixiGgWorld, PixiSceneComponent } from '@gg-web-engine/pixi';
 * import { MatterGgWorld, MatterWorldComponent } from '@gg-web-engine/matter';
 *
 * // the type makes world.visualScene/physicsWorld the adapters' own classes, never null
 * const world: TypedGg2dWorld<PixiGgWorld, MatterGgWorld> = new Gg2dWorld({
 *   visualScene: new PixiSceneComponent(),
 *   physicsWorld: new MatterWorldComponent(), // or Rapier2dWorldComponent from '@gg-web-engine/rapier2d'
 * });
 * await world.init();
 *
 * const renderer = world.addRenderer(
 *   world.visualScene.factory.createCamera(),
 *   document.getElementById('gg') as HTMLCanvasElement,
 * );
 * renderer.position = { x: 0, y: 0 }; // the world point shown at the center of the canvas
 *
 * // a static floor, 8 m wide and 0.4 m thick, 2 m below the origin
 * world.addPrimitiveRigidBody(
 *   { shape: { shape: 'BOX', dimensions: { x: 8, y: 0.4 } }, body: { bodyType: 'static' } },
 *   { x: 0, y: 2 },
 * );
 * world.start();
 * ```
 */
export class Gg2dWorld<
  TypeDoc extends Gg2dWorldTypeDocRepo = Gg2dWorldTypeDocRepo,
  SceneTypeDoc extends Gg2dWorldSceneTypeRepo<TypeDoc> = Gg2dWorldSceneTypeRepo<TypeDoc>,
> extends GgWorld<Point2, number, TypeDoc, SceneTypeDoc> {
  public readonly loader: Gg2dLoader<TypeDoc>;

  constructor(args: {
    visualScene?: SceneTypeDoc['visualScene'];
    physicsWorld?: SceneTypeDoc['physicsWorld'];
    audioScene?: SceneTypeDoc['audioScene'];
    maxTickDelta?: number;
    pauseWhenHidden?: boolean;
    fixedPhysicsStep?: number;
    maxPhysicsStepsPerTick?: number;
  }) {
    super(assertWorldDimensions('Gg2dWorld', 2, args));
    this.loader = new Gg2dLoader(this);
  }

  /**
   * Creates a primitive shape as both a display object and a rigid body, wraps them in an
   * `Entity2d` and adds it to the world. A missing visual scene or physics world leaves that half
   * out.
   * @param descr - The shape and its body options (`mass`, `bodyType`, friction, ...)
   * @param position - Initial position in meters, the origin by default
   * @param rotation - Initial angle in radians, 0 by default
   * @param material - Color, texture, stroke and opacity of the display object
   * @returns The entity, already added to the world
   *
   * @example
   * ```ts
   * // a 1 kg crate, 0.3 m wide, spawned 2 m above the origin (screen Y points down)
   * const crate = world.addPrimitiveRigidBody(
   *   { shape: { shape: 'BOX', dimensions: { x: 0.3, y: 0.3 } }, body: { mass: 1 } },
   *   { x: 0, y: -2 },
   *   0,
   *   { color: 0x996633, stroke: { color: 0x000000, width: 2 } },
   * );
   * // later: remove it and free its display object and body
   * world.removeEntity(crate, true);
   * ```
   */
  addPrimitiveRigidBody(
    descr: BodyShape2DDescriptor,
    position: Point2 = Pnt2.O,
    rotation: number = 0,
    material: DisplayObject2dOpts<TypeDoc['vTypeDoc']['texture']> = {},
  ): Entity2d<TypeDoc> {
    const entity = new Entity2d<TypeDoc>({
      object2D: this.visualScene?.factory.createPrimitive(descr.shape, material),
      objectBody: this.physicsWorld?.factory.createRigidBody(descr),
    });
    entity.position = position;
    entity.rotation = rotation;
    this.addEntity(entity);
    return entity;
  }

  /**
   * Creates a parallax layer (see `ParallaxLayer2dOpts`), wraps it in a `ParallaxLayer2dEntity` and
   * adds it to the world.
   */
  addParallaxLayer(
    options: ParallaxLayer2dOpts<TypeDoc['vTypeDoc']['texture']>,
  ): ParallaxLayer2dEntity<TypeDoc['vTypeDoc']> {
    if (!this.visualScene) {
      throw new Error(
        "Cannot add a parallax layer to a world without a visual scene: pass a `visualScene` (e.g. @gg-web-engine/pixi's PixiSceneComponent) to the Gg2dWorld constructor",
      );
    }
    const entity = new ParallaxLayer2dEntity<TypeDoc['vTypeDoc']>(
      this.visualScene.factory.createParallaxLayer(options),
    );
    this.addEntity(entity);
    return entity;
  }

  /**
   * Creates a particle system - its visual component from `renderOptions` (plus the adapter's own
   * extra options) and the simulation from `options` - wraps it in a `ParticleSystem2dEntity` and
   * adds it to the world.
   *
   * @example
   * ```ts
   * // sparks bursting out of a collected coin (2D worlds are in meters, +Y points down)
   * const sparks = world.addParticleSystem(
   *   { capacity: 200, blending: 'additive', zIndex: 5 },
   *   { lifetime: [0.3, 0.7], size: 0.1, gravity: { x: 0, y: 9 }, drag: 2, opacityOverLife: [1, 0] },
   * );
   * sparks.position = coin.position;
   * sparks.emit(12, (p, ctx) => {
   *   const angle = ctx.range(0, Math.PI * 2);
   *   p.velocity = { x: Math.cos(angle) * 3, y: Math.sin(angle) * 3 };
   * });
   * ```
   */
  addParticleSystem<T = any>(
    renderOptions: ParticleSystem2dRenderOptions<TypeDoc['vTypeDoc']['texture']> &
      Partial<TypeDoc['vTypeDoc']['particleSystemExtraOpts']>,
    options: ParticleSystem2dOptions<T> = {},
  ): ParticleSystem2dEntity<TypeDoc['vTypeDoc'], T> {
    if (!this.visualScene) {
      throw new Error(
        "Cannot add a particle system to a world without a visual scene: pass a `visualScene` (e.g. @gg-web-engine/pixi's PixiSceneComponent) to the Gg2dWorld constructor",
      );
    }
    const entity = new ParticleSystem2dEntity<TypeDoc['vTypeDoc'], T>(
      this.visualScene.factory.createParticleSystem(renderOptions),
      options,
    );
    this.addEntity(entity);
    return entity;
  }

  /**
   * Creates a renderer drawing the scene through `camera` onto `canvas`, wraps it in a
   * `Renderer2dEntity` (which is also how the camera is moved) and adds it to the world.
   * @param camera - A camera from `world.visualScene.factory.createCamera()`
   * @param canvas - The canvas to draw on, already in the DOM. One canvas hosts one renderer:
   * disposing the renderer releases its context, so the next world's renderer needs another canvas
   * (`replaceCanvas(canvas)` swaps in a blank copy)
   * @param rendererOptions - Size, background, antialiasing and the adapter's own extra options
   * @returns The renderer entity; its `camera.zoom` scales the view
   * @throws if the world has no visual scene
   * @throws if a renderer drawing on `canvas` was disposed before
   *
   * @example
   * ```ts
   * const renderer = world.addRenderer(
   *   world.visualScene.factory.createCamera(),
   *   document.getElementById('gg') as HTMLCanvasElement,
   *   { background: 0x87ceeb },
   * );
   * // fit an 8x6 m playfield (800x600 px at zoom 1 with pixi's default 100 px per meter) into
   * // whatever size the canvas gets
   * renderer.rendererSize$.subscribe(size => {
   *   if (size) renderer.camera.zoom = Math.min(size.x / 800, size.y / 600);
   * });
   * ```
   */
  addRenderer(
    camera: TypeDoc['vTypeDoc']['camera'],
    canvas?: HTMLCanvasElement,
    rendererOptions?: Partial<RendererOptions & TypeDoc['vTypeDoc']['rendererExtraOpts']>,
  ): Renderer2dEntity<TypeDoc['vTypeDoc']> {
    if (!this.visualScene) {
      throw new Error(
        "Cannot add a renderer to a world without a visual scene: pass a `visualScene` (e.g. @gg-web-engine/pixi's PixiSceneComponent) to the Gg2dWorld constructor",
      );
    }
    assertCanvasReusable(canvas);
    const entity = new Renderer2dEntity(this.visualScene.createRenderer(camera, canvas, rendererOptions));
    this.addEntity(entity);
    return entity;
  }

  protected registerConsoleCommands(ggstatic: GgConsoleHost) {
    super.registerConsoleCommands(ggstatic);
    ggstatic.registerConsoleCommand(
      this,
      'set_position',
      async (...args: string[]) => {
        const [name, x, y] = args;
        if (!name) {
          throw new Error('usage: set_position NAME X Y');
        }
        const entity = this.getEntityByName(name);
        if (!('position' in entity)) {
          throw new Error(`Entity "${name}" (${entityClassName(entity)}) has no position`);
        }
        if ([x, y].some(v => v === undefined || isNaN(+v))) {
          throw new Error('usage: set_position NAME X Y');
        }
        (entity as unknown as Entity2d<TypeDoc>).position = { x: +x, y: +y };
        return JSON.stringify((entity as unknown as Entity2d<TypeDoc>).position);
      },
      'args: [ string, float, float ]; Teleport a named entity to world-space coordinates. Use ' +
        '"entities"/"entity NAME" to find entity names and their current position',
      true,
    );
    ggstatic.registerConsoleCommand(
      this,
      'set_rotation',
      async (...args: string[]) => {
        const [name, angle] = args;
        if (!name) {
          throw new Error('usage: set_rotation NAME ANGLE_RADIANS');
        }
        const entity = this.getEntityByName(name);
        if (!('rotation' in entity)) {
          throw new Error(`Entity "${name}" (${entityClassName(entity)}) has no rotation`);
        }
        if (angle === undefined || isNaN(+angle)) {
          throw new Error('usage: set_rotation NAME ANGLE_RADIANS');
        }
        (entity as unknown as Entity2d<TypeDoc>).rotation = +angle;
        return JSON.stringify((entity as unknown as Entity2d<TypeDoc>).rotation);
      },
      'args: [ string, float ]; Rotate a named entity to the given angle, in radians',
      true,
    );
    ggstatic.registerConsoleCommand(
      this,
      'spawn',
      async (...args: string[]) => {
        const [shapeArg, x, y, bodyTypeArg] = args;
        if ([x, y].some(v => v === undefined || isNaN(+v))) {
          throw new Error(
            'usage: spawn BOX|CIRCLE|CAPSULE|CONVEX_HULL|POLYGON X Y ' +
              '[bodyType=0|1|2|3|static|dynamic|kinematic_pos|kinematic_vel]',
          );
        }
        let bodyType: BodyType = 'dynamic';
        if (['dynamic', 'static', 'kinematic_pos', 'kinematic_vel'].includes(bodyTypeArg || '')) {
          bodyType = bodyTypeArg as BodyType;
        } else if (bodyTypeArg === '0') {
          bodyType = 'static';
        } else if (bodyTypeArg === '1') {
          bodyType = 'dynamic';
        } else if (bodyTypeArg === '2') {
          bodyType = 'kinematic_pos';
        } else if (bodyTypeArg === '3') {
          bodyType = 'kinematic_vel';
        }
        // meter-sized, the same scale as the 3D world's own `spawn` defaults
        let shape: BodyShape2DDescriptor['shape'];
        switch ((shapeArg || '').toUpperCase()) {
          case 'BOX':
            shape = { shape: 'BOX', dimensions: { x: 1, y: 1 } };
            break;
          case 'CIRCLE':
            shape = { shape: 'CIRCLE', radius: 0.5 };
            break;
          case 'CAPSULE':
            shape = { shape: 'CAPSULE', radius: 0.4, centersDistance: 0.6 };
            break;
          case 'CONVEX_HULL':
            shape = {
              shape: 'CONVEX_HULL',
              vertices: [
                { x: 0, y: -0.6 },
                { x: 0.5, y: 0.4 },
                { x: 0, y: 0 },
                { x: -0.5, y: 0.4 },
                { x: 0.2, y: -0.2 },
              ],
            };
            break;
          case 'POLYGON':
            shape = {
              // non-convex L-shape, to demonstrate POLYGON isn't reduced to its convex hull
              shape: 'POLYGON',
              vertices: [
                { x: -0.6, y: -0.6 },
                { x: 0, y: -0.6 },
                { x: 0, y: 0 },
                { x: 0.6, y: 0 },
                { x: 0.6, y: 0.6 },
                { x: -0.6, y: 0.6 },
              ],
            };
            break;
          default:
            throw new Error(`Unknown shape "${shapeArg}". Use BOX|CIRCLE|CAPSULE|CONVEX_HULL|POLYGON`);
        }
        const entity = this.addPrimitiveRigidBody({ shape, body: { bodyType } }, { x: +x, y: +y });
        return `spawned "${entity.name}" (${shape.shape}) at ${JSON.stringify(entity.position)}`;
      },
      'args: [ BOX|CIRCLE|CAPSULE|CONVEX_HULL|POLYGON, float, float, ' +
        'bodyType=0|1|2|3|static|dynamic|kinematic_pos|kinematic_vel? ]; Spawn a default-sized ' +
        'primitive rigid body at world-space coordinates, for probing physics. bodyType (last ' +
        'arg) defaults to dynamic (1, falls under gravity); numeric shorthand: 0=static, ' +
        '2=kinematic_pos, 3=kinematic_vel',
      true,
    );
    if (this.physicsWorld) {
      ggstatic.registerConsoleCommand(
        this,
        'gravity',
        async (...args: string[]) => {
          if (args.length == 1) {
            args = ['0', args[0]]; // mean Y axis
          }
          if (args.length > 0) {
            if (isNaN(+args[0]) || isNaN(+args[1])) {
              throw new Error('Wrong arguments');
            }
            this.physicsWorld!.gravity = { x: +args[0], y: +args[1] };
          }
          return JSON.stringify(this.physicsWorld!.gravity);
        },
        'args: [ ?float, ?float ]; Get or set 2D world gravity vector. 1 argument sets' +
          ' vector {x: 0, y: value}, 2 arguments sets the whole vector.' +
          ' Default value is "9.82" or "0 9.82"',
        true,
      );
      ggstatic.registerConsoleCommand(
        this,
        'player_spawn',
        async (...args: string[]) => {
          const [x, y] = args;
          if ([x, y].some(v => v === undefined || isNaN(+v))) {
            throw new Error('usage: player_spawn X Y');
          }
          const renderer = this.renderers[0] as Renderer2dEntity<TypeDoc['vTypeDoc']> | undefined;
          if (!renderer) {
            throw new Error('Cannot spawn a player without a renderer - call addRenderer first');
          }
          const characterController = this.physicsWorld!.factory.createCharacterController(
            { radius: 0.4, centersDistance: 1 },
            { position: { x: +x, y: +y } },
          );
          const character = new CharacterController2dEntity<TypeDoc>(
            { radius: 0.4, centersDistance: 1 },
            this.visualScene?.factory.createCapsule(0.4, 1) ?? null,
            characterController,
          );
          this.addEntity(character);
          const controller = new PlayerCharacterController2d<TypeDoc>(this.keyboardInput, character, renderer);
          this.addEntity(controller);
          return `spawned "${character.name}" at ${JSON.stringify(character.position)}, controlled by "${controller.name}"`;
        },
        'usage: player_spawn X Y; Spawn a default player character (capsule body, left/right/' +
          "jump/run keys) at world-space position X Y and control the first renderer's camera " +
          'with it. The same 0.4 m radius / 1 m centersDistance capsule as the 3D command spawns.',
        true,
      );
    }
  }
}
