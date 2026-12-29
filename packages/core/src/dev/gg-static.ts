import { GgWorld, KeyboardInput } from '../base';
import { GgConsoleUI } from './gg-console.ui';
import { GgDebuggerUI } from './gg-debugger.ui';
import { PerformanceMeterEntity } from './performance-meter.entity';
import {
  BehaviorSubject,
  combineLatest,
  filter,
  fromEvent,
  NEVER,
  Subject,
  switchMap,
  take,
  takeUntil,
  takeWhile,
} from 'rxjs';

/**
 * The in-page developer console and debug panels: a development aid for a running app, not part of
 * the engine's public API contract and not meant for production builds - the console can spawn,
 * teleport and retune anything, which in a shipped game is cheating.
 *
 * Nothing in the engine imports it; an app opts in by referencing it, and only that reference
 * pulls `src/dev` (and stats.js) into a bundle. The one instance lives on `window.ggstatic`: every
 * `GgWorld` registers its console commands there when it exists, or once it is created (on the
 * `ggstatic_added` window event). Engine features never live only here; a console command is a
 * second way to reach an API of the world, its loader or an adapter.
 *
 * It holds the console commands (global ones, and per world), a selected world they and the panels
 * act on, the console window (`devConsoleEnabled`, opened with the backquote key), the stats panel
 * (`showStats`) and the debug panel (`showDebugControls`).
 *
 * @example
 * ```ts
 * import { GgStatic } from '@gg-web-engine/core';
 *
 * // development builds only (Vite's flag here): a production build drops this branch, and the
 * // console with it
 * if (import.meta.env.DEV) {
 *   GgStatic.instance.devConsoleEnabled = true; // press ` to open the console
 * }
 * ```
 */
export class GgStatic {
  /**
   * The page's instance (`window.ggstatic`), created on first access. Creating it registers the
   * global commands, selects the first world of the page (or the next one created) and dispatches
   * the `ggstatic_added` window event, on which existing worlds register their commands.
   */
  public static get instance(): GgStatic {
    if (!(window as any).ggstatic) {
      return new GgStatic();
    }
    return (window as any).ggstatic as GgStatic;
  }

  private readonly debuggerUI: GgDebuggerUI = new GgDebuggerUI();
  private readonly consoleUI: GgConsoleUI = new GgConsoleUI();

  private _devConsoleEnabled: boolean = false;
  /**
   * Whether the backquote key (`` ` ``, `Backquote`) opens and closes the console window. `false`
   * by default; switching it off also closes an open console.
   */
  get devConsoleEnabled(): boolean {
    return this._devConsoleEnabled;
  }

  /**
   * The `keypress` listener on `window` while `devConsoleEnabled` is on: the backquote key toggles
   * the console window.
   */
  consoleKeyPressEventListener = (event: KeyboardEvent) => {
    if (event.code === 'Backquote') {
      event.preventDefault();
      if (this.consoleUI.isUIShown) {
        this.consoleUI.destroyUI();
      } else {
        this.consoleUI.createUI();
      }
    }
  };

  set devConsoleEnabled(value: boolean) {
    if (this._devConsoleEnabled === value) {
      return;
    }
    this._devConsoleEnabled = value;
    if (value) {
      addEventListener('keypress', this.consoleKeyPressEventListener);
    } else {
      removeEventListener('keypress', this.consoleKeyPressEventListener);
      if (this.consoleUI.isUIShown) {
        this.consoleUI.destroyUI();
      }
    }
  }

  /**
   * Opens (`true`) or closes (`false`) the console window, whatever `devConsoleEnabled` says; does
   * nothing when it is already in that state.
   */
  public toggleDevConsole(value: boolean) {
    if (value === this.consoleUI.isUIShown) return;
    if (this.consoleUI.isUIShown) {
      this.consoleUI.destroyUI();
    } else {
      this.consoleUI.createUI();
    }
  }

  private showStats$: BehaviorSubject<boolean> = new BehaviorSubject<boolean>(false);

  /**
   * Whether the stats.js frame-rate panel is shown (top right of the page), measuring the selected
   * world's ticks. `false` by default; the `stats_panel` command toggles it.
   */
  public get showStats(): boolean {
    return this.showStats$.getValue();
  }

