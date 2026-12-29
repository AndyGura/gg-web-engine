import { GgGlobalClock } from '../../../src';

describe('GgGlobalClock', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2024/04/14 00:00:00.000Z') });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should emit the current time and the time since the previous frame on every frame', () => {
    // a fresh instance (the constructor is private): the singleton is shared with other specs
    const clock: GgGlobalClock = new (GgGlobalClock as any)();
    const ticks: [number, number][] = [];
    const nowAtTick: number[] = [];
    clock.tick$.subscribe(t => {
      ticks.push(t);
      nowAtTick.push(performance.now());
    });
    const start = performance.now();
    jest.advanceTimersByTime(16 * 3);
    expect(ticks).toHaveLength(3);
    ticks.forEach(([elapsed], i) => expect(elapsed).toBe(nowAtTick[i]));
    expect(ticks.map(([elapsed]) => elapsed - start)).toEqual([16, 32, 48]);
    expect(ticks.map(([, delta]) => delta)).toEqual([16, 16, 16]);
  });

  it('should report the time it emits as elapsedTime', () => {
    const clock: GgGlobalClock = new (GgGlobalClock as any)();
    const seen: [number, number][] = [];
    clock.tick$.subscribe(([elapsed]) => seen.push([elapsed, clock.elapsedTime]));
    jest.advanceTimersByTime(16 * 2);
    expect(seen).toHaveLength(2);
    seen.forEach(([emitted, read]) => expect(emitted).toBe(read));
  });

  it("should report the frame's time while its handlers run, however long they take, and live time between frames", () => {
    const clock: GgGlobalClock = new (GgGlobalClock as any)();
    const seen: [number, number][] = [];
    clock.tick$.subscribe(() => jest.advanceTimersByTime(5));
    clock.tick$.subscribe(([elapsed]) => seen.push([elapsed, clock.elapsedTime]));
    jest.advanceTimersByTime(16 * 2);
    expect(seen).toHaveLength(2);
    seen.forEach(([emitted, read]) => expect(read).toBe(emitted));
    const between = performance.now();
    expect(clock.elapsedTime).toBe(between);
    jest.advanceTimersByTime(4);
    expect(clock.elapsedTime).toBe(between + 4);
  });

  it('should count its ticks and record the latest before any subscriber runs', () => {
    const clock: GgGlobalClock = new (GgGlobalClock as any)();
    expect(clock.tickCount).toBe(0);
    expect(clock.lastTick).toEqual([0, 0]);
    const seen: [number, readonly [number, number], [number, number]][] = [];
    clock.tick$.subscribe(tick => seen.push([clock.tickCount, clock.lastTick, tick]));
    jest.advanceTimersByTime(16 * 2);
    expect(seen.map(([count]) => count)).toEqual([1, 2]);
    seen.forEach(([, lastTick, tick]) => expect(lastTick).toEqual(tick));
  });
});
