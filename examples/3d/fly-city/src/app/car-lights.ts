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
/** Width of a flare seen straight on, in meters. */
const HEAD_FLARE_SIZE = 1.15;
const TAIL_FLARE_SIZE = 1.0;
/** Opacity of a tail light while braking and while only lit. */
const BRAKE_OPACITY = 198 / 255;
const TAIL_OPACITY = 128 / 255;
/** How far the flares are drawn towards the camera, so the car's own body doesn't cut them. */
const FLARE_DEPTH_BIAS = 0.6;
/** Candela of each headlight beam at full night. */
const HEADLIGHT_INTENSITY = 100;
/** Headlamps of a car model without `light_head` dummies: the front corners of the bonnet, shining ahead. */
const DEFAULT_HEADLAMPS: Headlamp[] = [-0.6, 0.6].map(x => ({ position: { x, y: 2, z: 0.7 }, shines: Pnt3.Y }));

/** Where a headlamp is on its car, and which way it shines, in the car's own frame. */
type Headlamp = { position: Point3; shines: Point3 };

/**
 * Car lights: a flare at every light dummy of the car model
 * (`light_head_l/r`, `light_tail_l/r` - each shining along its own local `-Z`), brightest seen
 * straight on and gone from behind; tail lights glow while the headlights are on and brighter while
 * braking. Only cars with a driver have their lights on. The car driven here also lights the road
 * ahead at night: a spot light from each headlamp.
 */
export class CarLights {
  /** Whether somebody drives `car` (this player or, in multiplayer, another one); set by the game. */
  public isDriven: (car: GgCarEntity) => boolean = () => false;
  /** The car this player drives, if any; set by the game. */
  public drivenCar: GgCarEntity | null = null;
  /** The two beams of the driven car. */
  private readonly headlights: Light3dEntity<FlyCityTypeDoc['vTypeDoc']>[];
  /** The headlamps of every car with `light_head` dummies. */
  private readonly headlamps: WeakMap<GgCarEntity, Headlamp[]> = new WeakMap();

  constructor(
    private readonly world: FlyCityWorld,
    private readonly dayNight: DayNight,
    private readonly glow: FlyCityTypeDoc['vTypeDoc']['texture'],
  ) {
    // in the scene all night, whoever drives (see `DayNight.nightLights`): adding and removing a
    // light recompiles every lit material
    this.headlights = [0, 1].map(() =>
      world.addLight({
        type: 'SPOT',
        color: 0xfff1dc,
        intensity: 0,
        distance: 70,
        decay: 1.5,
        angle: 0.45,
        penumbra: 0.6,
      }),
    );
    createInlineTickController(world, TickOrder.RENDERING - 5, 'Headlights').subscribe(() => this.updateHeadlights());
  }

  private get headlightsOn(): boolean {
    return this.dayNight.sunHeight < HEADLIGHTS_SUN_HEIGHT;
  }

  /** Adds the flares of the light dummies among `dummies` (the chassis model's) to `car`, which removes them with it. */
  addTo(car: GgCarEntity, dummies: GgDummy[]): void {
    const headlamps: Headlamp[] = [];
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
      if (kind === 'head') {
        headlamps.push({ position: dummy.position, shines });
      }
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
    if (headlamps.length) {
      this.headlamps.set(car, headlamps);
    }
  }

  private updateHeadlights(): void {
    const night = this.dayNight.nightLights;
    for (const light of this.headlights) {
      if (light.light.visible !== night) {
        light.light.visible = night;
      }
    }
    const car = this.drivenCar;
    if (!car?.world || !this.headlightsOn) {
      this.headlights.forEach(light => (light.light.intensity = 0));
      return;
    }
    const intensity = HEADLIGHT_INTENSITY * Math.min(1, (HEADLIGHTS_SUN_HEIGHT - this.dayNight.sunHeight) / 0.02);
    const lamps = this.headlamps.get(car) ?? DEFAULT_HEADLAMPS;
    this.headlights.forEach((light, i) => {
      const lamp = lamps[i];
      if (!lamp) {
        light.light.intensity = 0;
        return;
      }
      // from the lamp, along the way it shines and a little down onto the road ahead
      const aim = Pnt3.add(Pnt3.add(lamp.position, Pnt3.scalarMult(lamp.shines, 14)), { x: 0, y: 0, z: -1.3 });
      light.position = Pnt3.add(car.position, Pnt3.rot(lamp.position, car.rotation));
      light.rotation = Qtrn.lookAt(light.position, Pnt3.add(car.position, Pnt3.rot(aim, car.rotation)), Pnt3.Z);
      light.light.intensity = intensity;
    });
  }
}
