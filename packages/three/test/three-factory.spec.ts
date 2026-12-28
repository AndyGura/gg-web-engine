import {
  BufferAttribute,
  CanvasTexture,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  NearestFilter,
  RepeatWrapping,
  Vector3,
} from 'three';
import { ThreeFactory } from '../src/three-factory';

const tetrahedron = [
  { x: 0, y: 0, z: 0 },
  { x: 1, y: 0, z: 0 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: 0, z: 1 },
];

const normalsOf = (mesh: Mesh): Vector3[] => {
  const normal = mesh.geometry.getAttribute('normal') as BufferAttribute;
  return Array.from({ length: normal.count }, (_, i) => new Vector3().fromBufferAttribute(normal, i));
};

describe('ThreeFactory', () => {
  const factory = new ThreeFactory();

  it('makes a material transparent when opacity is below 1', () => {
    const box = factory.createBox({ x: 1, y: 1, z: 1 }, { color: 0xff0000, opacity: 0.4 });
    const material = (box.nativeMesh as Mesh).material as Material;
    expect(material.opacity).toBe(0.4);
    expect(material.transparent).toBe(true);
  });

  it('keeps a material opaque by default', () => {
    const box = factory.createBox({ x: 1, y: 1, z: 1 }, { color: 0xff0000 });
    const material = (box.nativeMesh as Mesh).material as Material;
    expect(material.opacity).toBe(1);
    expect(material.transparent).toBe(false);
  });

  it.each(['unlit', 'standart', 'phong', 'wireframe'] as const)('gives a %s material color 0 as black', shading => {
    const box = factory.createBox({ x: 1, y: 1, z: 1 }, { color: 0x000000, shading });
    const material = (box.nativeMesh as Mesh).material as MeshBasicMaterial;
    expect(material.color.getHex()).toBe(0x000000);
  });

  it('tints a diffuse texture with color 0', () => {
    const diffuse = factory.createTextureFromCanvas(document.createElement('canvas'));
    const box = factory.createBox({ x: 1, y: 1, z: 1 }, { color: 0x000000, diffuse });
    const material = (box.nativeMesh as Mesh).material as MeshBasicMaterial;
    expect(material.map).toBe(diffuse);
    expect(material.color.getHex()).toBe(0x000000);
  });

  it('gives every primitive a material of its own, also from one options object', () => {
    const diffuse = factory.createTextureFromCanvas(document.createElement('canvas'));
    const options = { shading: 'phong' as const, diffuse };
    const first = factory.createBox({ x: 1, y: 1, z: 1 }, options).nativeMesh as Mesh;
    const second = factory.createBox({ x: 1, y: 1, z: 1 }, options).nativeMesh as Mesh;
    const firstMaterial = first.material as MeshPhongMaterial;
    expect(second.material).not.toBe(firstMaterial);
    second.material = new MeshBasicMaterial({ color: 0xff0000 });
    expect(first.material).toBe(firstMaterial);
    // a diffuse texture without a color is drawn as it is
    expect(firstMaterial.map).toBe(diffuse);
    expect(firstMaterial.color.getHex()).toBe(0xffffff);
  });

  it('applies castShadow/receiveShadow to every part of a compound primitive', () => {
    const compound = factory.createPrimitive(
      {
        shape: 'COMPOUND',
        children: [{ shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } } }],
      },
      { castShadow: true, receiveShadow: true },
    );
    compound.nativeMesh.traverse(obj => {
      expect(obj.castShadow).toBe(true);
      expect(obj.receiveShadow).toBe(true);
    });
  });

  it('creates a canvas texture with repeat and filter options', () => {
    const texture = factory.createTextureFromCanvas(document.createElement('canvas'), {
      repeat: { x: 5, y: 3 },
      filter: 'nearest',
    });
    expect(texture).toBeInstanceOf(CanvasTexture);
    expect(texture.wrapS).toBe(RepeatWrapping);
    expect(texture.wrapT).toBe(RepeatWrapping);
    expect(texture.repeat.x).toBe(5);
    expect(texture.repeat.y).toBe(3);
    expect(texture.magFilter).toBe(NearestFilter);
  });

  it('gives a MESH primitive unit normals, smoothed across shared vertices', () => {
    const mesh = factory.createPrimitive(
      {
        shape: 'MESH',
        vertices: [
          { x: 0, y: 0, z: 0 },
          { x: 1, y: 0, z: 0 },
          { x: 1, y: 1, z: 0 },
          { x: 0, y: 1, z: 0 },
        ],
        faces: [
          [0, 1, 2],
          [0, 2, 3],
        ],
      },
      { shading: 'standart' },
    ).nativeMesh as Mesh;
    const normals = normalsOf(mesh);
    expect(normals).toHaveLength(4);
    for (const n of normals) {
      expect(n.toArray()).toEqual([expect.closeTo(0), expect.closeTo(0), expect.closeTo(1)]);
    }
  });

  it('draws a MESH given as typed arrays from those arrays, with no copy', () => {
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const faces = new Uint32Array([0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3]);
    const mesh = factory.createPrimitive({ shape: 'MESH', vertices, faces }).nativeMesh as Mesh;
    expect(mesh.geometry.getAttribute('position').array).toBe(vertices);
    expect(mesh.geometry.getIndex()!.array).toBe(faces);
    expect(normalsOf(mesh)).toHaveLength(4);
  });

  it('builds a CONVEX_HULL primitive with flat outward normals', () => {
    const hull = factory.createPrimitive({ shape: 'CONVEX_HULL', vertices: tetrahedron }).nativeMesh as Mesh;
    const position = hull.geometry.getAttribute('position') as BufferAttribute;
    expect(position.count).toBe(12);
    const center = new Vector3(0.25, 0.25, 0.25);
    normalsOf(hull).forEach((n, i) => {
      expect(n.length()).toBeCloseTo(1);
      expect(new Vector3().fromBufferAttribute(position, i).sub(center).dot(n)).toBeGreaterThan(0);
    });
  });

  it.each([
    ['fewer than 4 vertices', tetrahedron.slice(0, 3)],
    ['vertices on one line', [0, 1, 2, 3].map(x => ({ x, y: 0, z: 0 }))],
  ])('builds an empty CONVEX_HULL for %s', (_, vertices) => {
    // the warning goes through warnOnce, so only the first case would see it
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const hull = factory.createPrimitive({ shape: 'CONVEX_HULL', vertices }).nativeMesh as Mesh;
      expect(hull.geometry.getAttribute('position').count).toBe(0);
    } finally {
      warn.mockRestore();
    }
  });
});
