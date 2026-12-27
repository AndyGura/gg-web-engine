import { Pnt3, Point2, Point3, Point4, Qtrn } from '../../base';

/**
 * The cloud layer of a `ProceduralSky3dOpts`: one layer of noise-generated clouds high above the
 * world, lit by the sun (or the moon at night). All fields are optional.
 */
export type ProceduralSkyClouds3dOpts = {
  /** How much of the sky the clouds cover, `0` (clear sky) to `1` (overcast). Default `0.45`. */
  coverage?: number;
  /** How opaque the clouds are, `0` to `1`. Default `0.8`. */
  density?: number;
  /** Size of the cloud shapes; `2` makes every cloud twice as large. Default `1`. */
  scale?: number;
  /**
   * Drift of the cloud pattern along the world X and Y axes, in cloud-layer heights per second
   * (`{ x: 0.01, y: 0 }` moves a cloud overhead by 1% of the layer's height every second).
   * Default `{ x: 0.006, y: 0.002 }`.
   */
  wind?: Point2;
};

/**
 * The optional cirrus layer of a `ProceduralSky3dOpts`: thin, wispy streaks high above the main
 * cloud layer, stretched along the direction of their `wind`. All fields are optional.
 */
export type ProceduralSkyCirrus3dOpts = {
  /** How much of the sky the streaks cover, `0` (none) to `1`. Default `0.4`. */
  coverage?: number;
  /** How opaque the streaks are, `0` to `1`. Default `0.6`. */
  density?: number;
  /** Size of the streaks; `2` makes them twice as large. Default `1`. */
  scale?: number;
  /**
   * Drift of the layer along the world X and Y axes, in the same units as
   * `ProceduralSkyClouds3dOpts.wind`; the streaks are drawn along this direction (along X when it
   * is zero). Default `{ x: 0.004, y: 0.001 }`.
   */
  wind?: Point2;
};

/**
 * A sky drawn by a shader instead of an image: sun, atmosphere, a cloud layer, and stars and a
 * moon at night, all set by the numbers below and changeable at any time. Use it as
 * `Environment3dOpts.background`, and also as `environmentMap` to light `'standart'`-shaded
 * meshes and PBR models with it. Every field except `type` is optional.
 *
 * The sun follows a path across the sky set by `timeOfDay`, `sunAzimuth` and `sunPeakElevation`;
 * `proceduralSkyBodies` returns where the sun and moon are, e.g. to aim a directional light.
 *
 * @example
 * ```ts
 * const sky: ProceduralSky3dOpts = { type: 'PROCEDURAL', timeOfDay: 17.5, clouds: { coverage: 0.6 } };
 * world.visualScene.setEnvironment({ background: sky, environmentMap: sky });
 * // later, e.g. from a slider: a sky replaces the previous one as a whole, so pass all of it
 * // again with the change, to both fields it is set on
 * const night = { ...sky, timeOfDay: 21 };
 * world.visualScene.setEnvironment({ background: night, environmentMap: night });
 * ```
 */
export type ProceduralSky3dOpts = {
  /** Marks the value as a procedural sky (what `isProceduralSky` checks); always `'PROCEDURAL'`. */
  type: 'PROCEDURAL';
  /**
   * `'DYNAMIC'` (default) draws the sky every frame: clouds drift with `clouds.wind` and stars
   * twinkle. `'BAKED'` draws it once into a cube texture of `bakeResolution` pixels per side and
   * shows that texture, drawing it again only when a setting changes: almost free per frame, but
   * the clouds stand still and stars are softer. As `environmentMap` the sky is always baked.
   */
  mode?: 'DYNAMIC' | 'BAKED';
  /** Pixels per cube side of a `'BAKED'` sky. Default `512`. */
  bakeResolution?: number;
  /**
   * Hour of the day, `0` to `24`: the sun rises at `6`, is highest at `12` and sets at `18`;
   * from `18` to `6` it is night. Default `12`.
   */
  timeOfDay?: number;
  /**
   * Horizontal direction the sun is in at noon, in radians counterclockwise from `+X`. The sun
   * rises a quarter turn counterclockwise of it and sets a quarter turn clockwise of it.
   * Default `0`.
   */
  sunAzimuth?: number;
  /** Height of the sun above the horizon at noon, in radians. Default `Math.PI / 3` (60°). */
  sunPeakElevation?: number;
  /** Apparent radius of the sun disc, in radians. Default `0.02`. */
  sunSize?: number;
  /**
   * Haze, dust and humidity in the air, `0` (crisp blue sky) to `1` (milky white haze, a large
   * glow around the sun, faded horizon). Default `0.2`.
   */
  haze?: number;
  /** Brightness multiplier of the whole sky. Default `1`. */
  exposure?: number;
  /** `0xRRGGBB` color of the ground below the horizon, lit by the sky. Default `0x5a554f`. */
  groundColor?: number;
  /** The cloud layer; `null` for a cloudless sky. Default: the defaults of `ProceduralSkyClouds3dOpts`. */
  clouds?: ProceduralSkyClouds3dOpts | null;
  /**
   * A layer of cirrus streaks above `clouds`; `null` or absent (default) for none. `{}` turns it on
   * with the defaults of `ProceduralSkyCirrus3dOpts`.
   */
  cirrus?: ProceduralSkyCirrus3dOpts | null;
  /** Brightness of the stars at night, `0` (none) to `1`. Default `1`. */
  stars?: number;
  /** Brightness of the moon, `0` (none) to `1`. The moon is opposite the sun. Default `1`. */
  moon?: number;
  /** Apparent radius of the moon disc, in radians. Default `0.025`. */
  moonSize?: number;
};

