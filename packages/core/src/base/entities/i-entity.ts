import { GgWorld, GgWorldTypeDocRepo } from '../gg-world';
import { Observable, Subject, Subscription, takeUntil } from 'rxjs';
import { IWorldComponent } from '../components/i-world-component';

/**
 * Engine's default tick orders: the less value, the earlier tick will be run.
 */
export enum TickOrder {
  /** Input controllers (car handling, free/orbit camera): read the player's input first. */
  INPUT_CONTROLLERS = 0,
  /**
   * Where a network layer applies remote input and replica corrections - after local input, and
   * before the movers/vehicles at `PHYSICS_SIMULATION - 5` consume this tick's input and displacement.
   */
  NETWORK_IN = 100,
  /**
   * Where the world steps its physics: entities below this order tick before `simulate()`, entities
   * at or above it after. Something that sets a body's velocity for this tick's step ticks below it
   * (the character controllers use `PHYSICS_SIMULATION - 5`).
   */
  PHYSICS_SIMULATION = 200,
  /**
   * Right after the physics step, where entities sync their parts to the simulation's result -
   * `Entity3d`/`Entity2d` copy their body's new pose onto their display object. The order of most
   * scene entities (objects, triggers, cameras, lights, audio sources, groups).
   */
  OBJECTS_BINDING = 400,
  /** Animation drivers (`AnimationMixer`, the character animation controllers). */
  ANIMATION_MIXERS = 600,
  /** Controllers that follow the settled scene, such as the player character controllers' cameras. */
  CONTROLLERS = 800,
  /**
   * Renderers draw the frame. Particle systems, sprites and reflection probes tick just before, at
   * `RENDERING - 10`.
   */
  RENDERING = 1000,
  /** After the frame is drawn (`MapGraph3dEntity` ticks here). */
  POST_RENDERING = 1200,
}

/**
 * Base class of everything that lives in a world: objects, cameras, lights, controllers, renderers,
 * groups. An entity holds a list of components (the adapter objects doing the actual work: physics
 * bodies, display objects, audio sources), a list of child entities, and a `tick$` on which it
 * receives the world clock's ticks.
 *
 * **Lifecycle.** An entity is created outside any world and spawned with `world.addEntity(entity)`,
 * which sets {@link IEntity.world}, adds every component to the world (`addToWorld`), spawns every
 * child and emits {@link IEntity.onSpawned$}. `world.removeEntity(entity)` undoes this - children
 * first, then components - and emits {@link IEntity.onRemoved$}; the entity can be added again
 * later. {@link IEntity.dispose} removes the entity if it is spawned and frees its children and
 * components for good. A subclass hooks into spawning and removal by overriding `onSpawned`/
 * `onRemoved` and calling `super` first, and makes the subscriptions it sets up in `onSpawned`
 * through {@link IEntity.whileSpawned}/{@link IEntity.onTick}, so they end on removal.
 *
 * **Ticks.** On every world tick, each spawned, {@link IEntity.active} entity gets
 * `[elapsed, delta]` (milliseconds) on `tick$`, in ascending {@link IEntity.tickOrder}; entities
 * with the same order tick in the order they were added. The physics step runs between the
 * entities below `TickOrder.PHYSICS_SIMULATION` and the rest - see {@link TickOrder}. An entity
 * removed during a tick (by itself, another entity or a collision callback) gets no further tick in
 * it, and one added during a tick starts ticking on the next; every other entity still ticks once.
 *
 * **Children.** {@link IEntity.addChildren} makes entities children of this one: they are spawned
 * and removed with it, disposed with it, and inactive whenever it is. Each child is still an entity
 * of the world in its own right: `world.children` lists every spawned entity, nested ones included.
 *
 * **Names.** Every entity has a {@link IEntity.name}, unique within its world. One that is never
 * given a name is named after its class's static {@link IEntity.entityTypeName}
 * (`` `${entityTypeName}_${n}` ``), so every concrete entity class declares
 * `static readonly entityTypeName: string = 'ClassName';` - a plain string, since a minifier
 * mangles `constructor.name`. A class without one uses its nearest ancestor's tag; with none at all,
 * its instances get opaque `e0x...` names.
 *
 * @example
 * ```ts
 * class Spinner extends IEntity {
 *   static readonly entityTypeName: string = 'Spinner';
 *   readonly tickOrder = TickOrder.CONTROLLERS;
 *
 *   constructor(private readonly target: Entity3d) {
 *     super();
 *   }
 *
 *   onSpawned(world: Gg3dWorld) {
 *     super.onSpawned(world);
 *     // turn the target around the up axis at 1 rad/s
 *     this.onTick((_, delta) => {
 *       const step = Qtrn.fromAngle(Pnt3.Z, delta / 1000);
 *       this.target.rotation = Qtrn.combineRotations(this.target.rotation, step);
 *     });
 *   }
 * }
 * ```
 */
