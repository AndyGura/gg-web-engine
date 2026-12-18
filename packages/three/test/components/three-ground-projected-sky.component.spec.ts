import { CanvasTexture, LinearSRGBColorSpace, Raycaster, Scene, SRGBColorSpace, Vector3 } from 'three';
import { ThreeFactory, ThreeGroundProjectedSkyComponent, ThreeProceduralSky } from '../../src';

const panorama = () => new CanvasTexture(document.createElement('canvas'));

describe('ThreeGroundProjectedSkyComponent', () => {
  it('is created by the factory', () => {
    const texture = panorama();
    const sky = new ThreeFactory().createGroundProjectedSky({ texture, height: 1.7 });
    expect(sky).toBeInstanceOf(ThreeGroundProjectedSkyComponent);
    expect(sky.nativeSky.material.map).toBe(texture);
    expect(sky.nativeMesh).toBe(sky.nativeSky);
  });

  it('draws after a procedural sky and before everything else, unlit, without depth, fog or culling', () => {
    const sky = new ThreeGroundProjectedSkyComponent({ texture: panorama(), height: 1.7 });
    const procedural = new ThreeProceduralSky();
    expect(sky.nativeSky.renderOrder).toBeGreaterThan(procedural.mesh.renderOrder);
    expect(sky.nativeSky.renderOrder).toBeLessThan(-1e15);
    expect(sky.nativeSky.material.type).toBe('MeshBasicMaterial');
    expect(sky.nativeSky.material.depthWrite).toBe(false);
    expect(sky.nativeSky.material.fog).toBe(false);
    expect(sky.nativeSky.frustumCulled).toBe(false);
    procedural.dispose();
  });

  it('is never hit by a raycast', () => {
    const sky = new ThreeGroundProjectedSkyComponent({ texture: panorama(), height: 1.7, radius: 10 });
    const scene = new Scene();
    scene.add(sky.nativeSky);
    const ray = new Raycaster(new Vector3(0, 0, 1), new Vector3(0, 0, -1));
    expect(ray.intersectObject(scene, true)).toEqual([]);
  });

  it('maps every direction from its camera to the panorama point the scene background shows there', () => {
    const height = 1.5;
    const sky = new ThreeGroundProjectedSkyComponent({ texture: panorama(), height, radius: 20, resolution: 16 });
    const position = sky.nativeSky.geometry.getAttribute('position');
    const uv = sky.nativeSky.geometry.getAttribute('uv');
    let checked = 0;
    for (let i = 0; i < position.count; i++) {
      const w = new Vector3()
        .fromBufferAttribute(position, i)
        .sub(new Vector3(0, 0, height))
        .normalize();
      // `ThreeSceneComponent` turns an equirectangular background by Rx(PI/2); three.js samples it at
      // equirectUv(Rx(PI/2)^T * w), and Rx(-PI/2) * (x, y, z) = (x, z, -y)
      const expectedV = Math.asin(w.z) / Math.PI + 0.5;
      expect(uv.getY(i)).toBeCloseTo(expectedV, 5);
      if (Math.abs(w.z) > 0.999) {
        continue; // a pole: any u
      }
      const expectedU = Math.atan2(-w.y, w.x) / (2 * Math.PI) + 0.5;
      // the seam (u = 0 and u = 1) is the same direction
      const du = Math.abs(uv.getX(i) - expectedU);
      expect(Math.min(du, 1 - du)).toBeCloseTo(0, 5);
      checked++;
    }
    expect(checked).toBeGreaterThan(400);
  });

  it('rebuilds its geometry for a new height or radius, freeing the old one', () => {
    const sky = new ThreeGroundProjectedSkyComponent({ texture: panorama(), height: 1, radius: 10, resolution: 8 });
    const old = sky.nativeSky.geometry;
    const dispose = jest.spyOn(old, 'dispose');
    sky.radius = 10;
    expect(sky.nativeSky.geometry).toBe(old);
    sky.radius = 12;
    expect(sky.nativeSky.geometry).not.toBe(old);
    expect(dispose).toHaveBeenCalled();
    expect(sky.nativeSky.geometry.boundingBox!.max.z).toBeCloseTo(13);
  });

  it('refuses a height or radius that would leave the sphere no ground, as it stands', () => {
    const sky = new ThreeGroundProjectedSkyComponent({ texture: panorama(), height: 1, radius: 10, resolution: 8 });
    expect(() => (sky.height = 7)).toThrow('must be more than 1.5');
    expect(() => (sky.radius = 1.5)).toThrow('must be more than 1.5');
    expect(sky.height).toBe(1);
    expect(sky.radius).toBe(10);
    // raising both: radius first
    sky.radius = 20;
    sky.height = 7;
    expect(sky.skyOptions).toMatchObject({ height: 7, radius: 20 });
  });

  it('swaps its panorama', () => {
    const sky = new ThreeGroundProjectedSkyComponent({ texture: panorama(), height: 1 });
    const other = panorama();
    sky.texture = other;
    expect(sky.nativeSky.material.map).toBe(other);
  });

  it('is colored as three.js colors the same texture as background: tone-mapped unless sRGB, scaled by backgroundIntensity', () => {
    const srgb = panorama();
    srgb.colorSpace = SRGBColorSpace;
    const sky = new ThreeGroundProjectedSkyComponent({ texture: srgb, height: 1, resolution: 8 });
    expect(sky.nativeSky.material.toneMapped).toBe(false);
    const linear = panorama();
    linear.colorSpace = LinearSRGBColorSpace;
    const version = sky.nativeSky.material.version;
    sky.texture = linear;
    expect(sky.nativeSky.material.toneMapped).toBe(true);
    expect(sky.nativeSky.material.version).toBeGreaterThan(version);
    const scene = new Scene();
    scene.backgroundIntensity = 0.5;
    const mesh = sky.nativeSky;
    mesh.onBeforeRender(null as any, scene, null as any, mesh.geometry, mesh.material, null as any);
    expect(mesh.material.color.toArray()).toEqual([0.5, 0.5, 0.5]);
  });

  it('frees its geometry and material but not the panorama; a clone shares only the panorama', () => {
    const texture = panorama();
    const sky = new ThreeGroundProjectedSkyComponent({ texture, height: 1, resolution: 8 });
    sky.nativeSky.layers.set(3);
    const copy = sky.clone();
    expect(copy.nativeSky.geometry).not.toBe(sky.nativeSky.geometry);
    expect(copy.nativeSky.material).not.toBe(sky.nativeSky.material);
    expect(copy.nativeSky.material.map).toBe(texture);
    expect(copy.nativeSky.layers.mask).toBe(sky.nativeSky.layers.mask);
    expect(copy.nativeSky.renderOrder).toBe(sky.nativeSky.renderOrder);
    const geometry = jest.spyOn(sky.nativeSky.geometry, 'dispose');
    const material = jest.spyOn(sky.nativeSky.material, 'dispose');
    const map = jest.spyOn(texture, 'dispose');
    sky.dispose();
    expect(geometry).toHaveBeenCalled();
    expect(material).toHaveBeenCalled();
    expect(map).not.toHaveBeenCalled();
  });
});
