import { IInput } from './i-input';
import { BehaviorSubject, filter, finalize, fromEvent, NEVER, Observable, share, Subject, takeUntil } from 'rxjs';
import { map, pairwise, switchMap, tap } from 'rxjs/operators';
import { Point2 } from '../models/points';
import { Pnt2 } from '../math/point2';

/**
 * Options for a MouseInput. The constructor takes any subset; the rest keep their defaults.
 */
export type MouseInputOptions = {
  /** Element to listen on. Without one, pointer events are listened to on the whole window. */
  canvas?: HTMLCanvasElement;
  /**
   * Lock the pointer to `canvas` when it is clicked. Needs a `canvas`, and does nothing on a touch
   * device. Defaults to `false`.
   */
  pointerLock: boolean;
  /**
   * What a finger's movement counts for in `delta$`, relative to the mouse: a drag of `n` pixels is
   * reported as `n * touchSensitivity` pixels of mouse movement. A finger covers far less distance
   * than a mouse does for the same intended turn, so this is 3 by default - the same factor the
   * mobile-controls look area applies.
   */
  touchSensitivity: number;
};

const DEFAULT_MOUSE_INPUT_OPTIONS: MouseInputOptions = {
  pointerLock: false,
  touchSensitivity: 3,
};

/**
 Represents the state of the mouse/touch input on the screen.
 */
export enum MouseInputState {
  //MouseInputState {
  /**
   No mouse or touch input is detected. Mouse move can still be emitted
   */
  NONE,
  /**
   The left mouse button or a single touch is being dragged on the screen.
   */
  DRAG,
  /**
   The middle mouse button is being dragged on the screen.
   */
  DRAG_MIDDLE_BUTTON,
  /**
   The right mouse button is being dragged on the screen.
   */
  DRAG_RIGHT_BUTTON,
  /**
   *Two fingers are being used to drag on the screen.
   */
  DRAG_TOUCH_TWO_FINGERS,
}

/**
 * A class representing mouse input.
 */
export class MouseInput extends IInput<[], [unlockPointer?: boolean]> {
  /**
   * Whether the device is operated by touch: there is no pointer lock on it, and its view is turned
   * by dragging a finger.
   */
  static isTouchDevice(): boolean {
    if (typeof document === 'undefined' || typeof navigator === 'undefined') {
      return false;
    }
    return (
      'createTouch' in document ||
      !!navigator.userAgent.match(/(iPhone|iPod|iPad)/) ||
      !!navigator.userAgent.match(/Android/) ||
      // an iPad introduces itself as a desktop Mac, which has no touch screen
      (!!navigator.userAgent.match(/Macintosh/) && navigator.maxTouchPoints > 1) ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
    );
  }

  /**
   * The movement of the pointer, in pixels, once per pointer event: a mouse's `movementX`/`movementY`
   * (also while the pointer is locked), a finger's movement since its previous position times
   * `touchSensitivity`, and whatever `emulateMove` reports.
   */
  public get delta$(): Observable<Point2> {
    return this._delta$.asObservable();
  }

  /**
   A global position of the mouse.
   */
  public get position(): Point2 {
    return this._position$.getValue();
  }

  /**
   An observable of the global position of the mouse.
   */
  public get position$(): Observable<Point2> {
    return this._position$.asObservable();
  }

  private _wheel$: Observable<number> | null = null;
  /**
   * The wheel scrolling over the input's element: `WheelEvent.deltaY` of each wheel event (positive
   * scrolling down). Emits only while the input is running; a subscription outlives a stop and
   * receives again after the next start. While it emits, the wheel no longer scrolls the page.
   */
  public get wheel$(): Observable<number> {
    if (!this._wheel$) {
      this._wheel$ = (fromEvent(this._element, 'wheel', { passive: false }) as Observable<WheelEvent>).pipe(
        // not ended by `stop()`: a subscriber keeps receiving after the input is started again
        filter(() => this.running),
        finalize(() => (this._wheel$ = null)),
        tap(e => e.preventDefault()),
        map(e => e.deltaY),
        share(),
      );
    }
    return this._wheel$;
  }

  /** Whether an element of the page holds the pointer lock (`document.pointerLockElement`). */
  public get isPointerLocked(): boolean {
    return !!document.pointerLockElement;
  }

  /** Emits `isPointerLocked` on every `pointerlockchange` of the document. No initial value. */
  public get isPointerLocked$(): Observable<boolean> {
    return fromEvent(document, 'pointerlockchange').pipe(map(() => this.isPointerLocked));
  }

