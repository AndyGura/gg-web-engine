import { GgWorld } from '../gg-world';
import { KeyboardInput } from '../inputs/keyboard.input';
import { GAMEPAD_MENU_KEYS, GamepadBindKeysOptions, GamepadControls } from '../inputs/gamepad.input';
import { LoadProgress } from '../assets/load-progress';
import type { ScreenManager } from './screen-manager';
import { Subscription } from 'rxjs';

/**
 * Where a screen is in its life:
 * - `pending`: in the stack, not entered yet (pushed just now, or placed under other screens by
 *   `ScreenManager.reset` and waiting to be uncovered for the first time);
 * - `entering`: its `enter()` is running;
 * - `active`: entered and on top of the stack;
 * - `covered`: entered, with another screen on top of it;
 * - `exited`: removed from the stack. A screen is never used again after that.
 */
export type ScreenState = 'pending' | 'entering' | 'active' | 'covered' | 'exited';

/** What `Screen.enter` is given. */
export type ScreenEnterContext = {
  /**
   * Aborted when the screen is removed while it is still entering (the player went back during
   * loading, another screen replaced it). Pass it to every load so `enter()` ends promptly.
   */
  signal: AbortSignal;
  /**
   * Feeds the loading view shown while `enter()` is pending. Takes a loader's `LoadProgress` as is
   * (`onProgress: ctx.reportProgress`) or a plain 0..1 fraction.
   */
  reportProgress: (progress: LoadProgress | number) => void;
};

/** Something a screen cleans up when it exits - see `Screen.addTeardown`. */
export type ScreenTeardown = (() => void) | { unsubscribe(): void } | { dispose(): void };

type OwnedWorld = {
  world: GgWorld<any, any>;
  pausedHere: boolean;
  inputDisabledHere: boolean;
  /** Follows `localPauseAllowed` while covered. */
  pauseRule: Subscription | null;
};

/** What `ScreenManager` drives a screen through. Not for app code. */
export type ScreenInternals = {
  /**
   * Hands the screen its manager and layer when it is pushed, and binds the gamepad keys requested
   * before that.
   */
  attach(manager: ScreenManager, layer: HTMLElement): void;
  /** Sets the screen's `state`; its `keyboard` runs only while the state is `'active'`. */
  setState(state: ScreenState): void;
  /**
   * Covers or uncovers the screen: covering switches its worlds' input off and, with `pauseWorlds`,
   * pauses them (unless `localPauseAllowed` is `false`); uncovering puts back only what covering
   * changed.
   */
  setCovered(covered: boolean, pauseWorlds: boolean): void;
  /**
   * After `exit()`: the screen has left the stack, but its layer stays on the page until what
   * replaces it is shown. Marks it exited, stops its keyboard and suspends its worlds (input off,
   * paused) so nothing changes on the layer until `teardown()`.
   */
  leave(): void;
  /** Removes the layer from the page, then runs the teardowns and disposes the worlds. */
  teardown(): void;
};

/**
 * One screen of an app - a main menu, a game, a pause overlay, a settings page. A screen is a DOM
 * layer (`layer`) over which it has full control, plus a lifecycle driven by a `ScreenManager`:
 * `enter()` once when it first comes on top of the stack, `onCovered()`/`onUncovered()` whenever
 * another screen is put on top of it or taken off again, `exit()` when it leaves the stack.
 *
 * A screen instance is used once: create a new one for every push, and pass what it needs to its
 * constructor. A screen needs no world. One that has a world (usually only the game) creates it in
 * `enter()` with the adapters of its choice, renders it into a canvas it adds to `layer`, and
 * registers it with `addWorld`, which is what lets the manager silence and pause it while it is
 * covered and dispose it on exit.
 *
 * ```ts
 * class GameScreen extends Screen {
 *   constructor(private readonly level: string) {
 *     super();
 *   }
 *
 *   async enter(ctx: ScreenEnterContext) {
 *     const world = this.addWorld(await createWorld(this.layer));
 *     await world.loader.loadLevelFromUrl(`levels/${this.level}.json`, 'level', {
 *       onProgress: ctx.reportProgress,
 *       signal: ctx.signal,
 *     });
 *     this.addTeardown(
 *       this.keyboard.bind('Escape').subscribe(down => down && this.screens.push(new PauseScreen())),
 *     );
 *     world.start();
 *   }
 * }
 * ```
 */
