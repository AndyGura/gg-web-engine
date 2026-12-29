import {
  ggElastic,
  GgWorld,
  IEntity,
  MouseInput,
  MouseInputOptions,
  MouseInputState,
  MutableSpherical,
  Pnt2,
  Pnt3,
  Point2,
  Point3,
  Qtrn,
  runWhileInputEnabled,
  Spherical,
  TickOrder,
} from '../../../../base';
import { BehaviorSubject, filter, Subject, takeUntil } from 'rxjs';
import { Renderer3dEntity } from '../../renderer-3d.entity';
import { IFrameSwitchable } from '../../../interfaces/i-frame-switchable';
import { Frame3d } from '../../../models/frame-3d';

/** Options for an `OrbitCameraController`; every field is optional when constructing one. */
export type OrbitCameraControllerOptions = {
  /**
   * Options for configuring mouse input.
   */
  mouseOptions: Partial<MouseInputOptions>;
  /**
   * Orbiting options. false disables orbiting, sensitivity fields are the speed in radians per 1000px mouse movement. 2 by default
   */
  orbiting: { sensitivityX: number; sensitivityY: number } | false;
  /**
   * An elasticity factor for orbiting. 0 by default (no elastic motion)
   */
  orbitingElasticity: number;
  /**
   * Zooming options. false disables zooming. Enabled by default
   */
  zooming: { sensitivity: number } | false;
  /**
   * Panning options. false disables panning. Enabled by default
   */
  panning: { sensitivityX: number; sensitivityY: number } | false;
  /**
   * Dollying options. false disables dollying. Enabled by default
   */
  dollying: { sensitivity: number } | false;
};

const DEFAULT_OPTIONS: OrbitCameraControllerOptions = {
  mouseOptions: {},
  orbiting: { sensitivityX: 2, sensitivityY: 2 },
  orbitingElasticity: 0,
  zooming: { sensitivity: 1 },
  panning: { sensitivityX: 1, sensitivityY: 1 },
  dollying: { sensitivity: 1 },
};

/**
 * A mouse/touch controller orbiting the camera around a `target` point: left-drag (one finger)
 * orbits, the wheel zooms, right-drag pans and middle-drag dollies (two fingers on a touch screen);
 * each can be turned off in the options. The camera's starting position sets the distance;
 * `target` is the world origin until set.
 *
 * @example
 * ```ts
 * import { OrbitCameraController, Pnt3, Qtrn } from '@gg-web-engine/core';
 *
 * const canvas = document.getElementById('gg') as HTMLCanvasElement;
 * const renderer = world.addRenderer(world.visualScene.factory.createPerspectiveCamera(), canvas);
 * renderer.position = { x: 12, y: 12, z: 8 }; // 3D is Z-up
 * renderer.rotation = Qtrn.lookAt(renderer.position, Pnt3.O);
 *
 * const orbit = new OrbitCameraController(renderer, { mouseOptions: { canvas }, panning: false });
 * world.addEntity(orbit);
 * ```
 */
export class OrbitCameraController extends IEntity implements IFrameSwitchable {
  static readonly entityTypeName: string = 'OrbitCameraController';
  public readonly tickOrder = TickOrder.INPUT_CONTROLLERS;

  protected readonly options: OrbitCameraControllerOptions;
  /**
   * The mouse (and touch) input the gestures are read from, created from `options.mouseOptions`.
   * Runs while the controller is in a world whose `inputEnabled` is on.
   */
  public readonly mouseInput: MouseInput;

  protected _spherical: MutableSpherical = { phi: 0, radius: 10, theta: 0 };

  /**
   * The point the camera orbits and looks at, in the world's local coordinates; the origin until
   * set. Panning moves it. Setting it moves the camera on its next tick, keeping its offset
   * (`spherical`) from the target.
   */
  public target: Point3 = Pnt3.O;

  /**
   * Whether the controller moves the camera; inherited from the parent like any entity's `active`.
   * While inactive it ignores every input (orbit, zoom, pan, dolly, two-finger gestures), so its
   * orbit and `target` stay as they were. Its mouse input keeps running while the world's input is
   * enabled, so the wheel over its element still doesn't scroll the page. Activating it again
   * re-reads the orbit from the camera's current pose (`reset()`), so the view doesn't jump back to
   * where this controller left it: at once when set here, and on the camera's next tick after any
   * world tick it didn't place the camera on (a parent, or the camera itself, was inactive).
   */
  get active(): boolean {
    return super.active;
  }

  set active(value: boolean) {
    const wasActive = super.active;
    super.active = value;
    if (!wasActive && super.active) {
      this.reset();
    }
  }