  public set showStats(value: boolean) {
    if (value === this.showStats) return;
    this.showStats$.next(value);
  }

  private showDebugControls$: BehaviorSubject<boolean> = new BehaviorSubject<boolean>(false);

  /**
   * Whether the debug panel is shown for the selected world: a physics debug view switch per
   * renderer, a time scale slider and a per-entity frame time breakdown (`PerformanceMeterEntity`).
   * `false` by default; the `debug_panel` command toggles it.
   */
  public get showDebugControls(): boolean {
    return this.showDebugControls$.getValue();
  }

  public set showDebugControls(value: boolean) {
    if (value === this.showDebugControls) return;
    this.showDebugControls$.next(value);
  }

  private _selectedWorld$: BehaviorSubject<GgWorld<any, any> | null> = new BehaviorSubject<GgWorld<any, any> | null>(
    null,
  );

  /**
   * The world the per-world commands and the panels act on: the first world of the page; when it is
   * disposed, the first remaining one (or the next one created). The `world NAME` command selects
   * another. `null` while the page has no world.
   */
  public get selectedWorld(): GgWorld<any, any> | null {
    return this._selectedWorld$.getValue();
  }

  private set selectedWorld(w: GgWorld<any, any> | null) {
    this._selectedWorld$.next(w);
  }

  private autoAssignSelectedWorld() {
    if (GgWorld.documentWorlds.length > 0) {
      this.selectedWorld = GgWorld.documentWorlds[0];
    } else {
      GgWorld.worldCreated$
        .pipe(
          takeWhile(() => !this.selectedWorld),
          take(1),
        )
        .subscribe(w => (this.selectedWorld = w));
    }
  }

  /**
   * The commands the console can run now, as `[name, { handler, doc, mutates }]` pairs: the global
   * ones and those of the selected world.
   */
  public get availableCommands(): [
    string,
    { handler: (...args: string[]) => Promise<string>; doc?: string; mutates?: boolean },
  ][] {
    let commands = this.consoleCommands.get(null) || {};
    if (this.selectedWorld) {
      commands = { ...commands, ...(this.consoleCommands.get(this.selectedWorld) || {}) };
    }
    return Object.entries(commands);
  }

  /** `three + rapier3d + webaudio`: the backend names of a world's scenes, `-` for a missing one. */
  private static worldBackends(world: GgWorld<any, any>): string {
    const names = [world.visualScene, world.physicsWorld, world.audioScene]
      .filter(scene => !!scene)
      .map(scene => (scene as { backendName?: string }).backendName || '?');
    return names.length ? names.join(' + ') : '-';
  }

  /** The `world` command's report: the name first, then one `key: value` line per fact. */
  private static describeWorld(world: GgWorld<any, any>): string {
    const backend = (scene: { backendName?: string } | null | undefined) => (scene ? scene.backendName || '?' : '-');
    // world.children lists every entity in the world, nested ones included
    const topLevel = world.children.filter(e => !e.parent).length;
    const clock = world.worldClock;
    const state = world.isPaused ? 'paused' : world.isRunning ? 'running' : 'stopped';
    const rows: [string, string][] = [
      ['rendering', backend(world.visualScene)],
      ['physics', backend(world.physicsWorld)],
      ['audio', backend(world.audioScene)],
      ['clock', `${state}, ${(world.worldTime / 1000).toFixed(1)} s world time`],
      ['time scale', `${clock.timeScale}`],
      ['fps limit', clock.tickRateLimit ? `${clock.tickRateLimit}` : 'none'],
      ['physics step', world.fixedPhysicsStep !== undefined ? `fixed, ${world.fixedPhysicsStep} ms` : 'per tick'],
      ['entities', `${world.children.length} (${topLevel} top-level)`],
      ['renderers', `${world.renderers.length}`],
      ['input', world.inputEnabled ? 'enabled' : 'disabled'],
    ];
    return [world.name, ...rows.map(([k, v]) => `  <span style='color:#aaa'>${k}:</span> ${v}`)].join('\n');
  }

