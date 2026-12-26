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
