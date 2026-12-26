import { BehaviorSubject, Observable, startWith, Subject, takeUntil } from 'rxjs';
import { distinctUntilChanged, map, tap } from 'rxjs/operators';
import {
  AssetScope,
  Graph,
  IEntity,
  isAbortError,
  isTransientLoadError,
  PausableClock,
  Pnt3,
  Point3,
  Point4,
  Qtrn,
  throwIfAborted,
  TickOrder,
} from '../../base';
import { Gg3dWorld, Gg3dWorldTypeDocRepo } from '../gg-3d-world';
import { Entity3d } from './entity-3d';
import { LoadOptions, LoadResultWithProps } from '../loader';
import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { IRenderable3dEntity } from './i-renderable-3d.entity';
import { IFrameSwitchable, isFrameSwitchable } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';

/**
 * One chunk of a streamed map: a `.glb`/`.meta` pair loaded with `Gg3dLoader.loadGgGlb` at a place
 * in the world. A `MapGraph` links chunks to their neighbours.
 */
export type MapGraphNodeType = {
  /** Path (URL or path prefix, without extension) of the chunk's `.glb`/`.meta` pair. */
  path: string;
  /** Where the chunk's origin is placed, in the world's local coordinates (meters, Z-up). */
  position: Point3;
  /** Rotation of the chunk around its origin; none when left out. */
  rotation?: Point4;
  /** Further `loadGgGlb` options for this chunk (caching, props, name scope, shadows). */
  loadOptions: Partial<Omit<LoadOptions, 'position' | 'rotation'>>;
};

/**
 * A graph of map chunks (`MapGraphNodeType`) linked to their neighbours, which `MapGraph3dEntity`
 * streams in and out around a cursor. Each `MapGraph` object is one node carrying one chunk in
 * `data`; links go both ways. Build one with `fromMapArray` (a path, optionally a loop) or
 * `fromMapSquareGrid`, or link nodes yourself with `addAdjacent`.
 */
export class MapGraph extends Graph<MapGraphNodeType> {
  /**
   * Creates a new MapGraph instance from an array of elements, where each element in the array is a node in the graph.
   * The first element of the array is used as the root node of the graph.
   * @param array The array of elements to create the graph from.
   * @param closed An optional boolean indicating whether the graph is closed, meaning that the last node is adjacent to the first node.
   * @returns The node of the array's first element.
   */
  static fromMapArray(array: MapGraphNodeType[], closed: boolean = false): MapGraph {
    const root = new MapGraph(array[0]);
    let tail = root;
    for (let i = 1; i < array.length; i++) {
      const newTail = new MapGraph(array[i]);
      tail.addAdjacent(newTail);
      tail = newTail;
    }
    if (closed) {
      tail.addAdjacent(root);
    }
    return root;
  }

  /**
   * Creates a new MapGraph instance from a two-dimensional square grid of elements, where each element in the grid is a node in the graph.
   * The top-left element of the grid is used as the root node of the graph.
   * The nodes in the graph are created in the same order as the elements in the grid, from left to right and then from top to bottom.
   * @param grid The two-dimensional square grid of elements to create the graph from.
   * @returns The node of the grid's top-left element.
   */
  static fromMapSquareGrid(grid: MapGraphNodeType[][]): MapGraph {
    const nodes = grid.map(sgrid => sgrid.map(item => new MapGraph(item)));
    // bind them
    for (let j = 0; j < nodes.length; j++) {
      for (let i = 0; i < nodes.length; i++) {
        if (i > 0) {
          nodes[j][i].addAdjacent(nodes[j][i - 1]);
        }
        if (j > 0) {
          nodes[j][i].addAdjacent(nodes[j - 1][i]);
        }
      }
    }
    return nodes[0][0];
  }

  /**
   * Returns the node of `thisNodes` whose chunk `position` is nearest to `cursor` (straight-line
   * distance), or this node when `thisNodes` is empty. A linear scan over every node.
   * @param thisNodes - The nodes to search, normally `nodes()` of this graph
   * @param cursor - The point to measure from, in the same coordinates as the chunks' positions
   */
  public getNearestDummy(thisNodes: Graph<MapGraphNodeType>[], cursor: Point3): Graph<MapGraphNodeType> {
    let min = Infinity;
    let node: Graph<MapGraphNodeType> = this;
    // TODO should be heavily optimized with kd-tree-javascript, but building spatial index takes too much time. Serialize to file?
    thisNodes.forEach(n => {
      let dist = Math.sqrt(
        Math.pow(cursor.x - n.data.position.x, 2) +
          Math.pow(cursor.y - n.data.position.y, 2) +
          Math.pow(cursor.z - n.data.position.z, 2),
      );
      if (dist < min) {
        min = dist;
        node = n;
      }
    });
    return node;
  }

  // TODO return iterable?
  /** Every node connected to this one, directly or through others, this one included (breadth first). */
  nodes(): MapGraph[] {
    return Array.from(this.walkRead(-1)) as MapGraph[];
  }
}

