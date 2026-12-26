import { IClock } from './i-clock';

const now = typeof performance === 'undefined' ? () => Date.now() : () => performance.now();

/**
 * The root clock: a singleton ticking once per `requestAnimationFrame` for as long as the page
 * runs. It is created, and starts ticking, the first time {@link GgGlobalClock.instance} is read.
 * Its time is `performance.now()` (milliseconds since the page's time origin), or `Date.now()`
 * where `performance` doesn't exist. It never pauses: every world clock is a `PausableClock`
 * child of it.
 */
export class GgGlobalClock extends IClock {
  private static _instance: GgGlobalClock;
  /** The global clock, created (and started) on first access. */
  public static get instance(): GgGlobalClock {
    if (!GgGlobalClock._instance) {
      GgGlobalClock._instance = new GgGlobalClock();
    }
    return GgGlobalClock._instance;
  }

  /** Current time in milliseconds: `performance.now()`, or `Date.now()` without `performance`. */
  public get elapsedTime(): number {
    return now();
  }

  private constructor() {
    super(null);
    let oldRelativeTime = this.elapsedTime;
    const tick = () => {
      requestAnimationFrame(tick);
      const prev = oldRelativeTime;
      const cur = this.elapsedTime;
      oldRelativeTime = cur;
      this._tick$.next([prev, cur - prev]);
    };
    requestAnimationFrame(tick);
  }

  /**
   * Always throws: the global clock lives as long as the page.
   * @throws Error on every call
   */
  dispose() {
    throw new Error('Cannot dispose global clock');
  }
}
