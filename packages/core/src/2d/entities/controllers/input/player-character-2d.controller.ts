import { filter, Observable, takeUntil } from 'rxjs';
import {
  DirectionInput,
  DirectionKeymap,
  BindingsChange,
  IRebindableController,
  GAMEPAD_LEFT_STICK_OR_DPAD,
  GamepadControls,
  GamepadDirectionBinding,
  IEntity,
  KeyboardInput,
  Pnt2,
  runWhileInputEnabled,
  TickOrder,
} from '../../../../base';
import { ControllerBindings } from '../../../../base/inputs/rebindable-keys';
import { Renderer2dEntity } from '../../renderer-2d.entity';
import { CharacterController2dEntity } from '../../character-controller-2d.entity';
import { Gg2dWorld, Gg2dWorldTypeDocRepo } from '../../../gg-2d-world';

/** Which gamepad controls move and act - see `GamepadControl` for the control names */
export type Character2dGamepadBinding = {
  /** The movement direction (only `x` moves the character), added to the direction input */
  move: GamepadDirectionBinding;
  /** Presses `jumpKey` */
  jump: GamepadControls;
  /** Presses `runKey` */
  run: GamepadControls;
  /** Presses `crouchKey` */
  crouch: GamepadControls;
};

/** Left stick or d-pad moves, A jumps, the left stick's click runs, B crouches - the same buttons
 * as the 3D `DEFAULT_CHARACTER_GAMEPAD_BINDING` */
export const DEFAULT_CHARACTER_2D_GAMEPAD_BINDING: Character2dGamepadBinding = {
  move: GAMEPAD_LEFT_STICK_OR_DPAD,
  jump: 'b0',
  run: 'b10',
  crouch: 'b1',
};

/**
 * Options for configuring a `PlayerCharacterController2d`.
 */
export type PlayerCharacterController2dOptions = {
  /**
   * Keymap for left/right movement: `'wasd+arrows'` by default (both layouts work at once), or
   * custom codes per direction (only `left`/`right` move the character). `setKeys` changes it
   * while the game runs.
   */
  keymap: DirectionKeymap;
  /** Key code that triggers `character.jump()`. `'Space'` by default. */
  jumpKey: string;
  /** Key code that sets `character.isRunning`. `'ShiftLeft'` by default. */
  runKey: string;
  /** Key code that drives `character.isCrouching`, per `character.options.crouchMode`. `'ControlLeft'` by default. */
  crouchKey: string;
  /**
   * How far ahead of the character (along its `facing`) the camera's look target is offset, in
   * world units - a fixed lead so the player can see more of what's ahead than what's behind.
   * Default 0.
   */
  lookAheadDistance: number;
  /** How quickly the camera catches up to its target position: the fraction of the remaining
   * distance closed per 1/60 s (exponential smoothing, the same at any frame rate). `1` snaps
   * instantly, and so does any value outside (0, 1), `0` included. Default 0.1. */
  cameraSmoothing: number;
  /**
   * The gamepad controls, bound on the world's `gamepadInput`: `move` goes to the direction input,
   * the buttons press the keys above on `keyboard`. `DEFAULT_CHARACTER_2D_GAMEPAD_BINDING` by
   * default; `null` leaves the gamepad alone. `setGamepad` changes it while the game runs.
   */
  gamepad: Character2dGamepadBinding | null;
};

/**
 * The keys of a `PlayerCharacterController2d`, which `setKeys` changes while the game runs
 */
export type PlayerCharacterController2dKeys = Pick<
  PlayerCharacterController2dOptions,
  'keymap' | 'jumpKey' | 'runKey' | 'crouchKey'
>;

const DEFAULT_OPTIONS: PlayerCharacterController2dOptions = {
  keymap: 'wasd+arrows',
  jumpKey: 'Space',
  runKey: 'ShiftLeft',
  crouchKey: 'ControlLeft',
  lookAheadDistance: 0,
  cameraSmoothing: 0.1,
  gamepad: DEFAULT_CHARACTER_2D_GAMEPAD_BINDING,
};

