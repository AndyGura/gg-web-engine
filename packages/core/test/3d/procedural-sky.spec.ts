import {
  isProceduralSky,
  PROCEDURAL_SKY_CIRRUS_DEFAULTS,
  PROCEDURAL_SKY_DEFAULTS,
  proceduralSkyBodies,
  proceduralSkyColor,
  ProceduralSky3dOpts,
  Pnt3,
  resolveProceduralSky,
} from '../../src';

describe('procedural sky', () => {
  it('fills in defaults, keeping nested cloud settings and a null cloud layer', () => {
    const sky = resolveProceduralSky({ type: 'PROCEDURAL', timeOfDay: 18, clouds: { coverage: 1 } });
    expect(sky.timeOfDay).toBe(18);
    expect(sky.haze).toBe(PROCEDURAL_SKY_DEFAULTS.haze);
    expect(sky.clouds).toEqual({ ...PROCEDURAL_SKY_DEFAULTS.clouds, coverage: 1 });
    expect(resolveProceduralSky({ type: 'PROCEDURAL', clouds: null }).clouds).toBeNull();
  });

  it('keeps the default of a setting given as undefined', () => {
    const sky = resolveProceduralSky({
      type: 'PROCEDURAL',
      timeOfDay: undefined,
      haze: undefined,
      clouds: { coverage: undefined, density: 0.5 },
      cirrus: { scale: undefined },
    });
    expect(sky.timeOfDay).toBe(PROCEDURAL_SKY_DEFAULTS.timeOfDay);
    expect(sky.haze).toBe(PROCEDURAL_SKY_DEFAULTS.haze);
    expect(sky.clouds).toEqual({ ...PROCEDURAL_SKY_DEFAULTS.clouds, density: 0.5 });
    expect(sky.cirrus).toEqual(PROCEDURAL_SKY_CIRRUS_DEFAULTS);
    const { sunDirection, sunLight } = proceduralSkyBodies({ type: 'PROCEDURAL', timeOfDay: undefined });
    expect(Number.isNaN(sunDirection.x + sunDirection.y + sunDirection.z + sunLight.intensity)).toBe(false);
  });

  it('has no cirrus layer unless one is given, and fills in the defaults of one that is', () => {
    expect(resolveProceduralSky({ type: 'PROCEDURAL' }).cirrus).toBeNull();
    expect(resolveProceduralSky({ type: 'PROCEDURAL', cirrus: null }).cirrus).toBeNull();
    expect(resolveProceduralSky({ type: 'PROCEDURAL', cirrus: {} }).cirrus).toEqual(PROCEDURAL_SKY_CIRRUS_DEFAULTS);
    expect(resolveProceduralSky({ type: 'PROCEDURAL', cirrus: { coverage: 0.9 } }).cirrus).toEqual({
      ...PROCEDURAL_SKY_CIRRUS_DEFAULTS,
      coverage: 0.9,
    });
  });

  it('tells a procedural sky from colors and textures', () => {
    expect(isProceduralSky({ type: 'PROCEDURAL' })).toBe(true);
    expect(isProceduralSky(0x123456)).toBe(false);
    expect(isProceduralSky(null)).toBe(false);
    // a texture object of a rendering library may well have a numeric `type`
    expect(isProceduralSky({ type: 1009 })).toBe(false);
  });

  it('moves the sun along its path: sunrise, noon, sunset, midnight', () => {
    const at = (timeOfDay: number, extra: Partial<ProceduralSky3dOpts> = {}) =>
      proceduralSkyBodies({ type: 'PROCEDURAL', timeOfDay, ...extra });
    const peak = Math.PI / 3;
    const close = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => {
      expect(a.x).toBeCloseTo(b.x);
      expect(a.y).toBeCloseTo(b.y);
      expect(a.z).toBeCloseTo(b.z);
    };
    // noon sun towards +X (sunAzimuth 0), rising a quarter turn counterclockwise of it
    close(at(6).sunDirection, Pnt3.Y);
    close(at(12).sunDirection, { x: Math.cos(peak), y: 0, z: Math.sin(peak) });
    close(at(18).sunDirection, Pnt3.nY);
    close(at(0).sunDirection, { x: -Math.cos(peak), y: 0, z: -Math.sin(peak) });
    close(at(0).moonDirection, { x: Math.cos(peak), y: 0, z: Math.sin(peak) });
    close(at(12, { sunAzimuth: Math.PI / 2, sunPeakElevation: Math.PI / 2 }).sunDirection, Pnt3.Z);
  });

  it('gives sunlight for a directional light: bright white at noon, orange and dim near sunset, none at night or under overcast', () => {
    const noon = proceduralSkyBodies({ type: 'PROCEDURAL', timeOfDay: 12, haze: 0 }).sunLight;
    const evening = proceduralSkyBodies({ type: 'PROCEDURAL', timeOfDay: 17.8 }).sunLight;
    const night = proceduralSkyBodies({ type: 'PROCEDURAL', timeOfDay: 23 }).sunLight;
    const overcast = proceduralSkyBodies({
      type: 'PROCEDURAL',
      timeOfDay: 12,
      clouds: { coverage: 1, density: 1 },
    }).sunLight;
    expect(noon.intensity).toBeGreaterThan(0.7);
    expect(noon.color >> 16).toBe(0xff);
    expect(noon.color & 0xff).toBeGreaterThan(0xb0);
    expect(evening.intensity).toBeLessThan(noon.intensity);
    expect(evening.color & 0xff).toBeLessThan(0x60);
    expect(night.intensity).toBe(0);
    expect(overcast.intensity).toBeLessThan(0.2);
  });

  it('colors the air: a pale horizon under a blue zenith at noon, warm towards the setting sun, dark at night, ground below', () => {
    const rgb = (color: number) => [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
    const sky = (timeOfDay: number): ProceduralSky3dOpts => ({ type: 'PROCEDURAL', timeOfDay, sunAzimuth: 0 });
    const [nr, ng, nb] = rgb(proceduralSkyColor(sky(12), { x: 0, y: 1, z: 0 }));
    expect(Math.min(nr, ng, nb)).toBeGreaterThan(150);
    const [zr, , zb] = rgb(proceduralSkyColor(sky(12), Pnt3.Z));
    expect(zb - zr).toBeGreaterThan(nb - nr); // deeper blue overhead than along the horizon
    // at 18:00 the sun sets a quarter turn clockwise of its noon direction (+X): towards -Y
    const [tr, , tb] = rgb(proceduralSkyColor(sky(18), { x: 0, y: -1, z: 0 }));
    const [ar, , ab] = rgb(proceduralSkyColor(sky(18), { x: 0, y: 1, z: 0 }));
    expect(tr / Math.max(tb, 1)).toBeGreaterThan(ar / Math.max(ab, 1));
    const night = rgb(proceduralSkyColor(sky(0), { x: 1, y: 0, z: 0 }));
    expect(Math.max(...night)).toBeLessThan(40);
    expect(proceduralSkyColor(sky(12), { x: 0, y: 0, z: 0 })).toBe(proceduralSkyColor(sky(12), Pnt3.Z));
    // straight down: the ground color, lit; a darker ground gives a darker color
    const ground = (groundColor: number) =>
      rgb(proceduralSkyColor({ ...sky(12), groundColor }, Pnt3.nZ)).reduce((a, b) => a + b);
    expect(ground(0x202020)).toBeLessThan(ground(0xa0a0a0));
  });
});
