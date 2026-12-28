import { Point3, Shape3DDescriptor } from '@gg-web-engine/core';
import { AmmoFactory, AmmoWorldComponent } from '../src';
import Ammo from '../src/ammo.js/ammo';
import { ownedShapeCount } from '../src/owned-shapes';

/** A bumpy grid of `n` × `n` cells, 1 m each, centred on the origin, sharing every inner vertex. */
const grid = (n: number): { vertices: Point3[]; faces: [number, number, number][] } => {
  const vertices: Point3[] = [];
  const faces: [number, number, number][] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      vertices.push({ x: i - n / 2, y: j - n / 2, z: 0.3 * Math.sin(i * 0.7) * Math.cos(j * 0.5) });
    }
  }
  const at = (i: number, j: number) => j * (n + 1) + i;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      faces.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)]);
      faces.push([at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
    }
  }
  return { vertices, faces };
};

const toTyped = (mesh: { vertices: Point3[]; faces: [number, number, number][] }) => ({
  vertices: new Float32Array(mesh.vertices.flatMap(v => [v.x, v.y, v.z])),
  faces: new Uint32Array(mesh.faces.flat()),
});

const newWorld = async () => {
  const world = new AmmoWorldComponent();
  await world.init();
  return world;
};

/**
 * Rays straight down over the grid, a few per cell, off the edges and vertices: a ray through an
 * edge may report either triangle's normal.
 */
const castGrid = (world: AmmoWorldComponent) => {
  const hits: { hasHit: boolean; point?: Point3; normal?: Point3 }[] = [];
  for (let y = -3.61; y < 4; y += 0.45) {
    for (let x = -3.77; x < 4; x += 0.45) {
      const result = world.raycast({ from: { x, y, z: 5 }, to: { x, y, z: -5 } });
      hits.push({ hasHit: result.hasHit, point: result.hitPoint, normal: result.hitNormal });
    }
  }
  return hits;
};

