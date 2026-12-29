import { Observable, Subject } from 'rxjs';

/**
 * Base class of every clock. Clocks form a tree rooted at {@link GgGlobalClock}: a clock is given
 * its parent at construction, registers itself as the parent's child, and derives its ticks from
 * the parent's `tick$` (a `PausableClock` scales, clamps and pauses them). All times are in
 * milliseconds.
 */
export abstract class IClock {
  protected readonly _tick$: Subject<[number, number]> = new Subject<[number, number]>();

  /**
   * Observable stream of ticks, emitting an array containing the current time and the tick delta.
   */
  public get tick$(): Observable<[number, number]> {
    return this._tick$.asObservable();
  }

  /** Current time of this clock, in milliseconds. What it counts from depends on the clock. */
  abstract get elapsedTime(): number;

  private _tickCount: number = 0;
  private _lastTick: readonly [number, number] = [0, 0];

  /**
   * How many ticks `tick$` has emitted. It counts a tick before any subscriber of that tick runs,
   * so a child clock read from an earlier handler of its parent's tick can tell that tick hasn't
   * reached it yet.
   */
  public get tickCount(): number {
    return this._tickCount;
  }

  /**
   * The latest tick `tick$` emitted, as `[elapsed, delta]`; `[0, 0]` before the first. Like
   * `tickCount`, it is updated before any subscriber of the tick runs.
   */
  public get lastTick(): readonly [number, number] {
    return this._lastTick;
  }

  protected _children: IClock[] = [];

  /** The clocks whose parent this clock is, as a copy of the internal list. */
  public get children(): IClock[] {
    return [...this._children];
  }

  /**
   * @param parent - The clock this one follows, or `null` for the root clock. When given, the new
   * clock is added to its `children`.
   */
  protected constructor(public readonly parent: IClock | null) {
    // the first subscriber, so it runs before every other handler of a tick
    this._tick$.subscribe(tick => {
      this._tickCount++;
      this._lastTick = tick;
    });
    if (parent) {
      parent.addChild(this);
    }
  }

  /**
   * Registers `clock` as a child of this clock. The `IClock` constructor calls it; adding a clock
   * that is already a child does nothing.
   * @throws Error when `clock.parent` is not this clock
   */
  public addChild(clock: IClock) {
    if (clock.parent !== this) {
      throw new Error('Incorrect child clock');
    }
    if (!this._children.includes(clock)) {
      this._children.push(clock);
    }
  }

  /**
   * Removes `clock` from this clock's children. Called by the child's `dispose()`.
   * @throws Error when `clock.parent` is not this clock
   */
  public removeChild(clock: IClock) {
    if (clock.parent !== this) {
      throw new Error('Incorrect child clock');
    }
    this._children = this._children.filter(c => c !== clock);
  }

  /**
   * Removes this clock from its parent, disposes every child clock and completes `tick$`.
   */
  public dispose() {
    if (this.parent) {
      this.parent.removeChild(this);
    }
    for (const c of this._children) {
      c.dispose();
    }
    this._tick$.complete();
  }
}
