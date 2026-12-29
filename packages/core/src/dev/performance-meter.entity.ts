import { GgWorld, IEntity, TickOrder } from '../base';
import { takeUntil } from 'rxjs';
import { entityClassName } from '../base/dev-text';

/**
 * One row of a {@link PerformanceReport}: label, time in ms and, in the hierarchy view, the row's
 * nesting depth (0 for a top-level row; absent in the flat view).
 */
export type PerformanceReportEntry = [string, number, number?];

/**
 * A frame time breakdown from a {@link PerformanceMeterEntity}, in milliseconds of wall-clock time.
 * @property totalTime - The frame time: everything measured in a world tick (entity ticks and the
 * physics step), averaged or at its peak depending on the report
 * @property entries - One row per entity (or subtree, or "Rest (N)" for the smallest ones), sorted
 * from the slowest; the physics step is the "Physics simulation" row
 */
export type PerformanceReport = { totalTime: number; entries: PerformanceReportEntry[] };

type MeasuredKey = IEntity | 'PHYSICS_WORLD';

/** Time spent per sample index. */
type SampleTimes = Map<number, number>;

/**
 * A subtree of the hierarchy view. `own` is the entity's own tick, `times` its whole subtree's;
 * `ticks` tells whether the entity does anything on its tick (a plain group does not).
 */
type MeterNode = {
  label: string;
  ticks: boolean;
  own: SampleTimes;
  times: SampleTimes;
  children: MeterNode[];
  size: number;
};

/** A report row being built; `node` is set for a row standing for a subtree in the hierarchy view. */
type ReportRow = { label: string; value: number; depth: number; node?: MeterNode };

/**
 * Measures how long each entity's tick and the physics step take, over the last world ticks, and
 * reports the breakdown: what the dev console's `performance` command and the debug panel's
 * "Entities performance distribution" show. A development aid, not part of the engine's public API
 * contract and not meant for production builds. Times are wall-clock milliseconds, taken with
 * `performance.now()` around each entity's tick and around the physics step.
 *
 * Add it to a world to start measuring and remove it to stop. It ticks last in every world tick
 * (its own tick is not measured), drops samples older than `maxSamples` ticks and rebuilds
 * {@link avgReport} and {@link peakReport} after every tick.
 */
export class PerformanceMeterEntity extends IEntity {
  static readonly entityTypeName: string = 'PerformanceMeterEntity';
  readonly tickOrder: TickOrder | number = Number.MAX_SAFE_INTEGER;

  private sampleIndex = 0;
  private collectedData: Map<MeasuredKey, [number, number, number][]> = new Map<
    MeasuredKey,
    [number, number, number][]
  >();
  /** Samples whose entity is ticking right now, finished by `tickForwardedTo$`. */
  private openSamples: Map<MeasuredKey, [number, number, number]> = new Map();

  private _avgReport: PerformanceReport = { totalTime: 0, entries: [] };
  /**
   * The average breakdown: each row's time summed over the kept samples and divided by
   * `maxSamples`, so it reads low until that many ticks were measured. Empty before the first tick
   * and after removal.
   */
  public get avgReport(): PerformanceReport {
    return this._avgReport;
  }

  private _peakReport: PerformanceReport = { totalTime: 0, entries: [] };
  /**
   * The peak breakdown: each row's longest time in a single kept tick, and the longest whole tick as
   * `totalTime` (the rows' peaks may come from different ticks). Empty before the first tick and
   * after removal.
   */
  public get peakReport(): PerformanceReport {
    return this._peakReport;
  }

  private _hierarchy: boolean;
  /**
   * Group the reports by entity hierarchy: each row is an entity together with everything nested
   * under it (`name [N]`, N being the number of entities in that subtree), and the heaviest
   * subtrees are expanded into indented rows of their children while there is room within
   * `maxRows`. The own tick of an entity that subscribes to its `tick$` is the `name (self)` row
   * among its children.
   * Off, every entity is a row of its own. Changing it rebuilds the reports from the collected
   * samples at once.
   */
  public get hierarchy(): boolean {
    return this._hierarchy;
  }

