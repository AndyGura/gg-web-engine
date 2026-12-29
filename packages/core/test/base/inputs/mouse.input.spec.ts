import { MouseInput } from '../../../src';

describe('MouseInput.isTouchDevice', () => {
  const setNavigator = (userAgent: string, maxTouchPoints: number) => {
    Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: maxTouchPoints, configurable: true });
  };
  const originalUserAgent = navigator.userAgent;
  const originalMaxTouchPoints = navigator.maxTouchPoints;

  afterEach(() => {
    setNavigator(originalUserAgent, originalMaxTouchPoints);
    delete (window as any).matchMedia;
  });

  it('is false for a desktop with a mouse', () => {
    setNavigator('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 0);
    expect(MouseInput.isTouchDevice()).toBe(false);
  });

  it('is true for a phone', () => {
    setNavigator('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile', 5);
    expect(MouseInput.isTouchDevice()).toBe(true);
  });

  it('is true for an iPad introducing itself as a desktop Mac', () => {
    setNavigator('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 5);
    expect(MouseInput.isTouchDevice()).toBe(true);
  });

  it('is true wherever the primary pointer is coarse', () => {
    setNavigator('Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0', 0);
    (window as any).matchMedia = (query: string) => ({ matches: query === '(pointer: coarse)' });
    expect(MouseInput.isTouchDevice()).toBe(true);
  });
});

