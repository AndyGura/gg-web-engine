import {
  createInlineTickController,
  Light3dEntity,
  Pnt3,
  Point3,
  ProceduralSky3dOpts,
  proceduralSkyBodies,
  proceduralSkyColor,
  Qtrn,
  Renderer3dEntity,
} from '@gg-web-engine/core';
import { FlyCityTypeDoc, FlyCityWorld } from './app.component';

/** A whole day goes by in five minutes. */
const HOURS_PER_SECOND = 24 / (5 * 60);
/** The hour a game starts at: late afternoon, an in-game hour and a quarter before sunset. */
const START_HOUR = 16.75;
// the city streams in 3 tiles (225m) around the camera: fade buildings into the sky's horizon
// before that distance, so tiles don't pop in at the edge
const FOG_NEAR = 80;
const FOG_FAR = 225;
/**
 * In-game hours between two bakes of the sky into the environment map (what lit materials reflect
 * and are lit by): each bake draws the sky into a cube and prefilters it, too much to do every frame.
 */
const ENVIRONMENT_STEP_HOURS = 0.1;
/** Below this sun height street lamps and headlights are in the scene (see `DayNight.nightLights`). */
const NIGHT_LIGHTS_SUN_HEIGHT = 0.1;

/**
 * The procedural sky with its time of day moving on: background, the light of the sun (or moon),
 * the environment map, and fog colored like the horizon behind it. The rest of the game reads
 * `sunHeight` to switch lights on at dusk.
 */
export class DayNight {
  /** Moved forward by `skip` (the T key). */
  private offsetHours = 0;
  private hours = START_HOUR;
  private bakedHours = Number.NaN;
  private fogColor = -1;
  private readonly sunLight: Light3dEntity<FlyCityTypeDoc['vTypeDoc']>;
  private readonly fillLight: Light3dEntity<FlyCityTypeDoc['vTypeDoc']>;
  private _sunHeight = 1;
  private lastForward: Point3 = Pnt3.Y;

  private readonly sky: ProceduralSky3dOpts = {
    type: 'PROCEDURAL',
    // the sun stands over -Y at noon, rises over +X and sets over -X
    sunAzimuth: -Math.PI / 2,
    sunPeakElevation: (60 * Math.PI) / 180,
    haze: 0.3,
    clouds: { coverage: 0.35, density: 0.75 },
    cirrus: { coverage: 0.4 },
  };

  /**
   * Height of the sun over the horizon as the `z` of the direction towards it: `1` straight up,
   * `0` at sunrise and sunset, negative at night.
   */
  get sunHeight(): number {
    return this._sunHeight;
  }

  /**
   * Whether the lights of the night (street lamps, headlights) are in the scene at all. By day they
   * are taken out, not just dimmed: every light in the scene is shaded for each pixel of every lit
   * material, however dark it is. Adding or removing lights recompiles those materials - a short
   * hitch - so every night light switches at this one moment, at dusk and at dawn, and is dimmed
   * on and off from there.
   */
  get nightLights(): boolean {
    return this._sunHeight < NIGHT_LIGHTS_SUN_HEIGHT;
  }

  /** Hour of the day, `0` to `24`. */
  get timeOfDay(): number {
    return (((this.hours + this.offsetHours) % 24) + 24) % 24;
  }

  constructor(
    private readonly world: FlyCityWorld,
    private readonly camera: Renderer3dEntity<FlyCityTypeDoc['vTypeDoc']>,
    /** Peers of a room share the wall clock, so they share the sky too; otherwise the world clock drives it (and pausing stops it). */
    useWallClock: boolean,
  ) {
    this.sunLight = world.addLight({ type: 'DIRECTIONAL', intensity: 3 }, { x: 0, y: 0, z: 100 }, Pnt3.O);
    this.fillLight = world.addLight(
      { type: 'DIRECTIONAL', color: 0xaaaaff, intensity: 0.4 },
      { x: -200, y: -150, z: 20 },
      Pnt3.O,
    );
    createInlineTickController(world).subscribe(([, delta]) => {
      this.hours = useWallClock
        ? START_HOUR + (Date.now() / 1000) * HOURS_PER_SECOND
        : this.hours + (delta / 1000) * HOURS_PER_SECOND;
      this.update();
    });
    this.update();
  }

  /** Moves the clock `hours` forward. */
  skip(hours: number): void {
    this.offsetHours += hours;
    this.update();
  }

  private update(): void {
    const sky: ProceduralSky3dOpts = { ...this.sky, timeOfDay: this.timeOfDay };
    const { sunDirection, moonDirection, sunLight } = proceduralSkyBodies(sky);
    this._sunHeight = sunDirection.z;

    // the sun by day, the moon by night
    const moonUp = Math.max(0, Math.min(1, moonDirection.z * 5));
    const bySun = sunLight.intensity > 0.02 || moonUp === 0;
    const direction = bySun ? sunDirection : moonDirection;
    this.sunLight.position = Pnt3.scalarMult(direction, 100);
    this.sunLight.rotation = Qtrn.lookAt(this.sunLight.position, Pnt3.O, Pnt3.Z);
    this.sunLight.light.color = bySun ? sunLight.color : 0x9fb4e0;
    this.sunLight.light.intensity = bySun ? sunLight.intensity * 3 : moonUp * 0.12;
    this.fillLight.light.intensity = 0.02 + 0.38 * sunLight.intensity;

    // what distant buildings fade into: the horizon the camera looks at
    const forward = Pnt3.rot(Pnt3.nZ, this.camera.rotation);
    if (Math.hypot(forward.x, forward.y) > 0.05) {
      this.lastForward = { x: forward.x, y: forward.y, z: 0 };
    }
    const fogColor = proceduralSkyColor(sky, this.lastForward);
    const environment: Parameters<FlyCityWorld['visualScene']['setEnvironment']>[0] = { background: sky };
    if (fogColor !== this.fogColor) {
      this.fogColor = fogColor;
      environment.fog = { type: 'LINEAR', color: fogColor, near: FOG_NEAR, far: FOG_FAR };
    }
    if (!(Math.abs(this.timeOfDay - this.bakedHours) < ENVIRONMENT_STEP_HOURS)) {
      this.bakedHours = this.timeOfDay;
      environment.environmentMap = sky;
    }
    this.world.visualScene.setEnvironment(environment);
  }
}