  /**
   * The world clock's `tickCount` when the controller last placed the camera or read the orbit from
   * it. A camera tick more than one tick later means it skipped some, and something else may have
   * moved the camera meanwhile.
   */
  private syncedTick: number = -1;

  /**
   * The camera's offset from `target` in spherical coordinates (`Pnt3.toSpherical`: `radius` in
   * meters, `theta` the azimuth from +X, `phi` the angle from +Z, radians). On every tick of the
   * camera's renderer the camera is placed at `target` plus this offset, looking at `target`.
   * Setting it moves the camera there (stopping an elastic orbit under way); `phi` is clamped just
   * inside (0, PI).
   */
  public get spherical(): Spherical {
    return this._spherical;
  }

  public set spherical(value: Spherical) {
    this._spherical.phi = Math.max(0.000001, Math.min(Math.PI - 0.000001, value.phi));
    this._spherical.theta = value.theta;
    this._spherical.radius = value.radius;
    this.resetMotion$.next();
  }

  protected resetMotion$: Subject<void> = new Subject<void>();

  /** The look target pointer input drives the elastic rotation towards; `null` without elasticity. */
  protected sphericalTarget$: BehaviorSubject<Spherical> | null = null;

  /**
   * `IFrameSwitchable`: turns the look direction (and the elastic rotation still under way) by
   * `delta`'s yaw and moves the orbit `target` by it. The camera itself is the renderer entity's, which the world moves.
   */
  public onFrameSwitch(delta: Frame3d): void {
    const target$ = this.sphericalTarget$;
    // read first: the target may be the very object `_spherical` is
    const pending = target$ ? { ...target$.getValue() } : null;
    this._spherical.theta += delta.yaw;
    this.target = delta.toGlobalPoint(this.target);
    if (target$ && pending) {
      // restarts the elastic motion from the turned look direction...
      this.resetMotion$.next();
      // ...towards the turned target
      target$.next({ ...pending, theta: pending.theta + delta.yaw });
    }
  }

  constructor(
    protected readonly camera: Renderer3dEntity,
    options: Partial<OrbitCameraControllerOptions> = {},
  ) {
    super();
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.mouseInput = new MouseInput(this.options.mouseOptions);
  }

  /**
   * Re-reads the orbit from the camera's current pose, after something else moved the camera: the
   * target is put straight ahead of the camera at the current target distance, and an elastic orbit
   * under way stops.
   */
  public reset(): void {
    let targetDistance = Pnt3.dist(this.target, this.camera.position);
    this.target = Pnt3.add(this.camera.position, Pnt3.rot({ x: 0, y: 0, z: -targetDistance }, this.camera.rotation));
    this._spherical = Pnt3.toSpherical(Pnt3.sub(this.camera.position, this.target));
    this.resetMotion$.next();
    this.syncedTick = this.world?.worldClock.tickCount ?? -1;
  }