describe('MouseInput touch movement', () => {
  // jsdom has no PointerEvent; MouseInput tells pointer events apart from mouse events by `instanceof`
  const PointerEventPolyfill = class PointerEvent extends MouseEvent {};
  beforeAll(() => ((globalThis as any).PointerEvent = PointerEventPolyfill));
  afterAll(() => delete (globalThis as any).PointerEvent);

  const pointerEvent = (
    type: string,
    init: { x: number; y: number; pointerId?: number; pointerType?: string; isPrimary?: boolean; movementX?: number },
  ) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: init.x, clientY: init.y });
    Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
    Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'touch' });
    Object.defineProperty(event, 'isPrimary', { value: init.isPrimary ?? true });
    Object.defineProperty(event, 'movementX', { value: init.movementX ?? 0 });
    Object.defineProperty(event, 'movementY', { value: 0 });
    Object.setPrototypeOf(event, PointerEventPolyfill.prototype);
    return event;
  };

  let canvas: HTMLCanvasElement;
  let input: MouseInput;
  let deltas: { x: number; y: number }[];

  beforeEach(() => {
    canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    deltas = [];
  });

  afterEach(() => {
    input.stop(false); // jsdom has no document.exitPointerLock
    canvas.remove();
  });

  const start = (options: Partial<ConstructorParameters<typeof MouseInput>[0]> = {}) => {
    input = new MouseInput({ canvas, ...options });
    input.delta$.subscribe(d => deltas.push(d));
    input.start();
  };

  it('measures a finger from its own previous position, times touchSensitivity, not movementX', () => {
    start();
    canvas.dispatchEvent(pointerEvent('pointerdown', { x: 100, y: 100 }));
    canvas.dispatchEvent(pointerEvent('pointermove', { x: 110, y: 95, movementX: 1 }));
    canvas.dispatchEvent(pointerEvent('pointermove', { x: 130, y: 95, movementX: 1 }));
    expect(deltas).toEqual([
      { x: 30, y: -15 },
      { x: 60, y: 0 },
    ]);
  });

  it('applies the configured touchSensitivity', () => {
    start({ touchSensitivity: 1 });
    canvas.dispatchEvent(pointerEvent('pointerdown', { x: 0, y: 0 }));
    canvas.dispatchEvent(pointerEvent('pointermove', { x: 4, y: 2 }));
    expect(deltas).toEqual([{ x: 4, y: 2 }]);
  });

  it('reports no movement for a finger it has not seen before, and none for a second finger', () => {
    start({ touchSensitivity: 1 });
    canvas.dispatchEvent(pointerEvent('pointermove', { x: 50, y: 50 }));
    expect(deltas).toEqual([]);
    canvas.dispatchEvent(pointerEvent('pointermove', { x: 60, y: 50 }));
    expect(deltas).toEqual([{ x: 10, y: 0 }]);

    canvas.dispatchEvent(pointerEvent('pointerdown', { x: 200, y: 200, pointerId: 2, isPrimary: false }));
    canvas.dispatchEvent(pointerEvent('pointermove', { x: 230, y: 200, pointerId: 2, isPrimary: false }));
    expect(deltas).toEqual([{ x: 10, y: 0 }]);
  });

  it('keeps using movementX/movementY for a mouse pointer, once per movement', () => {
    start();
    canvas.dispatchEvent(pointerEvent('pointermove', { x: 10, y: 10, pointerType: 'mouse', movementX: 7 }));
    // the mousemove a browser fires for the same motion must not count again
    const mouseMove = new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 });
    Object.defineProperty(mouseMove, 'movementX', { value: 7 });
    Object.defineProperty(mouseMove, 'movementY', { value: 0 });
    canvas.dispatchEvent(mouseMove);
    expect(deltas).toEqual([{ x: 7, y: 0 }]);
  });

  describe('twoTouchGestureDelta$', () => {
    type Gesture = { centerPointDelta: { x: number; y: number }; angleDelta: number; distanceDelta: number };
    let gestures: Gesture[];

    const startGestures = () => {
      start();
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      gestures = [];
      input.twoTouchGestureDelta$.subscribe(g => gestures.push(g));
    };
    const down = (pointerId: number, x: number, y: number) =>
      canvas.dispatchEvent(pointerEvent('pointerdown', { x, y, pointerId, isPrimary: pointerId === 1 }));
    const move = (pointerId: number, x: number, y: number) =>
      canvas.dispatchEvent(pointerEvent('pointermove', { x, y, pointerId, isPrimary: pointerId === 1 }));
    const up = (pointerId: number, x: number, y: number) =>
      canvas.dispatchEvent(pointerEvent('pointerup', { x, y, pointerId }));
    const sum = (list: Gesture[]) =>
      list.reduce(
        (total, g) => ({
          x: total.x + g.centerPointDelta.x,
          y: total.y + g.centerPointDelta.y,
          angle: total.angle + g.angleDelta,
          distance: total.distance + g.distanceDelta,
        }),
        { x: 0, y: 0, angle: 0, distance: 0 },
      );

    it('reports a 90° turn about the midpoint as the turn of the line between the fingers', () => {
      startGestures();
      const fingers = (deg: number) => {
        const a = (deg * Math.PI) / 180;
        return [
          { x: 500 - 100 * Math.cos(a), y: 300 - 100 * Math.sin(a) },
          { x: 500 + 100 * Math.cos(a), y: 300 + 100 * Math.sin(a) },
        ];
      };
      down(1, 400, 300);
      down(2, 600, 300);
      move(1, 400, 300);
      for (let deg = 10; deg <= 90; deg += 10) {
        const [a, b] = fingers(deg);
        move(1, a.x, a.y);
        move(2, b.x, b.y);
      }
      const total = sum(gestures);
      // clockwise on screen, page y pointing down
      expect(total.angle).toBeCloseTo(Math.PI / 2, 9);
      expect(total.x).toBeCloseTo(0, 9);
      expect(total.y).toBeCloseTo(0, 9);
      expect(total.distance).toBeCloseTo(0, 9);
    });

    it('wraps angleDelta to (-π, π] when the line crosses the negative x axis', () => {
      startGestures();
      down(1, 600, 301);
      down(2, 400, 300);
      move(1, 600, 301);
      move(1, 600, 299);
      expect(gestures).toHaveLength(1);
      expect(gestures[0].angleDelta).toBeCloseTo(-0.01, 4);
    });

    it('reports no jump when a third finger lands, then moves its center by a third', () => {
      startGestures();
      down(1, 400, 300);
      down(2, 600, 300);
      move(1, 400, 300);
      move(1, 410, 300);
      expect(gestures.map(g => g.centerPointDelta)).toEqual([{ x: 5, y: 0 }]);
      down(3, 800, 300);
      move(3, 801, 300);
      expect(gestures).toHaveLength(1);
      move(3, 802, 300);
      expect(gestures).toHaveLength(2);
      expect(gestures[1].centerPointDelta.x).toBeCloseTo(1 / 3, 9);
      expect(gestures[1].centerPointDelta.y).toBeCloseTo(0, 9);
      expect(gestures[1].distanceDelta).toBe(0);
    });

    it('starts a second pinch from zero when its fingers land before either moves', () => {
      startGestures();
      down(1, 100, 100);
      down(2, 200, 100);
      move(1, 100, 100);
      move(1, 90, 100);
      up(1, 90, 100);
      up(2, 200, 100);
      gestures.length = 0;
      down(3, 800, 400);
      down(4, 900, 400);
      move(3, 799, 400);
      move(4, 901, 400);
      expect(gestures).toHaveLength(1);
      expect(gestures[0].centerPointDelta).toEqual({ x: 0.5, y: 0 });
      expect(gestures[0].distanceDelta).toBe(1);
    });

    it('reports no jump when a finger is lifted and put back without the other moving', () => {
      startGestures();
      down(1, 100, 100);
      down(2, 200, 100);
      move(1, 100, 100);
      move(2, 202, 100);
      expect(gestures).toHaveLength(1);
      up(2, 202, 100);
      down(5, 500, 500);
      move(1, 100, 100);
      expect(gestures).toHaveLength(1);
      move(5, 501, 500);
      expect(gestures).toHaveLength(2);
      expect(gestures[1].centerPointDelta).toEqual({ x: 0.5, y: 0 });
    });
  });
});
