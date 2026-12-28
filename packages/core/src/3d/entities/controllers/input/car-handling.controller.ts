import { Observable, Subject, takeUntil } from 'rxjs';
import {
  DirectionInput,
  DirectionKeymap,
  DirectionOppositeKeys,
  BindingsChange,
  IRebindableController,
  GamepadAxisBinding,
  GamepadControls,
  GgWorld,
  IEntity,
  KeyboardInput,
  runWhileInputEnabled,
  TickOrder,
} from '../../../../base';
import { ControllerBindings } from '../../../../base/inputs/rebindable-keys';

/** Which gamepad controls steer and pedal - see `GamepadControl` for the control names */
export type CarGamepadBinding = {
  /** The steering axis, `negative` to the left */
  steer: GamepadAxisBinding;
  /** The throttle control(s); an analog trigger gives a partial throttle */
  throttle: GamepadControls;
  /** The brake control(s); an analog trigger gives a partial brake */
  brake: GamepadControls;
};

/** Left stick or d-pad steers, the right trigger is the throttle, the left one the brake */
export const DEFAULT_CAR_GAMEPAD_BINDING: CarGamepadBinding = {
  steer: { negative: ['a0-', 'b14'], positive: ['a0+', 'b15'] },
  throttle: 'b7',
  brake: 'b6',
};

/**
 * Settings of a `CarHandlingController`. A copy is kept as the controller's `options`, which
 * `setKeys`/`setGamepad` write to.
 */
export type CarHandlingControllerOptions = {
  /**
   * Steering (`left`/`right`) and pedal (`up` throttle, `down` brake) keys: `'arrows'` by default,
   * custom codes per direction, or `null` for none. `setKeys` changes it while the game runs.
   */
  readonly keymap: DirectionKeymap | null;
  /**
   * How fast the steering output (`leftRight`, -1 to 1) may change, per second: each tick moves it
   * towards the steering input by at most `maxSteerDeltaPerSecond * delta / 1000`, so a key press
   * turns the wheel in over `1 / maxSteerDeltaPerSecond` seconds instead of at once. Applies to
   * centering too. `12` in the constructor's default options. Read on every tick.
   */
  readonly maxSteerDeltaPerSecond: number;
  /**
   * What both keys of a pair held give: both pedals (`upDown`), both steering keys (`leftRight`).
   * They cancel each other out by default; `{ upDown: 'down' }` brakes with the throttle held too.
   * Passed to `directionsInput`, whose `oppositeKeys` changes it while the game runs. Keys and
   * on-screen pedal buttons alike, in any mix; analog pedals (a gamepad's triggers, an on-screen
   * pedal stick) are summed.
   */
  readonly oppositeKeys?: DirectionOppositeKeys;
  /**
   * The gamepad controls, bound on the world's `gamepadInput`. `DEFAULT_CAR_GAMEPAD_BINDING` when
   * omitted; `null` leaves the gamepad alone. `setGamepad` changes it while the game runs.
   */
  readonly gamepad?: CarGamepadBinding | null;
};
/**
 * The keys of a `CarHandlingController`, which `setKeys` changes while the game runs
 */
export type CarHandlingControllerKeys = Pick<CarHandlingControllerOptions, 'keymap'>;

/** What a `CarHandlingController` emits on every tick: the pedal and steering input, each -1 to 1. */
export type CarHandlingOutput = {
  /** Throttle (positive) or brake (negative); `0` with neither, or both held while they cancel out. */
  upDown: number;
  /** Steering, positive to the left; rate-limited by `maxSteerDeltaPerSecond`. */
  leftRight: number;
};

/**
 * Turns steering and pedal input - keys (`keymap`), a gamepad, on-screen controls feeding
 * `directionsInput` - into a `CarHandlingOutput` on every tick (`output$`), with the steering
 * rate-limited by `maxSteerDeltaPerSecond`. It drives nothing itself: `GgCarHandlingController`
 * wraps one to drive a `GgCarEntity`; an app's own vehicle can subscribe to `output$` the same way.
 * Ticks at `TickOrder.INPUT_CONTROLLERS`, before anything driven by its output.
 *
 * @example
 * ```ts
 * const handling = new CarHandlingController(world.keyboardInput);
 * handling.output$.subscribe(({ upDown, leftRight }) => {
 *   myVehicle.throttle = Math.max(upDown, 0);
 *   myVehicle.steering = leftRight;
 * });
 * world.addEntity(handling);
 * ```
 */
export class CarHandlingController extends IEntity implements IRebindableController {
  static readonly entityTypeName: string = 'CarHandlingController';
  public readonly tickOrder = TickOrder.INPUT_CONTROLLERS;

  /**
   * The direction input the steering (`x`) and pedals (`y`) are read from: bound to `keymap` and,
   * when the world has one, to the gamepad. On-screen controls press directions or set analog
   * directions on it. Runs while the controller is in a world whose `inputEnabled` is on.
   */
  public readonly directionsInput: DirectionInput;
  /**
   * The settings in use: a copy of the constructor's options, with `gamepad` filled in
   * (`DEFAULT_CAR_GAMEPAD_BINDING` when it was left out). `setKeys`/`setGamepad` write to it;
   * change keys and controls through them, not by writing here.
   */
  public readonly options: CarHandlingControllerOptions;