export abstract class IEntity<D = any, R = any, TypeDoc extends GgWorldTypeDocRepo<D, R> = GgWorldTypeDocRepo<D, R>> {
  private static default_name_counter = 0;

  /**
   * Per-`entityTypeName` counters backing the `` `${entityTypeName}_${n}` `` default name scheme -
   * see {@link entityTypeName}.
   */
  private static defaultNameCountersByType: Map<string, number> = new Map();

  /**
   * Optional class-identifying tag a concrete subclass declares (`static readonly entityTypeName =
   * 'MyEntity';`) to make its own instances' auto-generated default names read as
   * `` `${entityTypeName}_${n}` `` (`n` a counter scoped to that tag) instead of the opaque
   * `'e0x...'` fallback every untagged class still gets. Read off `this.constructor` at
   * construction time - ordinary JS static inheritance, so a subclass that doesn't declare its own
   * picks up its nearest ancestor's if that ancestor declared one, and only a class that wants a
   * more specific label than its parent's needs to redeclare it.
   *
   * Deliberately **not** derived from the class's own `Function.name`/`constructor.name`: a
   * production bundler commonly mangles that under minification, which would make the default name
   * meaningless (or, worse, differ between a dev build and a production build). A plain static
   * string property is untouched by minification. Every entity class `packages/core` itself defines
   * declares one; an app-defined or adapter-defined entity class may opt in the same way, or leave
   * it undeclared to keep the `'e0x...'` fallback.
   */
  static readonly entityTypeName?: string;

  /**
   * Transforms applied, in registration order, to every auto-generated default entity name (never
   * to a name explicitly assigned by app code or `LevelLoader`) - see
   * {@link useDefaultNameMiddleware}.
   */
  private static defaultNameMiddlewares: Array<(name: string) => string> = [];

  /**
   * Register a transform run on every subsequently-constructed entity's auto-generated default
   * name (see {@link entityTypeName}) at construction time, before anything else can touch it.
   * Multiple registrations chain in call order. This is the one seam a package with its own notion
   * of identity (e.g. a future network layer wanting to qualify every otherwise-unnamed entity with
   * a peer id) needs: app code keeps calling ordinary core factories/constructors with no awareness
   * such a layer exists, and every entity that isn't explicitly named by that app code or by
   * `LevelLoader` picks up the transform automatically. Core itself never calls this.
   * @param middleware - Receives the default name generated so far, returns the name to use
   * @returns A function that unregisters exactly this middleware (a no-op if called again, or if
   * this exact middleware was already removed some other way) - the remaining middlewares keep
   * their own relative call order
   */
  public static useDefaultNameMiddleware(middleware: (name: string) => string): () => void {
    IEntity.defaultNameMiddlewares.push(middleware);
    return () => {
      const index = IEntity.defaultNameMiddlewares.indexOf(middleware);
      if (index >= 0) {
        IEntity.defaultNameMiddlewares.splice(index, 1);
      }
    };
  }

  private generateDefaultName(): string {
    const entityTypeName = (this.constructor as typeof IEntity).entityTypeName;
    let name: string;
    if (entityTypeName !== undefined) {
      const count = IEntity.defaultNameCountersByType.get(entityTypeName) ?? 0;
      IEntity.defaultNameCountersByType.set(entityTypeName, count + 1);
      name = `${entityTypeName}_${count}`;
    } else {
      name = 'e0x' + (IEntity.default_name_counter++).toString(16);
    }
    for (const middleware of IEntity.defaultNameMiddlewares) {
      name = middleware(name);
    }
    return name;
  }

  /**
   * will receive [elapsed time, delta] of each world clock tick
   */
  readonly tick$: Subject<[number, number]> = new Subject<[number, number]>();
  /**
   * the priority of ticker: the less value, the earlier tick will be run.
   */
  abstract readonly tickOrder: TickOrder | number;

  protected _world: GgWorld<D, R, TypeDoc> | null = null;
  /**
   * The world this entity is spawned in, or `null` while it is not in one. Set at the start of
   * `onSpawned`, before the components are added, and back to `null` at the start of `onRemoved`.
   */
  get world(): GgWorld<D, R, TypeDoc> | null {
    return this._world;
  }

