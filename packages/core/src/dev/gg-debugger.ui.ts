import { createInlineTickController, GgWorld, IRendererEntity } from '../base';
import { animationFrameScheduler, fromEvent, of, Subject, takeUntil } from 'rxjs';
import Stats from 'stats.js';
import { repeat } from 'rxjs/operators';
import { PerformanceMeterEntity, PerformanceReport } from './performance-meter.entity';
import { escapeHtml } from '../base/dev-text';

type RuntimeDataSnapshot = {
  readonly timeScale: number;
  readonly renderers: {
    readonly name: string;
    readonly entity: IRendererEntity<unknown, unknown>;
    readonly physicsDebugViewActive: boolean;
  }[];
  readonly performanceStatsEnabled: boolean;
  readonly performanceStatsPaused: boolean;
};

type PerformanceStatsSnapshot = PerformanceReport | null;

/** `text` escaped for HTML text and quoted attribute values: an entity name is arbitrary text. */

const snapshotEqual = (a: RuntimeDataSnapshot, b: RuntimeDataSnapshot): boolean => {
  if (a.timeScale !== b.timeScale) return false;
  if (a.performanceStatsEnabled !== b.performanceStatsEnabled) return false;
  if (a.performanceStatsPaused !== b.performanceStatsPaused) return false;
  if (a.renderers.length !== b.renderers.length) return false;
  for (let i = 0; i < a.renderers.length; i++) {
    if (a.renderers[i].name !== b.renderers[i].name) return false;
    if (a.renderers[i].entity !== b.renderers[i].entity) return false;
    if (a.renderers[i].physicsDebugViewActive !== b.renderers[i].physicsDebugViewActive) return false;
  }
  return true;
};
const performanceStatsSnapshotEqual = (a: PerformanceStatsSnapshot, b: PerformanceStatsSnapshot): boolean => {
  if (!!a !== !!b) return false;
  if (a && b) {
    if (a.totalTime !== b.totalTime) return false;
    if (a.entries.length !== b.entries.length) return false;
    for (let i = 0; i < a.entries.length; i++) {
      if (a.entries[i][0] !== b.entries[i][0]) return false;
      if (a.entries[i][1] !== b.entries[i][1]) return false;
      if (a.entries[i][2] !== b.entries[i][2]) return false;
    }
  }
  return true;
};

/**
 * The stats and debug panels that `GgStatic` shows for its selected world (`showStats`,
 * `showDebugControls`). A development aid, not part of the engine's public API contract and not
 * meant for production builds; apps switch the panels through `GgStatic` rather than calling this
 * class.
 *
 * The stats panel is stats.js's frame-rate meter, measuring from the start to the end of each world
 * tick. The debug panel, fixed to the top right of the page, has a physics debug view switch per
 * renderer, a time scale slider (0 to 5) and a per-entity frame time breakdown driven by a
 * `PerformanceMeterEntity` it adds to the world; it redraws when something it shows changes.
 */
export class GgDebuggerUI {
  private ui: {
    stats: Stats | null;
    debugControlsContainer: HTMLDivElement | null;
  } = {
    stats: null,
    debugControlsContainer: null,
  };

  private statsRemoved$: Subject<void> = new Subject<void>();

  /** Whether the stats panel is on the page. */
  public get showStats(): boolean {
    return !!this.ui.stats;
  }

  /** The world the stats panel measures. */
  private statsWorld: GgWorld<any, any> | null = null;

  /**
   * Shows the stats panel measuring `selectedWorld`'s ticks, or removes it. Showing it for another
   * world than the one it measures moves it there.
   */
  public setShowStats(selectedWorld: GgWorld<any, any> | null, value: boolean) {
    if (value === this.showStats) {
      if (value && this.statsWorld !== selectedWorld) {
        this.setShowStats(this.statsWorld, false);
      } else {
        return;
      }
    }
    this.statsWorld = selectedWorld;
    if (selectedWorld && value) {
      const stats = new Stats();
      this.ui.stats = stats;
      stats.dom.style.left = 'unset';
      stats.dom.style.right = '0';
      stats.showPanel(0); // 0: fps, 1: ms, 2: mb
      document.body.appendChild(stats.dom);
      createInlineTickController(selectedWorld, -1, 'fps_meter_init')
        .pipe(takeUntil(this.statsRemoved$))
        .subscribe(() => {
          stats?.begin();
        });
      createInlineTickController(selectedWorld, 10000, 'fps_meter')
        .pipe(takeUntil(this.statsRemoved$))
        .subscribe(() => {
          stats?.end();
        });
    } else {
      this.statsRemoved$.next();
      document.body.removeChild(this.ui.stats!.dom);
      this.ui.stats!.end();
      this.ui.stats = null;
    }
  }