/** Every setting of a `ProceduralSky3dOpts` with the defaults filled in. */
export type ResolvedProceduralSky3dOpts = Required<Omit<ProceduralSky3dOpts, 'clouds' | 'cirrus'>> & {
  clouds: Required<ProceduralSkyClouds3dOpts> | null;
  cirrus: Required<ProceduralSkyCirrus3dOpts> | null;
};

/** The settings a cirrus layer gets for every field `ProceduralSky3dOpts.cirrus` leaves out. */
export const PROCEDURAL_SKY_CIRRUS_DEFAULTS: Required<ProceduralSkyCirrus3dOpts> = {
  coverage: 0.4,
  density: 0.6,
  scale: 1,
  wind: { x: 0.004, y: 0.001 },
};

/** The default value of every `ProceduralSky3dOpts` setting. */
export const PROCEDURAL_SKY_DEFAULTS: ResolvedProceduralSky3dOpts = {
  type: 'PROCEDURAL',
  mode: 'DYNAMIC',
  bakeResolution: 512,
  timeOfDay: 12,
  sunAzimuth: 0,
  sunPeakElevation: Math.PI / 3,
  sunSize: 0.02,
  haze: 0.2,
  exposure: 1,
  groundColor: 0x5a554f,
  clouds: { coverage: 0.45, density: 0.8, scale: 1, wind: { x: 0.006, y: 0.002 } },
  cirrus: null,
  stars: 1,
  moon: 1,
  moonSize: 0.025,
};

/** Whether an `Environment3dOpts.background`/`environmentMap` value is a `ProceduralSky3dOpts`. */
export function isProceduralSky(value: unknown): value is ProceduralSky3dOpts {
  return !!value && typeof value === 'object' && (value as { type?: unknown }).type === 'PROCEDURAL';
}

/** `sky` with every missing setting set to its default (see `PROCEDURAL_SKY_DEFAULTS`). */
export function resolveProceduralSky(sky: ProceduralSky3dOpts): ResolvedProceduralSky3dOpts {
  const clouds = sky.clouds === null ? null : withDefaults(PROCEDURAL_SKY_DEFAULTS.clouds!, sky.clouds || {});
  const cirrus = sky.cirrus ? withDefaults(PROCEDURAL_SKY_CIRRUS_DEFAULTS, sky.cirrus) : null;
  return { ...withDefaults(PROCEDURAL_SKY_DEFAULTS, sky), clouds, cirrus };
}

/** `defaults` overridden by every field of `values` that is set: a field that is `undefined` keeps its default. */
function withDefaults<T extends object>(defaults: T, values: object): T {
  const result: Record<string, unknown> = { ...(defaults as Record<string, unknown>) };
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as T;
}

/**
 * Where the sun, moon and stars of a procedural sky are, and how much sunlight gets through - what
 * `proceduralSkyBodies` returns.
 */
export type ProceduralSkyBodies = {
  /** Unit vector from the viewer towards the sun; its `z` is negative while the sun is below the horizon. */
  sunDirection: Point3;
  /** Unit vector from the viewer towards the moon, always opposite the sun. */
  moonDirection: Point3;
  /**
   * The sunlight reaching the ground, for a directional light that stands for the sun: `color`
   * as `0xRRGGBB` (orange near the horizon), and `intensity` from `0` (night, or the sun hidden by
   * an overcast sky) to `1` (clear noon).
   */
  sunLight: { color: number; intensity: number };
  /** How far the star field has turned around the axis of the sun's path since sunrise. */
  starRotation: Point4;
};

