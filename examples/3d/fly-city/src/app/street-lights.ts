import {
  createInlineTickController,
  GgDummy,
  Light3dEntity,
  MapGraph3dEntity,
  MapGraphNodeType,
  Pnt3,
  Point3,
  Renderer3dEntity,
  SpriteBatch3dEntity,
  TickOrder,
  writeBatchSprite,
  writeTintRgba,
} from '@gg-web-engine/core';
import { FlyCityTypeDoc, FlyCityWorld } from './app.component';
import { DayNight } from './day-night';

/**
 * How many street lamps actually light their surroundings: the ones nearest the camera. Every light
 * is shaded for each pixel of every lit material, so each costs frame time (16 instead of 8 took
 * 7-25% of the frame rate at 1080p on a desktop GPU); phones get fewer, also because their
 * shaders have room for fewer lights.
 */
const LIT_LAMPS = 8;
/** Candela of a lit lamp, and how far its light reaches, in meters. */
const LAMP_INTENSITY = 90;
const LAMP_RANGE = 28;
const LAMP_LIGHT_COLOR = 0xffc87a;
/** Half-angle of a lamp's cone of light, which shines straight down. */
const LAMP_CONE = 1.05;
/** The flare's warm sodium-lamp tint and its opacity. */
const FLARE_COLOR = 0xa59670;
const FLARE_OPACITY = 0.86;
/** How far a flare is drawn towards the camera, so the lamp head never cuts it. */
const FLARE_DEPTH_BIAS = 4;
/**
 * A flare's width: this share of the view's width up close, so near lamps glare without covering
 * the screen, and between these sizes in meters, so far ones shrink with distance.
 */
const FLARE_SCREEN_SHARE = 60 / 640;
const FLARE_MIN_SIZE = 0.06;
const FLARE_MAX_SIZE = 6;
/** Flares fade out between these distances, in meters. */
const FLARE_FADE_START = 180;
const FLARE_FADE_END = 200;
/** Every tile of the 11 x 11 grid could be loaded at once, with 17 lamps each. */
const FLARE_CAPACITY = 11 * 11 * 17;

type Lamp = {
  position: Point3;
  /** The sun height (see `DayNight.sunHeight`) below which this lamp is on: lamps come on one by one at dusk. */
  switchAt: number;
};

/**
 * Creates a texture of a round glow on transparent black: a hot core and a soft halo, the look of a
 * light's flare.
 */
export function createGlowTexture(world: FlyCityWorld): FlyCityTypeDoc['vTypeDoc']['texture'] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.15, 'rgba(255, 255, 255, 0.95)');
  gradient.addColorStop(0.4, 'rgba(255, 255, 255, 0.4)');
  gradient.addColorStop(0.7, 'rgba(255, 255, 255, 0.1)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return world.visualScene.factory.createTextureFromCanvas(canvas);
}

/**
 * The city's street lamps at night. Their positions come from the city tile's `is_lamp` dummies
 * (empties under every lamp head in `city_tile.blend`). Every lamp of the loaded tiles gets a flare
 * - all of them in one sprite batch, sized and faded per camera -
 * and the lamps nearest the camera are real lights, cones shining down on the street: a fixed
 * number of lights moved from lamp to lamp, so the scene's light count changes only when they all
 * leave the scene by day (see `DayNight.nightLights`).
 */
export class StreetLights {
  /** The lamps of every tile seen so far; only those of loaded tiles are lit. */
  private readonly lamps: Map<MapGraphNodeType, Lamp[]> = new Map();
  private readonly flares: SpriteBatch3dEntity<FlyCityTypeDoc['vTypeDoc']>;
  private readonly lights: Light3dEntity<FlyCityTypeDoc['vTypeDoc']>[] = [];
  /** How bright each flare of the batch is (`0`..`1`, dusk switching), parallel to its sprites. */
  private readonly brightness = new Float32Array(FLARE_CAPACITY);