  public set hierarchy(value: boolean) {
    if (this._hierarchy === value) return;
    this._hierarchy = value;
    this.buildReports();
  }

  /**
   * Stop measuring: the reports keep describing the frames measured before the pause (switching
   * {@link hierarchy} regroups those same frames) until measuring is resumed.
   */
  public paused = false;

  /**
   * @param maxSamples - How many of the latest world ticks the reports cover. Default 60
   * @param maxRows - The most rows a report has; the smallest beyond it are merged into one
   * "Rest (N)" row. Default 15
   * @param hierarchy - Initial value of {@link hierarchy}. Default `false`
   */
  constructor(
    private readonly maxSamples = 60,
    private readonly maxRows = 15,
    hierarchy = false,
  ) {
    super();
    this._hierarchy = hierarchy;
  }

  /**
   * Starts measuring the world's ticks from scratch. Called by `GgWorld.addEntity`; not meant to be
   * called directly.
   */
  onSpawned(world: GgWorld<unknown, unknown>) {
    super.onSpawned(world);
    this.sampleIndex = 0;
    const now = () => (typeof performance === 'undefined' ? Date : performance).now();
    this.world!.tickForwardTo$.pipe(takeUntil(this.onRemoved$)).subscribe(e => {
      if (e === this || this.paused) return;
      const sample: [number, number, number] = [this.sampleIndex, now(), 0];
      if (!this.collectedData.has(e)) {
        this.collectedData.set(e, [sample]);
      } else {
        this.collectedData.get(e)!.push(sample);
      }
      this.openSamples.set(e, sample);
    });
    // finishes a sample even when paused meanwhile, so none is left without its end time
    this.world!.tickForwardedTo$.pipe(takeUntil(this.onRemoved$)).subscribe(e => {
      const sample = this.openSamples.get(e);
      if (!sample) return;
      sample[2] = now();
      this.openSamples.delete(e);
    });
    this.tick$.pipe(takeUntil(this.onRemoved$)).subscribe(() => {
      if (this.paused) return;
      this.sampleIndex++;
      // remove oldest samples
      const entries = Array.from(this.collectedData.entries());
      for (const [k, v] of entries) {
        while (v.length > 0 && v[0][0] < this.sampleIndex - this.maxSamples) {
          v.shift();
        }
        if (v.length === 0) {
          this.collectedData.delete(k);
        }
      }
      this.buildReports();
    });
  }

  /**
   * Stops measuring and clears the samples and both reports. Called by `GgWorld.removeEntity`; not
   * meant to be called directly.
   */
  onRemoved() {
    super.onRemoved();
    this.collectedData = new Map<MeasuredKey, [number, number, number][]>();
    this.openSamples = new Map();
    this._avgReport = { totalTime: 0, entries: [] };
    this._peakReport = { totalTime: 0, entries: [] };
  }

  private buildReports() {
    const ownTimes = new Map<MeasuredKey, SampleTimes>();
    const totalTimes: SampleTimes = new Map();
    for (const [key, samples] of this.collectedData) {
      const times: SampleTimes = new Map();
      for (const [sample, start, finish] of samples) {
        times.set(sample, (times.get(sample) || 0) + finish - start);
      }
      ownTimes.set(key, times);
      addTimes(totalTimes, times);
    }
    const avg = (times: SampleTimes) => sumTimes(times) / this.maxSamples;
    const peak = (times: SampleTimes) => Math.max(0, ...times.values());
    // one forest for both reports: only the measure applied to it differs
    const roots = this._hierarchy ? buildForest(ownTimes) : null;
    this._avgReport = { totalTime: avg(totalTimes), entries: this.reportEntries(ownTimes, roots, avg) };
    this._peakReport = { totalTime: peak(totalTimes), entries: this.reportEntries(ownTimes, roots, peak) };
  }