/**
 * Positions of the sun, moon and stars for the sky's `timeOfDay`, `sunAzimuth` and
 * `sunPeakElevation`.
 *
 * @example
 * ```ts
 * // a directional light shining from the sun
 * const { sunDirection } = proceduralSkyBodies(sky);
 * sunLight.position = Pnt3.scalarMult(sunDirection, 100);
 * sunLight.rotation = Qtrn.lookAt(sunLight.position, Pnt3.O);
 * ```
 */
export function proceduralSkyBodies(sky: ProceduralSky3dOpts): ProceduralSkyBodies {
  const { timeOfDay, sunAzimuth, sunPeakElevation, haze, clouds } = resolveProceduralSky(sky);
  const noon: Point3 = { x: Math.cos(sunAzimuth), y: Math.sin(sunAzimuth), z: 0 };
  const sunrise: Point3 = { x: -noon.y, y: noon.x, z: 0 };
  const peak = Pnt3.add(
    Pnt3.scalarMult(noon, Math.cos(sunPeakElevation)),
    Pnt3.scalarMult(Pnt3.Z, Math.sin(sunPeakElevation)),
  );
  // 0 at sunrise, PI / 2 at noon, PI at sunset
  const angle = ((timeOfDay - 6) / 24) * Math.PI * 2;
  const sunDirection = Pnt3.add(Pnt3.scalarMult(sunrise, Math.cos(angle)), Pnt3.scalarMult(peak, Math.sin(angle)));
  // the same air the sky shader models: Rayleigh optical depth per channel plus haze, times the
  // air mass towards the sun
  const elevation = Math.asin(Math.max(-1, Math.min(1, sunDirection.z)));
  const cosZenith = Math.max(0, sunDirection.z);
  const airMass = 1 / (cosZenith + 0.025 * Math.exp(-11 * cosZenith));
  const mie = 0.005 + 0.3 * haze * haze;
  const transmit = [0.0465, 0.108, 0.265].map(rayleigh => Math.exp(-(rayleigh + mie) * airMass));
  const peak255 = Math.max(...transmit);
  const [r, g, b] = transmit.map(t => Math.round((t / peak255) * 255));
  const overcast = clouds ? clouds.coverage * clouds.density : 0;
  const daylight = Math.max(0, Math.min(1, (elevation + 0.02) / 0.12));
  return {
    sunDirection,
    moonDirection: Pnt3.neg(sunDirection),
    sunLight: { color: (r << 16) | (g << 8) | b, intensity: daylight * peak255 * (1 - 0.85 * overcast * overcast) },
    starRotation: Qtrn.fromAngle(Pnt3.norm(Pnt3.cross(sunrise, peak)), angle),
  };
}

/** Zenith optical depth of a clear atmosphere per channel (Rayleigh), as the sky shader models it. */
const RAYLEIGH: readonly number[] = [0.0465, 0.108, 0.265];
const SUN_ILLUMINANCE = 9;
const MOON_ILLUMINANCE = 0.12;

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

const airMass = (cosZenith: number): number => {
  const c = Math.max(0, Math.min(1, cosZenith));
  return 1 / (c + 0.025 * Math.exp(-11 * c));
};

const henyeyGreenstein = (cosTheta: number, g: number): number =>
  (1 - g * g) / (4 * Math.PI * Math.pow(1 + g * g - 2 * g * cosTheta, 1.5));

/** Light of a source in direction `l` scattered towards a viewer looking along `v`, per channel. */
function inscatter(v: Point3, l: Point3, illuminance: number, mie: number, haze: number): number[] {
  const altitude = 1 - v.z;
  const cosTheta = Pnt3.dot(v, l);
  const rayleighPhase = (3 / (16 * Math.PI)) * (1 + cosTheta * cosTheta);
  const miePhase = henyeyGreenstein(cosTheta, 0.8 - 0.1 * haze);
  const fade = smoothstep(-0.12, 0.02, l.z);
  return RAYLEIGH.map(rayleigh => {
    const tau = rayleigh + mie;
    const viewTransmittance = Math.exp(-tau * airMass(v.z));
    const lightTransmittance = Math.exp(-tau * airMass(l.z) * (0.3 + 0.7 * altitude * altitude * altitude));
    const scatter = (rayleigh * rayleighPhase + mie * miePhase) / tau;
    const multiple = (rayleigh * 0.03 + mie * 0.04) / tau;
    return illuminance * fade * lightTransmittance * (scatter + multiple) * (1 - viewTransmittance);
  });
}