  private constructor() {
    this.registerConsoleCommand(
      null,
      'commands',
      async () => {
        return this.availableCommands
          .map(
            ([key, value]) =>
              `<span style='color:yellow'>${key}</span>${
                value.doc ? '\t<span style="color:#aaa">// ' + value.doc + '</span>' : ''
              }`,
          )
          .join('\n\n');
      },
      'no args; Print all available commands. List includes global commands and commands, ' +
        'specific to currently selected world. Run "world" to check which world is currently ' +
        'selected and "world {world_name}" to select desired world',
    );
    this.registerConsoleCommand(
      null,
      'help',
      async (keyword: string) => {
        const command: { doc?: string } | undefined = this.availableCommands.find(([key]) => key === keyword)?.[1];
        if (!command) {
          throw new Error(`Unrecognized command: ${keyword}`);
        }
        return `<span style='color:#aaa'>${command.doc || 'No doc string given'}</span>`;
      },
      'args: [ string ]; Print doc string of provided command',
    );
    this.registerConsoleCommand(
      null,
      'worlds',
      async () => {
        return GgWorld.documentWorlds
          .map(w => {
            const backends = `<span style='color:#aaa'>${GgStatic.worldBackends(w)}</span>`;
            return w === this.selectedWorld
              ? `<span style='color:lightgreen;'>* ${w.name}</span>  ${backends}`
              : `  ${w.name}  ${backends}`;
          })
          .join('\n');
      },
      'no args; Print all currently available worlds, with the rendering/physics/audio backend each one runs on',
    );
    this.registerConsoleCommand(
      null,
      'world',
      async (...args: string[]) => {
        for (const w of GgWorld.documentWorlds) {
          if (w.name === args[0]) {
            this.selectedWorld = w;
            break;
          }
        }
        return this.selectedWorld ? GgStatic.describeWorld(this.selectedWorld) : 'null';
      },
      'args: [ string? ]; Print the selected world (name on the first line, then its backends, ' +
        'clock state, entity and renderer counts and physics step), or select a world by name first. ' +
        'Use "worlds" to get list of currently available worlds',
    );
    this.registerConsoleCommand(
      null,
      'stats_panel',
      async (...args: string[]) => {
        this.showStats = args[0] === undefined ? !this.showStats : args[0] === '1';
        return this.showStats ? '1' : '0';
      },
      'args: [ 0|1? ]; Turn on/off stats panel, skip argument to toggle value',
    );
    this.registerConsoleCommand(
      null,
      'debug_panel',
      async (...args: string[]) => {
        this.showDebugControls = args[0] === undefined ? !this.showDebugControls : args[0] === '1';
        return this.showDebugControls ? '1' : '0';
      },
      'args: [ 0|1? ]; Turn on/off debug panel, skip argument to toggle value',
    );
    let unbindKey$: Subject<string> = new Subject<string>();
    this.registerConsoleCommand(
      null,
      'bind_key',
      async (keyCode: string, command: string, ...args: string[]) => {
        fromEvent(window, 'keydown')
          .pipe(
            takeUntil(unbindKey$.pipe(filter(x => x === keyCode))),
            filter(e => (e as KeyboardEvent).code === keyCode && !KeyboardInput.focusUsesKey(keyCode)),
          )
          .subscribe(() => {
            this.runConsoleCommand(command, args);
          });
        return 'Ok';
      },
      'args: [ string, ...string ]; Bind a keyboard key by code to console command. Check key codes' +
        ' <a target="_blank" rel="noopener noreferrer" href="https://www.toptal.com/developers/keycode">here</a>. Use "unbind_key" command to unbind it',
    );
    this.registerConsoleCommand(
      null,
      'unbind_key',
      async (...args: string[]) => {
        unbindKey$.next(args[0]);
        return 'Ok';
      },
      'args: [ string ]; Unbind a keyboard key from console command',
    );
    (window as any).ggstatic = this;
    this.autoAssignSelectedWorld();
    this._selectedWorld$.pipe(switchMap(w => (w ? w.disposed$ : NEVER))).subscribe(() => {
      this.selectedWorld = null;
      this.autoAssignSelectedWorld();
    });
    window.dispatchEvent(new Event('ggstatic_added'));

    combineLatest([this._selectedWorld$, this.showDebugControls$]).subscribe(([world, showControls]) => {
      this.debuggerUI.setShowDebugControls(world, !!world && showControls);
    });
    combineLatest([this._selectedWorld$, this.showStats$]).subscribe(([world, showStats]) => {
      this.debuggerUI.setShowStats(world, !!world && showStats);
    });
  }

