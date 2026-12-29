import { Subject, Subscription } from 'rxjs';
import { GgGlobalClock } from './global-clock';
import { IClock } from './i-clock';

/**
 * A clock following a parent clock's ticks, with its own start, pause, time scale, tick rate limit
 * and cap on tick deltas. Its time advances in ticks: `elapsedTime` is the time of its last tick,
 * the sum of every delta it emitted since `start()`, so a tick handler reads the same time the tick
 * carries. Read during a parent tick that hasn't reached its own handler yet, it already counts that
 * tick, so the order of the parent's subscribers doesn't matter. Each tick's delta is the parent's
 * tick delta, scaled; the first tick after `start()`, `resume()` or a `timeScale` change counts the
 * parent's time from that call instead.
 */
export class PausableClock extends IClock {
  /** Rounding allowed when a measure from a call is checked against the parent's delta, in ms. */
  private static readonly MEASURE_TOLERANCE = 1e-6;

  private tickSub: Subscription | null = null;

  /**
   * Checks if the clock is currently running.
   */
  public get isRunning(): boolean {
    return !!this.tickSub;
  }

  /**
   * Checks if the clock is currently paused.
   */
  public get isPaused(): boolean {
    return this.pausedAt !== -1;
  }

  /**
   * Checks if the clock is stopped.
   */
  public get isStopped(): boolean {
    return this.startedAt === -1;
  }

  /**
   * Gets the time scale of the clock.
   */
  public get timeScale(): number {
    return this._timeScale;
  }

  /**
   * Sets the time scale of the clock: the factor on every later tick's delta. The parent's time
   * before the change counts at the old scale, so `elapsedTime` stays continuous. `0` pauses the
   * clock (a pause that a non-zero value ends again), and `timeScale` keeps its last non-zero value
   * meanwhile.
   */
  public set timeScale(value: number) {
    if (value === this._timeScale && !(this.pausedByTimescale && value !== 0)) return;
    if (value === 0) {
      if (!this.isPaused) {
        this.pause();
        this.pausedByTimescale = true;
      }
      return;
    }
    if (this.isPaused && this.pausedByTimescale) {
      this.resume();
      this.pausedByTimescale = false;
    }
    if (this.isRunning) {
      const parentTime = this.parentClock.elapsedTime;
      this.pendingParentTime += parentTime - this.lastParentTime;
      this.pendingTime += (parentTime - this.lastParentTime) * this._timeScale;
      this.lastParentTime = parentTime;
      this.countingFromCall = true;
    }
    this._timeScale = value;
  }

  /**
   * The clock's time in milliseconds: the time of its last tick (the sum of every delta `tick$`
   * emitted since `start()`), 0 from `start()` until the first tick, frozen while paused, and the
   * time it stopped at once stopped. It doesn't move between ticks, so a tick handler reads exactly
   * the elapsed time its tick carries. Read from a handler of the parent's tick that runs before
   * this clock's own (an entity's `tick` reading a clock from `world.createClock()`), it already
   * counts that tick: the time this clock's tick for it will carry, or the time it keeps when
   * `tickRateLimit` holds that tick back. The same goes for a tick of an ancestor that hasn't
   * reached the parent yet. Short of the parent's time by every delta clamped to `maxTickDelta`,
   * scaled by `timeScale`.
   */
  public get elapsedTime(): number {
    if (this.isStopped) {
      return this.lastStopElapsed;
    }
    return this.upcomingTick()?.[0] ?? this.lastFiredTickElapsed;
  }

  /**
   * Tick rate limiter. If set to 0 - tick rate is unlimited, 15 means "allow at most 15 ticks per
   * second". A parent tick that doesn't make a tick of this clock still counts: the next tick that
   * fires carries its time. `pause()` drops that time (at most one tick interval of the limit).
   */
  public tickRateLimit: number = 0;