  /**
   * Reads the orbit from the camera's position and `target`, binds the enabled gestures, and starts
   * placing the camera on each tick of its renderer while `active`. The mouse input runs while the
   * world's `inputEnabled` is on. All of it ends when the controller is removed.
   */
  async onSpawned(world: GgWorld<any, any>): Promise<void> {
    await super.onSpawned(world);
    this._spherical = Pnt3.toSpherical(Pnt3.sub(this.camera.position, this.target));
    this.syncedTick = world.worldClock.tickCount;
    if (this.options.orbiting) {
      let mouseDelta$ = this.mouseInput.delta$.pipe(
        takeUntil(this._onRemoved$),
        filter(() => this.active && this.mouseInput.state == MouseInputState.DRAG),
      );
      if (this.options.orbitingElasticity > 0) {
        const s$: BehaviorSubject<Spherical> = new BehaviorSubject(this._spherical);
        this.sphericalTarget$ = s$;
        mouseDelta$.subscribe(delta => {
          const s = s$.getValue();
          s$.next({
            phi: Math.max(
              0.000001,
              Math.min(Math.PI - 0.000001, s.phi - (delta.y * (this.options.orbiting as any).sensitivityY) / 1000),
            ),
            theta: s.theta - (delta.x * (this.options.orbiting as any).sensitivityX) / 1000,
            radius: 1,
          });
        });
        const startElasticMotion = () => {
          s$.pipe(
            takeUntil(this._onRemoved$),
            ggElastic(
              this.tick$,
              this.options.orbitingElasticity,
              (a, b, f) => ({ phi: a.phi + f * (b.phi - a.phi), theta: a.theta + f * (b.theta - a.theta), radius: 1 }),
              (a, b) => Pnt2.dist({ x: a.phi, y: a.theta }, { x: b.phi, y: b.theta }) < 0.0001,
            ),
            takeUntil(this.resetMotion$),
          ).subscribe(s => {
            this._spherical.theta = s.theta;
            this._spherical.phi = s.phi;
          });
        };
        this.resetMotion$.pipe(takeUntil(this._onRemoved$)).subscribe(() => {
          s$.next(this._spherical);
          startElasticMotion();
        });
        startElasticMotion();
      } else {
        mouseDelta$.subscribe(delta => {
          this._spherical.theta -= (delta.x * (this.options.orbiting as any).sensitivityX) / 1000;
          this._spherical.phi -= (delta.y * (this.options.orbiting as any).sensitivityY) / 1000;
          this._spherical.phi = Math.max(0.000001, Math.min(Math.PI - 0.000001, this._spherical.phi));
        });
      }
    }
    if (this.options.zooming) {
      this.mouseInput.wheel$
        .pipe(
          takeUntil(this._onRemoved$),
          filter(() => this.active),
        )
        .subscribe(delta => {
          if (delta != 0) {
            this._spherical.radius *= Math.pow(0.95, (this.options.zooming as any).sensitivity * (delta > 0 ? -1 : 1));
          }
        });
    }

    const performPan = (delta: Point2) => {
      const targetCameraVector = Pnt3.fromSpherical(this._spherical);
      const viewUp = Pnt3.rotAround(
        targetCameraVector,
        {
          x: -Math.sin(this._spherical.theta),
          y: Math.cos(this._spherical.theta),
          z: 0,
        },
        Math.PI / 2,
      );
      const viewRight = Pnt3.rotAround(targetCameraVector, Pnt3.norm(viewUp), Math.PI / 2);
      this.target = Pnt3.add(
        this.target,
        Pnt3.add(
          Pnt3.scalarMult(viewUp, (-(this.options.panning as any).sensitivityY * delta.y) / 1000),
          Pnt3.scalarMult(viewRight, ((this.options.panning as any).sensitivityX * delta.x) / 1000),
        ),
      );
    };
    if (this.options.panning) {
      this.mouseInput.delta$
        .pipe(
          takeUntil(this._onRemoved$),
          filter(() => this.active && this.mouseInput.state == MouseInputState.DRAG_RIGHT_BUTTON),
        )
        .subscribe(delta => {
          performPan(delta);
        });
    }
    if (this.options.dollying) {
      this.mouseInput.delta$
        .pipe(
          takeUntil(this._onRemoved$),
          filter(() => this.active && this.mouseInput.state == MouseInputState.DRAG_MIDDLE_BUTTON),
        )
        .subscribe(delta => {
          this._spherical.radius *= Math.pow(0.95, (-(this.options.dollying as any).sensitivity * delta.y) / 10);
        });
    }
    if (MouseInput.isTouchDevice() && (this.options.dollying || this.options.panning)) {
      this.mouseInput.twoTouchGestureDelta$
        .pipe(
          takeUntil(this._onRemoved$),
          filter(() => this.active),
        )
        .subscribe(delta => {
          // dolly on fingers pitch
          if (this.options.dollying) {
            this._spherical.radius *= Math.pow(
              0.95,
              ((this.options.dollying as any).sensitivity * delta.distanceDelta) / 10,
            );
          }
          // pan on fingers move
          if (this.options.panning) {
            performPan(delta.centerPointDelta);
          }
        });
    }

    // Setup updating camera position and rotation based on input
    this.camera.tick$
      .pipe(
        takeUntil(this._onRemoved$),
        filter(() => this.active),
      )
      .subscribe(() => {
        const tick = world.worldClock.tickCount;
        // ticks skipped while inactive (through a parent too, which bypasses the `active` setter, or
        // the camera's, which stops its ticks): the camera may have been moved by something else
        if (tick - this.syncedTick > 1) {
          this.reset();
        }
        this.syncedTick = tick;
        this.camera.position = Pnt3.add(this.target, Pnt3.fromSpherical(this._spherical));
        this.camera.rotation = Qtrn.lookAt(this.camera.position, this.target);
      });

    // start input
    runWhileInputEnabled(
      world,
      this._onRemoved$,
      () => this.mouseInput.start(),
      () => this.mouseInput.stop(true),
    );
  }

  /** Leaves the world and stops the mouse input, releasing pointer lock. */
  async onRemoved(): Promise<void> {
    await super.onRemoved();
    await this.mouseInput.stop(true);
  }
}