/**
 * The player's input+camera controller for a 2D platformer character: left/right/sprint/crouch/jump
 * keys driving a plain `CharacterController2dEntity` (which owns the actual movement/gravity/jump/
 * crouch physics), plus a simple side-scroller camera that follows the character's position with
 * exponential smoothing. Mirrors `PlayerCharacterController` (the 3D counterpart) in shape, without
 * mouse-look/view-mode switching - a 2D side view has no such concept (see
 * `CharacterController2dEntity`'s own doc for why `moveDirection` is a scalar, not a look-relative
 * vector).
 *
 * @example
 * ```ts
 * import { CharacterController2dEntity, Pnt2, PlayerCharacterController2d } from '@gg-web-engine/core';
 *
 * // sizes in meters, speeds in m/s, as in 3D; screen Y points down, so "up" is -Y
 * const character = new CharacterController2dEntity(
 *   { radius: 0.4, centersDistance: 1, walkSpeed: 4, jumpSpeed: 6 },
 *   world.visualScene.factory.createCapsule(0.4, 1, { color: 0x3388ff }),
 *   world.physicsWorld.factory.createCharacterController(
 *     { radius: 0.4, centersDistance: 1, up: Pnt2.nY },
 *     { position: { x: 0, y: -1 } },
 *   ),
 * );
 * world.addEntity(character);
 *
 * const renderer = world.addRenderer(world.visualScene.factory.createCamera(), canvas);
 * world.addEntity(
 *   new PlayerCharacterController2d(world.keyboardInput, character, renderer, { lookAheadDistance: 1.2 }),
 * );
 * ```
 */