  private readonly options: MouseInputOptions;
  private _delta$: Subject<Point2> = new Subject<Point2>();
  private _position$: BehaviorSubject<Point2> = new BehaviorSubject<Point2>(Pnt2.O);
  private _multiTouchPositions$: BehaviorSubject<Point2[]> = new BehaviorSubject<Point2[]>([]);
  /** `multiTouchPositions$` with the pointer id of each position, for `twoTouchGestureDelta$`. */
  private _touchPointers$: BehaviorSubject<{ ids: string[]; positions: Point2[] }> = new BehaviorSubject<{
    ids: string[];
    positions: Point2[];
  }>({ ids: [], positions: [] });
  private stopped$: Subject<void> = new Subject();

  private _state$: BehaviorSubject<MouseInputState> = new BehaviorSubject<MouseInputState>(MouseInputState.NONE);

  /**
   * What is being dragged right now: which mouse button is held, or how many fingers are down. Back
   * to `NONE` when everything is released and when the input stops.
   */
  public get state(): MouseInputState {
    return this._state$.getValue();
  }

  /** `state` as an observable: the current value on subscription, then every update. */
  public get state$(): Observable<MouseInputState> {
    return this._state$.asObservable();
  }

  /**
   * Page positions of the fingers on the input's element (touch pointers only), emitted on every
   * pointer move; the current list on subscription.
   */
  public get multiTouchPositions$(): Observable<Point2[]> {
    return this._multiTouchPositions$.asObservable();
  }

  /**
   * How a two-finger gesture changed since the previous pointer move, emitted while `state` is
   * `DRAG_TOUCH_TWO_FINGERS`, in page pixels: `centerPointDelta` is the movement of the fingers'
   * center (a pan), `distanceDelta` the change of the distance between the first two fingers (a
   * pinch, positive when spreading), and `angleDelta` the turn, in radians within (-π, π], of the
   * line from the first finger to the second (a rotate gesture; page coordinates have y down, so
   * positive is clockwise on screen). A change of fingers (one added or lifted, or a new gesture)
   * starts over: the first move after it reports nothing, so the gesture never jumps.
   */
  public get twoTouchGestureDelta$(): Observable<{
    centerPointDelta: Point2;
    angleDelta: number;
    distanceDelta: number;
  }> {
    const center = (points: Point2[]) =>
      Pnt2.scalarMult(
        points.reduce((p, c) => Pnt2.add(p, c), Pnt2.O),
        1 / points.length,
      );
    const lineAngle = (points: Point2[]) => Math.atan2(points[1].y - points[0].y, points[1].x - points[0].x);
    return this.state$.pipe(
      switchMap((s: MouseInputState) =>
        s == MouseInputState.DRAG_TOUCH_TWO_FINGERS ? this._touchPointers$.pipe(pairwise()) : NEVER,
      ),
      filter(
        ([prev, cur]) =>
          cur.ids.length > 1 && prev.ids.length === cur.ids.length && prev.ids.every((id, i) => id === cur.ids[i]),
      ),
      map(([{ positions: prev }, { positions: cur }]) => {
        let angleDelta = lineAngle(cur) - lineAngle(prev);
        if (angleDelta > Math.PI) {
          angleDelta -= 2 * Math.PI;
        } else if (angleDelta <= -Math.PI) {
          angleDelta += 2 * Math.PI;
        }
        return {
          centerPointDelta: Pnt2.sub(center(cur), center(prev)),
          angleDelta,
          distanceDelta: Pnt2.dist(cur[1], cur[0]) - Pnt2.dist(prev[1], prev[0]),
        };
      }),
    );
  }

  private get _element(): HTMLCanvasElement | Window {
    return this.options.canvas || window;
  }

  /**
   Creates an instance of MouseInput.
   @param {MouseInputOptions} options - The options for the MouseInput.
   */
  constructor(options: Partial<MouseInputOptions> = {}) {
    super();
    this.options = {
      ...DEFAULT_MOUSE_INPUT_OPTIONS,
      ...options,
    };
    this.canvasClickListener = this.canvasClickListener.bind(this);
  }

  /**
   * Emulates a pointer movement: `delta` is emitted through `delta$` as if the mouse had moved by
   * that many pixels. For anything else that turns a view (an on-screen look pad or stick, a
   * gamepad). Ignored while the input is not running.
   */
  emulateMove(delta: Point2): void {
    if (!this.running) {
      return;
    }
    this._delta$.next(delta);
  }