export abstract class Screen {
  /**
   * How the dev console's `screens` command names this screen's class. Declare it on every screen
   * class (`static readonly screenTypeName: string = 'MenuScreen';`): the class's own name is what
   * a production bundler minifies.
   */
  public static readonly screenTypeName?: string;

  private _layer: HTMLElement | null = null;
  private _manager: ScreenManager | null = null;
  private _state: ScreenState = 'pending';
  private _keyboard: KeyboardInput | null = null;
  private readonly worlds: OwnedWorld[] = [];
  private readonly teardowns: ScreenTeardown[] = [];
  private covered = false;
  private pauseWhileCovered = true;
  /** `bindGamepadKeys` calls made before the screen was pushed */
  private readonly pendingGamepadKeys: (() => void)[] = [];

  /**
   * This screen's DOM layer: fills the manager's container, stacked above the layers of the screens
   * below it. Put the screen's UI and canvases into it. Exists from the moment the screen is
   * pushed until it has exited.
   * @throws before the screen is pushed
   */
  public get layer(): HTMLElement {
    if (!this._layer) {
      throw new Error('The screen has no layer yet: it is created when the screen is pushed to a ScreenManager');
    }
    return this._layer;
  }

  /**
   * The manager this screen is in - for pushing and popping from the screen's own handlers.
   * @throws before the screen is pushed
   */
  public get screens(): ScreenManager {
    if (!this._manager) {
      throw new Error('The screen is not in a ScreenManager yet');
    }
    return this._manager;
  }

  /** Where the screen is in its life; see {@link ScreenState}. `'pending'` until it is entered. */
  public get state(): ScreenState {
    return this._state;
  }

  /**
   * A keyboard input of this screen's own, running only while the screen is on top of the stack:
   * keys bound here do nothing while the screen is loading, covered or gone. For the screen's own
   * shortcuts (Escape to open a pause menu, or to close it) - a world's gameplay keys stay on that
   * world's `keyboardInput`. Created on first use, stopped for good on exit.
   */
  public get keyboard(): KeyboardInput {
    if (!this._keyboard) {
      this._keyboard = new KeyboardInput();
      if (this._state === 'active') {
        this._keyboard.start();
      }
    }
    return this._keyboard;
  }

  /**
   * Has the gamepad press keys of this screen's `keyboard` while the screen is on top, so its key
   * handlers work from a gamepad too. `keys` maps key codes to the controls pressing them:
   * `GAMEPAD_MENU_KEYS` by default (d-pad or left stick: the arrows, A: Enter, B: Escape). Keys are
   * pressed like those of a real keyboard: only when a control is pushed while the screen is on
   * top, so the button that closed the screen above presses nothing here. Held arrows repeat (the
   * codes in `options.repeat`, every arrow by default), first after 350 ms, then every 125 ms. An
   * axis resting at an end - a pedal, a trigger reported as an axis - presses nothing
   * (`options.sticksOnly`, on by default): pedals listed as a gamepad sit on the arrows' axes, and
   * the brake must not move the selection. Call it from the constructor or `enter()`; the binding
   * ends with the screen. The gamepad is `screens.gamepadInput`.
   *
   * Only the screen's own handlers (`this.keyboard.bind(...)`) see these keys: moving the focus in
   * the screen's DOM, or clicking the focused element, is up to them. A game screen keeps the menu
   * keys off - B is a gameplay button there, its world's controllers take the gamepad through
   * `world.gamepadInput` - and binds only what opens its menu:
   *
   * ```ts
   * this.bindGamepadKeys({ Escape: 'b9' }); // Start pauses, like Escape
   * ```
   */
  protected bindGamepadKeys(
    keys: Readonly<Record<string, GamepadControls>> = GAMEPAD_MENU_KEYS,
    options: Omit<GamepadBindKeysOptions, 'edge'> = {},
  ): void {
    if (this._state === 'exited') {
      return;
    }
    const bind = () =>
      this.addTeardown(
        this.screens.gamepadInput.bindKeys(this.keyboard, keys, {
          repeat: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
          sticksOnly: true,
          ...options,
          edge: true,
        }),
      );
    if (this._manager) {
      bind();
    } else {
      this.pendingGamepadKeys.push(bind);
    }
  }