describe('Ammo MESH shape', () => {
  let worlds: AmmoWorldComponent[] = [];
  const world = async () => {
    const w = await newWorld();
    worlds.push(w);
    return w;
  };

  afterEach(() => {
    worlds.forEach(w => w.dispose());
    worlds = [];
    jest.restoreAllMocks();
  });

  it('gives the same raycast hits as the welded mesh it was built as before', async () => {
    const mesh = grid(8);
    const current = await world();
    current.factory
      .createRigidBody({ shape: { shape: 'MESH', ...mesh }, body: { bodyType: 'static' } })
      .addToWorld({ physicsWorld: current } as any);
    // the old construction: every triangle's corners added one by one, welded back together
    const welded = await world();
    const weldedMesh = new Ammo.btTriangleMesh(true, true);
    const corners = [new Ammo.btVector3(), new Ammo.btVector3(), new Ammo.btVector3()];
    for (const face of mesh.faces) {
      face.forEach((index, k) =>
        corners[k].setValue(mesh.vertices[index].x, mesh.vertices[index].y, mesh.vertices[index].z),
      );
      weldedMesh.addTriangle(corners[0], corners[1], corners[2], true);
    }
    const weldedShape = new Ammo.btBvhTriangleMeshShape(weldedMesh, false, true);
    welded.factory
      .createRigidBodyFromShape(weldedShape, { shape: 'MESH', ...mesh }, { bodyType: 'static' })
      .addToWorld({ physicsWorld: welded } as any);
    current.simulate(1);
    welded.simulate(1);
    const expected = castGrid(welded);
    const actual = castGrid(current);
    expect(expected.every(h => h.hasHit)).toBe(true);
    actual.forEach((hit, i) => {
      expect(hit.hasHit).toBe(expected[i].hasHit);
      expect(hit.point!.z).toBeCloseTo(expected[i].point!.z, 4);
      expect(hit.normal!.x).toBeCloseTo(expected[i].normal!.x, 4);
      expect(hit.normal!.y).toBeCloseTo(expected[i].normal!.y, 4);
      expect(hit.normal!.z).toBeCloseTo(expected[i].normal!.z, 4);
    });
  });

  it('takes typed arrays, giving the same hits', async () => {
    const mesh = grid(8);
    const plain = await world();
    plain.factory
      .createRigidBody({ shape: { shape: 'MESH', ...mesh }, body: { bodyType: 'static' } })
      .addToWorld({ physicsWorld: plain } as any);
    const typed = await world();
    typed.factory
      .createRigidBody({ shape: { shape: 'MESH', ...toTyped(mesh) }, body: { bodyType: 'static' } })
      .addToWorld({ physicsWorld: typed } as any);
    plain.simulate(1);
    typed.simulate(1);
    expect(castGrid(typed)).toEqual(castGrid(plain));
  });

  it('refuses a face index past the vertices instead of reading outside the mesh', async () => {
    const w = await world();
    expect(() =>
      w.factory.createRigidBody({
        shape: { shape: 'MESH', vertices: new Float32Array(9), faces: new Uint32Array([0, 1, 3]) },
        body: { bodyType: 'static' },
      }),
    ).toThrow('index 3');
  });

  it('adds each vertex once, unwelded, and each face by its indices', async () => {
    const w = await world();
    const mesh = grid(3);
    const proto = Ammo.btTriangleMesh.prototype as any;
    const findOrAdd = jest.spyOn(proto, 'findOrAddVertex');
    const byIndices = jest.spyOn(proto, 'addTriangleIndices');
    const addTriangle = jest.spyOn(proto, 'addTriangle');
    w.factory.createRigidBody({ shape: { shape: 'MESH', ...mesh }, body: { bodyType: 'static' } }).dispose();
    expect(findOrAdd).toHaveBeenCalledTimes(mesh.vertices.length);
    expect(findOrAdd.mock.calls.every(([, weld]) => weld === false)).toBe(true);
    expect(byIndices.mock.calls).toEqual(mesh.faces);
    expect(addTriangle).not.toHaveBeenCalled();
  });

  it('builds a mesh of 58k vertices in well under a few seconds', async () => {
    // linear: about 0.1 s; searching every earlier vertex for each one took 1.4 s for 15k vertices
    const w = await world();
    const mesh = toTyped(grid(240));
    const start = performance.now();
    w.factory.createRigidBody({ shape: { shape: 'MESH', ...mesh }, body: { bodyType: 'static' } }).dispose();
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it('compresses the BVH only below the 2^21 triangles a compressed node can index', async () => {
    const w = await world();
    const Original = (Ammo as any).btBvhTriangleMeshShape;
    const compressed: boolean[] = [];
    jest.spyOn(Ammo as any, 'btBvhTriangleMeshShape').mockImplementation(function (mesh: any, compress: any) {
      compressed.push(compress);
      // a stand-in for the 2-million-triangle BVH, which would take seconds and hundreds of MB
      return compressed.length === 1 ? new Original(mesh, compress, true) : new Ammo.btSphereShape(1);
    });
    const small = w.factory.createRigidBody({ shape: { shape: 'MESH', ...grid(4) }, body: { bodyType: 'static' } });
    // every face on the same three vertices
    const faces = new Uint32Array(AmmoFactory.MAX_QUANTIZED_BVH_TRIANGLES * 3).map((_, i) => i % 3);
    const big = w.factory.createRigidBody({
      shape: { shape: 'MESH', vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), faces },
      body: { bodyType: 'static' },
    });
    expect(compressed).toEqual([true, false]);
    expect(AmmoFactory.MAX_QUANTIZED_BVH_TRIANGLES).toBe(2 ** 21);
    small.dispose();
    big.dispose();
  });

  describe('memory', () => {
    /** Counts the native triangle meshes and BVH shapes built, and which of them get destroyed. */
    const watchMeshes = () => {
      const created: number[] = [];
      // by pointer, which the native heap reuses: a freed scratch vector's address can come back as
      // the next mesh's
      const alive = new Set<number>();
      for (const name of ['btTriangleMesh', 'btBvhTriangleMeshShape'] as const) {
        const Original = (Ammo as any)[name];
        jest.spyOn(Ammo as any, name).mockImplementation(function (...args: any[]) {
          const object = new Original(...args);
          created.push(Ammo.getPointer(object));
          alive.add(Ammo.getPointer(object));
          return object;
        });
      }
      const destroy = (Ammo as any).destroy;
      jest.spyOn(Ammo as any, 'destroy').mockImplementation((object: any) => {
        alive.delete(Ammo.getPointer(object));
        destroy(object);
      });
      return { created, alive: () => alive.size };
    };

    const meshShape: Shape3DDescriptor = { shape: 'MESH', ...grid(4) };

    it('frees the triangle mesh and its BVH with the body', async () => {
      const w = await world();
      const shapesBefore = ownedShapeCount();
      const meshes = watchMeshes();
      const body = w.factory.createRigidBody({ shape: meshShape, body: { bodyType: 'static' } });
      body.addToWorld({ physicsWorld: w } as any);
      w.simulate(16);
      expect(meshes.created).toHaveLength(2);
      expect(meshes.alive()).toBe(2);
      body.removeFromWorld({ physicsWorld: w } as any, true);
      expect(meshes.alive()).toBe(0);
      expect(ownedShapeCount()).toBe(shapesBefore);
    });

    it('frees a shape shared with clones only with the last body', async () => {
      const w = await world();
      const meshes = watchMeshes();
      const body = w.factory.createRigidBody({ shape: meshShape, body: { bodyType: 'static' } });
      const copy = body.clone();
      const trigger = w.factory.createTrigger(meshShape);
      const triggerCopy = trigger.clone();
      expect(meshes.alive()).toBe(4);
      body.dispose();
      trigger.dispose();
      expect(meshes.alive()).toBe(4);
      copy.addToWorld({ physicsWorld: w } as any);
      w.simulate(16);
      expect(w.raycast({ from: { x: 0.1, y: 0.1, z: 5 }, to: { x: 0.1, y: 0.1, z: -5 } }).hasHit).toBe(true);
      copy.dispose();
      triggerCopy.dispose();
      expect(meshes.alive()).toBe(0);
    });

    it('never frees a shape the app built and handed to createRigidBodyFromShape', async () => {
      const w = await world();
      const appMesh = new Ammo.btTriangleMesh(true, true);
      const v = [new Ammo.btVector3(0, 0, 0), new Ammo.btVector3(1, 0, 0), new Ammo.btVector3(0, 1, 0)];
      appMesh.addTriangle(v[0], v[1], v[2], false);
      const appShape = new Ammo.btBvhTriangleMeshShape(appMesh, true, true);
      const destroy = jest.spyOn(Ammo as any, 'destroy');
      const body = w.factory.createRigidBodyFromShape(appShape, { shape: 'MESH', vertices: [], faces: [] }, {});
      body.clone().dispose();
      body.dispose();
      const destroyed = destroy.mock.calls.map(([object]) => Ammo.getPointer(object));
      expect(destroyed).not.toContain(Ammo.getPointer(appShape));
      expect(destroyed).not.toContain(Ammo.getPointer(appMesh));
      // still usable by the app
      const another = w.factory.createRigidBodyFromShape(appShape, { shape: 'MESH', vertices: [], faces: [] }, {});
      another.dispose();
    });

    it('frees every kind of shape it built, and a compound with its children', async () => {
      const w = await world();
      const shapesBefore = ownedShapeCount();
      const meshes = watchMeshes();
      const shapes: Shape3DDescriptor[] = [
        { shape: 'PLANE' },
        { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } },
        { shape: 'SPHERE', radius: 1 },
        { shape: 'CONVEX_HULL', vertices: grid(2).vertices },
        {
          shape: 'COMPOUND',
          children: [
            { shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } } },
            { shape: meshShape, position: { x: 0, y: 0, z: -1 } },
          ],
        },
      ];
      const bodies = shapes.map(shape => w.factory.createRigidBody({ shape, body: { bodyType: 'static' } }));
      expect(ownedShapeCount()).toBe(shapesBefore + shapes.length);
      bodies.forEach(b => b.dispose());
      expect(ownedShapeCount()).toBe(shapesBefore);
      expect(meshes.alive()).toBe(0);
    });

    it('frees what a COMPOUND built before a child that fails, and the compound', async () => {
      const w = await world();
      const shapesBefore = ownedShapeCount();
      const meshes = watchMeshes();
      const built: number[] = [];
      const Compound = (Ammo as any).btCompoundShape;
      jest.spyOn(Ammo as any, 'btCompoundShape').mockImplementation(function () {
        const object = new Compound();
        built.push(Ammo.getPointer(object));
        return object;
      });
      const destroy = Ammo.destroy as unknown as jest.Mock;
      expect(() =>
        w.factory.createRigidBody({
          shape: {
            shape: 'COMPOUND',
            children: [
              { shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } } },
              { shape: meshShape },
              { shape: { shape: 'MESH', vertices: [{ x: 0, y: 0, z: 0 }], faces: [[0, 1, 2]] } },
            ],
          },
          body: { bodyType: 'static' },
        }),
      ).toThrow();
      expect(ownedShapeCount()).toBe(shapesBefore);
      expect(meshes.alive()).toBe(0);
      expect(destroy.mock.calls.map(([object]) => Ammo.getPointer(object))).toContain(built[0]);
    });

    it('keeps the shape of a raycast vehicle until the vehicle is disposed', async () => {
      const w = await world();
      const shapesBefore = ownedShapeCount();
      const chassis = w.factory.createRigidBody({
        shape: { shape: 'BOX', dimensions: { x: 1.8, y: 4, z: 0.6 } },
        body: { bodyType: 'dynamic', mass: 800 },
      });
      const vehicle = w.factory.createRaycastVehicle(chassis);
      expect(ownedShapeCount()).toBe(shapesBefore + 1);
      vehicle.dispose();
      expect(ownedShapeCount()).toBe(shapesBefore);
    });
  });
});
