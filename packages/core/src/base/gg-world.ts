import {
  IAudioSceneComponent,
  IAudioSourceComponent,
  IAudioSourceComponentFactory,
  IDisplayObjectComponent,
  IEntity,
  IPhysicsWorldComponent,
  IPositionable,
  IRenderableEntity,
  IRendererComponent,
  IRendererEntity,
  IBodyComponent,
  IRigidBodyComponent,
  ITriggerComponent,
  IVisualSceneComponent,
  GamepadInput,
  KeyboardInput,
  PausableClock,
  TickOrder,
  warnOnce,
} from '../base';
import { BehaviorSubject, lastValueFrom, Observable, Subject, take } from 'rxjs';
import type { AssetScope } from './assets/asset-cache';
import type { LoadTaskOptions } from './assets/load-progress';
import { entityClassName, escapeHtml } from './dev-text';
import { IVisualScene2dComponent, VisualTypeDocRepo2D } from '../2d';

/**
 * The types a visual (rendering) adapter supplies, by role - the dimension-agnostic base of
 * `VisualTypeDocRepo2D`/`VisualTypeDocRepo3D`. Core interfaces are generic over such a "type doc"
 * so they never name an adapter's classes; an adapter declares its own repo with its concrete
 * types (e.g. `ThreeVisualTypeDocRepo`).
 * @typeParam D - Point type: `Point2` in 2D, `Point3` in 3D
 * @typeParam R - Rotation type: `number` (radians) in 2D, `Point4` (quaternion) in 3D
 */
export type VisualTypeDocRepo<D, R> = {
  /** The factory creating display objects; its shape is defined per dimension. */
  factory: unknown;
  /** The adapter's display object component. */
  displayObject: IDisplayObjectComponent<D, R>;
  /** The adapter's renderer component. */
  renderer: IRendererComponent<D, R>;
  /** Adapter-specific renderer options, merged into the options `addRenderer` takes. */
  rendererExtraOpts: {};
  /** The adapter's camera. */
  camera: IPositionable<D, R>;
};

/**
 * The types a physics adapter supplies, by role - the dimension-agnostic base of
 * `PhysicsTypeDocRepo2D`/`PhysicsTypeDocRepo3D`. See {@link VisualTypeDocRepo} for the pattern.
 * @typeParam D - Point type: `Point2` in 2D, `Point3` in 3D
 * @typeParam R - Rotation type: `number` (radians) in 2D, `Point4` (quaternion) in 3D
 */
export type PhysicsTypeDocRepo<D, R> = {
  /** The factory creating bodies; its shape is defined per dimension. */
  factory: unknown;
  /** The adapter's rigid body component. */
  rigidBody: IRigidBodyComponent<D, R>;
  /** The adapter's trigger (sensor volume) component. */
  trigger: ITriggerComponent<D, R>;
  /** The adapter's character controller component (a capsule a `raycast()` can hit). */
  characterController: IBodyComponent<D, R>;
};

/**
 * The types an audio adapter supplies, by role - the dimension-agnostic base of
 * `AudioTypeDocRepo2D`/`AudioTypeDocRepo3D`. See {@link VisualTypeDocRepo} for the pattern.
 * @typeParam D - Point type: `Point2` in 2D, `Point3` in 3D
 * @typeParam R - Rotation type: `number` (radians) in 2D, `Point4` (quaternion) in 3D
 */
export type AudioTypeDocRepo<D, R> = {
  /** The factory loading clips and creating sources. */
  factory: IAudioSourceComponentFactory<D, R>;
  /** The adapter's audio source component. */
  source: IAudioSourceComponent<D, R>;
  /** The adapter's decoded audio clip type. */
  clip: unknown;
};

/**
 * The visual, physics and audio type docs of one world together - the type parameter that ties
 * `GgWorld`, its entities and components to concrete adapters. Defined per dimension as
 * `Gg2dWorldTypeDocRepo`/`Gg3dWorldTypeDocRepo`.
 */
export type GgWorldTypeDocRepo<D, R> = {
  /** Types of the visual adapter. */
  vTypeDoc: VisualTypeDocRepo<D, R>;
  /** Types of the physics adapter. */
  pTypeDoc: PhysicsTypeDocRepo<D, R>;
  /** Types of the audio adapter. */
  aTypeDoc: AudioTypeDocRepo<D, R>;
};
// utility types to create world type doc by defining either vTypeDoc, pTypeDoc or aTypeDoc only
/**
 * A {@link GgWorldTypeDocRepo} with `vTypeDoc` replaced by `VTypeDoc`, the rest left at the base
 * types.
 */
export type GgWorldTypeDocVPatch<D, R, VTypeDoc extends VisualTypeDocRepo<D, R>> = Omit<
  GgWorldTypeDocRepo<D, R>,
  'vTypeDoc'
> & {
  vTypeDoc: VTypeDoc;
};
/**
 * A {@link GgWorldTypeDocRepo} with `pTypeDoc` replaced by `PTypeDoc`, the rest left at the base
 * types.
 */
export type GgWorldTypeDocPPatch<D, R, PTypeDoc extends PhysicsTypeDocRepo<D, R>> = Omit<
  GgWorldTypeDocRepo<D, R>,
  'pTypeDoc'
> & {
  pTypeDoc: PTypeDoc;
};
/**
 * A {@link GgWorldTypeDocRepo} with `aTypeDoc` replaced by `ATypeDoc`, the rest left at the base
 * types.
 */
export type GgWorldTypeDocAPatch<D, R, ATypeDoc extends AudioTypeDocRepo<D, R>> = Omit<
  GgWorldTypeDocRepo<D, R>,
  'aTypeDoc'
> & {
  aTypeDoc: ATypeDoc;
};

/**
 * The scene component types of one world: what `GgWorld.visualScene`, `physicsWorld` and
 * `audioScene` are typed as. An app world type can narrow them to an adapter's own classes, which
 * also drops the `null` (see `TypedGg2dWorld`/`TypedGg3dWorld`).
 */
export type GgWorldSceneTypeRepo<D, R, TypeDoc extends GgWorldTypeDocRepo<D, R> = GgWorldTypeDocRepo<D, R>> = {
  /** Type of `GgWorld.visualScene`; `null` for a world without rendering. */
  visualScene: IVisualSceneComponent<D, R, TypeDoc['vTypeDoc']> | null;
  /** Type of `GgWorld.physicsWorld`; `null` for a world without physics. */
  physicsWorld: IPhysicsWorldComponent<D, R, TypeDoc['pTypeDoc']> | null;
  /** Type of `GgWorld.audioScene`; `null` for a world without audio. */
  audioScene: IAudioSceneComponent<D, R, TypeDoc['aTypeDoc']> | null;
};
// utility types to create world scene type doc by defining either visualScene, physicsWorld or audioScene only
/**
 * A {@link GgWorldSceneTypeRepo} with `visualScene` typed as `VS`, the rest left at the base types.
 * Its `VTypeDoc` is constrained to the 2D visual type doc.
 */
export type GgWorldSceneTypeDocVPatch<
  D,
  R,
  VTypeDoc extends VisualTypeDocRepo2D,
  VS extends IVisualScene2dComponent<VTypeDoc> | null,
> = Omit<GgWorldSceneTypeRepo<D, R>, 'visualScene'> & { visualScene: VS };
/**
 * A {@link GgWorldSceneTypeRepo} with `physicsWorld` typed as `PW`, the rest left at the base
 * types.
 */
export type GgWorldSceneTypeDocPPatch<
  D,
  R,
  PTypeDoc extends PhysicsTypeDocRepo<D, R>,
  PW extends IPhysicsWorldComponent<D, R, PTypeDoc> | null,
> = Omit<GgWorldSceneTypeRepo<D, R>, 'physicsWorld'> & { physicsWorld: PW };
/**
 * A {@link GgWorldSceneTypeRepo} with `audioScene` typed as `AS`, the rest left at the base
 * types.
 */
export type GgWorldSceneTypeDocAPatch<
  D,
  R,
  ATypeDoc extends AudioTypeDocRepo<D, R>,
  AS extends IAudioSceneComponent<D, R, ATypeDoc> | null,
> = Omit<GgWorldSceneTypeRepo<D, R>, 'audioScene'> & { audioScene: AS };