  /** The world the debug panel shows. */
  private controlsWorld: GgWorld<any, any> | null = null;
  private debugControlsRemoved$: Subject<void> = new Subject<void>();
  private viewUpdated$: Subject<void> = new Subject<void>();

  /** Whether the debug panel is on the page. */
  public get showDebugControls(): boolean {
    return !!this.ui.debugControlsContainer;
  }

  /**
   * Shows the debug panel for `selectedWorld`, or removes it. Showing it for another world than the
   * one it shows rebuilds it for that world.
   */
  public setShowDebugControls(selectedWorld: GgWorld<any, any> | null, value: boolean) {
    if (value === this.showDebugControls) {
      if (value && this.controlsWorld !== selectedWorld) {
        this.setShowDebugControls(this.controlsWorld, false);
      } else {
        return;
      }
    }
    this.controlsWorld = selectedWorld;
    if (value) {
      const debugControlsContainer: HTMLDivElement = document.createElement('div');
      document.body.appendChild(debugControlsContainer);
      this.ui.debugControlsContainer = debugControlsContainer;
      debugControlsContainer.style.cssText =
        'position:fixed;top:48px;right:0;opacity:0.9;z-index:9999;background-color:#333;color:white;display:flex;flex-direction:column';
      this.snapshot = this.makeSnapshot();
      this.performanceStatsSnapshot = this.makePerformanceStatsSnapshot();
      this.renderControls(debugControlsContainer);
      of(undefined, animationFrameScheduler)
        .pipe(repeat(), takeUntil(this.debugControlsRemoved$))
        .subscribe(() => {
          const newSnapshot = this.makeSnapshot();
          const controlsChanged = !snapshotEqual(this.snapshot, newSnapshot);
          this.snapshot = newSnapshot;
          const newPerformanceStats = this.makePerformanceStatsSnapshot();
          const statsChanged = !performanceStatsSnapshotEqual(this.performanceStatsSnapshot, newPerformanceStats);
          this.performanceStatsSnapshot = newPerformanceStats;
          if (controlsChanged) {
            this.renderControls(debugControlsContainer);
          } else if (statsChanged) {
            this.renderPerformanceStats();
          }
        });
    } else {
      this.debugControlsRemoved$.next();
      document.body.removeChild(this.ui.debugControlsContainer!);
      this.ui.debugControlsContainer = null;
    }
  }

  private snapshot: RuntimeDataSnapshot = {
    timeScale: 1,
    renderers: [],
    performanceStatsEnabled: false,
    performanceStatsPaused: false,
  };

  /**
   * Which report of the performance meter the panel lists: `'AVG'` (each row as a share of the
   * average frame time) or `'PEAK'` (each row's longest time in a single frame, in milliseconds).
   * Set from the panel.
   */
  perfStatsMode: 'AVG' | 'PEAK' = 'AVG';
  /**
   * Whether the panel's performance meter groups entities by hierarchy (see
   * `PerformanceMeterEntity.hierarchy`). Set from the panel.
   */
  perfStatsHierarchy: boolean = false;
  private performanceStatsSnapshot: PerformanceStatsSnapshot = null;

  private makeSnapshot(): RuntimeDataSnapshot {
    const renderers: IRendererEntity<unknown, unknown>[] = this.controlsWorld?.renderers || [];
    let performanceMeter = (this.controlsWorld?.children || []).find(e => e instanceof PerformanceMeterEntity);
    return {
      // a paused clock keeps its last non-zero scale: show the 0 the world runs at
      timeScale: this.controlsWorld?.worldClock.isPaused ? 0 : (this.controlsWorld?.worldClock.timeScale ?? 0),
      renderers: renderers.map(r => ({
        name: r.name,
        entity: r as IRendererEntity<unknown, unknown>,
        physicsDebugViewActive: (r as IRendererEntity<unknown, unknown>).physicsDebugViewActive,
      })),
      performanceStatsEnabled: !!performanceMeter,
      performanceStatsPaused: !!(performanceMeter as PerformanceMeterEntity | undefined)?.paused,
    };
  }

