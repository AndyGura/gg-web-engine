import {
  BoxGeometry,
  ClampToEdgeWrapping,
  CubeTexture,
  CubeTextureLoader,
  DoubleSide,
  FrontSide,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  NearestFilter,
  Object3D,
  Scene,
  SRGBColorSpace,
  Texture,
  TextureLoader,
} from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readFileSync } from 'fs';
import { join } from 'path';
import { lazyMeshoptDecoder, ThreeDisplayObjectComponent, ThreeLoader, ThreeSceneComponent } from '../src';

const texturedMesh = () => {
  const map = new Texture();
  const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map }));
  return { mesh, map, geometry: mesh.geometry, material: mesh.material as MeshStandardMaterial };
};

describe('ThreeDisplayObjectComponent resource ownership', () => {
  it('a clone shares geometry, materials and textures with its source and frees none of them', () => {
    const { mesh, geometry, material } = texturedMesh();
    const source = new ThreeDisplayObjectComponent(mesh);
    const copy = source.clone();
    expect((copy.nativeMesh as Mesh).geometry).toBe(geometry);
    expect(copy.nativeMesh).not.toBe(mesh);

    const disposeGeometry = jest.spyOn(geometry, 'dispose');
    const disposeMaterial = jest.spyOn(material, 'dispose');
    copy.dispose();
    expect(disposeGeometry).not.toHaveBeenCalled();
    expect(disposeMaterial).not.toHaveBeenCalled();

    source.dispose();
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
    expect(disposeMaterial).toHaveBeenCalledTimes(1);
  });

  it('frees a mesh once, whether it is the root or nested', () => {
    const root = texturedMesh();
    const child = texturedMesh();
    root.mesh.add(child.mesh);
    const rootDispose = jest.spyOn(root.geometry, 'dispose');
    const childDispose = jest.spyOn(child.geometry, 'dispose');
    new ThreeDisplayObjectComponent(root.mesh).dispose();
    expect(rootDispose).toHaveBeenCalledTimes(1);
    expect(childDispose).toHaveBeenCalledTimes(1);
  });

  it('leaves textures to whoever loaded them, except for a loaded model, which owns its own', () => {
    const primitive = texturedMesh();
    const primitiveTexture = jest.spyOn(primitive.map, 'dispose');
    new ThreeDisplayObjectComponent(primitive.mesh).dispose();
    expect(primitiveTexture).not.toHaveBeenCalled();

    const model = texturedMesh();
    const modelTexture = jest.spyOn(model.map, 'dispose');
    const component = new ThreeDisplayObjectComponent(new Object3D().add(model.mesh));
    component.resourceOwnership = 'all';
    // a part split off a model (one per rigid body) owns its share the same way
    model.mesh.name = 'part';
    const part = component.popChild('part')!;
    expect(part.resourceOwnership).toBe('all');
    part.dispose();
    expect(modelTexture).toHaveBeenCalledTimes(1);
  });
});