// utility types to get type docs from world, can be used when defining custom entities
/** The {@link GgWorldTypeDocRepo} of world type `W`, e.g. for typing a custom entity. */
export type TypeDocOf<W extends GgWorld<any, any>> =
  W extends GgWorld<infer D, infer R, infer TypeDoc> ? TypeDoc : never;
/** The {@link GgWorldSceneTypeRepo} of world type `W`. */
export type SceneTypeDocOf<W extends GgWorld<any, any>> =
  W extends GgWorld<infer D, infer R, infer TypeDoc, infer SceneTypeDoc> ? SceneTypeDoc : never;

/**
 * What a world needs from the dev console (`GgStatic`, see `src/dev`) to register its commands.
 * World classes are handed it through `window.ggstatic` and never import anything from `dev/`.
 */
export type GgConsoleHost = {
  /**
   * Registers a console command for `world`, or a global one for `null`. `handler` resolves to the
   * text to print, `doc` is the help text, and `mutates` marks a command that changes world state
   * (checked against the world's `commandGuard` before it runs).
   */
  registerConsoleCommand: (
    world: GgWorld<any, any> | null,
    command: string,
    handler: (...args: string[]) => Promise<string>,
    doc?: string,
    mutates?: boolean,
  ) => void;
  /**
   * Creates the entity the `performance` command measures per-entity tick times with, averaging
   * over `samples` ticks and reporting at most `maxRows` rows.
   */
  createPerformanceMeter: (
    samples: number,
    maxRows: number,
  ) => IEntity & {
    hierarchy: boolean;
    readonly avgReport: { totalTime: number; entries: [string, number, number?][] };
    readonly peakReport: { totalTime: number; entries: [string, number, number?][] };
  };
};

/**
 * The base of every world (`Gg2dWorld`, `Gg3dWorld`): a world clock driving the entities' ticks, an
 * optional visual scene, physics world and audio scene, input, and the entities themselves. Each
 * world tick runs the entities with a `tickOrder` below `TickOrder.PHYSICS_SIMULATION`, then the
 * physics step, then the remaining entities, then the audio scene update.
 * @typeParam D - Point type: `Point2` in 2D, `Point3` in 3D
 * @typeParam R - Rotation type: `number` (radians) in 2D, `Point4` (quaternion) in 3D
 * @typeParam TypeDoc - The adapters' types (see {@link GgWorldTypeDocRepo})
 * @typeParam SceneTypeDoc - The scene component types (see {@link GgWorldSceneTypeRepo})
 */
export abstract class GgWorld<
  D,
  R,
  TypeDoc extends GgWorldTypeDocRepo<D, R> = GgWorldTypeDocRepo<D, R>,
  SceneTypeDoc extends GgWorldSceneTypeRepo<D, R, TypeDoc> = GgWorldSceneTypeRepo<D, R, TypeDoc>,