/** Settings of a `MapGraph3dEntity`; every field is optional when constructing one. */
export type Gg3dMapGraphEntityOptions = {
  /**
   * How many graph steps around the node nearest to the cursor are loaded: `0` the nearest node
   * only, `1` it and its neighbours, and so on. Default `5`.
   */
  loadDepth: number;
  /**
   * Extra steps beyond `loadDepth` that delay unloading: a chunk this far is not loaded, but stays
   * loaded if it already is, so moving back and forth across a boundary doesn't reload chunks.
   * Default `0`.
   */
  inertia: number;
  /**
   * The most chunk loads started per tick, to avoid a frame-rate drop when several heavy chunks
   * become due at once. The first batch (the chunks in range when the entity is spawned) is loaded
   * at once regardless. Default `1`.
   */
  maxNodesLoadingPerTick: number;
  /**
   * Whether a chunk whose load failed on the network (see `isTransientLoadError`: no connection, a
   * download that stalled, a 5xx answer) is loaded again after a growing delay, for as long as it
   * stays within `loadDepth`. Off, such a chunk is only asked for again when the nearest node
   * changes. Either way the failure is a `console.warn` and a `chunkLoadFailed$` event, never an
   * error passed on. Default `true`.
   */
  retryNetworkFailures: boolean;
  /**
   * Delay before the first retry of a chunk, in milliseconds; doubles with each retry that fails
   * too. Default `1000`.
   */
  retryDelay: number;
  /** Longest delay between two retries of a chunk, in milliseconds. Default `30000`. */
  maxRetryDelay: number;
};

const defaultOptions: Gg3dMapGraphEntityOptions = {
  loadDepth: 5,
  inertia: 0,
  maxNodesLoadingPerTick: 1,
  retryNetworkFailures: true,
  retryDelay: 1000,
  maxRetryDelay: 30000,
};

/** A chunk whose load failed on the network: how often in a row, and the timer of its next try. */
type ChunkRetry = { failures: number; timer: ReturnType<typeof setTimeout> | null };

/** A failed chunk load, as `MapGraph3dEntity.chunkLoadFailed$` reports it. */
export type MapGraphChunkLoadFailure = {
  /** The chunk that failed to load. */
  node: MapGraphNodeType;
  /** What its load rejected with; `isTransientLoadError(error)` tells a connection failure from the rest. */
  error: unknown;
  /**
   * Milliseconds until the chunk is loaded again, `null` when no retry is planned: the failure is
   * not a connection one, `retryNetworkFailures` is off, or the chunk left the load window meanwhile.
   */
  retryIn: number | null;
};

/**
 * Streams a large map in chunks: keeps the `MapGraph` nodes within `loadDepth` steps of the node
 * nearest to `loaderCursor$` loaded (each a `.glb`/`.meta` pair, through the world's loader), adds
 * their entities as children, and unloads and disposes the chunks that fall out of range. Feed the
 * cursor from the player's position. Created by the `"MapGraph"` level class, or by hand from a
 * `MapGraph`.
 *
 * Which chunks are wanted is recomputed when the nearest node changes, checked `loadRateLimit`
 * times per second of world time; loads start and unloads happen on the entity's own tick
 * (`TickOrder.POST_RENDERING`), at most `maxNodesLoadingPerTick` loads per tick once the first
 * batch is in. The first batch is loaded on spawn, even before the world is started.
 * `initialLoadComplete$`, `chunkLoaded$` and `chunkLoadFailed$` report progress;
 * `attachToChunk`/`detachFromChunk` tie app content to a chunk's lifetime; subclasses add per-chunk
 * work in `prepareChunk`.
 * @template TypeDoc - The world type document repository
 *
 * @example
 * ```ts
 * const map = new MapGraph3dEntity(
 *   MapGraph.fromMapArray([
 *     { path: 'assets/road_0', position: { x: 0, y: 0, z: 0 }, loadOptions: {} },
 *     { path: 'assets/road_1', position: { x: 0, y: 100, z: 0 }, loadOptions: {} },
 *   ]),
 *   { loadDepth: 1 },
 * );
 * world.addEntity(map);
 * world.createClock(true).tick$.subscribe(() => map.loaderCursor$.next(car.position));
 * ```
 */