  /** The rows of one report: every measured key on its own, or the hierarchy view of `roots`. */
  private reportEntries(
    ownTimes: Map<MeasuredKey, SampleTimes>,
    roots: MeterNode[] | null,
    measure: (times: SampleTimes) => number,
  ): PerformanceReportEntry[] {
    if (!roots) {
      const rows = Array.from(ownTimes.entries()).map(([key, times]) => ({
        label: label(key),
        value: measure(times),
        depth: 0,
      }));
      return truncate(sortRows(rows), this.maxRows, 0).map(row => [row.label, row.value]);
    }

    const toRows = (items: MeterNode[], depth: number): ReportRow[] =>
      items.map(node => ({
        label: node.children.length > 0 ? `${node.label} [${node.size}]` : node.label,
        value: measure(node.times),
        depth,
        node,
      }));
    const childRows = (row: ReportRow): ReportRow[] => {
      const node = row.node!;
      const rows = toRows(node.children, row.depth + 1);
      if (node.ticks && node.own.size > 0) {
        rows.push({ label: `${node.label} (self)`, value: measure(node.own), depth: row.depth + 1 });
      }
      return sortRows(rows);
    };

    // expand the heaviest subtree first, as long as its children fit into the remaining rows
    const rows = truncate(sortRows(toRows(roots, 0)), this.maxRows, 0);
    const considered = new Set<ReportRow>();
    while (true) {
      let candidate: ReportRow | null = null;
      for (const row of rows) {
        if (row.node && row.node.children.length > 0 && !considered.has(row)) {
          if (!candidate || row.value > candidate.value) candidate = row;
        }
      }
      if (!candidate) break;
      considered.add(candidate);
      const children = childRows(candidate);
      const free = this.maxRows - rows.length;
      if (free < Math.min(2, children.length)) continue;
      rows.splice(rows.indexOf(candidate) + 1, 0, ...truncate(children, free, candidate.depth + 1));
    }
    return rows.map(row => [row.label, row.value, row.depth]);
  }
}

const label = (e: MeasuredKey): string => {
  if (e instanceof IEntity) {
    return e.name === '' ? entityClassName(e) : e.name;
  } else if (e === 'PHYSICS_WORLD') {
    return 'Physics simulation';
  } else {
    return e;
  }
};

const sortRows = (rows: ReportRow[]): ReportRow[] => rows.sort((a, b) => b.value - a.value);

/**
 * Keeps at most `maxRows` of `rows` (sorted descending), collapsing the smallest ones into one
 * "Rest" row. A single leftover row is shown as is rather than as a "Rest (1)".
 */
const truncate = (rows: ReportRow[], maxRows: number, depth: number): ReportRow[] => {
  if (rows.length <= maxRows) return rows;
  const kept = Math.max(0, maxRows - 1);
  const hidden = rows.slice(kept);
  const sum = hidden.reduce((acc, row) => acc + row.value, 0);
  return [...rows.slice(0, kept), { label: `Rest (${hidden.length})`, value: sum, depth }];
};

const addTimes = (target: SampleTimes, source: SampleTimes) => {
  for (const [sample, time] of source) {
    target.set(sample, (target.get(sample) || 0) + time);
  }
};

const sumTimes = (times: SampleTimes) => {
  let sum = 0;
  for (const time of times.values()) sum += time;
  return sum;
};

/**
 * The hierarchy view's forest: a node per measured entity and per ancestor of one, each with its
 * own time and its whole subtree's.
 */
const buildForest = (ownTimes: Map<MeasuredKey, SampleTimes>): MeterNode[] => {
  const nodes = new Map<MeasuredKey, MeterNode>();
  const roots: MeterNode[] = [];
  const nodeOf = (key: MeasuredKey): MeterNode => {
    let node = nodes.get(key);
    if (!node) {
      const ticks = key instanceof IEntity && key.tick$.observed;
      node = { label: label(key), ticks, own: new Map(), times: new Map(), children: [], size: 0 };
      nodes.set(key, node);
      const parent = key instanceof IEntity ? key.parent : null;
      (parent ? nodeOf(parent).children : roots).push(node);
    }
    return node;
  };
  for (const [key, times] of ownTimes) {
    nodeOf(key).own = times;
  }
  const aggregate = (node: MeterNode) => {
    addTimes(node.times, node.own);
    node.size = 1;
    for (const child of node.children) {
      aggregate(child);
      addTimes(node.times, child.times);
      node.size += child.size;
    }
  };
  roots.forEach(aggregate);
  return roots;
};