  /**
   * Builds the screen: create DOM in `layer`, create and load worlds, subscribe to things. Called
   * once, when the screen first comes on top of the stack. While the returned promise is pending
   * the layer is kept hidden and the manager shows its loading view, fed by `ctx.reportProgress`.
   *
   * Register everything that has to go away with the screen through `addWorld`/`addTeardown` as
   * soon as it exists, not at the end: if `enter()` throws or is aborted halfway, that is all that
   * gets cleaned up (`exit()` is not called for a screen that never finished entering).
   *
   * Don't `await` a `ScreenManager` operation in here (a boot screen awaiting `push(menu)`):
   * operations run one after another, and that one only starts once this transition, which is
   * waiting for `enter()`, is over - it never resolves. Call it without awaiting; it runs right
   * after this screen has entered.
   */
  public abstract enter(ctx: ScreenEnterContext): void | Promise<void>;

  /**
   * Called when the screen leaves the stack after having entered. May return a promise (a
   * fade-out); the transition waits for it - so, as in `enter()`, never await a `ScreenManager`
   * operation in here.
   *
   * The screen stays visible after this: its layer is kept on the page, inert, with its worlds
   * paused, until the next screen (or the loading view) shows, so the page is never blank in
   * between. Only then is the layer removed and the teardowns run and the worlds disposed - which
   * may be after the next screen started entering, so what this screen holds briefly coexists
   * with the next screen's loading.
   */
  public exit(): void | Promise<void> {}

  /**
   * Called when another screen is put on top of this one. By now the manager has already made the
   * layer inert, switched off the input of this screen's worlds and (unless told otherwise) paused
   * them. Override for anything else the screen runs on its own.
   */
  public onCovered(): void {}

  /** Called when this screen is on top again, after its worlds got their input and clock back. */
  public onUncovered(): void {}

  /**
   * Hands a world to the screen: the manager switches its input off and pauses it while the screen
   * is covered, and it is disposed when the screen exits. Returns the world, for chaining.
   *
   * Call it right after creating the world, before loading into it. Whether a covered world is
   * paused is decided by the push that covers it (`pauseBelow`) and by the world itself: a world
   * with `localPauseAllowed === false` (a joined network session) keeps running, and a change of
   * that flag while the screen is covered pauses or resumes it. A world paused for a hidden tab
   * (`pauseWhenHidden`) when it gets covered stays paused until the screen is uncovered. Its input
   * is switched off either way.
   */
  protected addWorld<W extends GgWorld<any, any>>(world: W): W {
    if (this._state === 'exited') {
      world.dispose();
      return world;
    }
    const owned: OwnedWorld = { world, pausedHere: false, inputDisabledHere: false, pauseRule: null };
    this.worlds.push(owned);
    if (this.covered) {
      this.coverWorld(owned);
    }
    return world;
  }

  /**
   * Registers something to clean up when the screen is gone: a function to call, an rxjs
   * `Subscription` to unsubscribe, or anything with `dispose()`. They run in reverse order of
   * registration, before the screen's worlds are disposed.
   *
   * For a screen that entered, that is once its layer is no longer on the page (`layer.isConnected`
   * is `false` by then): after `exit()`, when the next screen or the loading view shows - possibly
   * after the next screen started entering, so a world or canvas disposed here briefly coexists
   * with the next screen's loading. Until then the screen looks as it did, with its worlds paused.
   * A screen that never finished entering (aborted, or `enter()` threw) gets its teardowns at once.
   */
  protected addTeardown(teardown: ScreenTeardown): void {
    if (this._state === 'exited') {
      runTeardown(teardown);
      return;
    }
    this.teardowns.push(teardown);
  }

