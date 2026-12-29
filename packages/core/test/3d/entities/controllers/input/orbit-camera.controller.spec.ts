import { IEntity, OrbitCameraController, Pnt3, Qtrn, Renderer3dEntity } from '../../../../../src';
import { mock3DObject } from '../../../../mocks/object.mock';
import { MockWorld } from '../../../../mocks/world.mock';

const mockRenderer = () => {
  const camera = {
    ...mock3DObject(),
    fov: 60,
    supportsFov: true,
    enableRenderLayer() {},
    disableRenderLayer() {},
    isRenderLayerEnabled: () => true,
  };
  camera.position = { x: 10, y: 0, z: 0 };
  return new Renderer3dEntity({
    camera,
    rendererOptions: { size: { x: 100, y: 100 } },
    canvas: null,
    physicsDebugViewActive: false,
    render() {},
    resizeRenderer() {},
    addToWorld() {},
    removeFromWorld() {},
    dispose() {},
  } as any);
};

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

/** A mouse drag with `button` on the window, `movementX`/`movementY` pixels in one move. */
const drag = (button: number, movementX: number, movementY: number) => {
  window.dispatchEvent(new MouseEvent('pointerdown', { button, bubbles: true }));
  const move = new MouseEvent('pointermove', { bubbles: true });
  Object.defineProperty(move, 'movementX', { value: movementX });
  Object.defineProperty(move, 'movementY', { value: movementY });
  window.dispatchEvent(move);
  window.dispatchEvent(new MouseEvent('pointerup', { button, bubbles: true }));
};

const wheel = (deltaY: number) => window.dispatchEvent(new WheelEvent('wheel', { deltaY }));

describe('OrbitCameraController', () => {
  let world: MockWorld;
  let controller: OrbitCameraController;

  beforeEach(async () => {
    world = new MockWorld();
    controller = new OrbitCameraController(mockRenderer());
  });

  afterEach(() => world.dispose());

  /** Zooms, pans and dollies once each. */
  const allButOrbiting = () => {
    wheel(100);
    drag(2, 30, 20);
    drag(1, 0, 25);
  };

  const state = () => ({ spherical: { ...controller.spherical }, target: { ...controller.target } });

  it('zooms, pans and dollies while active', async () => {
    world.addEntity(controller);
    await flush();
    const before = state();
    wheel(100);
    expect(controller.spherical.radius).not.toBeCloseTo(before.spherical.radius, 6);
    drag(2, 30, 20);
    expect(controller.target).not.toEqual(before.target);
    const radius = controller.spherical.radius;
    drag(1, 0, 25);
    expect(controller.spherical.radius).not.toBeCloseTo(radius, 6);
  });

  it('ignores the wheel, right-drag and middle-drag while inactive', async () => {
    world.addEntity(controller);
    await flush();
    controller.active = false;
    const before = state();
    allButOrbiting();
    expect(state()).toEqual(before);
  });

  it('ignores them while its parent is inactive', async () => {
    const parent = new (class extends IEntity {
      static readonly entityTypeName: string = 'Parent';
      readonly tickOrder = 0;
    })();
    parent.addChildren(controller);
    world.addEntity(parent);
    await flush();
    parent.active = false;
    const before = state();
    allButOrbiting();
    expect(state()).toEqual(before);
  });

  for (const through of ['itself', 'its parent'] as const) {
    it(`keeps the camera where something else moved it, when made active again through ${through}`, async () => {
      const camera = mockRenderer();
      controller = new OrbitCameraController(camera);
      const parent = new (class extends IEntity {
        static readonly entityTypeName: string = 'Parent';
        readonly tickOrder = 0;
      })();
      parent.addChildren(controller);
      world.addEntity(parent);
      await flush();
      const toggled = through === 'itself' ? controller : parent;
      toggled.active = false;
      camera.position = { x: 0, y: 20, z: 5 };
      camera.rotation = Qtrn.lookAt(camera.position, Pnt3.O);
      camera.tick$.next([16, 16]);
      toggled.active = true;
      camera.tick$.next([32, 16]);
      expect(camera.position.x).toBeCloseTo(0, 6);
      expect(camera.position.y).toBeCloseTo(20, 6);
      expect(camera.position.z).toBeCloseTo(5, 6);
    });
  }
});