  private readonly bindings: ControllerBindings<CarHandlingControllerOptions, CarGamepadBinding>;

  /** Emits after every `setKeys` (`'keys'`) and `setGamepad` (`'gamepad'`) - see `IRebindableController` */
  public get bindingsChanged$(): Observable<BindingsChange> {
    return this.bindings.changed$;
  }

  /**
   * Rebinds the steering and pedal keys while the game runs - for a controls menu. They are written
   * to `options` and take effect at once. A key held while it is replaced stops counting, and a new
   * key already held counts from its next press.
   *
   * @example
   * ```ts
   * controller.setKeys({ keymap: { up: 'KeyW', down: 'KeyS', left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'] } });
   * ```
   */
  public setKeys(keys: Partial<CarHandlingControllerKeys>): void {
    this.bindings.setKeys(keys);
  }

  /**
   * Rebinds the gamepad while the game runs - for a controls menu. The controls given replace the
   * current ones (over `DEFAULT_CAR_GAMEPAD_BINDING` while the gamepad is off), `null` turns the
   * gamepad off. Written to `options.gamepad`, taking effect at once. A control held while it is replaced
   * stops counting, and one already held when it is assigned (the button a menu just captured)
   * counts from its next push.
   *
   * @example
   * ```ts
   * controller.setGamepad({ throttle: 'b0', brake: 'b2' });
   * ```
   */
  public setGamepad(binding: Partial<CarGamepadBinding> | null): void {
    this.bindings.setGamepad(binding);
  }

  private _output$: Subject<CarHandlingOutput> = new Subject<CarHandlingOutput>();
  /**
   * Emits the current pedal and steering input on every tick of this controller while it is in a
   * world and `active`, neutral input included.
   */
  public get output$(): Observable<CarHandlingOutput> {
    return this._output$.asObservable();
  }

  /**
   * @param keyboard - The keyboard the keys are read from, normally the world's `keyboardInput`.
   * Gamepad buttons and on-screen buttons press keys on it.
   * @param options - Default: the arrow keys, `maxSteerDeltaPerSecond` 12 and the default gamepad
   * binding
   */
  constructor(
    public readonly keyboard: KeyboardInput,
    options: CarHandlingControllerOptions = {
      keymap: 'arrows',
      maxSteerDeltaPerSecond: 12,
    },
  ) {
    super();
    // a copy: `setKeys` writes to it. `gamepad` left out is the default binding
    this.options = {
      ...options,
      gamepad: options.gamepad === undefined ? DEFAULT_CAR_GAMEPAD_BINDING : options.gamepad,
    };
    this.directionsInput = new DirectionInput(keyboard, options.keymap, { oppositeKeys: options.oppositeKeys });
    this.bindings = new ControllerBindings(this.options, DEFAULT_CAR_GAMEPAD_BINDING, this._onRemoved$);
  }

  /**
   * Binds the keys and, when the world has a `gamepadInput`, the gamepad, and starts emitting
   * `output$` on every tick; `directionsInput` runs while the world's `inputEnabled` is on. All of
   * it ends when the controller is removed.
   */
  async onSpawned(world: GgWorld<any, any>): Promise<void> {
    super.onSpawned(world);
    this.bindings.followKeymap(this.directionsInput, o => o.keymap);
    let input: CarHandlingOutput = { upDown: 0, leftRight: 0 };
    // one rate-limited step per tick, reading the direction as it is then: an analog source (a
    // gamepad stick, a touch stick, tilt) changes `direction$` almost every frame, and a step per
    // change would steer up to twice as fast as `maxSteerDeltaPerSecond`
    this.tick$.pipe(takeUntil(this._onRemoved$)).subscribe(([_, dt]) => {
      const d = this.directionsInput.direction;
      // `leftRight` is positive to the left, the opposite of `direction$`'s `x`
      const direction: CarHandlingOutput = { upDown: d.y, leftRight: d.x === 0 ? 0 : -d.x };
      if (direction.leftRight != input.leftRight) {
        let diff = Math.abs(direction.leftRight - input.leftRight);
        let maxSteerInputDelta = (this.options.maxSteerDeltaPerSecond * dt) / 1000;
        if (diff > maxSteerInputDelta) {
          if (direction.leftRight < input.leftRight) {
            direction.leftRight = input.leftRight - maxSteerInputDelta;
          } else {
            direction.leftRight = input.leftRight + maxSteerInputDelta;
          }
        }
      }
      input = direction;
      this._output$.next(input);
    });
    runWhileInputEnabled(
      world,
      this._onRemoved$,
      () => this.directionsInput.start(),
      () => this.directionsInput.stop(),
    );
    if (world.gamepadInput) {
      this.bindings.followGamepadDirection(world.gamepadInput, this.directionsInput, g => ({
        x: g.steer,
        y: { negative: g.brake, positive: g.throttle },
      }));
    }
  }

  /** Leaves the world and stops `directionsInput`, releasing whatever direction was held. */
  async onRemoved(): Promise<void> {
    await super.onRemoved();
    await this.directionsInput.stop();
  }
}