  protected startInternal() {
    if (this.options.canvas) {
      this.options.canvas.style.touchAction = 'none';
    }
    this._state$.next(MouseInputState.NONE);

    const mouseButtonStateMap = [
      MouseInputState.DRAG,
      MouseInputState.DRAG_MIDDLE_BUTTON,
      MouseInputState.DRAG_RIGHT_BUTTON,
    ];
    const pointerLengthsStateMap = [MouseInputState.NONE, MouseInputState.DRAG, MouseInputState.DRAG_TOUCH_TWO_FINGERS];

    const pointers: any[] = [];
    const pointerPositions: { [pointerId: string]: Point2 } = {};
    const emitTouchPositions = () => {
      const positions = Object.values(pointerPositions);
      this._multiTouchPositions$.next(positions);
      this._touchPointers$.next({ ids: Object.keys(pointerPositions), positions });
    };

    // `pointermove` alone: a mouse fires it and `mousemove` for the same motion, so listening to both
    // would report every movement twice
    (fromEvent(this._element, 'pointermove') as Observable<MouseEvent | PointerEvent>)
      .pipe(takeUntil(this.stopped$))
      .subscribe((event: PointerEvent | MouseEvent) => {
        if (typeof PointerEvent !== 'undefined' && event instanceof PointerEvent) {
          const newPosition = { x: event.pageX, y: event.pageY };
          if (event.pointerType === 'touch') {
            // `movementX`/`movementY` of a touch pointer are not dependable across browsers (zero or
            // scaled oddly on some), so a finger's movement is measured from its own last position
            const previous = pointerPositions[event.pointerId];
            pointerPositions[event.pointerId] = newPosition;
            this._position$.next(newPosition);
            emitTouchPositions();
            // only the first finger turns the view; a second one is a gesture, not a movement
            if (previous && event.isPrimary) {
              const k = this.options.touchSensitivity;
              this._delta$.next({ x: (newPosition.x - previous.x) * k, y: (newPosition.y - previous.y) * k });
            }
            return;
          }
          this._position$.next(newPosition);
          emitTouchPositions();
        } else {
          this._position$.next({ x: event.clientX, y: event.clientY });
        }
        this._delta$.next({ x: event.movementX, y: event.movementY });
      });
    if (!MouseInput.isTouchDevice() && this.options.pointerLock && this.options.canvas) {
      this.options.canvas.addEventListener('click', this.canvasClickListener);
    }
    const onPointerUp = (event: PointerEvent) => {
      delete pointerPositions[event.pointerId];
      for (let i = 0; i < pointers.length; i++) {
        if (pointers[i].pointerId == event.pointerId) {
          pointers.splice(i, 1);
          break;
        }
      }
      if (pointers.length === 0) {
        if (this.options.canvas) {
          // Throws if this pointer was never actually captured - own try/catch so that can't skip the cleanup below.
          try {
            this.options.canvas.releasePointerCapture(event.pointerId);
          } catch (err) {
            console.error(err);
          }
        }
        window.removeEventListener('pointerup', onPointerUp as any);
        this._element.removeEventListener('pointercancel', onPointerUp as any);
      }
      this._state$.next(pointerLengthsStateMap[Math.min(pointers.length, 2)]);
    };

    (fromEvent(this._element, 'pointerdown') as Observable<PointerEvent>)
      .pipe(takeUntil(this.stopped$))
      .subscribe((event: PointerEvent) => {
        if (pointers.length === 0) {
          // Pointless (and throws) for a locked pointer - it has no screen position to stray
          // outside the canvas with in the first place. Own try/catch regardless, so a failure
          // here can't skip registering the pointerup/pointercancel listeners below, which would
          // leave state$ stuck forever on this button's drag state.
          if (this.options.canvas && !this.isPointerLocked) {
            try {
              this.options.canvas.setPointerCapture(event.pointerId);
            } catch (err) {
              console.error(err);
            }
          }
          // use window instead of this._element to handle case when mouse was released over other element
          window.addEventListener('pointerup', onPointerUp as any);
          this._element.addEventListener('pointercancel', onPointerUp as any);
        }
        pointers.push(event);
        if (event.pointerType === 'touch') {
          pointerPositions[event.pointerId] = { x: event.pageX, y: event.pageY };
          this._state$.next(pointerLengthsStateMap[Math.min(pointers.length, 2)]);
        } else {
          this._state$.next(mouseButtonStateMap[event.button] || MouseInputState.NONE);
        }
      });
    fromEvent(this._element, 'contextmenu')
      .pipe(takeUntil(this.stopped$))
      .subscribe(event => {
        event.preventDefault();
      });
  }

  /**
   Stop listening for mouse movement events.
   @param {boolean} [unlockPointer=true] - Whether to exit pointer lock.
   */
  protected stopInternal(unlockPointer: boolean = true) {
    this.stopped$.next();
    // a drag in progress ends with the input
    this._state$.next(MouseInputState.NONE);
    if (unlockPointer && !!this.options.canvas) {
      this.options.canvas.removeEventListener('click', this.canvasClickListener);
      document.exitPointerLock();
    }
  }

  /**
   Request pointer lock on the canvas element. No-op if already locked.
   */
  private canvasClickListener(): void {
    if (!this.isPointerLocked) {
      this.options.canvas!.requestPointerLock();
    }
  }
}