export class PlayerCharacterController2d<TypeDoc extends Gg2dWorldTypeDocRepo = Gg2dWorldTypeDocRepo>
  extends IEntity
  implements IRebindableController
{
  static readonly entityTypeName: string = 'PlayerCharacterController2d';
  public readonly tickOrder = TickOrder.CONTROLLERS;

  /**
   * The options in effect, every default filled in. The key and gamepad fields change through
   * `setKeys`/`setGamepad`; `lookAheadDistance` and `cameraSmoothing` are read on every tick.
   */
  public readonly options: PlayerCharacterController2dOptions;

  /**
   * The direction input reading `keymap` (and the gamepad's `move` control); the `x` of its
   * `direction$` becomes `character.moveDirection`. Public so on-screen controls (e.g.
   * `@gg-web-engine/mobile-controls`) can feed it.
   */
  public readonly directionsInput: DirectionInput;

  private readonly bindings: ControllerBindings<PlayerCharacterController2dOptions, Character2dGamepadBinding>;

  /** Emits after every `setKeys` (`'keys'`) and `setGamepad` (`'gamepad'`) - see `IRebindableController` */
  public get bindingsChanged$(): Observable<BindingsChange> {
    return this.bindings.changed$;
  }

  /**
   * Rebinds keys while the game runs - for a controls menu. Only the keys given change; they are
   * written to `options` and take effect at once, keyboard and gamepad alike (the gamepad presses
   * whichever key its button is for). A key held while it is replaced stops counting, and a new
   * key already held counts from its next press.
   *
   * @example
   * ```ts
   * controller.setKeys({ jumpKey: 'KeyW', keymap: { up: [], down: 'KeyS', left: 'KeyA', right: 'KeyD' } });
   * ```
   */
  public setKeys(keys: Partial<PlayerCharacterController2dKeys>): void {
    this.bindings.setKeys(keys);
  }

  /**
   * Rebinds the gamepad while the game runs - for a controls menu. The controls given replace the
   * current ones (over `DEFAULT_CHARACTER_2D_GAMEPAD_BINDING` while the gamepad is off), `null` turns the
   * gamepad off. Written to `options.gamepad`, taking effect at once. A control held while it is
   * replaced stops counting, and one already held when it is assigned (the button a menu just
   * captured) counts from its next push.
   *
   * @example
   * ```ts
   * controller.setGamepad({ jump: 'b1' });
   * ```
   */
  public setGamepad(binding: Partial<Character2dGamepadBinding> | null): void {
    this.bindings.setGamepad(binding);
  }

  /**
   * Whether the controller drives its character and camera. Setting it to `false` stops every write
   * to `character` and the camera, and leaves the character at rest: `moveDirection` back to `0`,
   * `isRunning` to `false` and, with `crouchMode: 'hold'`, `isCrouching` to `false`. A key still held
   * when it is set back to `true` acts again from its next press or release. Swapping `character`
   * or pausing player input (a cutscene, a menu) only needs this, never `character = null`.
   */
  get active(): boolean {
    return super.active;
  }

  set active(value: boolean) {
    const wasActive = super.active;
    if (wasActive && !value) {
      // Neutralize whatever this controller last wrote to `character` so a deactivated controller
      // leaves it in a resting state instead of "stuck" mid-input (e.g. still walking forever if
      // `active` is set to `false` while a direction key is held down) - see the subscriptions
      // below, all now gated on `this.active` too so they stop writing anything further.
      if (this.character) {
        this.character.moveDirection = 0;
        this.character.isRunning = false;
        if (this.character.options.crouchMode === 'hold') {
          this.character.isCrouching = false;
        }
      }
    }
    super.active = value;
  }

  /**
   * @param keyboard - The keyboard to read keys from, usually `world.keyboardInput`. Public so
   * on-screen buttons can press this controller's keys on it (`emulateKeyDown`)
   * @param character - The character to drive
   * @param camera - The renderer whose camera follows the character
   * @param options - Any subset of the options; the rest are the defaults
   */
  constructor(
    public readonly keyboard: KeyboardInput,
    /** The character this controller drives. May be swapped/set to `null` at any time. */
    public character: CharacterController2dEntity<TypeDoc> | null,
    protected readonly camera: Renderer2dEntity<TypeDoc['vTypeDoc']>,
    options: Partial<PlayerCharacterController2dOptions> = {},
  ) {
    super();
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.directionsInput = new DirectionInput(keyboard, this.options.keymap);
    this.bindings = new ControllerBindings(this.options, DEFAULT_CHARACTER_2D_GAMEPAD_BINDING, this._onRemoved$);
  }

  /**
   * Binds the keys and the world's gamepad input, and starts following the character with the
   * camera on every tick; the direction input runs while the world's `inputEnabled` is on. Everything
   * is unbound when the controller is removed. Called by `GgWorld.addEntity`; not meant to be called
   * directly.
   */
  async onSpawned(world: Gg2dWorld<TypeDoc>): Promise<void> {
    super.onSpawned(world);
    this.bindings.followKeymap(this.directionsInput, o => o.keymap);

    this.directionsInput.direction$
      .pipe(
        takeUntil(this._onRemoved$),
        filter(() => this.active),
      )
      .subscribe(direction => {
        // `direction.x` is positive to the right, the same as this character's `moveDirection` (see
        // `CharacterController2dEntity`'s doc)
        if (this.character) {
          this.character.moveDirection = direction.x;
        }
      });

    this.bindings
      .followKey(this.keyboard, o => o.jumpKey)
      .pipe(
        takeUntil(this._onRemoved$),
        filter(down => this.active && down),
      )
      .subscribe(() => this.character?.jump());

    this.bindings
      .followKey(this.keyboard, o => o.runKey)
      .pipe(
        takeUntil(this._onRemoved$),
        filter(() => this.active),
      )
      .subscribe(down => {
        if (this.character) {
          this.character.isRunning = down;
        }
      });

    this.bindings
      .followKey(this.keyboard, o => o.crouchKey)
      .pipe(
        takeUntil(this._onRemoved$),
        filter(() => this.active),
      )
      .subscribe(down => {
        if (!this.character) {
          return;
        }
        if (this.character.options.crouchMode === 'toggle') {
          if (down) {
            this.character.isCrouching = !this.character.isCrouching;
          }
        } else {
          this.character.isCrouching = down;
        }
      });

    this.tick$
      .pipe(
        takeUntil(this._onRemoved$),
        filter(() => this.active),
      )
      .subscribe(([, delta]) => this.updateCamera(delta / 1000));

    const gamepadInput = world.gamepadInput;
    if (gamepadInput) {
      this.bindings.followGamepadKey(
        gamepadInput,
        this.keyboard,
        o => o.jumpKey,
        g => g.jump,
      );
      this.bindings.followGamepadKey(
        gamepadInput,
        this.keyboard,
        o => o.runKey,
        g => g.run,
      );
      this.bindings.followGamepadKey(
        gamepadInput,
        this.keyboard,
        o => o.crouchKey,
        g => g.crouch,
      );
      this.bindings.followGamepadDirection(gamepadInput, this.directionsInput, g => g.move);
    }

    runWhileInputEnabled(
      world,
      this._onRemoved$,
      () => this.directionsInput.start(),
      () => this.directionsInput.stop(),
    );
  }

  /**
   * Stops the direction input; the key and gamepad bindings end with the removal. Called by
   * `GgWorld.removeEntity`; not meant to be called directly.
   */
  async onRemoved(): Promise<void> {
    await super.onRemoved();
    await this.directionsInput.stop();
  }

  private updateCamera(dt: number): void {
    if (!this.character) {
      return;
    }
    const right = Pnt2.rot(this.character.characterController.up, Math.PI / 2);
    const target = Pnt2.add(
      this.character.position,
      Pnt2.scalarMult(right, this.options.lookAheadDistance * this.character.facing),
    );
    const smoothing = this.options.cameraSmoothing;
    const t = smoothing <= 0 || smoothing >= 1 ? 1 : 1 - Math.pow(1 - smoothing, dt * 60);
    this.camera.position = Pnt2.lerp(this.camera.position, target, t);
  }
}
