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

  /** The time of the frame `tick$` is emitting, while its handlers run; `null` otherwise. */
  private frameTime: number | null = null;

  /**
   * Current time in milliseconds: `performance.now()`, or `Date.now()` without `performance`.
   * While the handlers of a tick run, it is that frame's time (the `elapsed` the tick carries), as
   * a `PausableClock`'s time is during its own tick: a clock started, paused, resumed or restarted
   * in a frame counts from that frame, however long the handlers before it took.
   */
  public get elapsedTime(): number {
    return this.frameTime ?? now();
  }

  private constructor() {
    super(null);
    let oldRelativeTime = now();
    const tick = () => {
      requestAnimationFrame(tick);
      const prev = oldRelativeTime;
      const cur = now();
      oldRelativeTime = cur;
      this.frameTime = cur;
      try {
        this._tick$.next([cur, cur - prev]);
      } finally {
        this.frameTime = null;
      }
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