> {
  private static default_name_counter = 0;
  private static _documentWorlds: GgWorld<any, any>[] = [];
  /**
   * Emits every world as it is constructed, from the base class constructor - before a subclass
   * constructor has finished, so subclass fields may not be set yet. Used by the dev console.
   */
  static readonly worldCreated$: Subject<GgWorld<any, any>> = new Subject();

  /** Every world of the page that is not disposed, in creation order. Returns a copy. */
  static get documentWorlds(): GgWorld<any, any>[] {
    return [...GgWorld._documentWorlds];
  }

  /** The visual scene passed to the constructor, or `null` for a world that renders nothing. */
  public readonly visualScene: SceneTypeDoc['visualScene'];
  /** The physics world passed to the constructor, or `null` for a world without physics. */
  public readonly physicsWorld: SceneTypeDoc['physicsWorld'];
  /** The audio scene passed to the constructor, or `null` for a silent world. */
  public readonly audioScene: SceneTypeDoc['audioScene'];

  /**
   * The world's loader - assigned, and typed in full, by `Gg2dWorld`/`Gg3dWorld`. Declared here
   * only as far as the base class uses it: typing it as `LevelLoader<D, R, TypeDoc>` makes `GgWorld`
   * invariant in `TypeDoc` and breaks every `IEntity<any, any>` to `IEntity<D, R, TypeDoc>` use.
   */
  declare public readonly loader?: {
    dispose(): void;
    createAssetScope(): AssetScope;
    loadClip(url: string, options?: LoadTaskOptions): Promise<any>;
  };

  /**
   * The clock driving this world: its ticks run the entities and the physics step. Created stopped;
   * `start()` starts it, `pauseWorld()`/`resumeWorld()` pause and resume it. Its `timeScale` and
   * `maxTickDelta` apply to everything in the world; `createClock` makes clocks that follow it.
   */
  public readonly worldClock: PausableClock = new PausableClock(false);
  /**
   * The keyboard of this world, started on construction. Stopped while `inputEnabled` is `false`
   * and on `dispose()`. The built-in input controllers bind their keys to it.
   */
  public readonly keyboardInput: KeyboardInput = new KeyboardInput();
  /**
   * The gamepad of this world, polled on every frame while `inputEnabled` (also while the world is
   * paused). The built-in input controllers bind their keys and directions to it by default; see
   * `GamepadInput` for reading it directly.
   */
  public readonly gamepadInput: GamepadInput = new GamepadInput();

  private readonly _inputEnabled$: BehaviorSubject<boolean> = new BehaviorSubject<boolean>(true);

  /**
   * Whether this world reacts to the player. Switching it off stops `keyboardInput` (releasing
   * every held key) and `gamepadInput` (releasing what it holds), and with it everything that follows `inputEnabled$`: the built-in input
   * controllers stop their mouse and direction inputs and let go of pointer lock, and
   * `@gg-web-engine/mobile-controls` takes its touch overlay off the screen. The world itself keeps
   * running - this is independent of pausing. `ScreenManager` switches it off for the worlds of a
   * screen that has another screen on top of it. An input the app created itself (its own
   * `KeyboardInput`, a DOM listener) is not covered: gate it on `inputEnabled$`, or start and stop
   * it with `runWhileInputEnabled`.
   */
  public get inputEnabled(): boolean {
    return this._inputEnabled$.value;
  }

  public set inputEnabled(value: boolean) {
    // after dispose() the keyboard stays stopped: nothing listens for keys of a disposed world
    if (value === this._inputEnabled$.value || this.isDisposed) {
      return;
    }
    if (value) {
      this.keyboardInput.start();
      this.gamepadInput.start();
    } else {
      this.gamepadInput.stop();
      this.keyboardInput.stop();
    }
    this._inputEnabled$.next(value);
  }

  /** The current `inputEnabled` on subscription, then every change. Completes in `dispose()`. */
  public get inputEnabled$(): Observable<boolean> {
    return this._inputEnabled$.asObservable();
  }

  /**
   * Whether pausing this world is a local matter. `false` means its simulation is shared with
   * someone else (a network layer sets it while a session is joined), so freezing it here would
   * freeze or desync it for them: UI that pauses the game on the player's behalf must leave it
   * running. `ScreenManager` consults it whenever it would pause the world of a covered screen,
   * and follows a change while the screen stays covered (`localPauseAllowed$`): the world resumes
   * when a session is joined under an open menu, and pauses when the session ends.
   * `pauseWorld()` itself does not consult it - it stays the explicit, unconditional call.
   */
  public get localPauseAllowed(): boolean {
    return this._localPauseAllowed$.value;
  }

  public set localPauseAllowed(value: boolean) {
    if (value !== this._localPauseAllowed$.value) {
      this._localPauseAllowed$.next(value);
    }
  }

  private readonly _localPauseAllowed$ = new BehaviorSubject<boolean>(true);

  /** The current `localPauseAllowed` on subscription, then every change. Completes in `dispose()`. */
  public get localPauseAllowed$(): Observable<boolean> {
    return this._localPauseAllowed$.asObservable();
  }

  /**
   * When `true`, this world pauses itself automatically while the document/tab is hidden
   * (`document.visibilitychange`, checked via `document.hidden`) and resumes itself once visible
   * again - but only if the world wasn't already paused by app code at the moment it went hidden.
   * A world the app paused itself stays paused across a hide/show cycle; this flag never resumes
   * it. Defaults to `false`. The subscription is set up in `init()` and torn down in `dispose()`;
   * on a host with no `document` (e.g. a non-browser/jsdom-less test harness) this is a no-op -
   * nothing ever gets paused/resumed by visibility regardless of this flag.
   */
  public readonly pauseWhenHidden: boolean;

  private readonly _visibility$: Subject<boolean> = new Subject<boolean>();

  /**
   * Emits the document/tab's visibility state (`true` = visible, `false` = hidden) every time it
   * changes, regardless of `pauseWhenHidden` - apps can subscribe directly (e.g. to mute audio, or
   * drop network updates while hidden) without opting into the auto-pause behavior. On a host with
   * no `document` (jsdom-less tests, non-browser hosts) this simply never emits - a safe no-op
   * fallback rather than throwing.
   */
  public readonly visibility$: Observable<boolean> = this._visibility$.asObservable();

  private visibilityChangeListener: (() => void) | null = null;
  // set exactly when pauseWhenHidden's own visibilitychange handler is the one that paused the
  // world - so its own "visible again" branch only ever resumes a world *it* paused, never one the
  // app paused itself independently
  private pausedByVisibility: boolean = false;
  private isDisposed: boolean = false;

  /**
   * @internal Takes over a pause `pauseWhenHidden` made: the world no longer resumes itself when
   * the tab is shown again, whoever called this resumes it. Returns whether there was such a pause.
   * Used by a screen covering the world, so a menu opened for a hidden tab keeps the game paused.
   */
  public adoptVisibilityPause(): boolean {
    const adopted = this.pausedByVisibility;
    this.pausedByVisibility = false;
    return adopted;
  }

  /**
   * @internal The reverse of {@link adoptVisibilityPause}, for a caller about to resume the world:
   * while the tab is hidden and `pauseWhenHidden` is on, the pause stays, and the world resumes
   * itself once the tab is shown. Returns whether the pause was handed over (the caller must then
   * not resume the world).
   */
  public handVisibilityPauseBack(): boolean {
    if (
      !this.pauseWhenHidden ||
      !this.visibilityChangeListener ||
      document.visibilityState !== 'hidden' ||
      !this.isPaused
    ) {
      return false;
    }
    this.pausedByVisibility = true;
    return true;
  }

  /**
   * When set, `physicsWorld.simulate()` is driven by a fixed-timestep accumulator instead of the
   * raw per-tick delta - see the constructor's `fixedPhysicsStep` argument doc for the full
   * semantics.
   */
  public readonly fixedPhysicsStep?: number;

  /**
   * Spiral-of-death guard for the `fixedPhysicsStep` accumulator: the most `simulate()` calls one
   * world tick is allowed to make before the remaining accumulated time is dropped instead of
   * carried over. Only meaningful when `fixedPhysicsStep` is set. Defaults to 8.
   */
  public readonly maxPhysicsStepsPerTick: number;

  // Leftover, not-yet-simulated tick time, in ms, when `fixedPhysicsStep` is set - see the tick
  // loop in `init()`.
  private physicsAccumulator: number = 0;

  /**
   * Name of the world, used in warnings and by the dev console. Defaults to `w0x` followed by a
   * process-wide counter in hex (`w0x0`, `w0x1`, ...).
   */
  public name: string = 'w0x' + (GgWorld.default_name_counter++).toString(16);

  /**
   * Consulted by every level JSON `events` binding (see `LevelLoader.createEntity`) right before it
   * runs its blueprint: `false` skips that run. Defaults to always `true`, so single-player
   * behavior is unaffected. A network layer installs a rule here while a session is joined, so a
   * gameplay-consequential binding (a coin's trigger removing the coin, say) runs on exactly the one
   * peer holding authority over the event instead of on every peer, and restores the default on
   * leave.
   * @param entity - The entity the binding is attached to (the one whose observable fired)
   * @param eventName - Name of the observable property that fired, e.g. `"onEntityEntered"`
   * @param payload - The value the observable emitted
   */
  public eventAuthority: (entity: IEntity, eventName: string, payload: unknown) => boolean = () => true;

  /**
   * Consulted by the dev console before running one of this world's commands registered as mutating
   * (`mutates: true`, see `GgStatic.registerConsoleCommand`): a returned string rejects the command
   * with that reason, `null` lets it run. `null` (the default) means no guard. A network layer
   * installs one while a session is joined, since a local-only edit of shared world state would
   * silently desync peers. A local guardrail, not a trust boundary.
   */
  public commandGuard: ((command: string, args: string[]) => string | null) | null = null;

  /**
   * Every entity in this world, nested ones included - a flat list in the order they were added.
   * Kept by `addEntity`/`removeEntity`; don't modify it directly.
   */
  readonly children: IEntity[] = [];

  private _isBeforePhysicsStep: boolean = false;

  /**
   * `true` from the start of a world tick until its physics step (`physicsWorld.simulate`, or where
   * it would run in a world without physics) is done: while the entities ticking before
   * `TickOrder.PHYSICS_SIMULATION` run, and during the step itself (collision and trigger
   * callbacks). `false` for the rest of the tick and between ticks.
   */
  protected get isBeforePhysicsStep(): boolean {
    return this._isBeforePhysicsStep;
  }

  /**
   * Runs once per world tick, right after the physics step (every fixed substep of it) and before
   * the entities ticking after `TickOrder.PHYSICS_SIMULATION` - before the transforms are bound and
   * anything is rendered. Runs in a world without physics too. Does nothing by default.
   */
  protected onPhysicsStepped(): void {}

  // the same as children, but sorted by tick order. Copy-on-write: addEntity/unregisterEntity assign
  // a new array instead of changing this one, so a tick walks the array it started with and an
  // entity added or removed mid-tick can't shift another one past (or back under) the loop's index
  protected tickListeners: IEntity[] = [];
  // name -> entity index over every entity in `children`, kept in sync by addEntity/removeEntity/
  // renameEntity/dispose - backs getEntityByName and enforces world-wide name uniqueness
  private readonly entitiesByName: Map<string, IEntity> = new Map();

  /** The renderer entities in this world, in tick order. Returns a new array on every read. */
  public get renderers(): IRendererEntity<D, R>[] {
    return this.tickListeners.filter(e => e instanceof IRendererEntity) as IRendererEntity<D, R>[];
  }

  // events
  /** Emits at the start of every world tick, before any entity ticks. Completes in `dispose()`. */
  public readonly tickStarted$: Subject<void> = new Subject<void>();
  /**
   * Emits right before each active entity receives its tick, and `'PHYSICS_WORLD'` right before the
   * physics step (once per world tick, however many fixed substeps it runs). Completes in
   * `dispose()`.
   */
  public readonly tickForwardTo$: Subject<IEntity | 'PHYSICS_WORLD'> = new Subject<IEntity | 'PHYSICS_WORLD'>();
  /**
   * Emits right after each active entity's tick, and `'PHYSICS_WORLD'` right after the physics step
   * (once per world tick, however many fixed substeps it ran) - the place to read the simulated
   * state before the post-physics entities tick. Completes in `dispose()`.
   */
  public readonly tickForwardedTo$: Subject<IEntity | 'PHYSICS_WORLD'> = new Subject<IEntity | 'PHYSICS_WORLD'>();
  /** Emits `true` when the world clock pauses and `false` when it resumes. */
  public readonly paused$: Subject<boolean> = new Subject<boolean>();
  /** Emits once at the end of `dispose()`, after everything was released, then completes. */
  public readonly disposed$: Subject<void> = new Subject<void>();

  // emits `entity` once its spawn has fully succeeded - see `addEntity`'s own doc for exactly when
  private readonly _entityAdded$: Subject<IEntity> = new Subject<IEntity>();
  // emits `entity` once it has been fully removed - see `removeEntity`'s own doc for exactly when
  private readonly _entityRemoved$: Subject<IEntity> = new Subject<IEntity>();

  /**
   * Emits an entity once its spawn into this world has fully succeeded: after `IEntity.onSpawned`
   * has returned without throwing, so `entity.world` is already set and every one of its components
   * has already had `addToWorld` called - i.e. it's fully usable at the point of emission, not just
   * registered. A nested entity spawned as part of `onSpawned`'s own cascade (a child of an entity
   * passed to `addEntity`, added via `addChildren` before the parent itself is spawned) emits its
   * own event too, at the point its own nested `addEntity` call succeeds - which happens before the
   * parent's own event, since the parent's `onSpawned` (and so its own success) only completes once
   * every child has already finished spawning.
   *
   * Never emits for an `addEntity` call that throws (a name collision, or a component/child failing
   * partway through the atomic spawn - see `addEntity`'s own doc) - rolled-back entities never
   * successfully attached to anything, so there is nothing to report. Completes in `dispose()`.
   */
  public get entityAdded$(): Observable<IEntity> {
    return this._entityAdded$.asObservable();
  }

  /**
   * Emits an entity once it has been fully removed from this world: after `IEntity.onRemoved` has
   * returned, so `entity.world` is already `null` again and every component has already had
   * `removeFromWorld` called. A nested entity removed as part of `onRemoved`'s own cascade (a child
   * of the entity passed to `removeEntity`) emits its own event too, before the parent's own event,
   * mirroring `entityAdded$`'s nested-cascade ordering.
   *
   * Does not fire for an entity torn down by `dispose()` itself (top-level children there are torn
   * down directly via `onRemoved`/`dispose`, not via `removeEntity` - the world itself is going
   * away, so there is nothing left to notify) - only `entityAdded$`/`entityRemoved$` themselves
   * completing there matters. Completes in `dispose()`.
   */
  public get entityRemoved$(): Observable<IEntity> {
    return this._entityRemoved$.asObservable();
  }

  protected constructor(args: {
    visualScene?: SceneTypeDoc['visualScene'];
    physicsWorld?: SceneTypeDoc['physicsWorld'];
    audioScene?: SceneTypeDoc['audioScene'];
    /**
     * Upper bound, in milliseconds, on any single tick delta this world's `worldClock` (and
     * therefore every entity's `tick$` and `physicsWorld.simulate`) ever sees - forwarded straight
     * to `worldClock.maxTickDelta`. Defaults to `PausableClock`'s own default (250ms) when omitted;
     * pass `0` to disable clamping entirely. See `PausableClock.maxTickDelta`'s own doc for what
     * clamping does to `elapsedTime`.
     */
    maxTickDelta?: number;
    /**
     * When `true`, this world pauses itself while the document/tab is hidden and resumes itself
     * when it becomes visible again (unless the app had already paused it itself) - see
     * `GgWorld.pauseWhenHidden`'s own doc. Defaults to `false`.
     */
    pauseWhenHidden?: boolean;
    /**
     * Opt-in fixed physics timestep, in milliseconds. Left `undefined` (the default), the tick
     * loop keeps its original behavior: `physicsWorld.simulate(delta)` is called exactly once per
     * world tick, with that tick's own (variable) delta. Set to a value, the tick loop instead
     * accumulates each tick's delta and calls `physicsWorld.simulate(fixedPhysicsStep)` as many
     * times as fit in the accumulator (0 or more - a tick faster than `fixedPhysicsStep` may call
     * `simulate` zero times, letting time accumulate across ticks), carrying any leftover
     * fractional time over to the next tick. This gives the physics engine a constant, reproducible
     * step size regardless of the actual frame rate, at the cost of it running zero, one, or
     * several times within a single rendered frame. `maxPhysicsStepsPerTick` bounds how many of
     * those calls a single world tick can make.
     */
    fixedPhysicsStep?: number;
    /**
     * Spiral-of-death guard for `fixedPhysicsStep`: the most `simulate()` calls one world tick may
     * make before the rest of that tick's accumulated time is dropped instead of carried over to
     * the next tick (e.g. after the tab was backgrounded and comes back with a huge delta). Only
     * meaningful when `fixedPhysicsStep` is set. Defaults to 8. `PausableClock`'s own bounded tick
     * delta (`maxTickDelta`, where available) is a complementary safeguard at the clock level -
     * this cap is what keeps a single tick's physics work bounded even if an oversized delta
     * reaches `GgWorld` anyway.
     */
    maxPhysicsStepsPerTick?: number;
  }) {
    this.visualScene = args.visualScene || null;
    this.physicsWorld = args.physicsWorld || null;
    this.audioScene = args.audioScene || null;
    if (args.maxTickDelta !== undefined) {
      this.worldClock.maxTickDelta = args.maxTickDelta;
    }
    this.pauseWhenHidden = args.pauseWhenHidden ?? false;
    this.fixedPhysicsStep = args.fixedPhysicsStep;
    this.maxPhysicsStepsPerTick = args.maxPhysicsStepsPerTick ?? 8;
    this.keyboardInput.start();
    this.gamepadInput.start();
    if ((window as any).ggstatic) {
      this.registerConsoleCommands((window as any).ggstatic);
    } else {
      this.onGgStaticInitialized = this.onGgStaticInitialized.bind(this);
      window.addEventListener('ggstatic_added', this.onGgStaticInitialized);
    }
    this.worldClock.paused$.subscribe(this.paused$);
    this.worldClock.paused$.subscribe(paused => this.audioScene?.setPaused?.(paused));
    // nothing of the world is heard before its first tick: sources started while the world loads
    // (autoplay loops of spawned entities) would play at once, before anything is in place
    this.audioScene?.holdUntilUpdate?.();
    GgWorld._documentWorlds.push(this);
    GgWorld.worldCreated$.next(this);
  }

  // the one in-flight/settled `init()` run - a second `init()` call returns it instead of
  // initializing the scenes again and subscribing the tick loop a second time
  private initPromise: Promise<void> | null = null;
  private _initialized: boolean = false;

  /** `true` once `init()` has resolved: every scene/physics world passed in is ready to use. */
  public get isInitialized(): boolean {
    return this._initialized;
  }

  /**
   * Initializes the visual scene, physics world and audio scene (loading a physics engine's WASM
   * build, for one) and hooks the world clock up to them. Await it before using anything the scenes
   * provide: factories, `addRenderer`, `addPrimitiveRigidBody`, the loader. Calling it again returns
   * the same promise; a failed initialization can be retried.
   *
   * @example
   * ```ts
   * import { Gg3dWorld } from '@gg-web-engine/core';
   * import { ThreeSceneComponent } from '@gg-web-engine/three';
   * import { AmmoWorldComponent } from '@gg-web-engine/ammo';
   *
   * const world = new Gg3dWorld({ visualScene: new ThreeSceneComponent(), physicsWorld: new AmmoWorldComponent() });
   * await world.init();
   * // now safe: world.visualScene.factory, world.physicsWorld.factory, world.loader.loadLevel(...)
   * ```
   */
  public init(): Promise<void> {
    if (!this.initPromise) {
      const promise = this.initOnce().then(
        () => {
          this._initialized = true;
        },
        e => {
          // let a retry start from scratch (e.g. after a transient WASM fetch failure)
          if (this.initPromise === promise) {
            this.initPromise = null;
          }
          if (this.visibilityChangeListener) {
            document.removeEventListener('visibilitychange', this.visibilityChangeListener);
            this.visibilityChangeListener = null;
          }
          throw e;
        },
      );
      this.initPromise = promise;
    }
    return this.initPromise;
  }

  private async initOnce(): Promise<void> {
    if (typeof document !== 'undefined') {
      this.visibilityChangeListener = () => {
        const visible = document.visibilityState !== 'hidden';
        this._visibility$.next(visible);
        if (this.pauseWhenHidden) {
          if (!visible) {
            if (!this.isPaused) {
              this.pausedByVisibility = true;
              this.pauseWorld();
            }
          } else if (this.pausedByVisibility) {
            this.pausedByVisibility = false;
            this.resumeWorld();
          }
        }
      };
      document.addEventListener('visibilitychange', this.visibilityChangeListener);
    }
    const initPromises = [];
    if (this.visualScene) {
      initPromises.push(this.visualScene.init());
    }
    if (this.physicsWorld) {
      initPromises.push(this.physicsWorld.init());
    }
    if (this.audioScene) {
      initPromises.push(this.audioScene.init());
    }
    await Promise.all(initPromises);
    const forwardTick = (listener: IEntity, elapsed: number, delta: number) => {
      // `world` check: removed earlier in this tick, but still in the tick's snapshot
      if (listener.world === this && listener.active) {
        this.tickForwardTo$.next(listener);
        listener.tick$.next([elapsed, delta]);
        this.tickForwardedTo$.next(listener);
      }
    };
    this.worldClock.tick$.subscribe(([elapsed, delta]) => {
      this._isBeforePhysicsStep = true;
      // entities added during this tick start on the next one
      const listeners = this.tickListeners;
      let i = 0;
      // cleared even if a tick listener or the physics step throws: left set, it would hold every
      // later `Gg3dWorld.switchFrame` back for a physics step
      try {
        this.tickStarted$.next();
        // emit tick to all entities with tick order < GGTickOrder.PHYSICS_SIMULATION
        for (i; i < listeners.length; i++) {
          if (listeners[i].tickOrder >= TickOrder.PHYSICS_SIMULATION) {
            break;
          }
          forwardTick(listeners[i], elapsed, delta);
        }
        // run physics simulation - tickForwardTo$/tickForwardedTo$('PHYSICS_WORLD') fire exactly
        // once per world tick either way, wrapping the whole fixed-step batch below rather than each
        // individual simulate() call, so a hook listening for them can't tell how many substeps ran.
        if (this.physicsWorld) {
          this.tickForwardTo$.next('PHYSICS_WORLD');
          if (this.fixedPhysicsStep !== undefined) {
            this.physicsAccumulator += delta;
            let steps = 0;
            while (this.physicsAccumulator >= this.fixedPhysicsStep && steps < this.maxPhysicsStepsPerTick) {
              this.physicsWorld.simulate(this.fixedPhysicsStep);
              this.physicsAccumulator -= this.fixedPhysicsStep;
              steps++;
            }
            if (steps >= this.maxPhysicsStepsPerTick && this.physicsAccumulator >= this.fixedPhysicsStep) {
              // spiral-of-death guard: this tick alone accumulated more time than
              // maxPhysicsStepsPerTick fixed steps can consume (e.g. a huge delta from a
              // backgrounded tab) - drop the rest rather than let the debt grow tick over tick.
              warnOnce(
                `GgWorld "${this.name}": fixedPhysicsStep accumulator exceeded maxPhysicsStepsPerTick ` +
                  `(${this.maxPhysicsStepsPerTick}) in one tick - dropping the remaining accumulated time`,
              );
              this.physicsAccumulator = 0;
            }
          } else {
            this.physicsWorld.simulate(delta);
          }
          this.tickForwardedTo$.next('PHYSICS_WORLD');
        }
      } finally {
        this._isBeforePhysicsStep = false;
      }
      this.onPhysicsStepped();
      // emit tick to all remained entities
      for (i; i < listeners.length; i++) {
        forwardTick(listeners[i], elapsed, delta);
      }
      // update the audio listener (and, for adapters with no native distance panning, every
      // living spatial source) from whatever entities moved this frame - see
      // IAudioSceneComponent.update's doc for why this runs last
      if (this.audioScene) {
        this.audioScene.update(elapsed, delta);
      }
    });
  }

  /**
   * Starts the world clock: from now on every frame ticks the entities and steps the physics world.
   * Call it once, after `init()` and after the initial content is in place;
   * `pauseWorld()`/`resumeWorld()` stop and continue time afterwards. A world paused before
   * `start()` (also by `pauseWhenHidden` while it loads) starts paused. Nothing ticks until `init()`
   * has resolved; starting a world whose `init()` was never called logs a warning.
   *
   * @example
   * ```ts
   * await world.init();
   * await world.loader.loadLevel(levelJson, 'Level');
   * world.start();
   *
   * world.keyboardInput.bind('KeyP').subscribe(down => {
   *   if (down) world.isPaused ? world.resumeWorld() : world.pauseWorld();
   * });
   * ```
   */
  public start() {
    if (!this.initPromise) {
      console.warn(
        `GgWorld "${this.name}": start() was called before init(), so nothing will tick (no entity ` +
          `updates, no physics, no rendering) until the world is initialized. Call \`await world.init()\` ` +
          `before \`world.start()\`.`,
      );
    }
    this.worldClock.start();
  }

  /**
   * Pauses the world clock: nothing ticks (no entity updates, physics or rendering) until
   * `resumeWorld()`. Emits `paused$`, and pauses the audio scene if it supports pausing. Before
   * `start()` it makes the world start paused; on a paused world it does nothing. Does not consult
   * `localPauseAllowed`.
   */
  public pauseWorld() {
    this.worldClock.pause();
  }

  /** Resumes a world paused by `pauseWorld()`; time continues from where it was paused. */
  public resumeWorld() {
    this.worldClock.resume();
  }

  /** `true` while the world clock is started and not paused. */
  public get isRunning(): boolean {
    return this.worldClock.isRunning;
  }

  /** `true` while the world clock is paused. */
  public get isPaused(): boolean {
    return this.worldClock.isPaused;
  }

  /**
   * World time in milliseconds since `start()`: the time of the world clock's last tick (the sum of
   * every tick delta), so it doesn't move between ticks and every entity reads the same value in a
   * tick. Scaled by the clock's `timeScale`, frozen while paused, and short of wall-clock time by
   * every tick delta clamped to `maxTickDelta`.
   */
  public get worldTime(): number {
    return this.worldClock.elapsedTime;
  }

  /**
   * Creates a clock that follows this world's clock: it ticks only on world ticks, so it stops
   * while the world is paused and runs at the world's time scale. It has a pause and time scale of
   * its own on top.
   * @param autoStart - Start the new clock at once
   */
  public createClock(autoStart: boolean): PausableClock {
    return new PausableClock(autoStart, this.worldClock);
  }

  /**
   * Releases everything the world holds: its entities, the loader's cached assets, then the
   * physics, visual and audio scenes. A step that throws doesn't stop the ones after it; the first
   * error is rethrown once every step has run. A second call does nothing.
   */
  public dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    if ((window as any).ggstatic) {
      (window as any).ggstatic.deregisterWorldCommands(this);
    } else {
      window.removeEventListener('ggstatic_added', this.onGgStaticInitialized);
    }
    if (this.visibilityChangeListener) {
      document.removeEventListener('visibilitychange', this.visibilityChangeListener);
      this.visibilityChangeListener = null;
    }
    this.worldClock.stop();
    this.gamepadInput.stop();
    this.keyboardInput.stop();
    this.tickStarted$.complete();
    this.tickForwardTo$.complete();
    this.tickForwardedTo$.complete();
    this._entityAdded$.complete();
    this._entityRemoved$.complete();
    this._inputEnabled$.complete();
    this._localPauseAllowed$.complete();
    // one failing step must not leave the rest unreleased (an open AudioContext, a GL context):
    // every step runs, and the first error is rethrown at the end
    const errors: unknown[] = [];
    const step = (release: () => void) => {
      try {
        release();
      } catch (e) {
        errors.push(e);
      }
    };
    for (let i = 0; i < this.children.length; i++) {
      const child = this.children[i];
      step(() => child.onRemoved());
      step(() => child.dispose());
    }
    this.children.splice(0, this.children.length);
    this.tickListeners = [];
    this.entitiesByName.clear();
    // cached assets go after the entities made from them, and before the scenes they belong to
    step(() => this.loader?.dispose());
    step(() => this.physicsWorld?.dispose());
    step(() => this.visualScene?.dispose());
    step(() => this.audioScene?.dispose());
    const index = GgWorld._documentWorlds.indexOf(this);
    if (index >= 0) {
      GgWorld._documentWorlds.splice(index, 1);
    }
    this.disposed$.next();
    this.disposed$.complete();
    if (errors.length) {
      throw errors[0];
    }
  }

  /**
   * Creates a primitive shape as both a display object and a rigid body, wraps them in an entity and
   * adds it to the world. The descriptor and material types are defined by `Gg2dWorld`/`Gg3dWorld`.
   * @returns The entity, already added to the world
   */
  abstract addPrimitiveRigidBody(
    descr: unknown, // type defined in subclasses
    position?: D,
    rotation?: R,
    material?: unknown, // type defined in subclasses
  ): IPositionable<D, R> & IRenderableEntity<D, R, TypeDoc>;

  // Nesting depth of the addEntity call chain currently in progress - `onSpawned` cascades into
  // `addEntity` for every child, and the subtree-wide name validation only needs to run once, at
  // the outermost call, since it already covered every descendant.
  private addEntityDepth = 0;

  /**
   * Add `entity` (and, cascading through `IEntity.onSpawned`, every entity nested under it) to
   * this world. Atomic: either the whole subtree ends up spawned, or nothing changes. Every name in
   * the subtree is validated up front, before any component/child is touched, so a collision
   * (with an entity already in the world, or between two entities within the subtree itself)
   * throws without the entity's bodies or display objects ever reaching the native scenes - and
   * should spawning still throw partway for any other reason, whatever was already registered is
   * rolled back before the error propagates. Emits `entityAdded$` for `entity` once its own spawn
   * has fully succeeded - see that getter's own doc for the nested-cascade emission order.
   * @param entity - The entity to add; a no-op if it's already a member of this world
   * @throws if `entity` has already been disposed (see `IEntity.dispose()`/`disposed`) - every
   * component it owns has already freed its native resources, so nothing about it is valid to
   * attach to a world's native scenes again
   * @throws if `entity` or any of its descendants carries a name already in use by another entity
   * in this world, or shared by two entities of the subtree
   *
   * @example
   * ```ts
   * import { OrbitCameraController } from '@gg-web-engine/core';
   *
   * // built-in controllers and any app-defined IEntity subclass go through addEntity
   * const orbit = new OrbitCameraController(renderer);
   * world.addEntity(orbit);
   * // names are unique world-wide: find it again from anywhere
   * orbit.name = 'CameraControl';
   * world.getEntityByName<OrbitCameraController>('CameraControl').active = false;
   * ```
   */
  public addEntity(entity: IEntity): void {
    if (entity.disposed) {
      throw new Error('Cannot add entity - it has already been disposed');
    }
    if (entity.world === this) {
      // Already a member of this world - e.g. reparented (via addChildren) after having been
      // added directly, as level-loaded entities are. Not an error: just a no-op, since
      // addChildren already updated the parent/children bookkeeping before calling back in here.
      return;
    }
    if (entity.world) {
      warnOnce('Trying to spawn entity, which is already spawned');
      return;
    }
    if (this.addEntityDepth === 0) {
      this.assertSubtreeNamesAvailable(entity);
    } else {
      // nested call (a child being cascaded into from its parent's onSpawned) - the subtree was
      // already validated by the outermost call, but a child spawned dynamically from within an
      // onSpawned hook wasn't part of that snapshot, so still check the entity itself
      this.assertNameAvailable(entity, entity.name);
    }
    this.entitiesByName.set(entity.name, entity);
    this.children.push(entity);
    this.tickListeners = [...this.tickListeners, entity].sort((l1, l2) => l1.tickOrder - l2.tickOrder);
    this.addEntityDepth++;
    try {
      entity.onSpawned(this);
    } catch (e) {
      // roll back to exactly the state before this call. IEntity.onSpawned already undoes its own
      // component/child loop and resets `entity.world` back to null before rethrowing, so by the
      // time a failure from that loop reaches here there is nothing left to detach - only
      // unregistering `entity` itself from this world's bookkeeping remains. The one case where
      // `entity.world` is still `this` here is a subclass override that calls `super.onSpawned()`
      // (which fully succeeded) and then throws afterward - there, everything genuinely is attached,
      // so the full `removeEntity`/`onRemoved` teardown is the correct, not merely defensive, path.
      // (cast: TS still has `entity.world` narrowed to `null` from the guard above)
      if ((entity.world as unknown) === this) {
        this.removeEntity(entity);
      } else {
        this.unregisterEntity(entity);
      }
      throw e;
    } finally {
      this.addEntityDepth--;
    }
    this.maybeBindAudioListener(entity);
    this._entityAdded$.next(entity);
  }

  /**
   * Throw if `name` can't be given to `entity` in this world, i.e. another entity already holds it.
   */
  private assertNameAvailable(entity: IEntity, name: string): void {
    const existing = this.entitiesByName.get(name);
    if (existing && existing !== entity) {
      throw new Error(`Cannot add entity - name "${name}" is already in use by another entity in this world`);
    }
  }

  /**
   * Throw if `root` or any entity nested under it (at any depth) carries a name that is already in
   * use in this world or that another entity of the same subtree also carries - checked before any
   * of them is registered, so a failing `addEntity` never leaves a partially-spawned subtree behind.
   */
  private assertSubtreeNamesAvailable(root: IEntity): void {
    const seen = new Map<string, IEntity>();
    const stack: IEntity[] = [root];
    while (stack.length) {
      const entity = stack.pop()!;
      if (entity.world) {
        // a descendant already spawned somewhere is never (re-)registered by this call - in this
        // world it keeps its registration (merely being reparented), in another world the nested
        // addEntity warns and skips it - so there is nothing to validate for it or anything under it
        continue;
      }
      this.assertNameAvailable(entity, entity.name);
      const sibling = seen.get(entity.name);
      if (sibling && sibling !== entity) {
        throw new Error(
          `Cannot add entity - name "${entity.name}" is used by more than one entity within the entity tree being added`,
        );
      }
      seen.set(entity.name, entity);
      stack.push(...entity.children);
    }
  }

  private unregisterEntity(entity: IEntity): void {
    const childIndex = this.children.indexOf(entity);
    if (childIndex >= 0) {
      this.children.splice(childIndex, 1);
    }
    if (this.tickListeners.includes(entity)) {
      this.tickListeners = this.tickListeners.filter(listener => listener !== entity);
    }
    if (this.entitiesByName.get(entity.name) === entity) {
      this.entitiesByName.delete(entity.name);
    }
  }

  /**
   * Removes `entity` (and everything nested under it) from this world: its bodies and display
   * objects leave the native scenes and it stops ticking. Emits `entityRemoved$`.
   * @param entity - The entity to remove; nothing happens if it isn't in a world
   * @param dispose - Also free its native resources (meshes, bodies, textures it owns). Leave it
   * `false` to add the same entity again later with `addEntity`; a disposed entity can't be re-added.
   * @throws if `entity` belongs to another world
   *
   * @example
   * ```ts
   * const crate = world.addPrimitiveRigidBody({
   *   shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } },
   *   body: { mass: 1 },
   * });
   * world.removeEntity(crate); // hidden for now, can come back with world.addEntity(crate)
   * world.addEntity(crate);
   * world.removeEntity(crate, true); // gone for good
   * ```
   */
  public removeEntity(entity: IEntity, dispose = false): void {
    if (entity.world) {
      if (entity.world !== this) {
        throw new Error('Entity is not a part of this world');
      }
      this.unregisterEntity(entity);
      entity.onRemoved();
      this._entityRemoved$.next(entity);
    }
    if (dispose) {
      entity.dispose();
    }
  }

  /**
   * Update this world's name index to reflect `entity` being renamed to `newName` - called by
   * `IEntity`'s own `name` setter, not meant to be called directly. Validates uniqueness the same
   * way `addEntity` does.
   * @param entity - The entity being renamed, still reporting its *old* `name` at this point
   * @param newName - The name it's about to be renamed to
   * @throws if another entity in this world already has `newName`
   */
  public renameEntity(entity: IEntity, newName: string): void {
    if (newName === entity.name) {
      return;
    }
    const existing = this.entitiesByName.get(newName);
    if (existing && existing !== entity) {
      throw new Error(
        `Cannot rename entity "${entity.name}" to "${newName}" - name already in use by another entity in this world`,
      );
    }
    this.entitiesByName.delete(entity.name);
    this.entitiesByName.set(newName, entity);
  }

  /**
   * Find an entity anywhere in the world by name - an O(1) lookup backed by an index kept in sync
   * by `addEntity`/`removeEntity`/`renameEntity`, covering every entity ever added via `addEntity`
   * (nested entities included - `addChildren`/`onSpawned` cascade into it too); to search inside
   * one particular entity's own subtree instead, use `IEntity.getChildEntityByName`. Names are
   * enforced unique world-wide - `addEntity` and the `name` setter both throw on a collision - so
   * there is never more than one match to choose between.
   * @param name - The entity's `name`
   * @returns The entity with that name
   * @throws if no entity in the world has that name
   */
  public getEntityByName<T extends IEntity = IEntity>(name: string): T {
    const found = this.entitiesByName.get(name);
    if (!found) {
      throw new Error(`No entity named "${name}" found in the world`);
    }
    return found as T;
  }

  /**
   * The entity named `name` in this world, created with `factory` and added on the first call - for
   * one-per-world services several entities share (one skid-mark mesh for every car, one particle
   * pool, a director), which every user gets with the same call instead of an app-side
   * `WeakMap<world, entity>`. The name is the key: the created entity is renamed to `name` before
   * it is added, whatever name `factory` gave it. Only what is in the world now counts - after the
   * entity has been removed (e.g. with the level that brought it), the next call creates a new one.
   * @param name - The world-unique name the entity is (or will be) registered under
   * @param factory - Builds the entity when there is none named `name`; called at most once per
   * call, never for an existing one. Must return an entity that is not in a world.
   * @param type - The class the entity must be an instance of. With it, an existing entity of
   * another class throws instead of being returned; without it the existing entity is returned as
   * whatever it is, unchecked. Any class works, an abstract one or one with a private constructor
   * included.
   * @returns The existing entity, or the one `factory` built, now spawned in this world
   * @throws if `type` is given and the existing entity named `name` is not an instance of it
   * @throws if `factory` returns an entity that is already in a world, or adding it fails (a name
   * inside its subtree is taken, say) - a created entity that could not be added is disposed
   *
   * @example
   * ```ts
   * class SkidMarks extends Entity3d {
   *   static readonly entityTypeName: string = 'SkidMarks';
   *   static of(world: Gg3dWorld): SkidMarks {
   *     return world.getOrAddEntity('SkidMarks', () => new SkidMarks(), SkidMarks);
   *   }
   *   // ...
   * }
   *
   * // from every car, however many there are:
   * SkidMarks.of(world).addMark(wheelPosition);
   * ```
   */
  public getOrAddEntity<T extends IEntity>(name: string, factory: () => T, type?: Function & { prototype: T }): T {
    const existing = this.entitiesByName.get(name);
    if (existing) {
      if (type && !(existing instanceof type)) {
        throw new Error(
          `Entity "${name}" already exists in this world but is not an instance of the requested class - give the per-world entity a name no other entity uses`,
        );
      }
      return existing as T;
    }
    const entity = factory();
    if (entity.world) {
      throw new Error(`getOrAddEntity("${name}"): the factory returned an entity that is already in a world`);
    }
    try {
      entity.name = name;
      this.addEntity(entity);
    } catch (e) {
      entity.dispose();
      throw e;
    }
    return entity;
  }

  /**
   * Auto-bind `audioScene`'s listener the first time this world ends up with exactly one
   * renderer, so a single-camera app never has to call `setActiveListener` itself. Deliberately
   * does *not* guess once a second renderer shows up (e.g. a portal/minimap camera, or a second
   * split-screen player) - it warns instead, since silently picking one would be a much harder
   * bug to notice than an explicit console warning naming every renderer present.
   */
  private autoBoundListener: IPositionable<D, R> | null = null;

  private maybeBindAudioListener(entity: IEntity): void {
    if (!this.audioScene || !(entity instanceof IRendererEntity)) {
      return;
    }
    // `activeListener` no longer being the object we last auto-bound means the app has since
    // called `setActiveListener` itself (explicitly choosing one, or explicitly clearing it back
    // to null isn't possible to distinguish from "never set" here, but that's fine - see below).
    // Once that's happened, it's app-owned from then on: never touched or warned about again, no
    // matter how many renderers show up or get swapped out afterwards. Comparing against the
    // actual last-bound reference (rather than a plain "did we ever auto-bind" flag) is what lets
    // this survive a renderer being removed and a different one added later - a stale flag would
    // otherwise re-arm the auto-bind guard and clobber the app's explicit choice on that swap.
    if (this.audioScene.activeListener !== null && this.audioScene.activeListener !== this.autoBoundListener) {
      return;
    }
    const renderers = this.renderers;
    if (renderers.length === 1) {
      this.autoBoundListener = renderers[0].camera;
      this.audioScene.setActiveListener(this.autoBoundListener);
    } else if (renderers.length > 1) {
      warnOnce(
        `GgWorld "${this.name}": ${renderers.length} renderers present and no active audio ` +
          `listener set (${renderers.map(r => r.name).join(', ')}) - call ` +
          `world.audioScene.setActiveListener(...) explicitly to choose one.`,
      );
    }
  }

  private onGgStaticInitialized() {
    window.removeEventListener('ggstatic_added', this.onGgStaticInitialized);
    this.registerConsoleCommands((window as any).ggstatic);
  }

  protected registerConsoleCommands(ggstatic: GgConsoleHost) {
    ggstatic.registerConsoleCommand(
      this,
      'timescale',
      async (...args: string[]) => {
        if (!isNaN(+args[0])) {
          this.worldClock.timeScale = +args[0];
        }
        // a paused clock keeps its last non-zero scale: report the 0 the world runs at
        return this.worldClock.isPaused ? '0' : this.worldClock.timeScale.toString();
      },
      'args: [ float? ]; Get current time scale of selected world clock or set it.' +
        ' Default value is 1.0 (no time scale applied)',
      true,
    );
    ggstatic.registerConsoleCommand(
      this,
      'fps_limit',
      async (...args: string[]) => {
        if (!isNaN(+args[0])) {
          this.worldClock.tickRateLimit = +args[0];
        }
        return this.worldClock.tickRateLimit.toString();
      },
      'args: [ int? ]; Get current tick rate limit of selected world clock or set it. 0 means no limit applied',
    );
    ggstatic.registerConsoleCommand(
      this,
      'step',
      async (...args: string[]) => {
        if (!this.worldClock.isPaused) {
          throw new Error('World must be paused first (run "timescale 0") before it can be stepped');
        }
        const ms = args[0] === undefined ? 1000 / 120 : +args[0];
        if (isNaN(ms) || ms <= 0) {
          throw new Error('usage: step [ms]; ms must be a positive number');
        }
        this.worldClock.step(ms);
        return `stepped ${ms} ms`;
      },
      'args: [ float? ]; Advance a paused world clock by exactly one tick of the given duration ' +
        'in milliseconds (default 1000/120, about 8.33). Only works while the world is paused via ' +
        '"timescale 0"; rejects otherwise',
      true,
    );
    ggstatic.registerConsoleCommand(
      this,
      'renderers',
      async () => {
        return this.renderers.map(r => r.name).join('\n');
      },
      'no args; Print all renderers in selected world',
    );
    ggstatic.registerConsoleCommand(
      this,
      'debug_view',
      async (...args: string[]) => {
        let value: boolean | 'toggle' = 'toggle';
        let rendererName: string | undefined = undefined;
        for (let arg of args) {
          if (['1', '0'].includes(arg)) {
            value = arg === '1';
          } else {
            rendererName = arg;
          }
        }
        let renderer = rendererName ? this.renderers.find(x => x.name === rendererName) : this.renderers[0];
        if (renderer) {
          renderer.physicsDebugViewActive = value === 'toggle' ? !renderer.physicsDebugViewActive : value;
          return renderer.physicsDebugViewActive ? '1' : '0';
        } else if (rendererName) {
          throw new Error(`Renderer with name "${rendererName}" not found`);
        } else {
          throw new Error(`No renderer found`);
        }
      },
      'args: [ 0|1?, string? ]; Turn on/off physics debug view, skip first argument to toggle value.' +
        ' Second argument expects renderer name, if not provided first renderer will be picked.' +
        ' Use "renderers" to get list of renderers in the world',
    );
    ggstatic.registerConsoleCommand(
      this,
      'performance',
      async (...args: string[]) => {
        let mode: 'avg' | 'peak' = 'avg';
        let samples = 20;
        let hierarchy = false;
        for (let arg of args) {
          if (['avg', 'peak'].includes(arg)) {
            mode = arg as any;
          } else if (arg === 'hierarchy') {
            hierarchy = true;
          } else if (!isNaN(+arg)) {
            samples = +arg;
          }
        }
        const meter = ggstatic.createPerformanceMeter(samples, 250);
        meter.hierarchy = hierarchy;
        this.addEntity(meter);
        await lastValueFrom(this.worldClock.tick$.pipe(take(samples)));
        const report = mode === 'avg' ? meter.avgReport : meter.peakReport;
        this.removeEntity(meter);

        const renderItems: string[] = report.entries.map(
          ([name, value, depth = 0]) =>
            '&nbsp;'.repeat(depth * 2) +
            `<span style='color:lightgray;'>${name}:</span>` +
            new Array(Math.max(0, 26 - name.length - depth * 2)).join('&nbsp;') +
            `${value.toFixed(2)} ms` +
            (mode === 'avg' ? ` (${((value * 100) / report.totalTime).toFixed(2)}%)` : ''),
        );
        let totalColor = 'lightgreen';
        if (report.totalTime > 12) {
          totalColor = report.totalTime < 16 ? 'yellow' : 'red';
        }
        const title = `${mode === 'avg' ? 'Average' : 'Peak'} Frame time`;
        renderItems.unshift(
          title +
            ':' +
            new Array(Math.max(0, 26 - title.length)).join('&nbsp;') +
            `<span style='color:${totalColor};'>${report.totalTime.toFixed(2)} ms</span>`,
        );
        renderItems.unshift(`Performance report (${samples} samples)`);
        return renderItems.join('\n');
      },
      'args: [ int?, avg|peak?, hierarchy? ]; Measure how much time was spent per ' +
        'entity in world. Arguments are samples amount (20 by default) and "peak" or "avg" choice, all arguments are ' +
        'optional. "avg" report sorts entities by average time consumed, "peak" records highest value for each entity. ' +
        '"hierarchy" groups entities by parent: each row is an entity with everything nested under it, heaviest ' +
        'groups expanded into indented rows',
    );
    ggstatic.registerConsoleCommand(
      this,
      'entities',
      async (...args: string[]) => {
        const filter = args[0]?.toLowerCase();
        const list = this.children.filter(e => !filter || e.name.toLowerCase().includes(filter));
        if (list.length === 0) {
          return '<span style="color:#aaa">(no entities)</span>';
        }
        return list
          .map(
            e =>
              `<span style='color:yellow'>${escapeHtml(e.name)}</span>\t` +
              `<span style='color:#aaa'>${escapeHtml(entityClassName(e))}</span>`,
          )
          .join('\n');
      },
      'args: [ string? ]; List all entities in this world (name and class), optionally filtered by ' +
        'a case-insensitive substring of the name. Use "entity NAME" to inspect one of them',
    );
    ggstatic.registerConsoleCommand(
      this,
      'entity',
      async (...args: string[]) => {
        const name = args[0];
        if (!name) {
          throw new Error('usage: entity NAME; use "entities" to list available names');
        }
        const entity = this.getEntityByName(name);
        const lines: string[] = [
          `class: ${escapeHtml(entityClassName(entity))}`,
          `active: ${entity.active}`,
          `parent: ${entity.parent ? escapeHtml(entity.parent.name) : '(none)'}`,
        ];
        if ('visible' in entity) {
          lines.push(`visible: ${(entity as any).visible}`);
        }
        if ('position' in entity) {
          lines.push(`position: ${JSON.stringify((entity as any).position)}`);
        }
        if ('rotation' in entity) {
          lines.push(`rotation: ${JSON.stringify((entity as any).rotation)}`);
        }
        lines.push(
          `children: ${entity.children.length === 0 ? '(none)' : entity.children.map(c => escapeHtml(c.name)).join(', ')}`,
        );
        return lines.join('\n');
      },
      'args: [ string ]; Print class, position/rotation (if any) and children of one entity. Use ' +
        '"entities" to list available names, "set_position"/"set_rotation" to move it',
    );
    ggstatic.registerConsoleCommand(
      this,
      'remove',
      async (...args: string[]) => {
        const name = args[0];
        if (!name) {
          throw new Error('usage: remove NAME [dispose=0|1]');
        }
        const entity = this.getEntityByName(name);
        const dispose = args[1] === undefined ? true : args[1] === '1';
        this.removeEntity(entity, dispose);
        return `removed "${name}"`;
      },
      'args: [ string, 0|1? ]; Remove the named entity from this world, disposing it by default. ' +
        'Pass 0 as second arg to detach without disposing (e.g. before re-adding it elsewhere)',
      true,
    );
    if (this.audioScene) {
      ggstatic.registerConsoleCommand(
        this,
        'audio_set_listener',
        async (...args: string[]) => {
          const name = args[0];
          if (!name) {
            throw new Error('usage: audio_set_listener NAME; use "renderers" to list renderer names');
          }
          const renderer = this.renderers.find(r => r.name === name);
          if (renderer) {
            this.audioScene!.setActiveListener(renderer.camera);
            return `listener bound to renderer "${name}"`;
          }
          const entity = this.getEntityByName(name);
          if (!('position' in entity) || !('rotation' in entity)) {
            throw new Error(`Entity "${name}" (${entityClassName(entity)}) is not positionable`);
          }
          this.audioScene!.setActiveListener(entity as unknown as IPositionable<D, R>);
          return `listener bound to "${name}"`;
        },
        'args: [ string ]; Set the world audio listener to a renderer or positionable entity by ' +
          'name. Use "renderers"/"entities" to find names. Needed once a world runs more than one ' +
          'renderer - see the audio subsystem doc for why this is never guessed automatically',
      );
      ggstatic.registerConsoleCommand(
        this,
        'audio_master_volume',
        async (...args: string[]) => {
          if (args.length > 0) {
            if (isNaN(+args[0])) {
              throw new Error('usage: audio_master_volume [float]');
            }
            this.audioScene!.masterVolume = +args[0];
          }
          return this.audioScene!.masterVolume.toString();
        },
        'args: [ float? ]; Get or set the world audio scene master volume (0-1)',
      );
      ggstatic.registerConsoleCommand(
        this,
        'audio_bus_volume',
        async (...args: string[]) => {
          const [bus, value] = args;
          if (!bus) {
            throw new Error('usage: audio_bus_volume BUS [float]');
          }
          if (value !== undefined) {
            if (isNaN(+value)) {
              throw new Error('usage: audio_bus_volume BUS [float]');
            }
            this.audioScene!.setBusVolume(bus, +value);
          }
          return this.audioScene!.getBusVolume(bus).toString();
        },
        'args: [ string, float? ]; Get or set the volume (0-1) of one audio bus (e.g. "sfx", ' +
          '"music", "ambient") - a bus not otherwise set behaves as if its volume were 1',
      );
      ggstatic.registerConsoleCommand(
        this,
        'audio_bus_parent',
        async (...args: string[]) => {
          const [bus, parent] = args;
          if (!bus) {
            throw new Error('usage: audio_bus_parent BUS [PARENT|master]');
          }
          if (parent !== undefined) {
            this.audioScene!.setBusParent(bus, parent === 'master' ? null : parent);
          }
          return `${bus} -> ${this.audioScene!.getBusParent(bus) ?? 'master'}`;
        },
        'args: [ string, string? ]; Get or set the bus an audio bus feeds into ("master" for the ' +
          'master output, the default) - the parent volume and reverb then apply on top of its own',
      );
      ggstatic.registerConsoleCommand(
        this,
        'audio_voices',
        async (...args: string[]) => {
          if (args.length > 0) {
            const value = args[0] === 'inf' ? Infinity : +args[0];
            if (isNaN(value) || value < 0) {
              throw new Error('usage: audio_voices [int|inf]');
            }
            this.audioScene!.maxVoices = value;
          }
          const { playing, audible, virtual } = this.audioScene!.voiceCounts;
          return `budget ${this.audioScene!.maxVoices}: ${playing} playing, ${audible} audible, ${virtual} virtual`;
        },
        'args: [ int|inf? ]; Get or set the audio voice budget (how many playing sources are heard ' +
          'at once - beyond it the lowest-ranked go virtual), then print how many sources are ' +
          'playing, audible and virtual',
      );
      ggstatic.registerConsoleCommand(
        this,
        'audio_reverb',
        async (...args: string[]) => {
          const usage = 'usage: audio_reverb BUS [wet|off] [decay] [preDelay] [damping]';
          const [bus, wet, ...shape] = args;
          if (!bus) {
            throw new Error(usage);
          }
          if (wet === 'off') {
            this.audioScene!.setBusReverb(bus, null);
          } else if (wet !== undefined) {
            if ([wet, ...shape].some(v => isNaN(+v))) {
              throw new Error(usage);
            }
            const [decay, preDelay, damping] = shape.map(Number);
            // fields not given keep their current value, unlike `setBusReverb` itself
            this.audioScene!.setBusReverb(bus, {
              ...this.audioScene!.getBusReverb(bus),
              wet: +wet,
              ...(decay !== undefined && { decay }),
              ...(preDelay !== undefined && { preDelay }),
              ...(damping !== undefined && { damping }),
            });
          }
          const reverb = this.audioScene!.getBusReverb(bus);
          return reverb
            ? `${bus} reverb: wet ${reverb.wet}, dry ${reverb.dry}, decay ${reverb.decay}s, ` +
                `preDelay ${reverb.preDelay}s, damping ${reverb.damping}`
            : `${bus} reverb: off`;
        },
        'args: [ string, float|off?, float?, float?, float? ]; Get or set the reverb of one audio bus ' +
          '(BUS wet decay preDelay damping, or BUS off); fields not given keep their current value',
      );
    }
  }
}