describe('ThreeLoader', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let created: string[];
  let revoked: string[];

  beforeEach(() => {
    created = [];
    revoked = [];
    URL.createObjectURL = jest.fn(() => {
      const url = `blob:mock/${created.length}`;
      created.push(url);
      return url;
    });
    URL.revokeObjectURL = jest.fn((url: string) => {
      revoked.push(url);
    });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    jest.restoreAllMocks();
  });

  it('textureFromData decodes the blob through an object url, applies options and revokes the url', async () => {
    const load = jest.spyOn(TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new Texture());
    const texture = await new ThreeLoader().textureFromData(new Blob(['x']), {
      url: 'wall.png',
      repeat: { x: 2, y: 3 },
    });
    expect(load).toHaveBeenCalledWith('blob:mock/0');
    expect(texture.repeat.x).toBe(2);
    expect(texture.colorSpace).toBe('srgb');
    expect(revoked).toEqual(['blob:mock/0']);
  });

  it('textureFromData picks the HDR decoder from the original url, which a blob url does not show', async () => {
    const hdr = jest.spyOn(HDRLoader.prototype, 'loadAsync').mockImplementation(async () => new Texture() as any);
    const plain = jest.spyOn(TextureLoader.prototype, 'loadAsync');
    await new ThreeLoader().textureFromData(new Blob(['x']), { url: 'sky.hdr?v=2', mapping: 'equirectangular' });
    expect(hdr).toHaveBeenCalledWith('blob:mock/0');
    expect(plain).not.toHaveBeenCalled();
  });

  it('revokes the object url when decoding fails', async () => {
    jest.spyOn(TextureLoader.prototype, 'loadAsync').mockRejectedValue(new Error('bad image'));
    await expect(new ThreeLoader().textureFromData(new Blob(['x']), { url: 'a.png' })).rejects.toThrow('bad image');
    expect(revoked).toEqual(['blob:mock/0']);
  });

  it('cubeTextureFromData maps the faces the way loadCubeTexture does', async () => {
    const loader = new ThreeLoader();
    const loadCube = jest.spyOn(loader, 'loadCubeTexture').mockResolvedValue('cube' as any);
    const blob = () => new Blob(['x']);
    await loader.cubeTextureFromData({ px: blob(), nx: blob(), py: blob(), ny: blob(), pz: blob(), nz: blob() });
    expect(loadCube).toHaveBeenCalledWith(
      {
        px: 'blob:mock/0',
        nx: 'blob:mock/1',
        py: 'blob:mock/2',
        ny: 'blob:mock/3',
        pz: 'blob:mock/4',
        nz: 'blob:mock/5',
      },
      {},
    );
    expect(revoked).toHaveLength(6);
  });

  it('loadCubeTexture applies the filter the way loadTexture does, through the data path too', async () => {
    jest.spyOn(CubeTextureLoader.prototype, 'loadAsync').mockImplementation(async () => new CubeTexture());
    const loader = new ThreeLoader();
    const faces = { px: 'px', nx: 'nx', py: 'py', ny: 'ny', pz: 'pz', nz: 'nz' };
    const nearest = await loader.loadCubeTexture(faces, { filter: 'nearest' });
    expect(nearest.magFilter).toBe(NearestFilter);
    expect(nearest.minFilter).toBe(NearestFilter);
    expect(nearest.colorSpace).toBe('srgb');
    const linear = await loader.loadCubeTexture(faces, { filter: 'linear' });
    expect(linear.magFilter).toBe(LinearFilter);
    const blob = () => new Blob(['x']);
    const fromData = await loader.cubeTextureFromData(
      { px: blob(), nx: blob(), py: blob(), ny: blob(), pz: blob(), nz: blob() },
      { filter: 'nearest' },
    );
    expect(fromData.magFilter).toBe(NearestFilter);
    expect(fromData.minFilter).toBe(NearestFilter);
  });

  describe('meshopt-compressed GLB', () => {
    // fixtures/meshopt-quad.glb, written by fixtures/meshopt-quad.mjs: a quad of 16-bit integer
    // positions (KHR_mesh_quantization) whose buffers are EXT_meshopt_compression streams, both required
    const positions = [
      [-100, -50, 0],
      [100, -50, 0],
      [100, 50, 25],
      [-100, 50, 25],
    ];
    // copied into an ArrayBuffer of the test's own realm: GLTFLoader tells a .glb by `instanceof
    // ArrayBuffer`, which a Node Buffer's backing store (another realm under jsdom) fails
    const glb = (): ArrayBuffer => {
      const file = readFileSync(join(__dirname, 'fixtures', 'meshopt-quad.glb'));
      const data = new ArrayBuffer(file.byteLength);
      new Uint8Array(data).set(file);
      return data;
    };
    // `isMesh`, not `instanceof`: the isolated copies below load a three.js of their own
    const quadOf = (component: { nativeMesh: Object3D } | null): Mesh => {
      const quad = component!.nativeMesh.getObjectByName('quad') as Mesh;
      expect(quad?.isMesh).toBe(true);
      return quad;
    };
    const expectDecoded = (quad: Mesh) => {
      const position = quad.geometry.getAttribute('position');
      expect(position.count).toBe(positions.length);
      positions.forEach(([x, y, z], i) => {
        expect([position.getX(i), position.getY(i), position.getZ(i)]).toEqual([x, y, z]);
      });
      expect(Array.from(quad.geometry.index!.array)).toEqual([0, 1, 2, 0, 2, 3]);
      expect(quad.scale.x).toBeCloseTo(0.01);
    };

    it('the fixture needs a meshopt decoder: three.js refuses it without one', async () => {
      await expect(new GLTFLoader().parseAsync(glb(), '')).rejects.toThrow('setMeshoptDecoder');
    });

    it('loadFromGlb decodes it', async () => {
      expectDecoded(quadOf(await new ThreeLoader().loadFromGlb(glb())));
    });

    it('loadFromGgGlb decodes it', async () => {
      expectDecoded(quadOf(await new ThreeLoader().loadFromGgGlb(glb(), { entities: [] } as any)));
    });

    it("a GLTFLoader of the app's own decodes it with lazyMeshoptDecoder", async () => {
      const gltf = await new GLTFLoader().setMeshoptDecoder(lazyMeshoptDecoder).parseAsync(glb(), '');
      expectDecoded(quadOf({ nativeMesh: gltf.scene }));
    });

    describe('lazyMeshoptDecoder', () => {
      const MESHOPT_MODULE = 'three/examples/jsm/libs/meshopt_decoder.module.js';

      afterEach(() => {
        jest.dontMock(MESHOPT_MODULE);
        jest.useRealTimers();
      });

      /**
       * A fresh copy of the package (the decoder is module state) whose meshopt module is a
       * stand-in: three's real decoder on the main thread, with `useWorkers` recorded and workers
       * that answer, or never do. `resetModules`, not `isolateModulesAsync`: the decoder's
       * `import()` runs at the first decode, after an isolation callback would have returned, so it
       * resolves through the shared registry, whose cached stand-in has to be a fresh one.
       */
      const isolated = async (workersAnswer = true) => {
        const real = jest.requireActual(MESHOPT_MODULE).MeshoptDecoder;
        let workers = 0;
        const fake = {
          supported: true,
          ready: real.ready,
          useWorkers: jest.fn((count: number) => {
            workers = count;
          }),
          decodeGltfBuffer: jest.fn(),
          decodeGltfBufferAsync: jest.fn((...args: any[]) =>
            workers > 0 && !workersAnswer ? new Promise(() => {}) : real.decodeGltfBufferAsync(...args),
          ),
        };
        const evaluated = jest.fn(() => ({ MeshoptDecoder: fake }));
        jest.resetModules();
        jest.doMock(MESHOPT_MODULE, evaluated);
        const src: typeof import('../src') = await import('../src');
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        return { src, fake, evaluated, warn };
      };
      const probe = [0, 4, new Uint8Array(0), 'ATTRIBUTES'];

      it('is not imported, nor its WebAssembly compiled, until a compressed buffer is decoded', async () => {
        const { src, evaluated } = await isolated();
        const loader = new src.ThreeLoader();
        new src.ThreeSceneComponent();
        expect(evaluated).not.toHaveBeenCalled();
        expectDecoded(quadOf(await loader.loadFromGlb(glb())));
        expectDecoded(quadOf(await loader.loadFromGlb(glb())));
        expect(evaluated).toHaveBeenCalledTimes(1);
      });

      it('decodes on the main thread where there are no web workers, by default', async () => {
        const { src, fake } = await isolated();
        expectDecoded(quadOf(await new src.ThreeLoader().loadFromGlb(glb())));
        expect(fake.useWorkers).not.toHaveBeenCalled();
        expect(fake.decodeGltfBufferAsync).not.toHaveBeenCalledWith(...probe);
      });

      it('starts the workers useWorkers asks for, once one answers', async () => {
        const { src, fake, warn } = await isolated();
        src.lazyMeshoptDecoder.useWorkers(2);
        expectDecoded(quadOf(await new src.ThreeLoader().loadFromGlb(glb())));
        expect(fake.useWorkers.mock.calls).toEqual([[2]]);
        expect(fake.decodeGltfBufferAsync.mock.calls[0]).toEqual(probe);
        expect(fake.decodeGltfBufferAsync).toHaveBeenCalledTimes(3);
        expect(warn).not.toHaveBeenCalled();

        // resized later, before the next file
        src.lazyMeshoptDecoder.useWorkers(0);
        expectDecoded(quadOf(await new src.ThreeLoader().loadFromGlb(glb())));
        expect(fake.useWorkers.mock.calls).toEqual([[2], [0]]);
      });

      it('decodes on the main thread when the workers can not start', async () => {
        const { src, fake, warn } = await isolated();
        fake.useWorkers.mockImplementationOnce(() => {
          throw new Error('refused by the Content Security Policy');
        });
        src.lazyMeshoptDecoder.useWorkers(2);
        expectDecoded(quadOf(await new src.ThreeLoader().loadFromGlb(glb())));
        expect(fake.useWorkers.mock.calls).toEqual([[2], [0]]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not start'), expect.any(Error));
      });

      it('decodes on the main thread when the workers never answer', async () => {
        const { src, fake, warn } = await isolated(false);
        const realSetTimeout = setTimeout;
        jest.useFakeTimers();
        src.lazyMeshoptDecoder.useWorkers(2);
        const loading = new src.ThreeLoader().loadFromGlb(glb());
        // the wait starts once the decoder's WebAssembly compiled, on no timer of its own
        while (!fake.decodeGltfBufferAsync.mock.calls.length) {
          await new Promise(resolve => realSetTimeout(resolve, 0));
        }
        await jest.advanceTimersByTimeAsync(5000);
        expectDecoded(quadOf(await loading));
        expect(fake.useWorkers.mock.calls).toEqual([[2], [0]]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not answer'));
      });

      it('stops waiting for the workers once the Content Security Policy refuses them', async () => {
        const { src, fake, warn } = await isolated(false);
        src.lazyMeshoptDecoder.useWorkers(2);
        const loading = new src.ThreeLoader().loadFromGlb(glb());
        while (!fake.useWorkers.mock.calls.length) {
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        // how Chrome reports a refused blob: worker - it doesn't throw, the worker just never runs
        document.dispatchEvent(
          Object.assign(new Event('securitypolicyviolation'), { effectiveDirective: 'worker-src', blockedURI: 'blob' }),
        );
        expectDecoded(quadOf(await loading));
        expect(fake.useWorkers.mock.calls).toEqual([[2], [0]]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not answer'));
      });

      it('runs the synchronous decode functions once ready, like three.js', async () => {
        const { src, fake } = await isolated();
        const args = [new Uint8Array(4), 1, 4, new Uint8Array(1), 'ATTRIBUTES'] as const;
        expect(() => src.lazyMeshoptDecoder.decodeGltfBuffer(...args)).toThrow('ready');
        await src.lazyMeshoptDecoder.ready;
        src.lazyMeshoptDecoder.decodeGltfBuffer(...args);
        expect(fake.decodeGltfBuffer).toHaveBeenCalledWith(...args, undefined);
      });
    });
  });

  describe('prepare', () => {
    const fakeRenderer = () => ({
      nativeRenderer: { initTexture: jest.fn(), compileAsync: jest.fn(async () => {}) },
      camera: { nativeCamera: 'camera' },
    });

    it('does nothing while no renderer draws the scene', async () => {
      const scene = new ThreeSceneComponent();
      await scene.init();
      await expect(scene.loader.prepare(new Texture())).resolves.toBeUndefined();
    });

    it('uploads a texture on every renderer of the scene', async () => {
      const scene = new ThreeSceneComponent();
      await scene.init();
      const a = fakeRenderer();
      const b = fakeRenderer();
      scene.renderers.add(a as any).add(b as any);
      const texture = new Texture();
      await scene.loader.prepare(texture);
      expect(a.nativeRenderer.initTexture).toHaveBeenCalledWith(texture);
      expect(b.nativeRenderer.initTexture).toHaveBeenCalledWith(texture);
    });

    it("compiles a model against the scene and uploads its materials' textures", async () => {
      const scene = new ThreeSceneComponent();
      await scene.init();
      const renderer = fakeRenderer();
      scene.renderers.add(renderer as any);
      const { mesh, map } = texturedMesh();
      const root = new Object3D().add(mesh);
      await scene.loader.prepare(new ThreeDisplayObjectComponent(root));
      expect(renderer.nativeRenderer.initTexture).toHaveBeenCalledWith(map);
      expect(renderer.nativeRenderer.compileAsync).toHaveBeenCalledWith(root, 'camera', expect.any(Scene));
    });
  });
});

describe('a GLB with unlit materials', () => {
  // two quads: "cut" (unlit, textured, MASK at 0.5, double-sided, nearest/clamp/mirror sampler) and
  // "glass" (unlit, flat linear color with alpha 0.5, BLEND) - what the Blender exporter writes with
  // its material settings
  const buildGlb = (): ArrayBuffer => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    const uvs = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const parts = [positions, uvs, indices, png].map(a => new Uint8Array(a.buffer));
    const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
    let length = 0;
    for (const part of parts) {
      views.push({ buffer: 0, byteOffset: length, byteLength: part.byteLength });
      length += Math.ceil(part.byteLength / 4) * 4;
    }
    const bin = new Uint8Array(length);
    parts.forEach((part, i) => bin.set(part, views[i].byteOffset));
    const primitive = (material: number) => ({ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material });
    const json = {
      asset: { version: '2.0' },
      extensionsUsed: ['KHR_materials_unlit'],
      scene: 0,
      scenes: [{ nodes: [0, 1] }],
      nodes: [
        { name: 'cut', mesh: 0 },
        { name: 'glass', mesh: 1 },
      ],
      materials: [
        {
          name: 'cut',
          doubleSided: true,
          alphaMode: 'MASK',
          alphaCutoff: 0.5,
          extensions: { KHR_materials_unlit: {} },
          pbrMetallicRoughness: {
            baseColorTexture: { index: 0 },
            baseColorFactor: [1, 1, 1, 1],
            metallicFactor: 0,
            roughnessFactor: 0.9,
          },
        },
        {
          name: 'glass',
          alphaMode: 'BLEND',
          extensions: { KHR_materials_unlit: {} },
          pbrMetallicRoughness: { baseColorFactor: [0.5776, 0.25, 0, 0.5], metallicFactor: 0, roughnessFactor: 0.9 },
        },
      ],
      meshes: [{ primitives: [primitive(0)] }, { primitives: [primitive(1)] }],
      textures: [{ source: 0, sampler: 0 }],
      images: [{ bufferView: 3, mimeType: 'image/png' }],
      samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33648 }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
        { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
        { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
      ],
      bufferViews: views,
      buffers: [{ byteLength: length }],
    };
    // a copy in this realm: jsdom has no TextEncoder, and a Node Buffer is of another realm
    let jsonBytes = new Uint8Array(Buffer.from(JSON.stringify(json)));
    const padded = new Uint8Array(Math.ceil(jsonBytes.byteLength / 4) * 4).fill(0x20);
    padded.set(jsonBytes);
    jsonBytes = padded;
    const glb = new ArrayBuffer(12 + 8 + jsonBytes.byteLength + 8 + bin.byteLength);
    const view = new DataView(glb);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, glb.byteLength, true);
    view.setUint32(12, jsonBytes.byteLength, true);
    view.setUint32(16, 0x4e4f534a, true);
    new Uint8Array(glb, 20).set(jsonBytes);
    view.setUint32(20 + jsonBytes.byteLength, bin.byteLength, true);
    view.setUint32(24 + jsonBytes.byteLength, 0x004e4942, true);
    new Uint8Array(glb, 28 + jsonBytes.byteLength).set(bin);
    return glb;
  };

  beforeEach(() => {
    // jsdom decodes no image: GLTFLoader's texture loader hands back an empty one, as a browser would a 1x1 image
    URL.createObjectURL = jest.fn(() => 'blob:mock/glb-image');
    URL.revokeObjectURL = jest.fn();
    jest.spyOn(TextureLoader.prototype, 'load').mockImplementation((_url, onLoad) => {
      const texture = new Texture({ width: 1, height: 1 } as any);
      onLoad?.(texture);
      return texture;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('loads through loadFromGgGlb as MeshBasicMaterials with the file’s map, color, alpha, side and filters', async () => {
    const model = await new ThreeLoader().loadFromGgGlb(buildGlb(), { entities: [] } as any);
    const cut = model!.nativeMesh.getObjectByName('cut') as Mesh;
    const glass = model!.nativeMesh.getObjectByName('glass') as Mesh;

    const cutMaterial = cut.material as MeshBasicMaterial;
    expect(cutMaterial).toBeInstanceOf(MeshBasicMaterial);
    expect(cutMaterial.color.toArray()).toEqual([1, 1, 1]);
    expect(cutMaterial.alphaTest).toBe(0.5);
    expect(cutMaterial.transparent).toBe(false);
    expect(cutMaterial.side).toBe(DoubleSide);
    const map = cutMaterial.map!;
    expect(map).toBeTruthy();
    expect(map.colorSpace).toBe(SRGBColorSpace);
    expect([map.magFilter, map.minFilter]).toEqual([NearestFilter, NearestFilter]);
    expect(map.generateMipmaps).toBe(false);
    expect([map.wrapS, map.wrapT]).toEqual([ClampToEdgeWrapping, MirroredRepeatWrapping]);

    const glassMaterial = glass.material as MeshBasicMaterial;
    expect(glassMaterial).toBeInstanceOf(MeshBasicMaterial);
    expect(glassMaterial.map).toBeNull();
    // baseColorFactor is linear, as three.js stores colors
    expect(glassMaterial.color.r).toBeCloseTo(0.5776);
    expect(glassMaterial.color.g).toBeCloseTo(0.25);
    expect(glassMaterial.opacity).toBeCloseTo(0.5);
    expect(glassMaterial.transparent).toBe(true);
    expect(glassMaterial.depthWrite).toBe(false);
    expect(glassMaterial.side).toBe(FrontSide);
  });
});
