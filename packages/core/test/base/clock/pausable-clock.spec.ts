import { GgGlobalClock, IClock, IEntity, PausableClock, TickOrder } from '../../../src';
import { MockWorld } from '../../mocks/world.mock';

describe('PausableClock', () => {
  /**
   * A parent clock whose time moves only when a test says so. Frames come at fixed times, like
   * `requestAnimationFrame`'s: `tick(ms)` is a frame `ms` after the previous one, whatever time
   * `advance` (work done inside a frame, a stall) moved through in between.
   */
  class ParentClockMock extends IClock {
    public now = 1000;
    private lastFrame = 1000;

    public get elapsedTime(): number {
      return this.now;
    }

    constructor() {
      super(null);
    }

    public advance(ms: number) {
      this.now += ms;
    }

    public tick(ms: number) {
      if (this.lastFrame + ms < this.now) {
        throw new Error('a frame before the current time');
      }
      this.now = this.lastFrame = this.lastFrame + ms;
      this._tick$.next([this.now, ms]);
    }
  }

  /**
   * Records the clock's ticks, and checks inside every tick handler that the emitted elapsed time
   * equals `elapsedTime` and the sum of the deltas emitted since the last `start()`.
   */
  function watch(c: PausableClock) {
    const ticks: [number, number][] = [];
    const parentTimes: number[] = [];
    const mismatches: string[] = [];
    let sum = 0;
    c.tick$.subscribe(([elapsed, delta]) => {
      sum += delta;
      ticks.push([elapsed, delta]);
      parentTimes.push(parent.now);
      if (c.elapsedTime !== elapsed) {
        mismatches.push(`elapsedTime ${c.elapsedTime} read in the tick of ${elapsed}`);
      }
      if (Math.abs(sum - elapsed) > 1e-9) {
        mismatches.push(`deltas summing to ${sum} in the tick of ${elapsed}`);
      }
    });
    return {
      ticks,
      /** The parent's time at each tick. */
      parentTimes,
      mismatches,
      /** Call right after `start()`: the sum of deltas counts from there. */
      restart: () => {
        sum = 0;
        ticks.length = 0;
        parentTimes.length = 0;
      },
      last: () => ticks[ticks.length - 1],
    };
  }

  let parent: ParentClockMock;

  beforeEach(() => {
    parent = new ParentClockMock();
  });

  describe('ticks', () => {
    it('should propagate ticks from parent clock', () => {
      const c = new PausableClock(true, parent);
      const w = watch(c);
      parent.tick(16);
      expect(w.ticks).toEqual([[16, 16]]);
    });

    it('should not propagate ticks if not started', () => {
      const c = new PausableClock(false, parent);
      const w = watch(c);
      parent.tick(16);
      expect(w.ticks).toEqual([]);
    });

    it('should not propagate ticks if paused', () => {
      const c = new PausableClock(true, parent);
      const w = watch(c);
      c.pause();
      parent.tick(16);
      expect(w.ticks).toEqual([]);
    });

    it('should not propagate ticks if stopped', () => {
      const c = new PausableClock(true, parent);
      const w = watch(c);
      c.stop();
      parent.tick(16);
      expect(w.ticks).toEqual([]);
    });

    it('should report a normal delta on the first tick after stop() and start()', () => {
      const c = new PausableClock(true, parent);
      const w = watch(c);
      for (let i = 0; i < 10; i++) {
        parent.tick(100);
      }
      c.stop();
      c.start();
      w.restart();
      parent.tick(16);
      expect(w.ticks).toEqual([[16, 16]]);
      expect(w.mismatches).toEqual([]);
    });
  });

  describe('first tick after start() and resume()', () => {
    const variants: { name: string; timeScale: number; tickRateLimit: number }[] = [
      { name: 'time scale 1', timeScale: 1, tickRateLimit: 0 },
      { name: 'time scale 2', timeScale: 2, tickRateLimit: 0 },
      { name: 'time scale 0.5', timeScale: 0.5, tickRateLimit: 0 },
      { name: 'a tick rate limit', timeScale: 1, tickRateLimit: 30 },
    ];

    for (const { name, timeScale, tickRateLimit } of variants) {
      describe(`with ${name}`, () => {
        let c: PausableClock;
        let w: ReturnType<typeof watch>;

        beforeEach(() => {
          c = new PausableClock(false, parent);
          c.timeScale = timeScale;
          c.tickRateLimit = tickRateLimit;
          w = watch(c);
        });

        /** Frames of `ms` until the clock ticks. */
        function tickUntilFired(ms: number) {
          const before = w.ticks.length;
          for (let i = 0; i < 100 && w.ticks.length === before; i++) {
            parent.tick(ms);
          }
          return w.ticks.length - 1;
        }

        it('should count the first tick after start() 100 ms into a 200 ms frame from the start()', () => {
          parent.tick(200);
          parent.advance(100);
          c.start();
          const startedAt = parent.now;
          tickUntilFired(200);
          const [elapsed, delta] = w.ticks[0];
          expect(delta).toBe((w.parentTimes[0] - startedAt) * timeScale);
          if (!tickRateLimit) {
            expect(delta).toBe(100 * timeScale);
          }
          expect(elapsed).toBe(delta);
          expect(c.elapsedTime).toBe(elapsed);
          expect(w.mismatches).toEqual([]);
        });

        it('should leave a 3 s stall before start() out of the first tick', () => {
          parent.tick(16);
          parent.advance(3000);
          c.start();
          const startedAt = parent.now;
          // the frame the stall was in, 16 ms after the start
          parent.tick(3016);
          tickUntilFired(16);
          const [elapsed, delta] = w.ticks[0];
          expect(delta).toBe((w.parentTimes[0] - startedAt) * timeScale);
          expect(delta).toBeLessThanOrEqual(c.maxTickDelta);
          expect(elapsed).toBeGreaterThan(0);
          for (let i = 0; i < 20; i++) {
            parent.tick(16);
          }
          expect(c.elapsedTime).toBe(w.ticks[w.ticks.length - 1][0]);
          expect(c.elapsedTime).toBeLessThanOrEqual((parent.now - startedAt) * timeScale);
          expect(w.mismatches).toEqual([]);
        });

        it('should clamp a stall in the first frame after start() and keep elapsedTime with the ticks', () => {
          parent.tick(16);
          c.start();
          parent.tick(3016);
          parent.tick(16);
          expect(w.ticks[0][1]).toBe(c.maxTickDelta);
          expect(c.elapsedTime).toBe(w.ticks[w.ticks.length - 1][0]);
          expect(c.elapsedTime).toBeGreaterThan(0);
          expect(w.mismatches).toEqual([]);
        });

        it('should count the first tick after resume() in the middle of a frame from the resume()', () => {
          c.start();
          for (let i = 0; i < 12; i++) {
            parent.tick(20);
          }
          const beforePause = c.elapsedTime;
          expect(beforePause).toBe(w.ticks[w.ticks.length - 1][0]);
          parent.advance(5);
          c.pause();
          expect(c.elapsedTime).toBe(beforePause);
          // frames go on while the clock is paused
          for (let i = 0; i < 25; i++) {
            parent.tick(20);
          }
          parent.advance(7);
          c.resume();
          expect(c.elapsedTime).toBe(beforePause);
          const resumedAt = parent.now;
          const first = tickUntilFired(20);
          const [elapsed, delta] = w.ticks[first];
          expect(delta).toBe((w.parentTimes[first] - resumedAt) * timeScale);
          if (!tickRateLimit) {
            expect(delta).toBe(13 * timeScale);
          }
          expect(elapsed).toBe(beforePause + delta);
          expect(w.mismatches).toEqual([]);
        });
      });
    }
  });

  describe("following the parent's ticks", () => {
    it('should give every clock on one parent the same delta, whatever the handlers before it took', () => {
      const first = new PausableClock(true, parent);
      const second = new PausableClock(true, parent);
      // the first world's frame takes a different time every frame
      let work = 0;
      first.tick$.subscribe(() => parent.advance((work = (work + 7) % 13)));
      const w = watch(second);
      for (let i = 0; i < 10; i++) {
        parent.tick(16);
      }
      expect(w.ticks.map(([, delta]) => delta)).toEqual(new Array(10).fill(16));
      expect(second.elapsedTime).toBe(first.elapsedTime);
      expect(w.mismatches).toEqual([]);
    });

    it('should never run backwards when its parent clock is stopped and started again', () => {
      const parentClock = new PausableClock(true, parent);
      const c = new PausableClock(true, parentClock);
      const w = watch(c);
      for (let i = 0; i < 100; i++) {
        parent.tick(16);
      }
      const before = c.elapsedTime;
      parentClock.stop();
      parent.tick(16);
      parent.advance(4);
      parentClock.start();
      parent.tick(16);
      parent.tick(16);
      expect(w.ticks.slice(-2).map(([, delta]) => delta)).toEqual([12, 16]);
      expect(c.elapsedTime).toBe(before + 28);
      expect(w.mismatches).toEqual([]);
    });

    it('should take the parent delta whole when the parent restarted between resume() and the next tick', () => {
      const parentClock = new PausableClock(true, parent);
      const c = new PausableClock(true, parentClock);
      const w = watch(c);
      for (let i = 0; i < 100; i++) {
        parent.tick(16);
      }
      c.pause();
      parent.tick(16);
      c.resume();
      const before = c.elapsedTime;
      parentClock.stop();
      parent.advance(4);
      parentClock.start();
      parent.tick(16);
      expect(w.last()[1]).toBe(12);
      expect(c.elapsedTime).toBe(before + 12);
      expect(w.mismatches).toEqual([]);
    });

    it('should follow a parent running backwards with a negative time scale', () => {
      const parentClock = new PausableClock(true, parent);
      const c = new PausableClock(true, parentClock);
      const w = watch(c);
      parent.tick(16);
      parentClock.timeScale = -1;
      parent.tick(16);
      c.pause();
      c.resume();
      parent.tick(16);
      expect(w.ticks.map(([, delta]) => delta)).toEqual([16, -16, -16]);
      expect(w.mismatches).toEqual([]);
    });
  });

  describe('elapsed time', () => {
    it('should track elapsed time in ticks', () => {
      const c = new PausableClock(true, parent);
      parent.tick(100);
      parent.tick(100);
      expect(c.elapsedTime).toBe(200);
    });

    it('should not move between ticks', () => {
      const c = new PausableClock(true, parent);
      parent.tick(100);
      parent.advance(50);
      expect(c.elapsedTime).toBe(100);
      parent.tick(60);
      expect(c.elapsedTime).toBe(160);
    });

    it('should return 0 if not started', () => {
      const c = new PausableClock(false, parent);
      parent.tick(1500);
      expect(c.elapsedTime).toBe(0);
    });

    it('should return 0 after start() until the first tick', () => {
      const c = new PausableClock(false, parent);
      c.start();
      parent.advance(100);
      expect(c.elapsedTime).toBe(0);
    });

    it('should freeze value when paused, dropping the time since the last tick', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      parent.advance(10);
      c.pause();
      parent.tick(150);
      expect(c.elapsedTime).toBe(150);
      c.resume();
      parent.tick(150);
      expect(c.elapsedTime).toBe(300);
    });

    it('should persist after stopped', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.stop();
      parent.tick(150);
      expect(c.elapsedTime).toBe(150);
    });

    it('should reset when started again', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.stop();
      expect(c.elapsedTime).toBe(150);
      c.start();
      expect(c.elapsedTime).toBe(0);
      parent.tick(150);
      expect(c.elapsedTime).toBe(150);
    });
  });

  describe('tick rate limit', () => {
    it('should throttle ticks, carrying the time of the ticks held back', () => {
      const intermediateClock = new PausableClock(true, parent);
      intermediateClock.tickRateLimit = 10;
      const c1 = new PausableClock(true, intermediateClock);
      const c2 = new PausableClock(true, intermediateClock);
      const w1 = watch(c1);
      const w2 = watch(c2);
      for (let i = 0; i < 9; i++) {
        parent.tick(25);
      }
      expect(w1.ticks).toEqual([
        [100, 100],
        [200, 100],
      ]);
      expect(c1.elapsedTime).toBe(200);
      expect(w2.ticks).toEqual(w1.ticks);
      expect(c2.elapsedTime).toBe(200);
      expect(intermediateClock.elapsedTime).toBe(200);
      expect(w1.mismatches).toEqual([]);
    });

    it('should count from the restart, not from the previous run, after stop() and start()', () => {
      const c = new PausableClock(true, parent);
      c.tickRateLimit = 10;
      const w = watch(c);
      for (let i = 0; i < 10; i++) {
        parent.tick(100);
      }
      c.stop();
      c.start();
      w.restart();
      parent.tick(100);
      expect(w.ticks).toEqual([[100, 100]]);
    });
  });

  describe('time scale', () => {
    it('should scale time', () => {
      const c = new PausableClock(true, parent);
      c.timeScale = 2;
      parent.tick(100);
      expect(c.elapsedTime).toBe(200);
    });

    it('should never change elapsed time during time scale', () => {
      const c = new PausableClock(true, parent);
      parent.tick(5000);
      c.maxTickDelta = 0;
      parent.tick(5000);
      expect(c.elapsedTime).toBe(5250);

      const runAssertions = (n: number) => {
        expect(c.elapsedTime).toBe(n);
        c.timeScale = 2;
        expect(c.elapsedTime).toBe(n);
        c.timeScale = 0;
        expect(c.elapsedTime).toBe(n);
        c.timeScale = 5;
        expect(c.elapsedTime).toBe(n);
        c.timeScale = -2;
        expect(c.elapsedTime).toBe(n);
        c.timeScale = 0;
        expect(c.elapsedTime).toBe(n);
        c.timeScale = 1;
        expect(c.elapsedTime).toBe(n);
      };

      // running clock changes
      runAssertions(5250);
      // paused clock changes
      c.pause();
      runAssertions(5250);
      parent.tick(1000);
      runAssertions(5250);
      // resumed clock changes
      c.resume();
      runAssertions(5250);
      parent.tick(1000);
      runAssertions(6250);
      // stopped clock changes
      c.stop();
      runAssertions(6250);
    });

    it('should count the parent time before a change at the old scale', () => {
      const c = new PausableClock(true, parent);
      const w = watch(c);
      parent.tick(100);
      parent.advance(40);
      c.timeScale = 2;
      parent.advance(60);
      parent.tick(100);
      // 40 ms at scale 1, 60 ms at scale 2
      expect(w.ticks).toEqual([
        [100, 100],
        [260, 160],
      ]);
      expect(w.mismatches).toEqual([]);
    });

    it('should scale time after clock was paused beforehand', () => {
      const c = new PausableClock(true, parent);
      parent.tick(100);
      c.pause();
      parent.tick(100);
      c.resume();
      expect(c.elapsedTime).toBe(100);
      c.timeScale = 2;
      parent.tick(100);
      expect(c.elapsedTime).toBe(300);
    });

    it('should handle pause/resume correctly with scaled time', () => {
      const c = new PausableClock(true, parent);
      c.timeScale = 3;

      parent.tick(50);
      expect(c.elapsedTime).toBe(150);

      c.pause();
      parent.tick(50);
      expect(c.elapsedTime).toBe(150);

      c.resume();
      expect(c.elapsedTime).toBe(150);
      parent.tick(50);
      expect(c.elapsedTime).toBe(300);

      c.pause();
      parent.tick(50);
      expect(c.elapsedTime).toBe(300);

      c.resume();
      parent.tick(50);
      expect(c.elapsedTime).toBe(450);
    });

    it('should affect tick delta', () => {
      const c = new PausableClock(true, parent);
      const w = watch(c);
      parent.tick(50);
      c.timeScale = 2;
      parent.tick(50);
      parent.tick(100);
      expect(w.ticks).toEqual([
        [50, 50],
        [150, 100],
        [350, 200],
      ]);
    });

    it('should not update past time', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.timeScale = 2;
      expect(c.elapsedTime).toBe(150);
    });

    it('should work with pause feature', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.pause();
      c.timeScale = 2;
      parent.tick(50);
      expect(c.elapsedTime).toBe(150);
      c.resume();
      parent.tick(50);
      expect(c.elapsedTime).toBe(250);
    });

    it('should not update last stopped time', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.stop();
      c.timeScale = 2;
      expect(c.elapsedTime).toBe(150);
    });

    it('should be able to set negative time scale', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.timeScale = -0.5;
      expect(c.elapsedTime).toBe(150);
      parent.tick(100);
      expect(c.elapsedTime).toBe(100);
      c.timeScale = 1;
      expect(c.elapsedTime).toBe(100);
      parent.tick(50);
      expect(c.elapsedTime).toBe(150);
    });

    it('time scale 0 should pause clock', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.timeScale = 0;
      expect(c.isPaused).toBeTruthy();
    });

    it('should unpause clock after changing time scale from 0', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.timeScale = 0;
      parent.tick(150);
      expect(c.elapsedTime).toBe(150);
      c.timeScale = 1;
      expect(c.isPaused).toBeFalsy();
      expect(c.elapsedTime).toBe(150);
      parent.tick(150);
      expect(c.elapsedTime).toBe(300);
    });
  });

  describe('manual step', () => {
    it('should throw if clock is not paused', () => {
      const c = new PausableClock(true, parent);
      expect(() => c.step(8)).toThrow();
    });

    it('should fire exactly one tick with the given delta, reporting the post-step elapsed time', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.pause();
      const w = watch(c);
      c.step(8);
      expect(w.ticks).toEqual([[158, 8]]);
    });

    it('should advance elapsed time by delta while staying paused', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.pause();
      c.step(8);
      expect(c.elapsedTime).toBe(158);
      c.step(8);
      expect(c.elapsedTime).toBe(166);
      expect(c.isPaused).toBeTruthy();
      expect(c.isRunning).toBeFalsy();
    });

    it('should advance elapsed time by exactly delta regardless of timeScale', () => {
      const c = new PausableClock(true, parent);
      c.timeScale = 2;
      parent.tick(100);
      c.pause();
      c.step(8);
      expect(c.elapsedTime).toBe(208);
    });

    it('should not be throttled by tickRateLimit', () => {
      const c = new PausableClock(true, parent);
      c.tickRateLimit = 1;
      parent.tick(150);
      c.pause();
      const w = watch(c);
      c.step(8);
      c.step(8);
      c.step(8);
      expect(w.ticks).toHaveLength(3);
    });

    it('should keep the deltas summing to elapsedTime across steps, with time held back by tickRateLimit', () => {
      const c = new PausableClock(true, parent);
      c.tickRateLimit = 10;
      const w = watch(c);
      parent.tick(150);
      parent.tick(20);
      c.pause();
      c.step(8);
      c.resume();
      parent.tick(200);
      expect(w.ticks).toEqual([
        [150, 150],
        [158, 8],
        [358, 200],
      ]);
      expect(w.mismatches).toEqual([]);
    });

    it('should carry stepped time forward seamlessly once resumed', () => {
      const c = new PausableClock(true, parent);
      parent.tick(150);
      c.pause();
      c.step(8);
      c.step(8);
      expect(c.elapsedTime).toBe(166);
      c.resume();
      expect(c.elapsedTime).toBe(166);
      parent.tick(50);
      expect(c.elapsedTime).toBe(216);
    });
  });

  describe('max tick delta', () => {
    it('should default to 250', () => {
      const c = new PausableClock(false, parent);
      expect(c.maxTickDelta).toBe(250);
    });

    it('should clamp a tick whose scaled delta exceeds maxTickDelta, dropping the remainder', () => {
      const c = new PausableClock(true, parent);
      c.maxTickDelta = 100;
      const w = watch(c);
      parent.tick(300);
      expect(w.ticks).toEqual([[100, 100]]);
      expect(c.elapsedTime).toBe(100);
    });

    it('should clamp the scaled delta', () => {
      const c = new PausableClock(true, parent);
      c.maxTickDelta = 100;
      c.timeScale = 2;
      const w = watch(c);
      parent.tick(40);
      parent.tick(60);
      expect(w.ticks).toEqual([
        [80, 80],
        [180, 100],
      ]);
    });

    it('should not clamp a tick whose scaled delta is within maxTickDelta', () => {
      const c = new PausableClock(true, parent);
      c.maxTickDelta = 100;
      const w = watch(c);
      parent.tick(50);
      expect(w.ticks).toEqual([[50, 50]]);
    });

    it('should disable clamping when set to 0', () => {
      const c = new PausableClock(true, parent);
      c.maxTickDelta = 0;
      const w = watch(c);
      parent.tick(5000);
      expect(w.ticks).toEqual([[5000, 5000]]);
    });

    it('elapsedTime should advance by exactly the clamped amount, diverging from the parent by the dropped remainder', () => {
      const c = new PausableClock(true, parent);
      c.maxTickDelta = 100;
      parent.tick(300);
      expect(c.elapsedTime).toBe(100);
      parent.tick(50);
      expect(c.elapsedTime).toBe(150);
    });

    it('should clamp repeatedly across several oversized ticks, each dropping its own remainder', () => {
      const c = new PausableClock(true, parent);
      c.maxTickDelta = 100;
      const w = watch(c);
      parent.tick(300);
      parent.tick(400);
      expect(w.ticks).toEqual([
        [100, 100],
        [200, 100],
      ]);
      expect(w.mismatches).toEqual([]);
    });

    it('should never clamp a manual step, regardless of maxTickDelta', () => {
      const c = new PausableClock(true, parent);
      c.maxTickDelta = 50;
      parent.tick(40);
      c.pause();
      const w = watch(c);
      c.step(1000);
      expect(w.ticks).toEqual([[1040, 1000]]);
      expect(c.elapsedTime).toBe(1040);
    });
  });

  describe('pause and start order', () => {
    function record(c: PausableClock) {
      const ticks: [number, number][] = [];
      const paused: boolean[] = [];
      c.tick$.subscribe(x => ticks.push(x));
      c.paused$.subscribe(x => paused.push(x));
      return { ticks, paused };
    }

    it('should start a clock paused before start() paused, without ticking, until resumed', () => {
      const c = new PausableClock(false, parent);
      const { ticks, paused } = record(c);
      c.pause();
      parent.tick(500);
      c.start();
      parent.tick(1000);
      expect(ticks).toEqual([]);
      expect(c.isPaused).toBe(true);
      expect(c.isRunning).toBe(false);
      expect(c.elapsedTime).toBe(0);

      c.resume();
      parent.tick(16);
      expect(ticks).toEqual([[16, 16]]);
      expect(c.isRunning).toBe(true);
      expect(c.elapsedTime).toBe(16);
      expect(paused).toEqual([true, false]);
    });

    it('should only lift the pause when resumed before start()', () => {
      const c = new PausableClock(false, parent);
      const { ticks, paused } = record(c);
      c.pause();
      c.resume();
      parent.tick(16);
      expect(ticks).toEqual([]);
      expect(c.isPaused).toBe(false);
      expect(c.isRunning).toBe(false);
      expect(paused).toEqual([true, false]);

      parent.tick(1000);
      c.start();
      parent.tick(16);
      expect(c.elapsedTime).toBe(16);
    });

    it('should treat timeScale 0 and back before start() as a pause and resume', () => {
      const c = new PausableClock(false, parent);
      const { ticks } = record(c);
      c.timeScale = 0;
      c.start();
      parent.tick(16);
      expect(ticks).toEqual([]);
      expect(c.elapsedTime).toBe(0);

      c.timeScale = 1;
      parent.tick(16);
      expect(ticks).toEqual([[16, 16]]);
    });

    it('should leave a started, paused clock as it is on start()', () => {
      const c = new PausableClock(true, parent);
      const { ticks } = record(c);
      parent.tick(100);
      c.pause();
      c.start();
      parent.tick(16);
      expect(ticks).toEqual([[100, 100]]);
      expect(c.isPaused).toBe(true);
      expect(c.elapsedTime).toBe(100);
    });

    it('should ignore pause() on a paused clock', () => {
      const c = new PausableClock(true, parent);
      const { paused } = record(c);
      parent.tick(100);
      c.pause();
      parent.advance(5000);
      c.pause();
      expect(c.elapsedTime).toBe(100);
      c.resume();
      expect(c.elapsedTime).toBe(100);
      expect(paused).toEqual([true, false]);
    });

    it('should keep a timeScale 0 pause that pause() took over when timeScale goes back', () => {
      const c = new PausableClock(true, parent);
      c.timeScale = 0;
      c.pause();
      c.timeScale = 1;
      expect(c.isPaused).toBe(true);
    });

    it('should refuse a manual step before start()', () => {
      const c = new PausableClock(false, parent);
      c.pause();
      expect(() => c.step(8)).toThrow();
    });

    it('should let a tick handler pause the clock, keeping that tick as its time', () => {
      const c = new PausableClock(true, parent);
      c.tick$.subscribe(([elapsed]) => elapsed >= 32 && c.pause());
      parent.tick(16);
      parent.tick(16);
      parent.tick(16);
      expect(c.isPaused).toBe(true);
      expect(c.elapsedTime).toBe(32);
    });
  });

  describe('clocks hierarchy', () => {
    it('should list children', () => {
      const p = new PausableClock(true, parent);
      const child = new PausableClock(true, p);
      expect(p.children).toHaveLength(1);
      expect(p.children[0]).toBe(child);
    });

    it('should propagate ticks from parent clock', () => {
      const p = new PausableClock(true, parent);
      const child = new PausableClock(true, p);
      const w = watch(child);
      parent.tick(16);
      expect(w.ticks).toEqual([[16, 16]]);
    });

    it('should not propagate ticks from paused parent clock', () => {
      const p = new PausableClock(true, parent);
      p.pause();
      const child = new PausableClock(true, p);
      const w = watch(child);
      parent.tick(16);
      expect(w.ticks).toEqual([]);
      expect(child.isPaused).toBe(false);
    });

    it('timescale should affect children', () => {
      const p = new PausableClock(true, parent);
      parent.tick(150);
      expect(p.elapsedTime).toBe(150);
      const child = new PausableClock(true, p);
      parent.tick(150);
      expect(p.elapsedTime).toBe(300);
      expect(child.elapsedTime).toBe(150);

      p.timeScale = 2;
      parent.tick(50);
      expect(p.elapsedTime).toBe(400);
      expect(child.elapsedTime).toBe(250);
    });

    it("should count a child started inside its parent's tick from that tick", () => {
      const p = new PausableClock(true, parent);
      const child = new PausableClock(false, p);
      const w = watch(child);
      p.tick$.subscribe(([elapsed]) => elapsed === 32 && child.start());
      parent.tick(16);
      parent.tick(16);
      parent.advance(5);
      parent.tick(11);
      expect(w.ticks).toEqual([[11, 11]]);
      expect(child.elapsedTime).toBe(p.elapsedTime - 32);
      expect(w.mismatches).toEqual([]);
    });
  });

  describe("read from an earlier handler of the parent's tick", () => {
    /**
     * Subscribes `handler` to the parent's ticks now, before the clock it reads starts: the way a
     * world's tick loop, subscribed at `init()`, runs before a clock made later with
     * `world.createClock()`.
     */
    function before(handler: (parentTime: number) => void) {
      parent.tick$.subscribe(([parentTime]) => handler(parentTime));
    }

    for (const timeScale of [1, 2, 0.5]) {
      it(`should count the parent's current tick, with time scale ${timeScale}`, () => {
        let c: PausableClock | null = null;
        let startedAt = 0;
        const reads: [number, number][] = [];
        before(parentTime => c && reads.push([c.elapsedTime, (parentTime - startedAt) * timeScale]));
        parent.tick(16);
        parent.advance(5);
        c = new PausableClock(false, parent);
        c.timeScale = timeScale;
        const w = watch(c);
        c.start();
        startedAt = parent.now;
        for (const ms of [11, 16, 7, 33, 16]) {
          parent.tick(ms);
        }
        expect(reads).toHaveLength(5);
        reads.forEach(([read, expected]) => expect(read).toBe(expected));
        expect(w.mismatches).toEqual([]);
      });
    }

    for (const every of [1, 3]) {
      for (const timeScale of [1, 2]) {
        it(`should lose no time when restarted there every ${every} tick(s), with time scale ${timeScale}`, () => {
          let c: PausableClock | null = null;
          let w: ReturnType<typeof watch> | null = null;
          let n = 0;
          let runStart = 0;
          const runs: number[] = [];
          const expected: number[] = [];
          before(parentTime => {
            if (c && ++n % every === 0) {
              runs.push(c.elapsedTime);
              expected.push((parentTime - runStart) * timeScale);
              runStart = parentTime;
              c.stop();
              c.start();
              w!.restart();
            }
          });
          parent.tick(16);
          parent.advance(5);
          c = new PausableClock(false, parent);
          c.timeScale = timeScale;
          w = watch(c);
          c.start();
          runStart = parent.now;
          for (let i = 0; i < 30; i++) {
            parent.tick([16, 7, 33][i % 3]);
          }
          expect(runs).toHaveLength(30 / every);
          expect(runs).toEqual(expected);
          expect(w!.mismatches).toEqual([]);
        });
      }
    }

    it('should lose no time when paused and resumed there', () => {
      let c: PausableClock | null = null;
      let n = 0;
      before(() => {
        if (c && ++n % 4 === 0) {
          c.pause();
          c.resume();
        }
      });
      c = new PausableClock(true, parent);
      const w = watch(c);
      for (let i = 0; i < 20; i++) {
        parent.tick(16);
      }
      expect(c.elapsedTime).toBe(320);
      expect(w.ticks).toHaveLength(20);
      expect(w.mismatches).toEqual([]);
    });

    it('should tick for that parent tick when stopped or paused there, before the call returns', () => {
      let c: PausableClock | null = null;
      const log: string[] = [];
      before(parentTime => {
        if (parentTime === 1032) {
          c!.stop();
          log.push(`stopped at ${c!.elapsedTime}`);
        }
      });
      c = new PausableClock(true, parent);
      c.tick$.subscribe(([elapsed]) => log.push(`tick ${elapsed}`));
      parent.tick(16);
      parent.tick(16);
      parent.tick(16);
      expect(log).toEqual(['tick 16', 'tick 32', 'stopped at 32']);

      log.length = 0;
      before(parentTime => {
        if (parentTime === 1080) {
          c!.pause();
          log.push(`paused at ${c!.elapsedTime}`);
        }
      });
      c.start();
      parent.tick(16);
      parent.tick(16);
      parent.tick(16);
      expect(log).toEqual(['tick 16', 'tick 32', 'paused at 32']);
      expect(c.isPaused).toBe(true);
    });

    for (const call of ['pause', 'stop'] as const) {
      it(`should not tick after ${call}() there when a handler of the tick it counts restarts the clock`, () => {
        let c: PausableClock | null = null;
        let calling = false;
        before(() => {
          if (calling) {
            calling = false;
            c![call]();
          }
        });
        c = new PausableClock(true, parent);
        const ticks: number[] = [];
        c.tick$.subscribe(([elapsed]) => {
          ticks.push(elapsed);
          if (elapsed === 32) {
            c!.stop();
            c!.start();
          }
        });
        parent.tick(16);
        calling = true;
        parent.tick(16);
        parent.tick(16);
        parent.tick(16);
        expect(ticks).toEqual([16, 32]);
        expect(c.isPaused).toBe(call === 'pause');
        expect(c.isStopped).toBe(call === 'stop');
        expect(c.elapsedTime).toBe(0);
        // it runs on from the restart
        if (call === 'pause') {
          c.resume();
        } else {
          c.start();
        }
        parent.tick(16);
        expect(ticks).toEqual([16, 32, 16]);
      });
    }

    it('should leave the clock stopped and paused when a handler of the tick pause() counts stops it', () => {
      let c: PausableClock | null = null;
      let calling = false;
      before(() => {
        if (calling) {
          calling = false;
          c!.pause();
        }
      });
      c = new PausableClock(true, parent);
      c.tick$.subscribe(([elapsed]) => elapsed === 32 && c!.stop());
      parent.tick(16);
      calling = true;
      parent.tick(16);
      expect(c.isStopped).toBe(true);
      expect(c.isPaused).toBe(true);
      expect(c.elapsedTime).toBe(32);
      // as after stop() then pause(): it starts paused, until resumed
      c.start();
      parent.tick(16);
      expect(c.elapsedTime).toBe(0);
      c.resume();
      parent.tick(16);
      expect(c.elapsedTime).toBe(16);
    });

    it('should stay as it is while paused or stopped', () => {
      let c: PausableClock | null = null;
      const reads: number[] = [];
      before(() => c && reads.push(c.elapsedTime));
      c = new PausableClock(true, parent);
      parent.tick(16);
      parent.tick(16);
      c.pause();
      parent.tick(16);
      parent.tick(16);
      c.resume();
      parent.tick(16);
      c.stop();
      parent.tick(16);
      expect(reads).toEqual([16, 32, 32, 32, 48, 48]);
    });

    it('should clamp and scale the tick it counts as its own tick does', () => {
      let c: PausableClock | null = null;
      const reads: number[] = [];
      before(() => c && reads.push(c.elapsedTime));
      c = new PausableClock(true, parent);
      c.maxTickDelta = 100;
      c.timeScale = 2;
      const w = watch(c);
      for (const ms of [30, 80, 16, 400]) {
        parent.tick(ms);
      }
      expect(reads).toEqual([60, 160, 192, 292]);
      expect(reads).toEqual(w.ticks.map(([elapsed]) => elapsed));
      expect(w.mismatches).toEqual([]);
    });

    it('should count the tick at the old scale when the time scale changes there', () => {
      let c: PausableClock | null = null;
      const reads: number[] = [];
      before(parentTime => {
        if (!c) return;
        reads.push(c.elapsedTime);
        if (parentTime === 1032) {
          c.timeScale = 3;
          reads.push(c.elapsedTime);
        }
      });
      c = new PausableClock(true, parent);
      const w = watch(c);
      parent.tick(16);
      parent.tick(16);
      parent.tick(16);
      expect(reads).toEqual([16, 32, 32, 80]);
      expect(w.ticks).toEqual([
        [16, 16],
        [32, 16],
        [80, 48],
      ]);
      expect(w.mismatches).toEqual([]);
    });

    it('should read the time tickRateLimit leaves it at for that tick', () => {
      let c: PausableClock | null = null;
      const reads: number[] = [];
      const after: number[] = [];
      before(() => c && reads.push(c.elapsedTime));
      c = new PausableClock(true, parent);
      c.tickRateLimit = 10;
      const w = watch(c);
      for (let i = 0; i < 9; i++) {
        parent.tick(25);
        after.push(c.elapsedTime);
      }
      expect(reads).toEqual(after);
      expect(after).toEqual([0, 0, 0, 100, 100, 100, 100, 200, 200]);
      expect(w.mismatches).toEqual([]);
    });

    it("should count a tick its parent clock hasn't emitted yet, read from the grandparent's earlier handler", () => {
      let c: PausableClock | null = null;
      let w: ReturnType<typeof watch> | null = null;
      let runStart = 0;
      const runs: number[] = [];
      const expected: number[] = [];
      // before the world clock: another world's tick, or a clock on the global clock started first
      before(parentTime => {
        if (!c) return;
        runs.push(c.elapsedTime);
        expected.push(parentTime - runStart);
        runStart = parentTime;
        c.stop();
        c.start();
        w!.restart();
      });
      const worldClock = new PausableClock(true, parent);
      parent.tick(16);
      c = new PausableClock(true, worldClock);
      runStart = parent.now;
      w = watch(c);
      for (const ms of [16, 7, 33, 16]) {
        parent.tick(ms);
      }
      expect(runs).toEqual(expected);
      expect(w!.mismatches).toEqual([]);
    });

    it('should not count a tick its parent clock holds back with tickRateLimit', () => {
      let c: PausableClock | null = null;
      const reads: number[] = [];
      const after: number[] = [];
      before(() => c && reads.push(c.elapsedTime));
      const worldClock = new PausableClock(true, parent);
      worldClock.tickRateLimit = 10;
      c = new PausableClock(true, worldClock);
      for (let i = 0; i < 9; i++) {
        parent.tick(25);
        after.push(c.elapsedTime);
      }
      expect(reads).toEqual(after);
      expect(after).toEqual([0, 0, 0, 100, 100, 100, 100, 200, 200]);
    });
  });

  describe('on the global clock', () => {
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2024/04/14 00:00:00.000Z') });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should count the first tick from start(), and keep elapsedTime with the ticks', () => {
      // a fresh instance (the constructor is private): the singleton is shared with other specs
      const global: GgGlobalClock = new (GgGlobalClock as any)();
      const c = new PausableClock(false, global);
      const w = watch(c);
      jest.advanceTimersByTime(16);
      // 5 ms into the next 16 ms frame
      jest.advanceTimersByTime(5);
      c.start();
      jest.advanceTimersByTime(11);
      expect(w.ticks).toEqual([[11, 11]]);
      jest.advanceTimersByTime(16 * 4);
      expect(c.elapsedTime).toBe(11 + 16 * 4);
      expect(w.mismatches).toEqual([]);
    });

    it("should lose no time when read and restarted in a world clock's tick, while the frame takes time", () => {
      const global: GgGlobalClock = new (GgGlobalClock as any)();
      // subscribed to the global clock before the lap clock, as a started world's clock is
      const worldClock = new PausableClock(true, global);
      jest.advanceTimersByTime(16);
      const lapClock = new PausableClock(true, global);
      lapClock.maxTickDelta = 0;
      let runStart = global.elapsedTime;
      const runs: number[] = [];
      const expected: number[] = [];
      let frame = 0;
      worldClock.tick$.subscribe(() => {
        // physics and the entities before the race director take time
        jest.advanceTimersByTime(3);
        if (++frame % 5 === 0) {
          const [frameTime] = global.lastTick;
          runs.push(lapClock.elapsedTime);
          expected.push(frameTime - runStart);
          runStart = frameTime;
          lapClock.stop();
          lapClock.start();
        }
      });
      jest.advanceTimersByTime(16 * 30);
      expect(runs.length).toBeGreaterThanOrEqual(5);
      expect(runs).toEqual(expected);
    });

    it('should lose no time when a clock from world.createClock() is read and restarted in an entity tick', async () => {
      const world = new MockWorld();
      await world.init();
      world.start();
      const lapClock = world.createClock(true);
      const runs: number[] = [];
      let runStart = world.worldTime;
      const expected: number[] = [];
      let n = 0;
      class RaceDirector extends IEntity {
        static readonly entityTypeName: string = 'RaceDirector';
        readonly tickOrder = TickOrder.OBJECTS_BINDING;
        constructor() {
          super();
          this.tick$.subscribe(([elapsed]) => {
            if (++n % 10 === 0) {
              runs.push(lapClock.elapsedTime);
              expected.push(elapsed - runStart);
              runStart = elapsed;
              lapClock.stop();
              lapClock.start();
            }
          });
        }
      }
      world.addEntity(new RaceDirector());
      jest.advanceTimersByTime(16 * 60);
      expect(runs).toHaveLength(6);
      expect(runs).toEqual(expected);
      expect(runs.reduce((sum, run) => sum + run, 0)).toBe(runStart);
      world.dispose();
    });
  });
});