  private coverWorld(owned: OwnedWorld): void {
    const { world } = owned;
    if (world.inputEnabled) {
      world.inputEnabled = false;
      owned.inputDisabledHere = true;
    }
    if (this.pauseWhileCovered && !owned.pauseRule) {
      // a network session can start or end while the screen is covered
      owned.pauseRule = world.localPauseAllowed$.subscribe(allowed =>
        allowed ? this.pauseCoveredWorld(owned) : this.releasePause(owned),
      );
    }
  }

  private pauseCoveredWorld(owned: OwnedWorld): void {
    const { world } = owned;
    if (owned.pausedHere) {
      return;
    }
    if (world.isRunning && !world.isPaused) {
      world.pauseWorld();
      owned.pausedHere = true;
    } else if (world.adoptVisibilityPause()) {
      // paused for a hidden tab: showing the tab again must not resume it under this screen
      owned.pausedHere = true;
    }
  }

  private releasePause(owned: OwnedWorld): void {
    if (!owned.pausedHere) {
      return;
    }
    owned.pausedHere = false;
    // still hidden: the world resumes itself once the tab is shown
    if (!owned.world.handVisibilityPauseBack()) {
      owned.world.resumeWorld();
    }
  }

  private uncoverWorld(owned: OwnedWorld): void {
    owned.pauseRule?.unsubscribe();
    owned.pauseRule = null;
    // only what was changed here is put back: a world the app paused itself stays paused
    this.releasePause(owned);
    if (owned.inputDisabledHere) {
      owned.inputDisabledHere = false;
      owned.world.inputEnabled = true;
    }
  }

  /** @internal The manager's side of the screen - see `ScreenInternals`. */
  public readonly internals: ScreenInternals = {
    attach: (manager, layer) => {
      this._manager = manager;
      this._layer = layer;
      this.pendingGamepadKeys.splice(0).forEach(bind => bind());
    },
    setState: state => {
      this._state = state;
      if (this._keyboard) {
        if (state === 'active') {
          this._keyboard.start();
        } else {
          this._keyboard.stop();
        }
      }
    },
    setCovered: (covered, pauseWorlds) => {
      if (covered === this.covered) {
        return;
      }
      this.covered = covered;
      if (covered) {
        this.pauseWhileCovered = pauseWorlds;
        this.worlds.forEach(owned => this.coverWorld(owned));
      } else {
        this.worlds.forEach(owned => this.uncoverWorld(owned));
      }
    },
    leave: () => {
      this._state = 'exited';
      this._keyboard?.stop();
      // the same as being covered with its worlds paused, whatever an earlier cover said
      this.covered = true;
      this.pauseWhileCovered = true;
      this.worlds.forEach(owned => this.coverWorld(owned));
    },
    teardown: () => {
      this._state = 'exited';
      this._keyboard?.stop();
      // the layer goes first: a teardown disposes what renders into it once it is off the page
      this._layer?.remove();
      for (const teardown of this.teardowns.splice(0).reverse()) {
        try {
          runTeardown(teardown);
        } catch (e) {
          console.error(e);
        }
      }
      for (const { world, pauseRule } of this.worlds.splice(0).reverse()) {
        pauseRule?.unsubscribe();
        try {
          world.dispose();
        } catch (e) {
          console.error(e);
        }
      }
      this._layer = null;
    },
  };
}

function runTeardown(teardown: ScreenTeardown): void {
  if (typeof teardown === 'function') {
    teardown();
  } else if ('unsubscribe' in teardown) {
    teardown.unsubscribe();
  } else {
    teardown.dispose();
  }
}