  private makePerformanceStatsSnapshot(): PerformanceStatsSnapshot {
    if (!this.snapshot.performanceStatsEnabled) return null;
    let performanceMeter = (this.controlsWorld?.children || []).find(e => e instanceof PerformanceMeterEntity);
    if (performanceMeter) {
      if (this.perfStatsMode === 'AVG') {
        return (performanceMeter as PerformanceMeterEntity).avgReport;
      } else if (this.perfStatsMode === 'PEAK') {
        return (performanceMeter as PerformanceMeterEntity).peakReport;
      }
    }
    return null;
  }

  /** The inline `style` attribute of each row of the debug panel. */
  css = "style='display:flex;align-items:center;margin:0.25rem;'";

  private renderControls(debugControlsContainer: HTMLDivElement) {
    let html: string = '';
    for (const { entity, physicsDebugViewActive } of this.snapshot.renderers) {
      const name = escapeHtml(entity.name);
      html += `
      <div ${this.css}>
        <input type='checkbox' name='checkbox' id='physics_debugger_checkbox_id_${name}' onkeydown='event.preventDefault()' value='1'${
          physicsDebugViewActive ? ' checked' : ''
        }>
        <label for='physics_debugger_checkbox_id_${name}' style='user-select: none;'>Physics debugger${
          this.snapshot.renderers.length > 1 ? ' (' + name + ')' : ''
        }</label>
      </div>`;
    }
    html += `
      <div ${this.css}>
        <input id='time_scale_slider' type='range' min='0' max='5' step='0.01' onkeydown='event.preventDefault()' style='flex-grow:1' value='${this.snapshot.timeScale}'/>
        <label for='time_scale_slider' style='user-select: none;'>Time scale</label>
      </div>`;
    html +=
      `
      <div ${this.css}>
        <input type='checkbox' name='checkbox' id='perf_stats_checkbox_id' onkeydown='event.preventDefault()' value='1'${
          this.snapshot.performanceStatsEnabled ? ' checked' : ''
        }>
        <label for='perf_stats_checkbox_id' style='user-select: none;'>Entities performance distribution</label>
      </div>
    ` +
      (this.snapshot.performanceStatsEnabled
        ? `<div ${this.css}>
          <label for='per_mode'>Mode:</label>
          <select id='per_mode'>
            <option value='AVG' ${this.perfStatsMode === 'AVG' ? 'selected' : ''}>Average</option>
            <option value='PEAK' ${this.perfStatsMode === 'PEAK' ? 'selected' : ''}>Peak</option>
          </select>
          <input type='checkbox' id='perf_hierarchy_checkbox_id' onkeydown='event.preventDefault()' style='margin-left:1rem' value='1'${
            this.perfStatsHierarchy ? ' checked' : ''
          }>
          <label for='perf_hierarchy_checkbox_id' style='user-select: none;' title='Group entities by parent'>Hierarchy</label>
          <button id='perf_pause_button_id' style='margin-left:auto' title='Freeze the measurements to read them'>${
            this.snapshot.performanceStatsPaused ? '&#9654; Resume' : '&#10074;&#10074; Pause'
          }</button>
        </div>`
        : '') +
      `
      <div style='display: contents' id='perf_stats_container'></div>`;
    debugControlsContainer.innerHTML = html;
    // the stats container was just recreated empty: a report that does not change (a paused meter)
    // would otherwise never be drawn again
    this.renderPerformanceStats();
    debugControlsContainer.style.minWidth = '25rem';
    this.viewUpdated$.next();
    for (const { entity } of this.snapshot.renderers) {
      fromEvent(document.getElementById('physics_debugger_checkbox_id_' + entity.name)! as HTMLInputElement, 'change')
        .pipe(takeUntil(this.debugControlsRemoved$), takeUntil(this.viewUpdated$))
        .subscribe(e => {
          try {
            entity.physicsDebugViewActive = (e.target as HTMLInputElement).checked;
          } catch (err) {
            console.error(err);
          }
        });
    }
    fromEvent(document.getElementById('time_scale_slider')! as HTMLInputElement, 'change')
      .pipe(takeUntil(this.debugControlsRemoved$), takeUntil(this.viewUpdated$))
      .subscribe(e => {
        try {
          this.controlsWorld!.worldClock.timeScale = +(e.target as HTMLInputElement).value;
        } catch (err) {
          console.error(err);
        }
      });
    fromEvent(document.getElementById('perf_stats_checkbox_id')! as HTMLInputElement, 'change')
      .pipe(takeUntil(this.debugControlsRemoved$), takeUntil(this.viewUpdated$))
      .subscribe(e => {
        const entity = (this.controlsWorld?.children || []).find(x => x instanceof PerformanceMeterEntity);
        if ((e.target as HTMLInputElement).checked == !entity) {
          if (entity) {
            this.controlsWorld!.removeEntity(entity);
          } else if (this.controlsWorld) {
            this.controlsWorld.addEntity(new PerformanceMeterEntity(undefined, undefined, this.perfStatsHierarchy));
          }
        }
      });
    if (this.snapshot.performanceStatsEnabled) {
      fromEvent(document.getElementById('per_mode')! as HTMLSelectElement, 'change')
        .pipe(takeUntil(this.debugControlsRemoved$), takeUntil(this.viewUpdated$))
        .subscribe(e => {
          this.perfStatsMode = (e.target as HTMLSelectElement).value as 'AVG' | 'PEAK';
        });
      fromEvent(document.getElementById('perf_hierarchy_checkbox_id')! as HTMLInputElement, 'change')
        .pipe(takeUntil(this.debugControlsRemoved$), takeUntil(this.viewUpdated$))
        .subscribe(e => {
          this.perfStatsHierarchy = (e.target as HTMLInputElement).checked;
          const entity = (this.controlsWorld?.children || []).find(x => x instanceof PerformanceMeterEntity);
          if (entity) {
            (entity as PerformanceMeterEntity).hierarchy = this.perfStatsHierarchy;
          }
        });
      fromEvent(document.getElementById('perf_pause_button_id')! as HTMLButtonElement, 'click')
        .pipe(takeUntil(this.debugControlsRemoved$), takeUntil(this.viewUpdated$))
        .subscribe(e => {
          // a focused button would take the game's Space and Enter
          (e.currentTarget as HTMLButtonElement).blur();
          const entity = (this.controlsWorld?.children || []).find(x => x instanceof PerformanceMeterEntity);
          if (entity) {
            (entity as PerformanceMeterEntity).paused = !(entity as PerformanceMeterEntity).paused;
          }
        });
    }
  }

