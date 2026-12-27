// Two renderers drawing one 2D world (a split screen): each puts the scene's one world container on
// its own stage right before drawing. Only pixi's Application is replaced (jsdom has no WebGL); the
// containers and the world are the real ones, and each fake `render()` records what its stage holds
// at that moment. That pixi then draws the world into both canvases was checked in headless Chromium.
const apps: any[] = [];
/** Called by every fake `render()` before it records, with the application drawing. */
let beforeDraw: ((app: any) => void) | null = null;

jest.mock('pixi.js', () => {
  const actual = jest.requireActual('pixi.js');
  class Application {
    stage = new actual.Container();
    ticker = { stop: jest.fn(), destroy: jest.fn() };
    renderer = {
      width: 0,
      height: 0,
      resize: jest.fn((width: number, height: number) => {
        this.renderer.width = width;
        this.renderer.height = height;
      }),
      background: { color: { toNumber: () => 0 }, alpha: 1 },
    };
    /** What each `render()` drew: the stage's children, with their transforms at that moment. */
    draws: { child: any; pivot: any; scale: number; position: any }[][] = [];
    render = jest.fn(() => {
      beforeDraw?.(this);
      this.draws.push(
        this.stage.children.map((child: any) => ({
          child,
          pivot: { x: child.pivot.x, y: child.pivot.y },
          scale: child.scale.x,
          position: { x: child.position.x, y: child.position.y },
        })),
      );
    });
    destroy = jest.fn();
    constructor() {
      apps.push(this);
    }
    async init() {}
  }
  return { ...actual, Application };
});

import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { firstValueFrom, Subject } from 'rxjs';
import { Gg2dWorld } from '@gg-web-engine/core';
import { PixiGgWorld, PixiSceneComponent } from '../src';

describe('two renderers on one 2D world', () => {
  let world: PixiGgWorld;
  let worldContainer: Container;

  const frame = () => world.worldClock.step(16);
  const lastDraw = (app: any) => app.draws[app.draws.length - 1];
  const drawnWorld = (app: any) => lastDraw(app).find((d: any) => d.child === worldContainer);

  const addRenderer = async (position: { x: number; y: number }, zoom: number) => {
    const camera = world.visualScene.factory.createCamera();
    camera.position = position;
    camera.zoom = zoom;
    const canvas = document.body.appendChild(document.createElement('canvas'));
    const renderer = world.addRenderer(camera, canvas, { size: { x: 800, y: 600 } });
    await firstValueFrom(renderer.renderer.initialized$);
    return renderer;
  };

  beforeEach(async () => {
    apps.length = 0;
    beforeDraw = null;
    world = new Gg2dWorld({ visualScene: new PixiSceneComponent({ pixelsPerMeter: 1 }) });
    await world.init();
    world.start();
    world.pauseWorld(); // driven frame by frame below
    worldContainer = world.visualScene.nativeContainer!;
  });

  afterEach(() => {
    world.dispose();
    document.body.innerHTML = '';
  });

  it('draws the world in each, through its own camera', async () => {
    await addRenderer({ x: 0, y: 0 }, 1);
    await addRenderer({ x: 100, y: 50 }, 2);
    frame();
    frame();
    const [left, right] = apps;
    // each also drew once when added, the world being paused
    expect(left.draws.length).toBe(3);
    expect(right.draws.length).toBe(3);
    for (const draws of [left.draws, right.draws]) {
      for (const draw of draws) {
        expect(draw.some((d: any) => d.child === worldContainer)).toBe(true);
      }
    }
    expect(drawnWorld(left)).toMatchObject({ pivot: { x: 0, y: 0 }, scale: 1, position: { x: 400, y: 300 } });
    expect(drawnWorld(right)).toMatchObject({ pivot: { x: 100, y: 50 }, scale: 2, position: { x: 400, y: 300 } });
  });

  it('keeps drawing the world in the one left after the other is removed', async () => {
    const left = await addRenderer({ x: 0, y: 0 }, 1);
    const right = await addRenderer({ x: 0, y: 0 }, 1);
    frame();
    // the right renderer drew last and holds the world container
    world.removeEntity(right, true);
    frame();
    expect(drawnWorld(apps[0])).toBeDefined();
    expect(worldContainer.destroyed).toBe(false);

    const third = await addRenderer({ x: 0, y: 0 }, 1);
    frame();
    // the third one holds it now; removing the first leaves it there
    world.removeEntity(left, true);
    frame();
    expect(drawnWorld(apps[2])).toBeDefined();
    expect(third.renderer.application.stage.children).toContain(worldContainer);
  });

  it("raises pixi's change flags again on what changed since a renderer last drew it", async () => {
    const sprite = worldContainer.addChild(new Sprite(Texture.WHITE));
    const graphics = worldContainer.addChild(new Graphics().rect(0, 0, 1, 1).fill(0xffffff));
    // the first renderer's draw clears the shared flags, as pixi's does
    const seenBySecond: { sprite: boolean; graphics: boolean }[] = [];
    beforeDraw = app => {
      if (app === apps[0]) {
        sprite.didViewUpdate = false;
        graphics.didViewUpdate = false;
        graphics.context.dirty = false;
      } else {
        seenBySecond.push({ sprite: sprite.didViewUpdate, graphics: graphics.context.dirty });
      }
    };
    await addRenderer({ x: 0, y: 0 }, 1);
    await addRenderer({ x: 0, y: 0 }, 1);
    // the second renderer's first draw (once added, the world being paused) has everything raised
    expect(seenBySecond).toEqual([{ sprite: true, graphics: true }]);
    frame();
    frame();
    // nothing changed since
    expect(seenBySecond.slice(1)).toEqual([
      { sprite: false, graphics: false },
      { sprite: false, graphics: false },
    ]);

    sprite.texture = new Texture({ source: Texture.WHITE.source });
    graphics.clear().rect(0, 0, 2, 2).fill(0xff0000);
    frame();
    expect(seenBySecond[3]).toEqual({ sprite: true, graphics: true });
    frame();
    expect(seenBySecond[4]).toEqual({ sprite: false, graphics: false });
  });

  it('puts the physics debug view over the world when the other renderer drew last', async () => {
    const left = await addRenderer({ x: 0, y: 0 }, 1);
    await addRenderer({ x: 0, y: 0 }, 1);
    frame();
    // the debug view only needs a physics world to list bodies from
    const physicsWorld = { children: [], added$: new Subject(), removed$: new Subject() };
    Object.defineProperty(world, 'physicsWorld', { value: physicsWorld, configurable: true });
    left.renderer.physicsDebugViewActive = true;
    left.renderer.render();
    const stage = left.renderer.application.stage;
    expect(stage.children.length).toBe(2);
    expect(stage.getChildIndex(worldContainer)).toBe(0);
    left.renderer.physicsDebugViewActive = false;
    Object.defineProperty(world, 'physicsWorld', { value: null, configurable: true });
  });
});