/** The glow left after sunset (and before sunrise) in direction `v`, per channel. */
function twilight(v: Point3, l: Point3): number[] {
  if (l.z < -0.22 || l.z > 0.12) {
    return [0, 0, 0];
  }
  const below = smoothstep(-0.22, -0.02, l.z) * (1 - smoothstep(-0.02, 0.12, l.z));
  const flatLength = (p: Point3) => Math.hypot(p.x + 1e-5, p.y + 1e-5);
  const facing = Math.max(
    ((v.x + 1e-5) * (l.x + 1e-5) + (v.y + 1e-5) * (l.y + 1e-5)) / (flatLength(v) * flatLength(l)),
    0,
  );
  const blue = [0.012, 0.022, 0.055].map(c => c * (0.6 + 0.4 * v.z));
  const band = [0.09, 0.03, 0.008].map(c => c * facing * facing * Math.exp(-v.z * 7));
  const strength = below * smoothstep(-0.22, -0.05, l.z) * 4;
  return blue.map((c, i) => (c + band[i]) * strength);
}

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/**
 * The color of a procedural sky's air seen in `direction` (any length; the world is Z-up), as
 * `0xRRGGBB` the way it is drawn on screen: sunlight and moonlight scattered by the atmosphere,
 * the twilight glow, and the `groundColor` below the horizon - without the clouds, cirrus, stars
 * and the sun and moon discs. For fog that fades distant objects into the sky behind them, as the
 * time of day changes: the horizon in the direction the camera looks
 * (`{ x: forward.x, y: forward.y, z: 0 }`) is the color they fade into. A thick cloud layer
 * (`clouds.coverage` and `density` near `1`) covers the horizon with its own color, which this
 * leaves out.
 *
 * @example
 * ```ts
 * const horizon = proceduralSkyColor(sky, { x: forward.x, y: forward.y, z: 0 });
 * world.visualScene.setEnvironment({ fog: { type: 'LINEAR', color: horizon, near: 80, far: 225 } });
 * ```
 */
export function proceduralSkyColor(sky: ProceduralSky3dOpts, direction: Point3): number {
  const { haze, exposure, groundColor, moon } = resolveProceduralSky(sky);
  const { sunDirection: sun, moonDirection } = proceduralSkyBodies(sky);
  const length = Pnt3.len(direction);
  const v = length > 0 ? Pnt3.scalarMult(direction, 1 / length) : Pnt3.Z;
  const up = Pnt3.norm({ x: v.x, y: v.y, z: Math.max(v.z, 0) });
  const mie = 0.005 + 0.3 * haze * haze;
  const moonUp = smoothstep(-0.12, 0.02, moonDirection.z) * moon;
  const sunLight = inscatter(up, sun, SUN_ILLUMINANCE, mie, haze);
  const moonLight = moonUp > 0 ? inscatter(up, moonDirection, MOON_ILLUMINANCE * moon, mie, haze) : [0, 0, 0];
  const glow = twilight(up, sun);
  let color = [0.0006, 0.0009, 0.0018].map(
    (airglow, i) => sunLight[i] + moonLight[i] + glow[i] + airglow * (1 + 2 * (1 - up.z)),
  );
  if (v.z < 0) {
    // the ground, lit by the sun and moon through the air and by the sky overhead
    const sunUp = smoothstep(-0.12, 0.02, sun.z);
    const zenithSun = inscatter(Pnt3.Z, sun, SUN_ILLUMINANCE, mie, haze);
    const zenithMoon = inscatter(Pnt3.Z, moonDirection, MOON_ILLUMINANCE * moon, mie, haze);
    const zenithGlow = twilight(Pnt3.Z, sun);
    const ground = [(groundColor >> 16) & 0xff, (groundColor >> 8) & 0xff, groundColor & 0xff];
    const mix = smoothstep(0, 0.015 + 0.1 * haze, -v.z);
    color = color.map((c, i) => {
      const tau = RAYLEIGH[i] + mie;
      const cloudSun = SUN_ILLUMINANCE * sunUp * Math.exp(-tau * airMass(sun.z) * 0.6);
      const cloudMoon = MOON_ILLUMINANCE * moonUp * Math.exp(-tau * airMass(moonDirection.z) * 0.6);
      const ambient = zenithSun[i] + zenithMoon[i] + zenithGlow[i];
      const light = (cloudSun * Math.max(sun.z, 0) + cloudMoon * Math.max(moonDirection.z, 0)) * 0.08 + ambient * 0.6;
      return c + (srgbToLinear(ground[i] / 255) * light - c) * mix;
    });
  }
  const [r, g, b] = color.map(c => {
    const shown = linearToSrgb(Math.max(0, 1 - Math.exp(-c * exposure)));
    return Math.max(0, Math.min(255, Math.round(shown * 255)));
  });
  return (r << 16) | (g << 8) | b;
}
