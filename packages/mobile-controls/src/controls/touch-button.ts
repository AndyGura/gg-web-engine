import { BehaviorSubject, Observable, skip, Subject, takeUntil } from 'rxjs';
import { distinctUntilChanged, filter } from 'rxjs/operators';
import { AnalogDirection, DirectionInput, DirectionName, KeyboardInput } from '@gg-web-engine/core';
import { TouchControl, TouchControlOptions } from './touch-control';

/** Options of {@link TouchButton}. */
export type TouchButtonOptions = TouchControlOptions & {
  /** What the button shows: markup (an inline SVG, plain text) or a DOM node. */
  content?: string | Node;
  /**
   * `'hold'` (default): pressed while a finger is on it. `'toggle'`: every tap flips it, for an
   * action that would otherwise need a finger parked on the button (sprint, crouch).
   */
  mode?: 'hold' | 'toggle';
};

/**
 * An on-screen button. Read it through `pressed$`, or bind it to what a key already does with
 * `bindKey`, so anything an app maps to its keyboard gets a touch button without further code.
 */
export class TouchButton extends TouchControl {
  /** How a touch presses the button, from {@link TouchButtonOptions.mode}: `'hold'` or `'toggle'`. */
  public readonly mode: 'hold' | 'toggle';

  private readonly _pressed$: BehaviorSubject<boolean> = new BehaviorSubject<boolean>(false);
  private readonly tap$: Subject<PointerEvent> = new Subject<PointerEvent>();
  private _pressed: boolean = false;
  private emitting: boolean = false;
  private disposeRequested: boolean = false;

  /** Emits the current state on subscription and then every change; completes on `dispose`. */
  public get pressed$(): Observable<boolean> {
    return this._pressed$.pipe(distinctUntilChanged(), takeUntil(this.disposed$));
  }

  public get pressed(): boolean {
    return this._pressed;
  }

  /** Settable, e.g. to bring a toggle button in line with a state that changed by other means. */
  public set pressed(value: boolean) {
    if (this.disposed || value === this._pressed) {
      return;
    }
    this._pressed = value;
    this.element.classList.toggle('gg-mc-active', value);
    this.element.setAttribute('aria-pressed', `${value}`);
    if (this.emitting) {
      // set from within a subscriber: the loop below delivers it once every subscriber has seen
      // the change being emitted, so all of them get the changes in the same order
      return;
    }
    this.emitting = true;
    try {
      while (this._pressed$.getValue() !== this._pressed) {
        this._pressed$.next(this._pressed);
      }
    } finally {
      this.emitting = false;
    }
    if (this.disposeRequested) {
      super.dispose();
    }
  }

  constructor(options: TouchButtonOptions = {}) {
    super('button', options);
    this.mode = options.mode || 'hold';
    this.element.setAttribute('role', 'button');
    this.setContent(options.content ?? '');
  }

  /**
   * Replaces what the button shows: a string is set as the element's `innerHTML` (an inline SVG,
   * plain text), a node replaces its children.
   */
  public setContent(content: string | Node): void {
    if (typeof content === 'string') {
      this.element.innerHTML = content;
    } else {
      this.element.replaceChildren(content);
    }
  }

  /**
   * Makes the button act as the key `code` of `keyboard`: pressing it is that key going down,
   * releasing it the key going up. The button is its own holder of the key: releasing it does not
   * let go of a hold another source (a gamepad button bound to the same key) still has.
   */
  public bindKey(keyboard: KeyboardInput, code: string): this {
    this.changes$.subscribe(pressed =>
      pressed ? keyboard.emulateKeyDown(code, this) : keyboard.emulateKeyUp(code, this),
    );
    return this;
  }

  /**
   * Makes the button push `input` in a direction while pressed. A direction name (`'left'`) holds
   * that direction the way its key would (`DirectionInput.pressDirection`), so the button and the
   * keys follow the input's `oppositeKeys` together: a brake button held with the throttle button
   * brakes when `oppositeKeys` says `{ upDown: 'down' }`. An `AnalogDirection` (`{ x: -0.5 }`) is
   * an analog contribution instead, summed with everything else. A button held while `input` stops
   * and starts again (a menu switching the world's input off and on) pushes it again on the start,
   * since stopping released it.
   */
  public bindDirection(input: DirectionInput, direction: DirectionName | AnalogDirection): this {
    const apply =
      typeof direction === 'string'
        ? (pressed: boolean) =>
            pressed ? input.pressDirection(direction, this) : input.releaseDirection(direction, this)
        : (pressed: boolean) => input.setAnalogDirection(this, pressed ? direction : null);
    this.changes$.subscribe(apply);
    input.running$
      .pipe(
        skip(1),
        filter(running => running && this.pressed),
        takeUntil(this.disposed$),
      )
      .subscribe(() => apply(true));
    return this;
  }

  /** Calls `callback` every time the button becomes pressed. */
  public onPress(callback: () => void): this {
    this.changes$.pipe(filter(pressed => pressed)).subscribe(() => callback());
    return this;
  }

  /** Calls `callback` every time the button stops being pressed. */
  public onRelease(callback: () => void): this {
    this.changes$.pipe(filter(pressed => !pressed)).subscribe(() => callback());
    return this;
  }

  /**
   * Calls `callback` every time a finger (or the mouse button) that pressed the button lifts - inside
   * the `pointerup` handler, so `callback` runs within the user gesture. Not when the button is
   * released by `reset` (hidden, the overlay taken off the screen, the window losing focus) or by a
   * cancelled pointer. The way to run what a browser allows only in reaction to the user (entering
   * fullscreen, starting audio): for a touch, a browser grants that on the finger lifting, not on it
   * going down, so `onPress` is too early for it.
   */
  public onTap(callback: (event: PointerEvent) => void): this {
    this.tap$.pipe(takeUntil(this.disposed$)).subscribe(callback);
    return this;
  }

  public reset(): void {
    super.reset();
    this.pressed = false;
  }

  public dispose(): void {
    if (this.emitting) {
      // disposed from within a subscriber: the release has to reach every subscriber first
      this.disposeRequested = true;
      this.reset();
      return;
    }
    super.dispose();
  }

  /** `pressed$` without the value it replays on subscription. */
  private get changes$(): Observable<boolean> {
    return this.pressed$.pipe(skip(1));
  }

  protected onPointerStart(): void {
    this.pressed = this.mode === 'toggle' ? !this.pressed : true;
  }

  protected onPointerEnd(event: PointerEvent | null): void {
    if (this.mode === 'hold') {
      this.pressed = false;
    }
    if (event?.type === 'pointerup' && !this.disposed) {
      this.tap$.next(event);
    }
  }
}