  /**
   * Upper bound, in milliseconds, on the scaled delta of a single tick. A larger delta is clamped to
   * `maxTickDelta` and the rest is dropped, not carried over, so `elapsedTime` falls behind
   * wall-clock time by everything dropped. This keeps physics and animation from seeing one huge
   * delta after a long stall, such as a backgrounded tab (`GgWorld.pauseWhenHidden` pauses the clock
   * instead). Defaults to 250; 0 turns clamping off. `step()` is never clamped: it reports exactly the
   * delta it was given.
   */
  public maxTickDelta: number = 250;

  // events
  /**
   * Emits `true` when the clock pauses (`pause()`, or `timeScale` set to `0`) and `false` when it
   * resumes, also before `start()`. No initial value; a `pause()` of a paused clock, `stop()` and
   * `start()` emit nothing.
   */
  public readonly paused$: Subject<boolean> = new Subject<boolean>();

  // State variables
  /** The parent's time at `start()`; -1 while stopped. */
  private startedAt: number = -1;
  /** The parent's time at `pause()`; -1 while not paused. */
  private pausedAt: number = -1;
  private lastStopElapsed: number = 0;
  private _timeScale: number = 1;
  private pausedByTimescale: boolean = false;
  /** The parent's time up to which the clock has counted its time (into `pendingTime` or a tick). */
  private lastParentTime: number = 0;
  /**
   * Whether `lastParentTime` was read at a call (`start()`, `resume()`, a `timeScale` change) since
   * the last parent tick, rather than taken from that tick.
   */
  private countingFromCall: boolean = false;
  /** Scaled time counted at a `timeScale` change since the last parent tick, for the next tick. */
  private pendingTime: number = 0;
  /** The parent's time counted into `pendingTime`. */
  private pendingParentTime: number = 0;
  /** The clock's time as of the last parent tick, including ticks `tickRateLimit` held back. */
  private countedElapsed: number = 0;
  /** The elapsed time of the last tick `tick$` emitted: `elapsedTime` while started. */
  private lastFiredTickElapsed: number = 0;
  /** The parent's `tickCount` as of the last parent tick counted, or of `start()`/`resume()`. */
  private seenParentTicks: number = 0;

  /**
   * Constructs a new PausableClock instance.
   * @param autoStart Indicates whether the clock should start automatically upon creation.
   * @param parentClock The parent clock to synchronize with. Defaults to GgGlobalClock instance.
   */
  constructor(
    autoStart: boolean = false,
    protected readonly parentClock: IClock = GgGlobalClock.instance,
  ) {
    super(parentClock);
    if (autoStart) {
      this.start();
    }
  }

  /**
   * Starts the clock, with `elapsedTime` counting from 0: the first tick carries the parent's time
   * since this call. A clock paused before it starts starts paused: it doesn't tick, and
   * `elapsedTime` stays 0 until `resume()`. Does nothing on a started clock, running or paused.
   */
  start() {
    if (!this.isStopped) {
      return;
    }
    this.countedElapsed = 0;
    this.lastFiredTickElapsed = 0;
    this.pendingTime = this.pendingParentTime = 0;
    this.startedAt = this.lastParentTime = this.parentClock.elapsedTime;
    this.seenParentTicks = this.parentClock.tickCount;
    this.countingFromCall = true;
    if (this.isPaused) {
      this.pausedAt = this.startedAt;
    } else {
      this.startListeningTicks();
    }
  }

  /**
   * Stops the clock. `elapsedTime` keeps the time it stopped at until the next `start()`. Stopped
   * from a handler of the parent's tick that runs before this clock's own, it ticks for that parent
   * tick first, so the time it keeps is the time it reported there. The handlers of that tick run
   * before the stop, which then stops the clock as they left it.
   */
  stop() {
    this.stopListeningTicksCountingDue();
    this.lastStopElapsed = this.elapsedTime;
    this.startedAt = this.pausedAt = -1;
  }

