import {
  Entity3d,
  Gg3dWorld,
  HttpStatusError,
  IEntity,
  IPositionable3d,
  LoadResultWithProps,
  MapGraph,
  MapGraph3dEntity,
  MapGraphChunkLoadFailure,
  MapGraphNodeType,
} from '../../../src';

describe('MapGraph3dEntity', () => {
  let world: Gg3dWorld;

  beforeEach(async () => {
    world = new Gg3dWorld({
      visualScene: { init: async () => {}, dispose: () => {} } as any,
      physicsWorld: { init: async () => {}, simulate: () => {}, dispose: () => {} } as any,
    });
    await world.init();
    // Drive the world's tick loop manually (no real/fake timers involved at all) - matches the
    // console "step" command's own pattern (start, then immediately pause, so `step()` can fire
    // exact, fully controlled ticks going forward).
    world.worldClock.start();
    world.worldClock.pause();
  });

  const step = (ms: number = 1000 / 120) => world.worldClock.step(ms);

  // Chases a resolved mock loader promise through `await loadGgGlb()` -> the rest of
  // `loadChunk()` -> `loadChunk()`'s own returned promise settling -> `Promise.all(...)` settling
  // -> its `.then()` callback actually running - each step is its own microtask hop, so a single
  // `await Promise.resolve()` isn't enough.
  const flushMicrotasks = async (hops: number = 10) => {
    for (let i = 0; i < hops; i++) {
      await Promise.resolve();
    }
  };

  it("unloads a chunk whose loadChunk() only resolves after nearestDummy already moved on and stopped changing - even though no later scan is ever triggered by a nearestDummy change to notice it's stale", async () => {
    // Two nodes far enough apart that only one is ever within loadDepth 0 of the cursor at a time.
    const nodeA: MapGraphNodeType = { path: 'a', position: { x: 0, y: 0, z: 0 }, loadOptions: {} };
    const nodeB: MapGraphNodeType = { path: 'b', position: { x: 1000, y: 0, z: 0 }, loadOptions: {} };
    const graph = MapGraph.fromMapArray([nodeA, nodeB]);

    let resolveA!: (v: unknown) => void;
    const pendingA = new Promise(resolve => {
      resolveA = resolve;
    });
    jest.spyOn(world.loader, 'loadGgGlb').mockImplementation((path: string): any => {
      if (path === 'a') {
        return pendingA;
      }
      return Promise.resolve({ entities: [], meta: { dummies: [] } });
    });

    const mapGraphEntity = new MapGraph3dEntity(graph, { loadDepth: 0, inertia: 0, maxNodesLoadingPerTick: 10 });
    // The load clock defaults to at most 1 tick/sec - irrelevant to what's under test here, and
    // would otherwise swallow the tiny steps below outright.
    mapGraphEntity.loadRateLimit = 0;
    // Spawning synchronously computes the initial load list (nearestDummy = nodeA, the cursor's
    // default position) and immediately kicks off loadChunk(nodeA) - see onSpawned's own
    // `startWith(null)` comments. nodeA is now in `loadingNodes`, awaiting `pendingA`.
    world.addEntity(mapGraphEntity);
    expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);

    // Move away from A to B, and settle there - this is the one nearestDummy transition that will
    // ever happen for the rest of the test, so the unload-candidate scan only ever runs once more,
    // right here, and never again. At this instant nodeA isn't in `this.loaded` yet (still
    // in-flight), so it's invisible to that scan - it neither gets queued for unload here nor
    // (before this fix) at any point afterward.
    mapGraphEntity.loaderCursor$.next(nodeB.position);
    step();

    // Now let nodeA's load actually finish, well after nearestDummy settled at B.
    resolveA({ entities: [], meta: { dummies: [] } });
    await flushMicrotasks();

    expect(mapGraphEntity.loaded.has(nodeA)).toBe(true);

    // No further nearestDummy change ever happens, so the only thing that can still notice nodeA
    // fell out of scope is the post-load staleness check - give it the next tick to act.
    step();

    expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
  });

  it('cancels a chunk load in flight when removed from the world, and frees what it loaded anyway', async () => {
    const node: MapGraphNodeType = { path: 'a', position: { x: 0, y: 0, z: 0 }, loadOptions: {} };
    let finish!: (v: unknown) => void;
    let signal: AbortSignal | undefined;
    // a load that ignores its signal and finishes after the removal
    jest.spyOn(world.loader, 'loadGgGlb').mockImplementation((_path: string, options: any): any => {
      signal = options.signal;
      return new Promise(resolve => (finish = resolve));
    });
    const createScope = jest.spyOn(world.loader, 'createAssetScope');
    const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([node]), { loadDepth: 0, inertia: 0 });
    world.addEntity(mapGraphEntity);
    const scope = createScope.mock.results[0].value;

    world.removeEntity(mapGraphEntity, true);
    expect(signal!.aborted).toBe(true);
    const chunkEntity = new Entity3d({});
    finish({ entities: [chunkEntity], meta: { dummies: [] } });
    await flushMicrotasks();

    expect(chunkEntity.disposed).toBe(true);
    expect(scope.released).toBe(true);
    expect(mapGraphEntity.loaded.size).toBe(0);
  });

  describe('attachToChunk / detachFromChunk', () => {
    const nodeA: MapGraphNodeType = { path: 'a', position: { x: 0, y: 0, z: 0 }, loadOptions: {} };
    const nodeB: MapGraphNodeType = { path: 'b', position: { x: 1000, y: 0, z: 0 }, loadOptions: {} };
    let mapGraphEntity: MapGraph3dEntity;

    // loads only the node nearest to the cursor: moving the cursor swaps which one is loaded
    const moveTo = async (node: MapGraphNodeType) => {
      mapGraphEntity.loaderCursor$.next(node.position);
      // the nearest node changes on the load clock's tick; the unload/load lists it computes are
      // applied by this entity's own tick, which may already have run in that same step
      step();
      step();
      await flushMicrotasks();
    };

    beforeEach(async () => {
      jest
        .spyOn(world.loader, 'loadGgGlb')
        .mockImplementation((): any => Promise.resolve({ entities: [], meta: { dummies: [] } }));
      mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([nodeA, nodeB]), {
        loadDepth: 0,
        inertia: 0,
        maxNodesLoadingPerTick: 10,
      });
      mapGraphEntity.loadRateLimit = 0;
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(true);
    });

    it('removes and disposes an attached entity when its chunk unloads', async () => {
      const entity = new Entity3d({});
      mapGraphEntity.attachToChunk(nodeA, [entity]);
      expect(entity.world).toBe(world);

      await moveTo(nodeB);

      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
      expect(entity.world).toBeNull();
      expect(entity.disposed).toBe(true);
    });

    it('keeps a detached entity spawned when its former chunk unloads, without respawning it', async () => {
      const entity = new Entity3d({});
      mapGraphEntity.attachToChunk(nodeA, [entity]);
      const removed = jest.fn();
      world.entityRemoved$.subscribe(removed);

      expect(mapGraphEntity.detachFromChunk([entity])).toEqual([entity]);
      await moveTo(nodeB);

      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
      expect(entity.world).toBe(world);
      expect(entity.disposed).toBe(false);
      expect(removed).not.toHaveBeenCalledWith(entity);
    });

    it('skips an entity that is not attached to any chunk', () => {
      const entity = new Entity3d({});
      world.addEntity(entity);

      expect(mapGraphEntity.detachFromChunk([entity])).toEqual([]);
      expect(entity.world).toBe(world);
    });

    it('re-attaches a detached entity to another chunk in place, and unloads it with that chunk', async () => {
      const entity = new Entity3d({});
      mapGraphEntity.attachToChunk(nodeA, [entity]);
      mapGraphEntity.detachFromChunk([entity]);
      await moveTo(nodeB);
      const removed = jest.fn();
      world.entityRemoved$.subscribe(removed);

      mapGraphEntity.attachToChunk(nodeB, [entity]);

      expect(entity.world).toBe(world);
      expect(removed).not.toHaveBeenCalled();

      await moveTo(nodeA);

      expect(entity.world).toBeNull();
      expect(entity.disposed).toBe(true);
    });

    it('moves an entity attached to one chunk over to another', async () => {
      // both nodes loaded at once
      world.removeEntity(mapGraphEntity, true);
      mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([nodeA, nodeB]), {
        loadDepth: 1,
        inertia: 0,
        maxNodesLoadingPerTick: 10,
      });
      mapGraphEntity.loadRateLimit = 0;
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();
      const entity = new Entity3d({});
      mapGraphEntity.attachToChunk(nodeA, [entity]);

      mapGraphEntity.attachToChunk(nodeB, [entity]);

      expect(mapGraphEntity.loaded.get(nodeA)).not.toContain(entity);
      expect(mapGraphEntity.loaded.get(nodeB)).toEqual([entity]);
      expect(entity.world).toBe(world);
    });
  });

  describe('prepareChunk', () => {
    const nodeA: MapGraphNodeType = { path: 'a', position: { x: 0, y: 0, z: 0 }, loadOptions: {} };
    const nodeB: MapGraphNodeType = { path: 'b', position: { x: 1000, y: 0, z: 0 }, loadOptions: {} };

    /** A map graph whose chunk preparation is driven by the test: `prepare` is called for each chunk. */
    class PreparingMapGraph extends MapGraph3dEntity {
      static readonly entityTypeName: string = 'PreparingMapGraph';

      constructor(
        public prepare: (
          node: MapGraphNodeType,
          entities: Entity3d[],
          signal: AbortSignal | undefined,
        ) => Promise<(IEntity & IPositionable3d)[]>,
      ) {
        super(MapGraph.fromMapArray([nodeA, nodeB]), { loadDepth: 0, inertia: 0, maxNodesLoadingPerTick: 10 });
        this.loadRateLimit = 0;
      }

      protected prepareChunk(
        node: MapGraphNodeType,
        _loaded: LoadResultWithProps,
        entities: Entity3d[],
        signal: AbortSignal | undefined,
      ): Promise<(IEntity & IPositionable3d)[]> {
        return this.prepare(node, entities, signal);
      }

      public load(node: MapGraphNodeType) {
        return this.loadChunk(node);
      }
    }

    const chunkEntities = new Map<string, Entity3d>();

    beforeEach(() => {
      chunkEntities.clear();
      jest.spyOn(world.loader, 'loadGgGlb').mockImplementation((path: string): any => {
        const entity = new Entity3d({});
        chunkEntities.set(path, entity);
        return Promise.resolve({ entities: [entity], meta: { dummies: [] } });
      });
    });

    const moveTo = async (mapGraphEntity: MapGraph3dEntity, node: MapGraphNodeType) => {
      mapGraphEntity.loaderCursor$.next(node.position);
      step();
      step();
      await flushMicrotasks();
    };

    it('adds the extra entities with the chunk and unloads them with it', async () => {
      const extra = new Entity3d({});
      const mapGraphEntity = new PreparingMapGraph(async node => (node === nodeA ? [extra] : []));
      const loadedChunks = jest.fn();
      mapGraphEntity.chunkLoaded$.subscribe(loadedChunks);
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();

      expect(mapGraphEntity.loaded.get(nodeA)).toEqual([chunkEntities.get('a'), extra]);
      expect(extra.world).toBe(world);
      expect(loadedChunks).toHaveBeenCalledTimes(1);

      await moveTo(mapGraphEntity, nodeB);

      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
      expect(chunkEntities.get('a')!.disposed).toBe(true);
      expect(extra.world).toBeNull();
      expect(extra.disposed).toBe(true);
    });

    it('does not add a chunk before it is prepared, and does not resurrect it after the cursor moved away meanwhile', async () => {
      const extra = new Entity3d({});
      let finishA!: (extras: (IEntity & IPositionable3d)[]) => void;
      let preparingA = 0;
      // the first preparation of A takes its time, a later one doesn't
      const mapGraphEntity = new PreparingMapGraph(node =>
        node === nodeA && preparingA++ === 0 ? new Promise(resolve => (finishA = resolve)) : Promise.resolve([]),
      );
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();

      // the GLB is loaded, the chunk is being prepared: not loaded yet, nothing added
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
      expect(chunkEntities.get('a')!.world).toBeNull();

      // the cursor leaves while A is being prepared: the unload scan can't touch a loading chunk
      await moveTo(mapGraphEntity, nodeB);
      expect(mapGraphEntity.loaded.has(nodeB)).toBe(true);
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);

      finishA([extra]);
      await flushMicrotasks();
      // finished late: unloaded on the next tick, terrain and extras together
      step();

      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
      expect(chunkEntities.get('a')!.disposed).toBe(true);
      expect(extra.disposed).toBe(true);
      expect(extra.world).toBeNull();
      expect(mapGraphEntity.loaded.has(nodeB)).toBe(true);

      // and it loads again, in full, once the cursor comes back
      await moveTo(mapGraphEntity, nodeA);
      expect(mapGraphEntity.loaded.get(nodeA)).toEqual([chunkEntities.get('a')]);
      expect(chunkEntities.get('a')!.world).toBe(world);
    });

    it('throws the chunk away when the map graph leaves the world while it is being prepared', async () => {
      const extra = new Entity3d({});
      let finishA!: (extras: (IEntity & IPositionable3d)[]) => void;
      let prepareSignal: AbortSignal | undefined;
      const mapGraphEntity = new PreparingMapGraph((_node, _entities, signal) => {
        prepareSignal = signal;
        return new Promise(resolve => (finishA = resolve));
      });
      const createScope = jest.spyOn(world.loader, 'createAssetScope');
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();
      const scope = createScope.mock.results[0].value;

      world.removeEntity(mapGraphEntity, true);
      expect(prepareSignal!.aborted).toBe(true);
      // a preparation that ignores the signal
      finishA([extra]);
      await flushMicrotasks();

      expect(chunkEntities.get('a')!.disposed).toBe(true);
      expect(extra.disposed).toBe(true);
      expect(scope.released).toBe(true);
      expect(mapGraphEntity.loaded.size).toBe(0);
    });

    it('throws the chunk away and passes the error on when preparing it fails', async () => {
      const mapGraphEntity = new PreparingMapGraph(async () => []);
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();
      const createScope = jest.spyOn(world.loader, 'createAssetScope');
      mapGraphEntity.prepare = async () => {
        throw new Error('no props');
      };

      await expect(mapGraphEntity.load(nodeB)).rejects.toThrow('no props');

      expect(chunkEntities.get('b')!.disposed).toBe(true);
      expect(createScope.mock.results[0].value.released).toBe(true);
      expect(mapGraphEntity.loaded.has(nodeB)).toBe(false);
    });
  });

  it('drops queued chunks that went out of range before their turn to load', async () => {
    // a line of nodes; loadDepth 1 loads the nearest one and its neighbours, one chunk per tick
    const nodes: MapGraphNodeType[] = [0, 1, 2, 3, 4, 5].map(i => ({
      path: `n${i}`,
      position: { x: i * 1000, y: 0, z: 0 },
      loadOptions: {},
    }));
    const loadedPaths: string[] = [];
    jest.spyOn(world.loader, 'loadGgGlb').mockImplementation((path: string): any => {
      loadedPaths.push(path);
      return Promise.resolve({ entities: [], meta: { dummies: [] } });
    });
    const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray(nodes), {
      loadDepth: 1,
      inertia: 0,
      maxNodesLoadingPerTick: 1,
    });
    mapGraphEntity.loadRateLimit = 0;
    world.addEntity(mapGraphEntity);
    await flushMicrotasks();
    expect(loadedPaths.sort()).toEqual(['n0', 'n1']);
    loadedPaths.length = 0;

    // jump to n4: the scan queues n4, n3 and n5, to load one per tick
    mapGraphEntity.loaderCursor$.next(nodes[4].position);
    step();
    await flushMicrotasks();
    // and back before the queue had its turn. The step that follows still hands the first queued
    // chunk to loadChunk: the chunk loading tick runs before the scan that sees the cursor moved
    mapGraphEntity.loaderCursor$.next(nodes[0].position);
    for (let i = 0; i < 10; i++) {
      step();
      await flushMicrotasks();
    }

    expect(loadedPaths).not.toContain('n3');
    expect(loadedPaths).not.toContain('n5');
    expect(loadedPaths).toEqual(expect.arrayContaining(['n0', 'n1']));
    expect([...mapGraphEntity.loaded.keys()].map(n => n.path).sort()).toEqual(['n0', 'n1']);
  });
  it('keeps a chunk that finished loading after the nearest node moved, when it is still in range', async () => {
    // a line of nodes; loadDepth 1 loads the nearest one and its neighbours
    const nodes: MapGraphNodeType[] = [0, 1, 2].map(i => ({
      path: `n${i}`,
      position: { x: i * 1000, y: 0, z: 0 },
      loadOptions: {},
    }));
    let finishN1!: (v: unknown) => void;
    jest
      .spyOn(world.loader, 'loadGgGlb')
      .mockImplementation((path: string): any =>
        path === 'n1'
          ? new Promise(resolve => (finishN1 = resolve))
          : Promise.resolve({ entities: [], meta: { dummies: [] } }),
      );
    const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray(nodes), {
      loadDepth: 1,
      inertia: 0,
      maxNodesLoadingPerTick: 10,
    });
    mapGraphEntity.loadRateLimit = 0;
    world.addEntity(mapGraphEntity);
    await flushMicrotasks();

    // n1 still loading while the nearest node moves to it: n1 stays in range
    mapGraphEntity.loaderCursor$.next(nodes[1].position);
    step();
    step();
    await flushMicrotasks();
    finishN1({ entities: [], meta: { dummies: [] } });
    await flushMicrotasks();
    step();
    step();

    expect([...mapGraphEntity.loaded.keys()].map(n => n.path).sort()).toEqual(['n0', 'n1', 'n2']);
  });

  it('does not complete the initial load when chunks queued by a cursor move finish before the first batch', async () => {
    const nodeA: MapGraphNodeType = { path: 'a', position: { x: 0, y: 0, z: 0 }, loadOptions: {} };
    const nodeB: MapGraphNodeType = { path: 'b', position: { x: 1000, y: 0, z: 0 }, loadOptions: {} };
    let finishA!: (v: unknown) => void;
    jest
      .spyOn(world.loader, 'loadGgGlb')
      .mockImplementation((path: string): any =>
        path === 'a'
          ? new Promise(resolve => (finishA = resolve))
          : Promise.resolve({ entities: [], meta: { dummies: [] } }),
      );
    const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([nodeA, nodeB]), {
      loadDepth: 0,
      inertia: 1,
      maxNodesLoadingPerTick: 10,
    });
    mapGraphEntity.loadRateLimit = 0;
    const complete = jest.fn();
    mapGraphEntity.initialLoadComplete$.subscribe(complete);
    world.addEntity(mapGraphEntity);
    await flushMicrotasks();

    // the first batch ("a") is still downloading when the cursor moves on and "b" loads
    mapGraphEntity.loaderCursor$.next(nodeB.position);
    step();
    step();
    await flushMicrotasks();
    expect(mapGraphEntity.loaded.has(nodeB)).toBe(true);
    expect(complete).toHaveBeenLastCalledWith(false);

    finishA({ entities: [], meta: { dummies: [] } });
    await flushMicrotasks();
    expect(complete).toHaveBeenLastCalledWith(true);
  });

  describe('network failures', () => {
    const nodeA: MapGraphNodeType = { path: 'a', position: { x: 0, y: 0, z: 0 }, loadOptions: {} };
    const nodeB: MapGraphNodeType = { path: 'b', position: { x: 1000, y: 0, z: 0 }, loadOptions: {} };
    const loaded = () => Promise.resolve({ entities: [], meta: { dummies: [] } });
    const offline = () => Promise.reject(new TypeError('Failed to fetch'));

    let warn: jest.SpyInstance;
    let catchSpy: jest.SpyInstance;
    /**
     * The rejections the map graph passes on (`.catch(ignoreAbort)` rethrowing), which would reach
     * the app's unhandled rejection handler: captured here (which handles them) to be asserted on.
     */
    let unhandled: unknown[];
    /** How the loader answers each path, in turn: the last answer repeats. */
    let answers: Record<string, (() => Promise<unknown>)[]>;
    let calls: string[];

    beforeEach(() => {
      jest.useFakeTimers();
      warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      unhandled = [];
      const originalCatch = Promise.prototype.catch;
      catchSpy = jest.spyOn(Promise.prototype, 'catch').mockImplementation(function (
        this: Promise<unknown>,
        onRejected?: ((reason: any) => unknown) | null,
      ) {
        const result = originalCatch.call(this, onRejected);
        originalCatch.call(result, (reason: unknown) => unhandled.push(reason));
        return result;
      });
      answers = {};
      calls = [];
      jest.spyOn(world.loader, 'loadGgGlb').mockImplementation((path: string): any => {
        calls.push(path);
        const queue = answers[path] ?? [loaded];
        return (queue.length > 1 ? queue.shift()! : queue[0])();
      });
    });

    afterEach(() => {
      catchSpy.mockRestore();
      jest.useRealTimers();
      warn.mockRestore();
    });

    const spawn = async (options: Partial<ConstructorParameters<typeof MapGraph3dEntity>[1]> = {}) => {
      const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([nodeA, nodeB]), {
        loadDepth: 0,
        inertia: 0,
        maxNodesLoadingPerTick: 10,
        ...options,
      });
      mapGraphEntity.loadRateLimit = 0;
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();
      return mapGraphEntity;
    };

    /** Runs the timers due in `ms`, then the tick that loads what they queued. */
    const wait = async (ms: number) => {
      jest.advanceTimersByTime(ms);
      step();
      await flushMicrotasks();
    };

    const settleRejections = () => flushMicrotasks();

    it('warns once, rejects nothing, and loads the chunk on a later retry, waiting longer each time', async () => {
      answers.a = [offline, offline, offline, loaded];
      const mapGraphEntity = await spawn();
      const chunkLoaded = jest.fn();
      mapGraphEntity.chunkLoaded$.subscribe(chunkLoaded);
      await settleRejections();

      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
      expect(unhandled).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('"a"');
      expect(warn.mock.calls[0][1]).toBeInstanceOf(TypeError);
      expect(calls).toEqual(['a']);

      // 1 s, then 2 s, then 4 s
      await wait(999);
      expect(calls).toEqual(['a']);
      await wait(1);
      expect(calls).toEqual(['a', 'a']);
      await wait(1999);
      expect(calls).toEqual(['a', 'a']);
      await wait(1);
      expect(calls).toEqual(['a', 'a', 'a']);
      await wait(3999);
      expect(calls).toEqual(['a', 'a', 'a']);
      await wait(1);
      expect(calls).toEqual(['a', 'a', 'a', 'a']);

      expect(mapGraphEntity.loaded.has(nodeA)).toBe(true);
      expect(chunkLoaded).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      await settleRejections();
      expect(unhandled).toEqual([]);
    });

    it('caps the delay between retries at maxRetryDelay', async () => {
      answers.a = [offline];
      await spawn({ retryDelay: 1000, maxRetryDelay: 3000 });
      await wait(1000);
      await wait(2000);
      expect(calls).toHaveLength(3);
      await wait(2999);
      expect(calls).toHaveLength(3);
      await wait(1);
      expect(calls).toHaveLength(4);
      await wait(3000);
      expect(calls).toHaveLength(5);
    });

    it('retries a chunk whose server answers with a 5xx status, not one that answers 404', async () => {
      answers.a = [() => Promise.reject(new HttpStatusError('a.glb', 503, 'Service Unavailable')), loaded];
      const mapGraphEntity = await spawn();
      await wait(1000);
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(true);
      await settleRejections();
      expect(unhandled).toEqual([]);

      answers.b = [() => Promise.reject(new HttpStatusError('b.glb', 404, 'Not Found'))];
      mapGraphEntity.loaderCursor$.next(nodeB.position);
      step();
      step();
      await flushMicrotasks();
      await settleRejections();
      expect(unhandled).toHaveLength(1);
      expect((unhandled[0] as HttpStatusError).status).toBe(404);
    });

    it('passes any other failure on to the app, without retrying', async () => {
      answers.a = [() => Promise.reject(new Error('broken glb'))];
      const mapGraphEntity = await spawn();
      await settleRejections();

      expect(unhandled).toHaveLength(1);
      expect((unhandled[0] as Error).message).toBe('broken glb');
      expect(warn).not.toHaveBeenCalled();
      await wait(60000);
      expect(calls).toEqual(['a']);
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
    });

    it('stops retrying a chunk that left the load window, and loads it at once when it comes back', async () => {
      answers.a = [offline, loaded];
      const mapGraphEntity = await spawn();

      mapGraphEntity.loaderCursor$.next(nodeB.position);
      step();
      step();
      await flushMicrotasks();
      expect(mapGraphEntity.loaded.has(nodeB)).toBe(true);
      await wait(60000);
      expect(calls).toEqual(['a', 'b']);

      mapGraphEntity.loaderCursor$.next(nodeA.position);
      step();
      step();
      await flushMicrotasks();
      expect(calls).toEqual(['a', 'b', 'a']);
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(true);
    });

    it('stops retrying when the map graph leaves the world', async () => {
      answers.a = [offline, loaded];
      const timersBefore = jest.getTimerCount();
      const mapGraphEntity = await spawn();
      expect(jest.getTimerCount()).toBe(timersBefore + 1);

      world.removeEntity(mapGraphEntity, true);
      expect(jest.getTimerCount()).toBe(timersBefore);
      await wait(60000);
      expect(calls).toEqual(['a']);
    });

    it('retries at once when the browser goes back online', async () => {
      answers.a = [offline, loaded];
      const mapGraphEntity = await spawn();
      expect(calls).toEqual(['a']);

      window.dispatchEvent(new Event('online'));
      step();
      await flushMicrotasks();

      expect(calls).toEqual(['a', 'a']);
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(true);
      // the retry the timer had planned is gone
      await wait(60000);
      expect(calls).toEqual(['a', 'a']);
    });

    it('does not listen to the online event once removed from the world', async () => {
      answers.a = [offline];
      const mapGraphEntity = await spawn();
      world.removeEntity(mapGraphEntity, true);

      window.dispatchEvent(new Event('online'));
      step();
      await flushMicrotasks();

      expect(calls).toEqual(['a']);
    });

    it('completes the initial load without the chunk that failed on the network', async () => {
      answers.a = [offline, loaded];
      const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([nodeA, nodeB]), { loadDepth: 1 });
      mapGraphEntity.loadRateLimit = 0;
      const complete = jest.fn();
      mapGraphEntity.initialLoadComplete$.subscribe(complete);
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();

      expect(complete).toHaveBeenLastCalledWith(true);
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
      expect(mapGraphEntity.loaded.has(nodeB)).toBe(true);

      await wait(1000);
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(true);
    });

    it('completes the initial load once its whole first batch has settled, not when a retry does', async () => {
      let finishB!: (v: unknown) => void;
      answers.a = [offline];
      answers.b = [() => new Promise(resolve => (finishB = resolve))];
      const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([nodeA, nodeB]), { loadDepth: 1 });
      mapGraphEntity.loadRateLimit = 0;
      const complete = jest.fn();
      mapGraphEntity.initialLoadComplete$.subscribe(complete);
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();
      expect(complete).toHaveBeenLastCalledWith(false);

      // "a" is retried, and fails again, while "b" is still downloading
      await wait(1000);
      expect(calls).toEqual(['a', 'b', 'a']);
      expect(mapGraphEntity.loaded.size).toBe(0);
      expect(complete).toHaveBeenLastCalledWith(false);

      finishB({ entities: [], meta: { dummies: [] } });
      await flushMicrotasks();
      expect(mapGraphEntity.loaded.has(nodeB)).toBe(true);
      expect(complete).toHaveBeenLastCalledWith(true);
    });

    it('completes the initial load although the retry of a failed chunk waits for a tick of a world that is not running', async () => {
      let finishB!: (v: unknown) => void;
      answers.a = [offline];
      answers.b = [() => new Promise(resolve => (finishB = resolve))];
      const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([nodeA, nodeB]), { loadDepth: 1 });
      mapGraphEntity.loadRateLimit = 0;
      const complete = jest.fn();
      mapGraphEntity.initialLoadComplete$.subscribe(complete);
      world.addEntity(mapGraphEntity);
      await flushMicrotasks();

      // the retry timer fires, but no tick loads what it queued: the app is still waiting to start the world
      jest.advanceTimersByTime(1000);
      finishB({ entities: [], meta: { dummies: [] } });
      await flushMicrotasks();
      expect(calls).toEqual(['a', 'b']);
      expect(complete).toHaveBeenLastCalledWith(true);
    });

    it('passes nothing on when a load fails on the network after the map graph left the world', async () => {
      let failA!: (error: unknown) => void;
      answers.a = [() => new Promise((_, reject) => (failA = reject))];
      const timersBefore = jest.getTimerCount();
      const mapGraphEntity = await spawn();
      world.removeEntity(mapGraphEntity, true);

      // a load that does not stop on the signal (a fetch of prepareChunk's own, say)
      const failed = jest.fn();
      mapGraphEntity.chunkLoadFailed$.subscribe(failed);
      failA(new TypeError('Failed to fetch'));
      await flushMicrotasks();
      await settleRejections();

      expect(unhandled).toEqual([]);
      expect(warn).not.toHaveBeenCalled();
      expect(failed).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(timersBefore);
    });

    describe('chunkLoadFailed$ and retryingChunks', () => {
      const build = (options: Partial<ConstructorParameters<typeof MapGraph3dEntity>[1]> = {}) => {
        const mapGraphEntity = new MapGraph3dEntity(MapGraph.fromMapArray([nodeA, nodeB]), {
          loadDepth: 0,
          inertia: 0,
          maxNodesLoadingPerTick: 10,
          ...options,
        });
        mapGraphEntity.loadRateLimit = 0;
        const failures: MapGraphChunkLoadFailure[] = [];
        mapGraphEntity.chunkLoadFailed$.subscribe(failure => failures.push(failure));
        return { mapGraphEntity, failures };
      };

      it('reports each failed load with the retry it plans, and lists the chunk as retrying until it loads', async () => {
        answers.a = [offline, offline, loaded];
        const { mapGraphEntity, failures } = build();
        expect(mapGraphEntity.retryingChunks).toEqual([]);
        world.addEntity(mapGraphEntity);
        await flushMicrotasks();

        expect(failures).toEqual([{ node: nodeA, error: expect.any(TypeError), retryIn: 1000 }]);
        expect(mapGraphEntity.retryingChunks).toEqual([nodeA]);

        await wait(1000);
        expect(failures).toHaveLength(2);
        expect(failures[1]).toEqual({ node: nodeA, error: expect.any(TypeError), retryIn: 2000 });
        expect(mapGraphEntity.retryingChunks).toEqual([nodeA]);

        await wait(2000);
        expect(mapGraphEntity.loaded.has(nodeA)).toBe(true);
        expect(mapGraphEntity.retryingChunks).toEqual([]);
        expect(failures).toHaveLength(2);
      });

      it('reports a network failure with retries off as not retried', async () => {
        answers.a = [offline];
        const { mapGraphEntity, failures } = build({ retryNetworkFailures: false });
        world.addEntity(mapGraphEntity);
        await flushMicrotasks();

        expect(failures).toEqual([{ node: nodeA, error: expect.any(TypeError), retryIn: null }]);
        expect(mapGraphEntity.retryingChunks).toEqual([]);
      });

      it('reports any other failure as not retried, and still passes it on to the app', async () => {
        const broken = new Error('broken glb');
        answers.a = [() => Promise.reject(broken)];
        const { mapGraphEntity, failures } = build();
        world.addEntity(mapGraphEntity);
        await flushMicrotasks();
        await settleRejections();

        expect(failures).toEqual([{ node: nodeA, error: broken, retryIn: null }]);
        expect(mapGraphEntity.retryingChunks).toEqual([]);
        expect(unhandled).toEqual([broken]);
      });

      it('no longer lists a chunk that left the load window, or any once the map graph left the world', async () => {
        answers.a = [offline];
        answers.b = [offline];
        const { mapGraphEntity } = build();
        world.addEntity(mapGraphEntity);
        await flushMicrotasks();
        expect(mapGraphEntity.retryingChunks).toEqual([nodeA]);

        mapGraphEntity.loaderCursor$.next(nodeB.position);
        step();
        step();
        await flushMicrotasks();
        expect(mapGraphEntity.retryingChunks).toEqual([nodeB]);

        world.removeEntity(mapGraphEntity);
        expect(mapGraphEntity.retryingChunks).toEqual([]);
      });

      it('reports nothing for a load cancelled by the map graph leaving the world', async () => {
        let failA!: (error: unknown) => void;
        answers.a = [() => new Promise((_, reject) => (failA = reject))];
        const { mapGraphEntity, failures } = build();
        world.addEntity(mapGraphEntity);
        await flushMicrotasks();
        world.removeEntity(mapGraphEntity, true);
        const aborted = new Error('aborted');
        aborted.name = 'AbortError';
        failA(aborted);
        await flushMicrotasks();
        await settleRejections();

        expect(failures).toEqual([]);
        expect(unhandled).toEqual([]);
      });
    });

    it('with retryNetworkFailures off, warns and leaves the chunk until the nearest node changes', async () => {
      answers.a = [offline, loaded];
      const timersBefore = jest.getTimerCount();
      const mapGraphEntity = await spawn({ retryNetworkFailures: false });
      await settleRejections();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(unhandled).toEqual([]);
      expect(jest.getTimerCount()).toBe(timersBefore);
      await wait(60000);
      expect(calls).toEqual(['a']);
      expect(mapGraphEntity.loaded.has(nodeA)).toBe(false);
    });
  });
});