  protected consoleCommands: Map<
    GgWorld<any, any> | null,
    {
      [key: string]: { handler: (...args: string[]) => Promise<string>; doc?: string; mutates?: boolean };
    }
  > = new Map();

  /**
   * Register a dev-console command, globally (`world` = `null`) or for one world.
   * @param world - The world the command belongs to, or `null` for a global command
   * @param command - Command name
   * @param handler - Runs the command; resolves to the text to print
   * @param doc - Help text shown by `commands`/`help`
   * @param mutates - Whether the command changes world state (teleports, spawns, removes, retunes
   * physics/time). A mutating world command is checked against that world's `commandGuard` before
   * running, so e.g. a network layer can reject local-only edits while a session is joined.
   */
  public registerConsoleCommand(
    world: GgWorld<any, any> | null,
    command: string,
    handler: (...args: string[]) => Promise<string>,
    doc?: string,
    mutates?: boolean,
  ): void {
    let commands: {
      [key: string]: { handler: (...args: string[]) => Promise<string>; doc?: string; mutates?: boolean };
    } = {};
    if (!this.consoleCommands.has(world)) {
      this.consoleCommands.set(world, commands);
    } else {
      commands = this.consoleCommands.get(world)!;
    }
    commands[command] = { handler, doc, mutates: !!mutates };
  }

  /**
   * Builds the entity the `performance` console command measures a world with. World classes reach
   * it through `window.ggstatic` instead of importing it, so nothing outside `dev/` depends on it.
   */
  public createPerformanceMeter(samples: number, maxRows: number): PerformanceMeterEntity {
    return new PerformanceMeterEntity(samples, maxRows);
  }

  /** Remove one command registered via {@link registerConsoleCommand}; a no-op if it isn't registered. */
  public deregisterConsoleCommand(world: GgWorld<any, any> | null, command: string): void {
    const commands = this.consoleCommands.get(world);
    if (commands) {
      delete commands[command];
    }
  }

  /**
   * Removes every command registered for `world` (for `null`, every global command). Called by
   * `GgWorld.dispose`.
   */
  public deregisterWorldCommands(world: GgWorld<any, any> | null): void {
    this.consoleCommands.delete(world);
  }

  /**
   * Runs console input: each line is a command, its arguments separated by single spaces.
   * @returns The output of every line (HTML, as the console window shows it), joined by newlines
   */
  public async console(input: string): Promise<string> {
    const commands: string[] = input.split('\n');
    let output: string[] = [];
    for (const command of commands) {
      const parts = command.split(' ');
      output.push(await this.runConsoleCommand(parts.splice(0, 1)[0], parts));
    }
    return output.join('\n');
  }

  /**
   * Runs one command, one of the selected world's or else a global one: a world command wins over
   * a global one of the same name, as in `availableCommands` (`commands`, `help`). A world command
   * registered as mutating is first offered to the world's `commandGuard`, which may reject it.
   * Never rejects: an unknown command, a rejection or an error thrown by the handler comes back as
   * red HTML text.
   * @returns The handler's output, HTML as the console window shows it
   */
  public async runConsoleCommand(command: string, args: string[]): Promise<string> {
    const worldAction = this.selectedWorld ? (this.consoleCommands.get(this.selectedWorld) || {})[command] : undefined;
    const action = worldAction ?? (this.consoleCommands.get(null) || {})[command];
    if (!action) {
      return `<span style='color:red'>Unrecognized command: ${command}</span>`;
    }
    if (worldAction?.mutates && this.selectedWorld?.commandGuard) {
      const rejection = this.selectedWorld.commandGuard(command, args);
      if (rejection !== null) {
        return `<span style='color:red'>Command "${command}" rejected: ${rejection}</span>`;
      }
    }
    try {
      return await action.handler(...args);
    } catch (err) {
      return `<span style='color:red'>${err}</span>`;
    }
  }
}