  /**
   * Pauses the clock: no ticks, and `elapsedTime` frozen at the last tick's time, until `resume()`.
   * The parent's time since its latest tick is dropped. Paused from a handler of the parent's tick
   * that runs before this clock's own, it ticks for that parent tick first; the handlers of that
   * tick run before the pause, which then pauses the clock as they left it (stopped by one, it is
   * stopped and paused, as after `stop()` then `pause()`). Works before `start()` too, and the
   * clock then starts paused. Does nothing on a paused clock, except taking over a
   * pause made by `timeScale = 0`: a non-zero `timeScale` then doesn't end it.
   */
  pause() {
    this.pausedByTimescale = false;
    if (this.isPaused) {
      return;
    }
    this.stopListeningTicksCountingDue();
    if (this.isPaused) {
      // a handler of the tick just counted paused it
      return;
    }
    this.countedElapsed = this.lastFiredTickElapsed;
    this.pendingTime = this.pendingParentTime = 0;
    this.pausedAt = this.parentClock.elapsedTime;
    this.paused$.next(true);
  }

  /**
   * Fires exactly one tick with the given delta while the clock is paused, without resuming it -
   * useful for frame-by-frame debugging. `elapsedTime` (and everything derived from it - child
   * clocks, animations, anything reading `this.elapsedTime`) advances by exactly `delta`, same as
   * it would over `delta` worth of normal ticking, and stays at that new instant once `step`
   * returns (the clock is still paused, it just moved its frozen instant forward). A manual step
   * is never throttled by `tickRateLimit`, and resuming afterwards continues seamlessly from the
   * stepped-to instant rather than losing or double-counting the stepped time.
   * @param delta - tick delta to report to subscribers, in milliseconds
   * @throws if the clock isn't currently paused, or hasn't been started
   */
  step(delta: number) {
    if (!this.isPaused || this.isStopped) {
      throw new Error('Clock must be started and paused to step it manually');
    }
    this.countedElapsed += delta;
    this.fireTick(delta);
  }

  /**
   * Resumes a paused clock; `elapsedTime` continues from where it was paused, and the first tick
   * carries the parent's time since this call. Before `start()` it only lifts the pause, so
   * `start()` starts the clock running. Does nothing on a clock that isn't paused.
   */
  resume() {
    if (!this.isPaused) {
      return;
    }
    if (!this.isStopped) {
      this.lastParentTime = this.parentClock.elapsedTime;
      this.seenParentTicks = this.parentClock.tickCount;
      this.pendingTime = this.pendingParentTime = 0;
      this.countingFromCall = true;
      this.startListeningTicks();
    }
    this.pausedAt = -1;
    this.paused$.next(false);
  }

  /**
   * Starts listening for ticks from the parent clock.
   */
  protected startListeningTicks() {
    if (this.tickSub) {
      throw new Error('Clock is already ticking!');
    }
    this.tickSub = this.parentClock.tick$.subscribe(([elapsed, delta]) => this.onParentTick(elapsed, delta));
  }

  /**
   * Stops listening for ticks from the parent clock.
   */
  protected stopListeningTicks() {
    this.tickSub?.unsubscribe();
    this.tickSub = null;
  }

  /**
   * Counts one parent tick and fires a tick unless `tickRateLimit` holds it back. The delta is the
   * parent's delta, scaled and clamped to `maxTickDelta`. Using the parent's delta rather than its
   * live time gives every clock on one parent the same delta, and a parent restarting from 0 can't
   * run this clock backwards.
   *
   * The first tick after `start()`, `resume()` or a `timeScale` change counts only the parent's time
   * since that call, because the parent's delta also covers time before it. If the parent restarted
   * after the call, that measure falls outside the parent's delta, and the delta is used whole.
   */
  private onParentTick(parentTime: number, parentDelta: number) {
    const delta = this.deltaOf(parentTime, parentDelta);
    this.seenParentTicks = this.parentClock.tickCount;
    this.countingFromCall = false;
    this.pendingTime = this.pendingParentTime = 0;
    this.lastParentTime = parentTime;
    this.countedElapsed += delta;
    if (this.firesAt(this.countedElapsed)) {
      this.fireTick(this.countedElapsed - this.lastFiredTickElapsed);
    }
  }

