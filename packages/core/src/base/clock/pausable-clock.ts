import { Subject, Subscription } from 'rxjs';
import { GgGlobalClock } from './global-clock';
import { IClock } from './i-clock';

/**
 * A clock following a parent clock's ticks, with its own start, pause, time scale, tick rate limit
 * and cap on tick deltas. Its time advances in ticks: `elapsedTime` is the time of its last tick,
 * the sum of every delta it emitted since `start()`, so a tick handler reads the same time the tick
 * carries. Each tick's delta is measured on the parent's `elapsedTime` since the clock's previous
 * tick, or since the `start()`/`resume()` call for the first tick after one.
 */
export class PausableClock extends IClock {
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
      this.pendingTime += (parentTime - this.lastParentTime) * this._timeScale;
      this.lastParentTime = parentTime;
    }
    this._timeScale = value;
  }

  /**
   * The clock's time in milliseconds: the time of its last tick (the sum of every delta `tick$`
   * emitted since `start()`), 0 from `start()` until the first tick, frozen while paused, and the
   * time it stopped at once stopped. It doesn't move between ticks, so a tick handler reads exactly
   * the elapsed time its tick carries. Short of the parent's time by every delta clamped to
   * `maxTickDelta`, scaled by `timeScale`.
   */
  public get elapsedTime(): number {
    if (this.isStopped) {
      return this.lastStopElapsed;
    }
    return this.lastFiredTickElapsed;
  }

  /**
   * Tick rate limiter. If set to 0 - tick rate is unlimited, 15 means "allow at most 15 ticks per
   * second". A parent tick that doesn't make a tick of this clock still counts: the next tick that
   * fires carries its time. `pause()` drops that time (at most one tick interval of the limit).
   */
  public tickRateLimit: number = 0;

  /**
   * Upper bound, in milliseconds, on the scaled delta of any single tick reaching `tick$` -
   * protects against a huge, unrepresentative delta after a long stall (a backgrounded/minimized
   * tab being one common cause - see `GgWorld.pauseWhenHidden` for pausing the clock outright
   * instead, which avoids producing a tick at all) blowing up physics/animation that assumes a
   * roughly real-time delta. When the time since the clock's previous tick, scaled by `timeScale`,
   * exceeds this value, the tick reaching `tick$` (and the amount `elapsedTime` advances by) is
   * clamped to exactly `maxTickDelta`; the remainder is simply dropped, not carried over to a later
   * tick. This means `elapsedTime` and real wall-clock time deliberately diverge by the sum of every
   * dropped remainder once clamping has ever triggered - `elapsedTime` under-counts wall time by
   * design, so that anything driven by clock ticks (physics integration, animation) never has to
   * reason about an implausibly large single-frame delta. Defaults to 250 (ms); set to 0 to disable
   * clamping entirely. `step()` is never subject to this clamp - it always reports exactly the
   * `delta` it was called with, since it exists for deterministic frame-by-frame control, not
   * real-time playback.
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
  /** Scaled time counted at a `timeScale` change since the last parent tick, for the next tick. */
  private pendingTime: number = 0;
  /** The clock's time as of the last parent tick, including ticks `tickRateLimit` held back. */
  private countedElapsed: number = 0;
  /** The elapsed time of the last tick `tick$` emitted: `elapsedTime` while started. */
  private lastFiredTickElapsed: number = 0;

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
    this.pendingTime = 0;
    this.startedAt = this.lastParentTime = this.parentClock.elapsedTime;
    if (this.isPaused) {
      this.pausedAt = this.startedAt;
    } else {
      this.startListeningTicks();
    }
  }

  /**
   * Stops the clock. `elapsedTime` keeps the time it stopped at until the next `start()`.
   */
  stop() {
    this.stopListeningTicks();
    this.lastStopElapsed = this.elapsedTime;
    this.startedAt = this.pausedAt = -1;
  }

  /**
   * Pauses the clock: no ticks, and `elapsedTime` frozen at the last tick's time, until `resume()`.
   * The parent's time since that tick is dropped. Works before `start()` too, and the clock then
   * starts paused. Does nothing on a paused clock, except taking over a pause made by
   * `timeScale = 0`: a non-zero `timeScale` then doesn't end it.
   */
  pause() {
    this.pausedByTimescale = false;
    if (this.isPaused) {
      return;
    }
    this.stopListeningTicks();
    this.countedElapsed = this.lastFiredTickElapsed;
    this.pendingTime = 0;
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
      this.pendingTime = 0;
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
    this.tickSub = this.parentClock.tick$.subscribe(() => this.onParentTick());
  }

  /**
   * Stops listening for ticks from the parent clock.
   */
  protected stopListeningTicks() {
    this.tickSub?.unsubscribe();
    this.tickSub = null;
  }

  /**
   * Counts the parent's time since the clock last counted it (the previous parent tick, `start()`,
   * `resume()` or a `timeScale` change), scaled and clamped to `maxTickDelta`, and fires a tick
   * unless `tickRateLimit` holds it back. The parent's `elapsedTime` is read, not the time its tick
   * carries: a tick's delta covers the parent's time since its own previous tick, which may begin
   * before this clock started.
   */
  private onParentTick() {
    const parentTime = this.parentClock.elapsedTime;
    let delta = this.pendingTime + (parentTime - this.lastParentTime) * this._timeScale;
    this.pendingTime = 0;
    this.lastParentTime = parentTime;
    if (this.maxTickDelta && delta > this.maxTickDelta) {
      // the remainder is dropped, not carried over to a later tick
      delta = this.maxTickDelta;
    }
    this.countedElapsed += delta;
    if (
      this.tickRateLimit &&
      Math.floor((this.lastFiredTickElapsed * this.tickRateLimit) / 1000) >=
        Math.floor((this.countedElapsed * this.tickRateLimit) / 1000)
    ) {
      return;
    }
    this.fireTick(this.countedElapsed - this.lastFiredTickElapsed);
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
