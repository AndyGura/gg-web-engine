import { meshShapeArrays, meshShapePoints, shapeContains, shapeHasMesh, warnIfMeshTrigger } from '../../../src';

describe('trigger MESH shape check', () => {
  const mesh = { shape: 'MESH' as const, vertices: [], faces: [] };
  const box = { shape: 'BOX' as const, dimensions: { x: 1, y: 1, z: 1 } };

  it('finds a MESH at the top level or anywhere in a COMPOUND', () => {
    expect(shapeHasMesh(mesh)).toBe(true);
    expect(shapeHasMesh(box)).toBe(false);
    expect(shapeHasMesh({ shape: 'COMPOUND', children: [{ shape: box }] })).toBe(false);
    expect(
      shapeHasMesh({
        shape: 'COMPOUND',
        children: [{ shape: box }, { shape: { shape: 'COMPOUND', children: [{ shape: mesh }] } }],
      }),
    ).toBe(true);
  });

  it('finds any of several shape kinds, nested in COMPOUNDs too', () => {
    const plane = { shape: 'PLANE' as const };
    expect(shapeContains(plane, ['MESH', 'PLANE'])).toBe(true);
    expect(shapeContains(box, ['MESH', 'PLANE'])).toBe(false);
    expect(
      shapeContains({ shape: 'COMPOUND', children: [{ shape: { shape: 'COMPOUND', children: [{ shape: plane }] } }] }, [
        'MESH',
        'PLANE',
      ]),
    ).toBe(true);
  });

  it('warns once for a MESH trigger and never for a convex one', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    warnIfMeshTrigger(box);
    expect(warn).not.toHaveBeenCalled();
    warnIfMeshTrigger(mesh);
    warnIfMeshTrigger({ shape: 'COMPOUND', children: [{ shape: mesh }] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('CONVEX_HULL');
    warn.mockRestore();
  });
});

describe('MESH geometry forms', () => {
  const points = {
    vertices: [
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 1, y: 1, z: 0.5 },
    ],
    faces: [
      [0, 1, 2],
      [2, 1, 3],
    ] as [number, number, number][],
  };
  const typed = {
    vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0.5]),
    faces: new Uint32Array([0, 1, 2, 2, 1, 3]),
  };

  it('gives typed arrays as they are, without copying them', () => {
    const arrays = meshShapeArrays(typed);
    expect(arrays.positions).toBe(typed.vertices);
    expect(arrays.indices).toBe(typed.faces);
  });

  it('converts Point3s and index triples to typed arrays, and back', () => {
    const arrays = meshShapeArrays(points);
    expect(Array.from(arrays.positions)).toEqual(Array.from(typed.vertices));
    expect(Array.from(arrays.indices)).toEqual(Array.from(typed.faces));
    expect(meshShapePoints(typed)).toEqual(points);
    expect(meshShapePoints(points).vertices).toBe(points.vertices);
  });

  it('takes the two fields in different forms', () => {
    const arrays = meshShapeArrays({ vertices: points.vertices, faces: typed.faces });
    expect(Array.from(arrays.positions)).toEqual(Array.from(typed.vertices));
    expect(arrays.indices).toBe(typed.faces);
  });

  it('refuses an index past the vertices, and a malformed array', () => {
    expect(() => meshShapeArrays({ vertices: typed.vertices, faces: new Uint32Array([0, 1, 4]) })).toThrow(
      'index 4',
    );
    expect(() => meshShapeArrays({ vertices: points.vertices, faces: [[0, 1, -1]] })).toThrow('index -1');
    expect(() => meshShapeArrays({ vertices: points.vertices, faces: [[0, 1, 1.5]] })).toThrow('index 1.5');
    expect(() => meshShapeArrays({ vertices: points.vertices, faces: [[0, 1, NaN]] })).toThrow('index NaN');
    expect(() => meshShapeArrays({ vertices: new Float32Array(4), faces: [] })).toThrow('x, y, z');
    expect(() => meshShapeArrays({ vertices: typed.vertices, faces: new Uint32Array([0, 1]) })).toThrow(
      'three per triangle',
    );
  });
});