  constructor(
    world: FlyCityWorld,
    private readonly cityMapGraph: MapGraph3dEntity<FlyCityTypeDoc>,
    private readonly camera: Renderer3dEntity<FlyCityTypeDoc['vTypeDoc']>,
    private readonly dayNight: DayNight,
    glow: FlyCityTypeDoc['vTypeDoc']['texture'],
  ) {
    this.flares = world.addSpriteBatch({
      capacity: FLARE_CAPACITY,
      texture: glow,
      blending: 'additive',
      // light adds up whatever the order
      sort: false,
      // they fade out by distance themselves, and shine through the fog until then
      fog: false,
      renderOrder: 100,
    });
    this.flares.batch.onBeforeDraw = (view, sprites) => {
      const viewWidth = view.viewportSize.x;
      for (let i = 0; i < sprites.count; i++) {
        const dx = sprites.position[i * 3] - view.cameraPosition.x;
        const dy = sprites.position[i * 3 + 1] - view.cameraPosition.y;
        const dz = sprites.position[i * 3 + 2] - view.cameraPosition.z;
        const distance = Math.hypot(dx, dy, dz);
        const depth = dx * view.cameraDirection.x + dy * view.cameraDirection.y + dz * view.cameraDirection.z;
        const fade = Math.min(1, (FLARE_FADE_END - distance) / (FLARE_FADE_END - FLARE_FADE_START));
        if (depth <= 0 || fade <= 0) {
          sprites.color[i * 4 + 3] = 0;
          continue;
        }
        const onScreen = view.metersPerPixel(depth) * viewWidth * FLARE_SCREEN_SHARE;
        const size = Math.min(FLARE_MAX_SIZE, Math.max(FLARE_MIN_SIZE, onScreen));
        sprites.size[i * 2] = sprites.size[i * 2 + 1] = size;
        writeTintRgba(sprites.color, i * 4, FLARE_COLOR, FLARE_OPACITY * fade * this.brightness[i]);
      }
    };
    // what the hook leaves as it is: the whole texture, centered on the lamp, pulled towards the camera
    for (let i = 0; i < FLARE_CAPACITY; i++) {
      writeBatchSprite(this.flares.batch.sprites, i, { position: Pnt3.O, depthBias: FLARE_DEPTH_BIAS });
    }
    for (let i = 0; i < LIT_LAMPS; i++) {
      // at no rotation a spot light shines straight down
      const light = world.addLight({
        type: 'SPOT',
        color: LAMP_LIGHT_COLOR,
        intensity: 0,
        distance: LAMP_RANGE,
        decay: 1.6,
        angle: LAMP_CONE,
        penumbra: 0.7,
      });
      this.lights.push(light);
    }
    // after the camera moved this frame
    createInlineTickController(world, TickOrder.RENDERING - 5, 'StreetLights').subscribe(() => this.update());
  }

  /** Takes the lamps of a tile that loaded at `tilePosition`. */
  addTile(node: MapGraphNodeType, tilePosition: Point3, dummies: GgDummy[]): void {
    if (this.lamps.has(node)) {
      return;
    }
    this.lamps.set(
      node,
      dummies
        .filter(dummy => dummy.is_lamp)
        .map(dummy => {
          const position = Pnt3.add(tilePosition, dummy.position);
          // a stable pseudo-random switching point per lamp: the city comes on over a few minutes
          const hash = Math.abs(Math.sin(position.x * 12.9898 + position.y * 78.233) * 43758.5453) % 1;
          return { position, switchAt: 0.02 + 0.08 * hash };
        }),
    );
  }

  private update(): void {
    const sunHeight = this.dayNight.sunHeight;
    const sprites = this.flares.batch.sprites;
    const cameraPosition = this.camera.position;
    const lit: { lamp: Lamp; brightness: number; distance: number }[] = [];
    let count = 0;
    for (const node of this.cityMapGraph.loaded.keys()) {
      for (const lamp of this.lamps.get(node) ?? []) {
        // switching on takes a moment of the in-game dusk
        const brightness = Math.max(0, Math.min(1, (lamp.switchAt - sunHeight) / 0.01));
        if (brightness <= 0 || count >= FLARE_CAPACITY) {
          continue;
        }
        sprites.position[count * 3] = lamp.position.x;
        sprites.position[count * 3 + 1] = lamp.position.y;
        sprites.position[count * 3 + 2] = lamp.position.z;
        this.brightness[count++] = brightness;
        lit.push({ lamp, brightness, distance: Pnt3.dist(lamp.position, cameraPosition) });
      }
    }
    sprites.count = count;
    this.flares.batch.changed();

    // the nearest lamps light the street; one about to hand its light over to a nearer one is
    // dimmed down to nothing first, so no light jumps from lamp to lamp. By day, none is in the scene
    const night = this.dayNight.nightLights;
    for (const light of this.lights) {
      if (light.light.visible !== night) {
        light.light.visible = night;
      }
    }
    lit.sort((a, b) => a.distance - b.distance);
    const handover = lit.length > LIT_LAMPS ? lit[LIT_LAMPS].distance : Infinity;
    this.lights.forEach((light, i) => {
      const lamp = lit[i];
      if (!lamp) {
        light.light.intensity = 0;
        return;
      }
      light.position = lamp.lamp.position;
      const edge = Number.isFinite(handover) ? Math.min(1, (handover - lamp.distance) / (0.25 * handover)) : 1;
      light.light.intensity = LAMP_INTENSITY * lamp.brightness * Math.max(0, edge);
    });
  }
}