  protected _name: string = this.generateDefaultName();

  /**
   * The entity's name, unique within its world - what `GgWorld.getEntityByName` and
   * `IEntity.getChildEntityByName` look up. Falls back to an auto-generated default (see
   * {@link entityTypeName} and {@link useDefaultNameMiddleware}) until explicitly assigned. The
   * setter validates uniqueness itself once the entity is spawned, and `GgWorld.addEntity`
   * validates it at spawn time otherwise; both throw on a collision.
   */
  public get name(): string {
    return this._name;
  }

  public set name(value: string) {
    if (this._world) {
      this._world.renameEntity(this, value);
    }
    this._name = value;
  }

  protected _selfActive: boolean = true;

  /**
   * Whether this entity receives ticks: while `false`, the world skips its `tick$`. Reads `false`
   * whenever an ancestor is inactive; setting it changes only this entity's own flag. An inactive
   * entity stays in the world - its components remain attached. Defaults to `true`.
   */
  public get active(): boolean {
    return this._selfActive && (!this.parent || this.parent.active);
  }

  public set active(value: boolean) {
    this._selfActive = value;
  }

  /**
   * The entity this one is a child of, or `null`. Maintained by `addChildren`/`removeChildren` of
   * the parent.
   */
  public parent: IEntity | null = null;

  private _children: IEntity[] = [];

  /** The direct children of this entity, as a copy of the internal list. */
  public get children(): IEntity[] {
    return [...this._children];
  }

  /**
   * Makes `entities` children of this entity. An entity that already has a parent is taken from
   * it first (which removes it from the world, if that parent is spawned). When this entity is
   * spawned, each new child is added to its world at once; otherwise they are spawned with it.
   */
  public addChildren(...entities: IEntity[]) {
    for (const item of entities) {
      if (item.parent) {
        item.parent.removeChildren([item]);
      }
      item.parent = this;
    }
    this._children.push(...entities);
    if (this._world) {
      for (const item of entities) {
        this._world.addEntity(item);
      }
    }
  }

  /**
   * Detaches `entities` from this entity; they become top-level (`parent` is `null`). When this
   * entity is spawned, they are also removed from its world.
   * @param dispose - Also dispose the removed entities. Only applied while this entity is spawned:
   * otherwise they are detached but not disposed.
   */
  public removeChildren(entities: IEntity[], dispose: boolean = false) {
    this._children = this._children.filter(c => !entities.includes(c));
    for (const item of entities) {
      item.parent = null;
      if (this._world) {
        this._world.removeEntity(item, dispose);
      }
    }
  }

  /**
   * Find a descendant entity by name, searching this entity's own children and their children
   * recursively (depth-first) - not the whole world, just this entity's subtree. Useful e.g. to
   * pull a specific entity back out of a `GroupEntity` a `LevelLoader` handed back:
   * `level.getChildEntityByName('KillFloor')`.
   * @param name - The descendant entity's `name`
   * @returns The matching descendant
   * @throws if no descendant has that name
   */
  public getChildEntityByName<T extends IEntity = IEntity>(name: string): T {
    const found = this.findChildEntityByName(name);
    if (!found) {
      throw new Error(`No child entity named "${name}" found under "${this.name}"`);
    }
    return found as T;
  }

  private findChildEntityByName(name: string): IEntity | undefined {
    for (const child of this._children) {
      if (child.name === name) {
        return child;
      }
      const found = child.findChildEntityByName(name);
      if (found) {
        return found;
      }
    }
    return undefined;
  }

  private _components: IWorldComponent<D, R, TypeDoc>[] = [];

  /**
   * The subset of `_components` that has actually had `addToWorld` called on it (and not yet a
   * matching `removeFromWorld`) - not simply every component in `_components` while `_world` is
   * set. Those two sets diverge exactly while a `_components` loop (in `addComponents` or
   * `onSpawned`) is partway through, since a component added earlier in the same loop can already
   * be attached while a later one hasn't been reached yet, or threw before reaching it. `onRemoved`
   * and `removeComponents` iterate this set, not `_components`, so a component whose `addToWorld`
   * never ran (or already had a matching `removeFromWorld`) never gets `removeFromWorld` called on
   * it a second/erroneous time - many adapters free a native handle in `removeFromWorld` with no
   * guard against being called on something that was never attached.
   */
  private _attachedComponents = new Set<IWorldComponent<D, R, TypeDoc>>();

