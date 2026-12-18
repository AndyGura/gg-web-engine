import {
  Camera3dAnimator,
  FreeCameraController,
  PlayerCharacterController,
  Pnt3,
  Renderer3dEntity,
} from '@gg-web-engine/core';
import { bumperCamera, CarCamera, farCamera, nearCamera } from './car-cameras';
import { BehaviorSubject, skip } from 'rxjs';
import { CurrentState } from './game-runner';
import { FlyCityTypeDoc, FlyCityWorld } from './app.component';

export class GameCameraController {
  public readonly freeCameraController: FreeCameraController;
  public readonly carCameraController: Camera3dAnimator<FlyCityTypeDoc['vTypeDoc']>;
  public readonly playerController: PlayerCharacterController<FlyCityTypeDoc>;
  public readonly cameraIndex$: BehaviorSubject<number> = new BehaviorSubject<number>(0);

  cameraMotionFactory: [CarCamera, number, (t: number) => number][] = [
    [farCamera, 600, (t: number) => Math.pow(t, 0.3)],
    [bumperCamera, 250, (t: number) => 0.7 * Math.pow(t, 0.3)],
    [nearCamera, 250, (t: number) => 0.7 + 0.3 * Math.pow(t, 0.3)],
  ];

  private state_: CurrentState = { mode: 'freecamera' };
  private lookBack_ = false;

  /**
   * Whether the driving camera looks back (while B is held): the current camera mirrored to
   * the front of the car, looking back past it. Switching cuts straight over, with no transition.
   */
  public get lookBack(): boolean {
    return this.lookBack_;
  }

  public set lookBack(value: boolean) {
    if (value === this.lookBack_) {
      return;
    }
    this.lookBack_ = value;
    if (this.state_.mode === 'driving') {
      this.carCameraController.animationFunction = this.cameraMotionFactory[this.cameraIndex$.getValue()][0](
        this.state_.car,
        this.state_.carType,
        value,
      );
    }
  }

  public set state(state: CurrentState) {
    // detach the character from input first, so WASD doesn't walk it around while flying/driving
    this.playerController.active = false;
    this.playerController.character = null;
    if (state.mode === 'freecamera') {
      this.freeCameraController.active = true;
      this.carCameraController.active = false;
    } else if (state.mode === 'onfoot') {
      this.freeCameraController.active = false;
      this.carCameraController.active = false;
      this.playerController.character = state.character;
      this.playerController.active = true;
    } else if (state.mode === 'entering') {
      // no controller drives the camera while the character walks itself to the car - it just
      // stays wherever it was, watching the character walk up, same as the "kept" the last
      // controlled state's camera position
      this.freeCameraController.active = false;
      this.carCameraController.active = false;
    } else if (state.mode === 'driving') {
      this.freeCameraController.active = false;
      this.carCameraController.active = true;
      this.carCameraController.transitFromStaticState(
        {
          position: this.renderer.position,
          target: Pnt3.add(
            this.renderer.position,
            Pnt3.rot(
              { x: 0, y: 0, z: -Pnt3.len(Pnt3.sub(state.car.position, this.renderer.position)) },
              this.renderer.rotation,
            ),
          ),
          up: Pnt3.rot(Pnt3.Y, this.renderer.rotation),
          fov: this.renderer.camera.fov,
        },
        this.cameraMotionFactory[this.cameraIndex$.getValue()][0](state.car, state.carType, this.lookBack_),
        800,
        t => Math.pow(t, 0.5),
      );
    }
    this.state_ = state;
  }

  constructor(
    public readonly world: FlyCityWorld,
    public readonly renderer: Renderer3dEntity<FlyCityTypeDoc['vTypeDoc']>,
  ) {
    this.freeCameraController = new FreeCameraController(this.world.keyboardInput, renderer, {
      keymap: 'wasd+arrows',
      cameraLinearSpeed: 40,
      cameraMovementElasticity: 100,
      cameraRotationElasticity: 50,
      ignoreKeyboardUnlessPointerLocked: true,
      ignoreMouseUnlessPointerLocked: true,
      mouseOptions: {
        canvas: this.renderer.renderer.canvas!,
        pointerLock: true,
      },
    });
    this.freeCameraController.active = false;
    this.world.addEntity(this.freeCameraController);
    this.carCameraController = new Camera3dAnimator(renderer, null!);
    this.carCameraController.active = false;
    this.world.addEntity(this.carCameraController);
    this.playerController = new PlayerCharacterController<FlyCityTypeDoc>(this.world.keyboardInput, null, renderer, {
      viewMode: 'third-person',
      toggleViewKey: null,
      ignoreMouseUnlessPointerLocked: true,
      mouseOptions: { canvas: this.renderer.renderer.canvas!, pointerLock: true },
    });
    this.playerController.active = false;
    this.world.addEntity(this.playerController);
    this.cameraIndex$.pipe(skip(1)).subscribe(index => {
      if (this.state_.mode == 'driving') {
        const [funcProto, duration, easing] = this.cameraMotionFactory[index];
        this.carCameraController.transitAnimationFunction(
          funcProto(this.state_.car, this.state_.carType, this.lookBack_),
          duration,
          easing,
        );
      }
    });
  }
}