  /** The delta a parent tick adds to `countedElapsed`, scaled and clamped: see `onParentTick`. */
  private deltaOf(parentTime: number, parentDelta: number): number {
    let delta = parentDelta * this._timeScale;
    if (this.countingFromCall) {
      const counted = this.pendingParentTime + (parentTime - this.lastParentTime);
      if (
        counted >= Math.min(0, parentDelta) - PausableClock.MEASURE_TOLERANCE &&
        counted <= Math.max(0, parentDelta) + PausableClock.MEASURE_TOLERANCE
      ) {
        delta = this.pendingTime + (parentTime - this.lastParentTime) * this._timeScale;
      }
    }
    if (this.maxTickDelta && delta > this.maxTickDelta) {
      // the remainder is dropped, not carried over to a later tick
      delta = this.maxTickDelta;
    }
    return delta;
  }

  /** Whether a tick reaching `countedElapsed` fires, rather than `tickRateLimit` holding it back. */
  private firesAt(countedElapsed: number): boolean {
    return (
      !this.tickRateLimit ||
      Math.floor((this.lastFiredTickElapsed * this.tickRateLimit) / 1000) <
        Math.floor((countedElapsed * this.tickRateLimit) / 1000)
    );
  }

  /**
   * The parent tick this running clock is due to count and hasn't yet, as `[elapsed, delta]`: the
   * parent's latest tick, read from a handler of it that runs before this clock's own, or the tick
   * a parent `PausableClock` is due to emit for a tick of its own parent in the same way (a clock
   * from `world.createClock()` read from a handler of the global clock's frame that runs before the
   * world clock's). `null` when there is none.
   */
  private uncountedParentTick(): readonly [number, number] | null {
    if (!this.tickSub) {
      return null;
    }
    if (this.parentClock.tickCount !== this.seenParentTicks) {
      return this.parentClock.lastTick;
    }
    return this.parentClock instanceof PausableClock ? this.parentClock.upcomingTick() : null;
  }

  /**
   * The tick this clock is due to emit for a parent tick it hasn't counted yet, as
   * `[elapsed, delta]`; `null` when there is none or `tickRateLimit` will hold it back.
   */
  private upcomingTick(): readonly [number, number] | null {
    const parentTick = this.uncountedParentTick();
    if (!parentTick) {
      return null;
    }
    const counted = this.countedElapsed + this.deltaOf(parentTick[0], parentTick[1]);
    return this.firesAt(counted) ? [counted, counted - this.lastFiredTickElapsed] : null;
  }

  /**
   * Stops following the parent's ticks, then counts the parent tick this clock was due to count
   * (see `uncountedParentTick`), so `stop()` and `pause()` keep the time `elapsedTime` reported.
   * Unsubscribed first, so that tick never reaches the clock's own handler, and handlers of the tick
   * it fires read it once. Unsubscribed again after it, since a handler may have restarted the clock.
   */
  private stopListeningTicksCountingDue() {
    const parentTick = this.uncountedParentTick();
    this.stopListeningTicks();
    if (parentTick) {
      this.onParentTick(parentTick[0], parentTick[1]);
      this.stopListeningTicks();
    }
  }

  /** Makes `countedElapsed` the clock's time and emits it with `delta` on `tick$`. */
  private fireTick(delta: number) {
    this.lastFiredTickElapsed = this.countedElapsed;
    this._tick$.next([this.lastFiredTickElapsed, delta]);
  }

  /**
   * Stops following the parent clock's ticks, then disposes the clock as {@link IClock.dispose}
   * does: removed from its parent, children disposed, `tick$` completed. `paused$` is not completed.
   */
  dispose() {
    this.stopListeningTicks();
    super.dispose();
  }
}