  /** The components this entity owns, as a copy of the internal list. */
  public get components(): IWorldComponent<D, R, TypeDoc>[] {
    return [...this._components];
  }

  /**
   * Gives `components` to this entity, setting their `entity`. A component owned by another entity
   * is taken from it first. When this entity is spawned, each component is added to its world at
   * once (`addToWorld`); otherwise that happens when the entity spawns.
   */
  public addComponents(...components: IWorldComponent<D, R, TypeDoc>[]) {
    for (const item of components) {
      if (item.entity) {
        item.entity.removeComponents([item]);
      }
      item.entity = this;
    }
    this._components.push(...components);
    if (this._world) {
      for (const item of components) {
        item.addToWorld(this._world);
        this._attachedComponents.add(item);
      }
    }
  }

  /**
   * Takes `components` away from this entity, setting their `entity` to `null`. A component that is
   * attached to the world gets `removeFromWorld(world, dispose)`.
   * @param dispose - Passed on to `removeFromWorld`, which then also frees the component's native
   * resources. Only applied to components attached to a world: a component of an entity that is
   * not spawned is detached but not disposed.
   */
  public removeComponents(components: IWorldComponent<D, R, TypeDoc>[], dispose: boolean = false) {
    this._components = this._components.filter(c => !components.includes(c));
    for (const item of components) {
      item.entity = null;
      if (this._world && this._attachedComponents.delete(item)) {
        item.removeFromWorld(this._world, dispose);
      }
    }
  }

  protected _onSpawned$: Subject<void> = new Subject<void>();
  protected _onRemoved$: Subject<void> = new Subject<void>();

  /**
   * Emits each time the entity has been spawned, at the end of `onSpawned`: `world` is set and every
   * component and child is in the world. Does not emit for a spawn that failed and was rolled back.
   * Completes on `dispose()`.
   */
  public get onSpawned$(): Observable<void> {
    return this._onSpawned$.asObservable();
  }

  /**
   * Emits each time the entity has been removed from its world, at the end of `onRemoved`: `world`
   * is `null` and its children and components have left the world. Completes on `dispose()`.
   */
  public get onRemoved$(): Observable<void> {
    return this._onRemoved$.asObservable();
  }

  /**
   * Returns `source` cut off the next time this entity is removed from its world.
   *
   * Meant for a subscription made in `onSpawned` (after `super.onSpawned(world)`), which has to end
   * in `onRemoved`: an entity can be removed and added again, and each `onSpawned` then subscribes
   * anew, so one that outlived the removal would run once more per re-add. Disposing the entity
   * removes it first, so that ends it too. Called while the entity is not in a world (e.g. in the
   * constructor), the result runs until the entity is first removed - for a subscription meant to
   * last as long as the entity, subscribe to `source` directly instead.
   * @param source - Any observable: `tick$`, an input's events, an observable of another entity
   * @returns `source` piped through `takeUntil` of this entity's next removal
   *
   * @example
   * ```ts
   * class Blinker extends IEntity {
   *   static readonly entityTypeName: string = 'Blinker';
   *   readonly tickOrder = TickOrder.CONTROLLERS;
   *
   *   onSpawned(world: GgWorld<any, any>) {
   *     super.onSpawned(world);
   *     this.whileSpawned(world.keyboardInput.bind('KeyB')).subscribe(pressed => this.setLit(pressed));
   *   }
   * }
   * ```
   */
  protected whileSpawned<T>(source: Observable<T>): Observable<T> {
    return source.pipe(takeUntil(this._onRemoved$));
  }

  /**
   * Runs `handler` on every tick this entity gets until it is next removed from its world: the
   * {@link whileSpawned} form of `tick$.subscribe(...)`, so calling it from `onSpawned` (after
   * `super.onSpawned(world)`) subscribes exactly once per spawn, however often the entity is removed
   * and added again. Ticks only arrive while the entity is in a world and `active`.
   * @param handler - Receives the world clock's elapsed time and this tick's delta, both in
   * milliseconds - the same pair `tick$` emits
   * @returns The subscription, for ending it earlier than the next removal
   *
   * @example
   * ```ts
   * onSpawned(world: Gg3dWorld) {
   *   super.onSpawned(world);
   *   // turn around the up axis at 1 rad/s
   *   this.onTick((_, delta) => {
   *     this.rotation = Qtrn.combineRotations(this.rotation, Qtrn.fromAngle(Pnt3.Z, delta / 1000));
   *   });
   * }
   * ```
   */
  protected onTick(handler: (elapsed: number, delta: number) => void): Subscription {
    return this.whileSpawned(this.tick$).subscribe(([elapsed, delta]) => handler(elapsed, delta));
  }

