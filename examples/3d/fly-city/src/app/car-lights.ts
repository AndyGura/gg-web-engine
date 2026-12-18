import {
  createInlineTickController,
  GgCarEntity,
  GgDummy,
  Light3dEntity,
  Pnt3,
  Point3,
  Qtrn,
  Sprite3dEntity,
  TickOrder,
} from '@gg-web-engine/core';
import { FlyCityTypeDoc, FlyCityWorld } from './app.component';
import { DayNight } from './day-night';

/** Below this sun height (see `DayNight.sunHeight`) a driven car has its headlights on. */
const HEADLIGHTS_SUN_HEIGHT = 0.04;
/** Width of a flare seen straight on, in meters (NFS3: 0.8 m from the center to a corner). */
const HEAD_FLARE_SIZE = 1.15;
const TAIL_FLARE_SIZE = 1.0;
/** Opacity of a tail light while braking and while only lit (NFS3: 198 and 128 of 255). */
const BRAKE_OPACITY = 198 / 255;
const TAIL_OPACITY = 128 / 255;
/** How far the flares are drawn towards the camera, so the car's own body doesn't cut them. */
const FLARE_DEPTH_BIAS = 0.6;

/**
 * Car lights, the way NFS 3 and 4 draw them: a flare at every light dummy of the car model
 * (`light_head_l/r`, `light_tail_l/r` - each shining along its own local `-Z`), brightest seen
 * straight on and gone from behind; tail lights glow while the headlights are on and brighter while
 * braking. Only cars with a driver have their lights on. The car driven here also gets a spot
 * light, lighting the road ahead at night.
 */
export class CarLights {
  /** Whether somebody drives `car` (this player or, in multiplayer, another one); set by the game. */
  public isDriven: (car: GgCarEntity) => boolean = () => false;
  /** The car this player drives, if any; set by the game. */
  public drivenCar: GgCarEntity | null = null;
  private readonly headlight: Light3dEntity<FlyCityTypeDoc['vTypeDoc']>;

  constructor(
    private readonly world: FlyCityWorld,
    private readonly dayNight: DayNight,
    private readonly glow: FlyCityTypeDoc['vTypeDoc']['texture'],
  ) {
    // always in the scene (dark by day): adding and removing a light recompiles every lit material
    this.headlight = world.addLight({
      type: 'SPOT',
      color: 0xfff1dc,
      intensity: 0,
      distance: 70,
      decay: 1.5,
      angle: 0.5,
      penumbra: 0.6,
    });
    createInlineTickController(world, TickOrder.RENDERING - 5, 'Headlight').subscribe(() => this.updateHeadlight());
  }

  private get headlightsOn(): boolean {
    return this.dayNight.sunHeight < HEADLIGHTS_SUN_HEIGHT;
  }

  /** Adds the flares of the light dummies among `dummies` (the chassis model's) to `car`, which removes them with it. */
  addTo(car: GgCarEntity, dummies: GgDummy[]): void {
    for (const dummy of dummies) {
      const kind = dummy.name.startsWith('light_head') ? 'head' : dummy.name.startsWith('light_tail') ? 'tail' : null;
      if (!kind) {
        continue;
      }
      const flare = new Sprite3dEntity<FlyCityTypeDoc['vTypeDoc']>(
        this.world.visualScene.factory.createSprite({
          texture: this.glow,
          blending: 'additive',
          color: kind === 'head' ? 0xffffff : 0xff1a0d,
          depthBias: FLARE_DEPTH_BIAS,
          renderOrder: 100,
        }),
        { attachTo: car, offset: dummy.position },
      );
      const shines: Point3 = Pnt3.rot(Pnt3.nZ, dummy.rotation);
      flare.sprite.onBeforeDraw = view => {
        if (!this.isDriven(car)) {
          return false;
        }
        const braking = kind === 'tail' && car.tailLightsOn;
        if (!this.headlightsOn && !braking) {
          return false;
        }
        const facing = Pnt3.dot(Pnt3.rot(shines, car.rotation), view.toCamera);
        if (facing <= 0) {
          return false;
        }
        // full strength from a quarter of the way round to straight on
        const strength = facing > 0.25 ? 1 : 4 * facing;
        const size = kind === 'head' ? HEAD_FLARE_SIZE * facing : TAIL_FLARE_SIZE * Math.max(facing, 0.25);
        return {
          size: { x: size, y: size },
          opacity: (kind === 'head' ? 1 : braking ? BRAKE_OPACITY : TAIL_OPACITY) * strength,
        };
      };
      car.addChildren(flare);
    }
  }

  private updateHeadlight(): void {
    const car = this.drivenCar;
    if (!car?.world || !this.headlightsOn) {
      this.headlight.light.intensity = 0;
      return;
    }
    // from the front of the bonnet, a little down the road ahead
    this.headlight.position = Pnt3.add(car.position, Pnt3.rot({ x: 0, y: 2, z: 0.7 }, car.rotation));
    const target = Pnt3.add(car.position, Pnt3.rot({ x: 0, y: 14, z: -0.6 }, car.rotation));
    this.headlight.rotation = Qtrn.lookAt(this.headlight.position, target, Pnt3.Z);
    this.headlight.light.intensity = 160 * Math.min(1, (HEADLIGHTS_SUN_HEIGHT - this.dayNight.sunHeight) / 0.02);
  }
}