export class MapGraph3dEntity<TypeDoc extends Gg3dWorldTypeDocRepo = Gg3dWorldTypeDocRepo>
  extends IRenderable3dEntity<TypeDoc>
  implements IFrameSwitchable
{
  static readonly entityTypeName: string = 'MapGraph3dEntity';
  public readonly tickOrder = TickOrder.POST_RENDERING;

  /**
   * The point chunks are loaded around, in the world's local coordinates: push the player's (or
   * camera's) position into it as it moves. A frame switch moves it with the world; it is reset to
   * the origin when the entity leaves the world.
   */
  public readonly loaderCursor$: BehaviorSubject<Point3> = new BehaviorSubject<Point3>(Pnt3.O);
  /**
   * The chunks loaded now, keyed by their node objects (the ones `chunkLoaded$` carries), each with
   * the entities that unload with it: the chunk's own, `prepareChunk`'s extras and whatever
   * `attachToChunk` added. Read it; change it only through `attachToChunk`/`detachFromChunk`.
   */
  readonly loaded: Map<MapGraphNodeType, (IEntity & IPositionable3d)[]> = new Map();

  /**
   * Nodes currently mid-`loadChunk()` - awaiting `loader.loadGgGlb()`, not yet in `loaded`. Without
   * this, a node can be handed to `loadChunk()` a second time while the first call is still
   * in-flight: the load-list computation below only excludes a node already present in `loaded`
   * (a *completed* load), and `loadList` itself is cleared the instant it's handed to
   * `Promise.all(...).then()` (fire-and-forget, not awaited by the tick subscription) - so a node
   * whose load hasn't finished yet can be re-queued and re-loaded on a later tick, which used to
   * produce two independent, concurrently-resolving `loadChunk()` calls for the same node/position -
   * real, reproduced symptom: flying back and forth over the same chunk repeatedly (unload before
   * the first load finishes, then reload) could fire `chunkLoaded$` twice for that one chunk, and
   * app code reacting to it (e.g. spawning cars keyed by chunk position + dummy name, not by which
   * of the two concurrent loads produced them) would compute the *same* name twice and collide on
   * `world.addEntity` the second time - silently losing that whole batch, since nothing in this
   * engine's own `chunkLoaded$` plumbing awaits or catches an async subscriber's own rejection.
   */
  private readonly loadingNodes: Set<MapGraphNodeType> = new Set();
  /**
   * The frame switches that happened while a node was loading (composed), applied to its entities
   * once they arrive: they were placed from the node's position as it was when the load started.
   */
  private readonly loadingSwitches: Map<MapGraphNodeType, Frame3d> = new Map();
  /** The entities of a chunk being prepared (`prepareChunk`): a frame switch moves them at once. */
  private readonly preparingEntities: Map<MapGraphNodeType, IEntity[]> = new Map();
  /** Cancels the chunk loads in flight when the entity leaves the world; one per spawn. */
  private chunkLoads: AbortController | null = null;
  /**
   * Chunks whose load failed on the network, from the first failure until a load of theirs succeeds
   * or fails otherwise, or the chunk is no longer wanted. While its timer runs the scan doesn't
   * queue the chunk (moving about while offline would otherwise ask for it again at every node
   * change); the timer queues it. Emptied when the entity leaves the world.
   */
  private readonly chunkRetries: Map<MapGraphNodeType, ChunkRetry> = new Map();
  /** Cancels the retries of chunks that failed on the network (timers, `online` listener); one per spawn. */
  private stopChunkRetries: (() => void) | null = null;

  /** What holds each loaded chunk's assets in the loader's cache, released when the chunk unloads. */
  private readonly chunkScopes: Map<MapGraphNodeType, AssetScope> = new Map();
  /** The chunk each entity a chunk loaded itself came with - it shares that chunk's cached assets. */
  private readonly loadedWith: Map<IEntity, MapGraphNodeType> = new Map();

  private _initialLoadComplete$: BehaviorSubject<boolean> = new BehaviorSubject<boolean>(false);
  /**
   * `true` once the first batch of chunks (those within `loadDepth` of the cursor when spawned) has
   * been loaded - that batch only: chunks queued later (a cursor move, a retry) neither complete it
   * nor hold it up. A chunk of that batch that failed on the network (see `isTransientLoadError`)
   * counts as done: the flag doesn't wait for a connection that may not come back, and the chunk
   * is retried in the background (`retryNetworkFailures`) and announced by `chunkLoaded$` once it
   * loads. So `true` can mean "complete, with holes": `retryingChunks` lists the chunks still
   * missing then, `chunkLoadFailed$` reports each failure. Any other failure in that batch leaves
   * the flag `false`, the error going to the app.
   */
  public get initialLoadComplete$(): Observable<boolean> {
    return this._initialLoadComplete$.asObservable();
  }

  private _nearestDummy$: BehaviorSubject<Graph<MapGraphNodeType> | null> =
    new BehaviorSubject<Graph<MapGraphNodeType> | null>(null);

  /** The graph node nearest to `loaderCursor$` as of the last load scan; `null` before the first one. */
  public get nearestDummy(): Graph<MapGraphNodeType> | null {
    return this._nearestDummy$.getValue();
  }

  protected _chunkLoaded$: Subject<
    [
      LoadResultWithProps<TypeDoc>,
      {
        position: Point3;
        rotation: Point4;
      },
      MapGraphNodeType,
    ]
  > = new Subject<[LoadResultWithProps<TypeDoc>, { position: Point3; rotation: Point4 }, MapGraphNodeType]>();
  /**
   * Fires once per loaded chunk, carrying the load result, its resolved position/rotation, and the
   * `MapGraphNodeType` node itself (the same object identity `attachToChunk` expects) - the third
   * element is for app code that spawns *additional* content per chunk beyond what the chunk's own
   * GLB contains (e.g. traffic placed at that chunk's dummies), so it has a handle to pass to
   * `attachToChunk` and get that content cleaned up automatically on unload too.
   */
  public get chunkLoaded$(): Observable<
    [
      LoadResultWithProps<TypeDoc>,
      {
        position: Point3;
        rotation: Point4;
      },
      MapGraphNodeType,
    ]
  > {
    return this._chunkLoaded$.asObservable();
  }

  protected _chunkLoadFailed$: Subject<MapGraphChunkLoadFailure> = new Subject<MapGraphChunkLoadFailure>();
  /**
   * Fires for every chunk load that failed while the entity is in the world, except one cancelled
   * by the entity leaving it: a connection failure (`isTransientLoadError`), with the delay of the
   * retry planned for it (`retryIn`), and any other failure (a file that doesn't parse, a throwing
   * `prepareChunk`), which is also passed on to the app as a rejection. A retried chunk fires again
   * for each retry that fails, and `chunkLoaded$` once it loads. For an app that tells the player
   * about a lost connection, or holds something back while the ground under it is missing - see
   * `retryingChunks` for the chunks missing right now.
   */
  public get chunkLoadFailed$(): Observable<MapGraphChunkLoadFailure> {
    return this._chunkLoadFailed$.asObservable();
  }

  /**
   * The chunks within `loadDepth` that are not loaded because their load failed on the network,
   * and that are being retried (`retryNetworkFailures`): waiting for their next try, or loading
   * again. A chunk leaves the list when it loads, fails for another reason or leaves the load
   * window; `initialLoadComplete$` does not wait for these.
   */
  public get retryingChunks(): MapGraphNodeType[] {
    return [...this.chunkRetries.keys()];
  }

  protected readonly mapGraphNodes: MapGraph[];

  protected readonly options: Gg3dMapGraphEntityOptions;

  protected loadClock: PausableClock | null = null;

  private _loadRateLimit: number = 1;
  /**
   * How many times per second of world time the entity looks for the node nearest to the cursor
   * (and, when it changed, recomputes which chunks to load and unload); `0` on every world tick.
   * Default `1`; can be changed at any time.
   */
  get loadRateLimit(): number {
    return this._loadRateLimit;
  }

  set loadRateLimit(value: number) {
    this._loadRateLimit = value;
    if (this.loadClock) {
      this.loadClock.tickRateLimit = value;
    }
  }

  /**
   * @param mapGraph - The graph to stream (any of its nodes): kept, and its nodes' `position`/
   * `rotation` rewritten in place by a frame switch
   * @param options - Overrides of the defaults
   */
  constructor(
    public readonly mapGraph: MapGraph,
    options: Partial<Gg3dMapGraphEntityOptions> = {},
  ) {
    super();
    this.options = { ...defaultOptions, ...options };
    this.mapGraphNodes = mapGraph.nodes();
  }

  /**
   * The chunks this entity loads first once spawned, at the cursor's current position - the ones
   * worth preloading with the level (the `"MapGraph"` level class does).
   */
  public get initialChunks(): MapGraphNodeType[] {
    const nearest = this.mapGraph.getNearestDummy(this.mapGraphNodes, this.loaderCursor$.getValue());
    return [...nearest.walkRead(this.options.loadDepth)].map(node => node.data);
  }

  /**
   * Starts streaming: the load clock (`loadRateLimit`), the retries of chunks that failed on the
   * network, and the first batch of chunks around `loaderCursor$`, whose loads start right away.
   */
  onSpawned(world: Gg3dWorld<TypeDoc>) {
    super.onSpawned(world);
    this.chunkLoads = new AbortController();
    this.loadClock = world.createClock(true);
    this.loadClock.tickRateLimit = this._loadRateLimit;

    const signal = this.chunkLoads.signal;
    let loadList: MapGraphNodeType[] = [];
    let unloadList: MapGraphNodeType[] = [];
    // The most recently computed "still allowed to stay loaded" set, kept around so a chunk whose
    // `loadChunk()` finishes *after* this moved on can be checked against it directly - see
    // `queueIfNowStale`'s own doc for why that's needed at all.
    let lastCanBeLoaded: Set<MapGraphNodeType> = new Set();
    // The chunks within `loadDepth` as of the last scan: the ones a failed chunk is retried while among.
    let lastWanted: Set<MapGraphNodeType> = new Set();
    // Whether the first batch (the chunks within `loadDepth` when spawned) was handed to the loader.
    // Only that batch completes the initial load: a later one - the retry of a chunk that failed on
    // the network, chunks queued by a cursor move - may settle while it is still downloading.
    let initialBatchStarted = this._initialLoadComplete$.value;

    const retries = this.chunkRetries;
    const dropRetry = (node: MapGraphNodeType) => {
      const retry = retries.get(node);
      if (retry?.timer) {
        clearTimeout(retry.timer);
      }
      retries.delete(node);
    };
    const retryNow = (node: MapGraphNodeType) => {
      const retry = retries.get(node);
      if (retry?.timer) {
        clearTimeout(retry.timer);
        retry.timer = null;
      }
      if (signal.aborted || !lastWanted.has(node) || this.loaded.has(node)) {
        retries.delete(node);
        return;
      }
      if (!this.loadingNodes.has(node) && !loadList.includes(node)) {
        loadList.push(node);
      }
    };
    /**
     * Warns about a chunk's network failure (once, until the chunk loads) and plans its retry.
     * Returns the delay of that retry, `null` when there is none.
     */
    const onNetworkFailure = (node: MapGraphNodeType, error: unknown): number | null => {
      let retry = retries.get(node);
      if (!retry) {
        console.warn(
          `${this.name}: chunk "${node.path}" failed to load on the network` +
            (this.options.retryNetworkFailures ? '; retrying while it stays in range' : ''),
          error,
        );
        if (!this.options.retryNetworkFailures) {
          return null;
        }
        retry = { failures: 0, timer: null };
        retries.set(node, retry);
      }
      if (!lastWanted.has(node)) {
        dropRetry(node);
        return null;
      }
      const delay = Math.min(this.options.retryDelay * 2 ** retry.failures, this.options.maxRetryDelay);
      retry.failures++;
      retry.timer = setTimeout(() => retryNow(node), delay);
      return delay;
    };
    /**
     * `loadChunk`, with a network failure (`isTransientLoadError`) caught: warned about, retried as
     * `retryNetworkFailures` says, and resolved - it never reaches the app as an error. Anything
     * else (an abort, a file that doesn't parse, a throwing `prepareChunk`) rejects. Every failure
     * but a cancelled load is reported on `chunkLoadFailed$`, as long as the entity is in the world.
     */
    const loadOrRetry = (node: MapGraphNodeType): Promise<void> =>
      this.loadChunk(node).then(
        () => {
          dropRetry(node);
        },
        error => {
          if (isAbortError(error) || !isTransientLoadError(error)) {
            dropRetry(node);
            if (!isAbortError(error) && !signal.aborted) {
              this._chunkLoadFailed$.next({ node, error, retryIn: null });
            }
            throw error;
          }
          if (signal.aborted) {
            // left the world while a load that doesn't stop on the signal was running: nobody
            // waits for this chunk any more, so its connection failure is nobody's error
            dropRetry(node);
            return;
          }
          this._chunkLoadFailed$.next({ node, error, retryIn: onNetworkFailure(node, error) });
        },
      );
    const onOnline = () => [...retries.keys()].filter(node => retries.get(node)!.timer).forEach(retryNow);
    const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
    if (hasWindow) {
      window.addEventListener('online', onOnline);
    }
    this.stopChunkRetries = () => {
      [...retries.keys()].forEach(dropRetry);
      if (hasWindow) {
        window.removeEventListener('online', onOnline);
      }
    };

    this.loadClock!.tick$.pipe(
      startWith(null), // map will perform initial loading even if world not started yet. Handy to preload map
      takeUntil(this._onRemoved$),
      map(() => this.mapGraph.getNearestDummy(this.mapGraphNodes, this.loaderCursor$.getValue())),
      distinctUntilChanged(),
      tap(node => this._nearestDummy$.next(node)),
    ).subscribe(currentChunk => {
      let haveToBeLoaded: Set<MapGraphNodeType> = new Set();
      let canBeLoaded: Set<MapGraphNodeType>;
      if (this.options.inertia > 0) {
        canBeLoaded = new Set();
        const nodes = currentChunk.walkReadPreserveDepth(this.options.loadDepth + this.options.inertia);
        for (let distance = 0; distance < nodes.length; distance++) {
          nodes[distance].forEach(node => canBeLoaded.add(node.data));
          if (distance <= this.options.loadDepth) {
            nodes[distance].forEach(node => haveToBeLoaded.add(node.data));
          }
        }
      } else {
        currentChunk.walkRead(this.options.loadDepth).forEach(node => haveToBeLoaded.add(node.data));
        // a copy: `haveToBeLoaded` loses the loaded and loading nodes below, which stay allowed
        canBeLoaded = new Set(haveToBeLoaded);
      }
      lastCanBeLoaded = canBeLoaded;
      lastWanted = new Set(haveToBeLoaded);
      // a failed chunk out of range is no longer retried; one in range waiting for its retry is
      // queued by its timer, not here
      for (const [node, retry] of [...retries]) {
        if (!lastWanted.has(node)) {
          dropRetry(node);
        } else if (retry.timer) {
          haveToBeLoaded.delete(node);
        }
      }
      // a chunk still waiting in the queue that is already out of range would only be loaded to be
      // unloaded right after - it falls behind the cursor on a device that loads slower than it moves
      loadList = loadList.filter(n => canBeLoaded.has(n));
      for (const loadedNode of this.loaded.keys()) {
        if (!canBeLoaded.has(loadedNode)) {
          if (!unloadList.includes(loadedNode)) {
            unloadList.push(loadedNode);
          }
        } else {
          haveToBeLoaded.delete(loadedNode);
        }
      }
      // A node already mid-load must not be queued again - see `loadingNodes`'s own doc for why
      // that's reachable even though `loadList` itself is deduped (it gets cleared before the load
      // it queued actually finishes).
      for (const loadingNode of this.loadingNodes) {
        haveToBeLoaded.delete(loadingNode);
      }
      for (let n of Array.from(haveToBeLoaded.keys())) {
        if (!loadList.includes(n)) {
          loadList.push(n);
        }
      }
    });
    /**
     * The unload-candidate scan above only runs when `nearestDummy` actually changes to a value
     * distinct from its immediate predecessor - a node whose `loadChunk()` is still in flight at
     * that moment is invisible to it (it's tracked in `loadingNodes`, not yet `this.loaded`), so it
     * never gets a chance to land in `unloadList` for that transition. If `nearestDummy` then
     * settles and stops changing before that load actually resolves, no *later* scan ever
     * reconsiders it either - the node stays loaded indefinitely even though it already fell
     * outside `canBeLoaded` by the time it finished. Called right after each `loadChunk()`
     * settles (successfully) to close that gap: re-checks the node against the load-eligibility
     * set as it stood the moment loading finished, and queues it for unload immediately if it's
     * already stale, instead of waiting for a `nearestDummy` change that may never come.
     */
    const queueIfNowStale = (node: MapGraphNodeType) => {
      if (this.loaded.has(node) && !lastCanBeLoaded.has(node) && !unloadList.includes(node)) {
        unloadList.push(node);
      }
    };
    this.tick$
      .pipe(
        startWith(null), // map will perform initial loading even if world not started yet. Handy to preload map
        takeUntil(this._onRemoved$),
      )
      .subscribe(() => {
        if (unloadList.length) {
          for (const n of unloadList) {
            this.disposeChunk(n);
          }
          unloadList = [];
        }
        if (loadList.length) {
          if (this._initialLoadComplete$.value && loadList.length > this.options.maxNodesLoadingPerTick) {
            let loadNow = loadList.slice(0, this.options.maxNodesLoadingPerTick);
            loadList = loadList.slice(this.options.maxNodesLoadingPerTick);
            Promise.all(loadNow.map(loadOrRetry))
              .then(() => loadNow.forEach(queueIfNowStale))
              .catch(ignoreAbort);
          } else {
            const loadingNow = loadList;
            const isInitialBatch = !initialBatchStarted;
            initialBatchStarted = true;
            // a chunk that failed on the network resolves too: the initial load doesn't wait for it
            Promise.all(loadingNow.map(loadOrRetry))
              .then(() => {
                loadingNow.forEach(queueIfNowStale);
                if (isInitialBatch && !this._initialLoadComplete$.value) {
                  this._initialLoadComplete$.next(true);
                }
              })
              .catch(ignoreAbort);
            loadList = [];
          }
        }
      });
  }

  /**
   * `IFrameSwitchable`: moves every node of the graph (`position` and `rotation`, written into the
   * node objects in place, so `loaded`, `attachToChunk` and `chunkLoaded$` keep working with the same
   * nodes) and the loader cursor by `delta`. The loaded chunks' entities are children, which the
   * world moves itself; a chunk still loading is moved once its entities arrive. Which chunks are
   * loaded doesn't change: distances between the cursor and the nodes are the same as before.
   *
   * The graph's nodes are the `MapGraph` this entity was built from: after a switch they hold
   * positions in the new frame. An app keeping its own copies of node positions maps them through
   * `Gg3dWorld.frameSwitched$`.
   */
  public onFrameSwitch(delta: Frame3d): void {
    for (const graphNode of this.mapGraphNodes) {
      const node = graphNode.data;
      node.position = delta.toGlobalPoint(node.position);
      node.rotation = delta.toGlobalRotation(node.rotation ?? Qtrn.O);
    }
    for (const node of this.loadingNodes) {
      const preparing = this.preparingEntities.get(node);
      if (preparing) {
        preparing.forEach(entity => isFrameSwitchable(entity) && entity.onFrameSwitch(delta));
      } else {
        const earlier = this.loadingSwitches.get(node);
        this.loadingSwitches.set(node, earlier ? delta.compose(earlier) : delta);
      }
    }
    this.loaderCursor$.next(delta.toGlobalPoint(this.loaderCursor$.getValue()));
  }

  /** Moves entities that arrived for `node` by the switches made while they were loading. */
  private catchUpWithSwitches(node: MapGraphNodeType, entities: IEntity[]): void {
    const pending = this.loadingSwitches.get(node);
    if (!pending) {
      return;
    }
    this.loadingSwitches.delete(node);
    for (const entity of entities) {
      if (isFrameSwitchable(entity)) {
        entity.onFrameSwitch(pending);
      }
    }
  }

  /**
   * Stops streaming: cancels the chunk loads in flight and the pending retries, stops the load
   * clock and resets `loaderCursor$` to the origin. The loaded chunks leave the world with the
   * entity (they are children) and stay in `loaded`.
   */
  onRemoved() {
    super.onRemoved();
    this.stopChunkRetries?.();
    this.stopChunkRetries = null;
    this.chunkLoads?.abort();
    this.chunkLoads = null;
    if (this.loadClock) {
      this.loadClock.stop();
      this.loadClock = null;
    }
    this.loaderCursor$.next(Pnt3.O);
  }

  /**
   * Loads one chunk: its GLB (with props), then {@link prepareChunk}, then adds everything as
   * children, records it in `loaded` and fires `chunkLoaded$`. Called by the tick loop for each
   * node entering the load window; the node stays in `loadingNodes` (never queued again, never
   * unloaded) until this settles.
   *
   * Per-chunk work an app adds belongs in {@link prepareChunk}, not in an override of this method
   * that awaits something after `super.loadChunk(node)`: by the time `super.loadChunk` returns, the
   * chunk is already in `loaded` and no longer loading, so the unload scan can dispose it while the
   * override is still awaiting, and whatever the override then puts back (`loaded.set`,
   * `addChildren`, `attachToChunk`) resurrects a chunk that is gone - a `loaded` entry without its
   * terrain that never loads again, or a second copy if the node re-entered the window meanwhile.
   *
   * A failure rejects, the chunk thrown away. The tick loop catches a failure on the network
   * (`isTransientLoadError`: no connection, a stalled download, a 5xx answer - from the GLB, its
   * `.meta`, a texture or a fetch of `prepareChunk`'s own): a `console.warn` once per chunk, then,
   * with `retryNetworkFailures`, the chunk is loaded again after `retryDelay`, doubling up to
   * `maxRetryDelay`, while it stays within `loadDepth`; the window's `online` event retries at once.
   * Any other failure is passed on to the app (an unhandled rejection). Both kinds are reported on
   * `chunkLoadFailed$`.
   * @param node - The node to load
   * @returns The chunk's own entities (the GLB's and its props', without `prepareChunk`'s extras)
   * and the load result
   */
  protected async loadChunk(node: MapGraphNodeType): Promise<[Entity3d<TypeDoc>[], LoadResultWithProps<TypeDoc>]> {
    this.loadingNodes.add(node);
    // the chunk holds its assets on its own, so unloading it frees what no other chunk uses
    const scope = this.world!.loader.createAssetScope();
    const signal = this.chunkLoads?.signal;
    let entities: Entity3d<TypeDoc>[] = [];
    let extras: (IEntity & IPositionable3d)[] = [];
    let committed = false;
    try {
      const loaded = await this.world!.loader.loadGgGlb(node.path, {
        position: node.position,
        rotation: node.rotation || Qtrn.O,
        ...node.loadOptions,
        scope,
        signal,
      });
      entities = [
        ...loaded.entities,
        ...(loaded.props || [])
          .map(p => p.entities)
          .reduce((p, c) => {
            p.push(...c);
            return p;
          }, []),
      ];
      // removed from the world while a load that ignored the signal was finishing
      throwIfAborted(signal);
      // placed where the node was when the load started; prepareChunk sees them in the current frame
      this.catchUpWithSwitches(node, entities);
      this.preparingEntities.set(node, entities);
      extras = await this.prepareChunk(node, loaded, entities, signal);
      this.preparingEntities.delete(node);
      // removed from the world while the chunk was being prepared
      throwIfAborted(signal);
      const chunkEntities: (IEntity & IPositionable3d)[] = [...entities, ...extras];
      committed = true;
      this.loaded.set(node, chunkEntities);
      this.chunkScopes.set(node, scope);
      entities.forEach(e => this.loadedWith.set(e, node));
      this.addChildren(...chunkEntities);
      this._chunkLoaded$.next([loaded, { position: node.position, rotation: node.rotation || Qtrn.O }, node]);
      return [entities, loaded];
    } catch (e) {
      if (!committed) {
        entities.forEach(entity => entity.dispose());
        extras.forEach(entity => entity.dispose());
        scope.release();
      }
      throw e;
    } finally {
      this.loadingNodes.delete(node);
      this.loadingSwitches.delete(node);
      this.preparingEntities.delete(node);
    }
  }

  /**
   * Per-chunk work between loading a chunk's GLB and adding the chunk to the world: override it to
   * adjust the loaded entities (shared materials, visibility, ...) and to load or build content
   * that belongs to the chunk (props, signs, decals). Awaited while the node is still loading, so
   * the chunk can't be unloaded or loaded a second time in the meantime; a chunk that left the
   * load window while it was being prepared is added and then unloaded on the next tick, like any
   * load that finished late.
   *
   * A frame switch (`Gg3dWorld.switchFrame`) during the hook moves `node` and `entities` at once;
   * entities the hook is building itself are its own to place - from `node.position` or the loaded
   * entities after its last `await`, or by mapping them through `Gg3dWorld.frameSwitched$`. Override this rather than {@link loadChunk} - see its doc for the race
   * an override awaiting after `super.loadChunk` runs into.
   *
   * The returned entities are added as children together with the chunk's own, are part of
   * `loaded.get(node)` and are removed and disposed when the chunk unloads, exactly like content
   * given to `attachToChunk`. They don't share the chunk's cached assets (nothing loaded with the
   * chunk's scope), so `detachFromChunk` doesn't make them hold those.
   *
   * If the map graph leaves the world meanwhile (`signal` aborted) or this throws, the chunk is
   * thrown away: its entities and the returned ones are disposed, its assets released, and the
   * error is passed on (an abort is not reported; a network failure is retried, see
   * {@link loadChunk}). Entities this creates and doesn't return (it
   * threw before) are its own to dispose. The loaded entities share geometry and materials with
   * the loader's cached originals (unless loaded with `CachingStrategy.Nothing`): clone a material
   * before changing it for one chunk only.
   * @param node - The node being loaded
   * @param loaded - The chunk's load result (as `chunkLoaded$` will carry it)
   * @param entities - The chunk's own entities: the GLB's and its props'
   * @param signal - Aborted when the map graph leaves the world; pass it on to loads made here
   * @returns Extra entities belonging to the chunk; the default returns none
   */
  protected async prepareChunk(
    node: MapGraphNodeType,
    loaded: LoadResultWithProps<TypeDoc>,
    entities: Entity3d<TypeDoc>[],
    signal: AbortSignal | undefined,
  ): Promise<(IEntity & IPositionable3d)[]> {
    return [];
  }

  /**
   * Attaches already-constructed entities to an already-loaded chunk's own lifecycle: added as
   * children now (same as the chunk's own GLB-loaded entities), and automatically removed/disposed
   * the next time that chunk unloads. For content spawned in reaction to `chunkLoaded$` that isn't
   * itself part of the chunk's GLB (e.g. traffic placed per-chunk by app code) - without this, such
   * content has no lifecycle tied to the chunk at all, and leaks (and, if it reuses names on a later
   * reload while the leaked copy is still around, collides with them) once the chunk unloads.
   *
   * An entity currently attached to another chunk (or detached earlier via `detachFromChunk`) is
   * moved over in place: it stays spawned throughout, only the chunk it unloads with changes.
   * @param node - The chunk this content belongs to, as received via `chunkLoaded$`'s third tuple element
   * @param entities - The entities to attach
   * @throws if `node` is not currently loaded (never loaded, or already unloaded)
   */
  public attachToChunk(node: MapGraphNodeType, entities: (IEntity & IPositionable3d)[]): void {
    const attached = this.loaded.get(node);
    if (!attached) {
      throw new Error('Cannot attach entities to a chunk that is not currently loaded');
    }
    this.detachFromChunk(entities);
    attached.push(...entities);
    // an entity that is already a child must not go through `addChildren` again: reparenting
    // removes it from the world and spawns it anew
    const newChildren = entities.filter(e => e.parent !== this);
    if (newChildren.length) {
      this.addChildren(...newChildren);
    }
  }

  /**
   * Releases entities from whichever loaded chunk they are attached to, without removing them from
   * the world: they stay spawned, as children of this entity, and no chunk's unload touches them
   * any more. For content that has to outlive the chunk it was spawned with (e.g. a vehicle the
   * player drove away from its home chunk) - hand it back with `attachToChunk` once it should
   * follow a chunk's lifecycle again, or remove it yourself. An entity the chunk loaded itself
   * shares the chunk's cached geometry, materials and shapes: it keeps them alive on its own from
   * here on, until it is disposed, so the chunk unloading doesn't free them under it.
   * @param entities - The entities to detach; one not attached to any chunk is skipped
   * @returns The entities that were actually attached to a chunk, and no longer are
   */
  public detachFromChunk(entities: (IEntity & IPositionable3d)[]): (IEntity & IPositionable3d)[] {
    const detached: (IEntity & IPositionable3d)[] = [];
    for (const attached of this.loaded.values()) {
      for (const entity of entities) {
        const index = attached.indexOf(entity);
        if (index >= 0) {
          attached.splice(index, 1);
          detached.push(entity);
          this.holdChunkAssets(entity);
        }
      }
    }
    return detached;
  }

  /** Lets an entity a chunk loaded keep that chunk's assets after leaving it, until disposed. */
  private holdChunkAssets(entity: IEntity): void {
    const node = this.loadedWith.get(entity);
    const chunkScope = node && this.chunkScopes.get(node);
    this.loadedWith.delete(entity);
    if (!chunkScope || !this.world) {
      return;
    }
    const hold = this.world.loader.createAssetScope();
    hold.adopt(chunkScope);
    const release = () => hold.release();
    entity.disposed$.subscribe({ next: release, complete: release });
  }

  public override dispose(): void {
    super.dispose();
    this.loadedWith.clear();
    for (const scope of this.chunkScopes.values()) {
      scope.release();
    }
    this.chunkScopes.clear();
  }

  protected disposeChunk(node: MapGraphNodeType) {
    if (!this.loaded.has(node)) {
      return;
    }
    const entities = this.loaded.get(node)!;
    entities.forEach(e => this.loadedWith.delete(e));
    this.removeChildren(entities, true);
    this.loaded.delete(node);
    this.chunkScopes.get(node)?.release();
    this.chunkScopes.delete(node);
  }
}

/** A chunk load cancelled because the map graph left the world is not an error. */
function ignoreAbort(error: unknown): void {
  if (!isAbortError(error)) {
    throw error;
  }
}