  /**
   * Called by `GgWorld.addEntity` to spawn the entity; not meant to be called directly. Sets
   * `world`, adds every component to the world, spawns every child, then emits `onSpawned$`. If a
   * component or child fails, what was already attached is undone, `world` is reset to `null` and
   * the error is rethrown. A subclass override calls `super.onSpawned(world)` first.
   */
  public onSpawned(world: GgWorld<D, R, TypeDoc>) {
    this._world = world;
    try {
      for (const c of this._components) {
        c.addToWorld(world);
        this._attachedComponents.add(c);
      }
      for (const c of this._children) {
        world.addEntity(c);
      }
    } catch (e) {
      // undo only what actually reached the native scenes before the failure - children already
      // guard themselves (GgWorld.removeEntity no-ops on one whose `world` was never set), but a
      // component's removeFromWorld generally assumes it was actually attached, so it must only
      // ever run for components this same loop's addToWorld actually succeeded on
      this._world = null;
      for (const c of this._attachedComponents) {
        c.removeFromWorld(world, false);
      }
      this._attachedComponents.clear();
      for (const c of this._children) {
        world.removeEntity(c);
      }
      throw e;
    }
    this._onSpawned$.next();
  }

  /**
   * Called by `GgWorld.removeEntity` (and by the world's own disposal); not meant to be called
   * directly. Resets `world` to `null`, removes every child from the world, takes every component
   * out of it (`removeFromWorld(world, false)` - nothing is disposed), then emits `onRemoved$`. A
   * subclass override calls `super.onRemoved()` first.
   */
  public onRemoved() {
    const world = this._world!;
    this._world = null;
    for (const c of this._children) {
      world.removeEntity(c);
    }
    for (const c of this._attachedComponents) {
      c.removeFromWorld(world, false);
    }
    this._attachedComponents.clear();
    this._onRemoved$.next();
  }

  private _disposed: boolean = false;
  private readonly _disposed$: Subject<void> = new Subject<void>();

  /**
   * Emits once, then completes, when `dispose()` has finished: the entity's children and
   * components are already disposed at that point.
   */
  public get disposed$(): Observable<void> {
    return this._disposed$.asObservable();
  }

  /**
   * Whether `dispose()` has already run on this entity - `true` forever after, never reset. Checked
   * by `GgWorld.addEntity`, which refuses to (re-)spawn a disposed entity (see its own doc): every
   * component this entity owns has already freed its native resources, so spawning it again would
   * `addToWorld` components that no longer have anything valid to attach.
   */
  public get disposed(): boolean {
    return this._disposed;
  }

  /**
   * Destroys the entity: removes it from its world if it is spawned, completes `onSpawned$`,
   * `onRemoved$` and `tick$`, disposes its children and then its components, and finally emits and
   * completes `disposed$`. A disposed entity can't be added to a world again.
   *
   * Idempotent: a second call is a no-op. Without this guard, every component's own `dispose()` -
   * several of which (e.g. `AmmoRaycastVehicleComponent`) free multiple native handles with no
   * defensive try/catch of their own, unlike the single-handle case `AmmoBodyComponent.dispose()`
   * already guards - would run a second time and throw trying to free an already-freed native
   * handle. This is reachable from ordinary (non-buggy) call patterns, not just a caller mistake:
   * `Gg3dWorld.removeEntity(entity, true)` calls `entity.dispose()` unconditionally whenever
   * `dispose` is `true`, regardless of whether `entity.world` was already falsy (i.e. regardless of
   * whether this is actually the first time this entity is being removed) - so anything that can
   * end up calling `removeEntity(sameEntity, true)` twice (e.g. a physics trigger's own overlap
   * bookkeeping reacting a second time to a body that already left) hits exactly this path.
   */
  public dispose(): void {
    if (this._disposed) {
      return;
    }
    this._disposed = true;
    if (this.world) {
      this.world.removeEntity(this, false);
    }
    this._onSpawned$.complete();
    this._onRemoved$.complete();
    this.tick$.complete();
    for (const c of this._children) {
      c.dispose();
    }
    for (const c of this._components) {
      c.dispose();
    }
    this._disposed$.next();
    this._disposed$.complete();
  }
}