  private renderPerformanceStats() {
    const pCss = "style='display:flex;align-items:center;margin:0.25rem;max-width:25rem'";
    const em = document.getElementById('perf_stats_container');
    if (!em) return;
    let html = '';
    if (this.performanceStatsSnapshot) {
      const total = this.performanceStatsSnapshot.totalTime;
      const labelCss = `style='user-select:none;width:3.5rem;text-align:left;flex-shrink:0;'`;
      const progressCss = `style='width:11.5rem;margin:4px;flex-shrink:0;'`;
      const spanCss = (depth: number) =>
        `style='user-select:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;width:calc(9.5rem - 8px);box-sizing:border-box;padding-left:${depth * 0.75}rem;'`;
      html += `
          <div ${pCss}>
            <label for='stat_progress' ${labelCss}>${total.toFixed(2)}ms</label>
            <progress id='stat_progress' ${progressCss} max='16' value='${total}'></progress>
            <span ${spanCss(0)}>Total frame time</span>
          </div>`;
      for (const [i, [label, value, depth = 0]] of this.performanceStatsSnapshot.entries.entries()) {
        const name = escapeHtml(label);
        const strVal = this.perfStatsMode == 'AVG' ? ((value * 100) / total).toFixed(2) + '%' : value.toFixed(2) + 'ms';
        html += `
          <div ${pCss}>
            <label for='stat_progress_${i}' ${labelCss}>${strVal}</label>
            <progress id='stat_progress_${i}' ${progressCss} max='${total}' value='${value}'></progress>
            <span ${spanCss(depth)} title='${name}'>${name}</span>
          </div>`;
      }
    }
    em.innerHTML = html;
  }
}
