import { GgWorld, GroupEntity, IEntity, PerformanceMeterEntity, TickOrder } from '../../src';
import { MockWorld } from '../mocks/world.mock';

let clock = 0;

/** An entity whose tick takes `cost` ms of the stubbed `performance.now()`. */
class CostlyEntity extends IEntity {
  readonly tickOrder: TickOrder = TickOrder.OBJECTS_BINDING;

  constructor(
    name: string,
    public cost: number,
  ) {
    super();
    this.name = name;
    this.tick$.subscribe(() => (clock += this.cost));
  }
}

const group = (name: string, ...children: IEntity[]) => {
  const g = new GroupEntity();
  g.name = name;
  g.addChildren(...children);
  return g;
};

describe('PerformanceMeterEntity', () => {
  let world: GgWorld<any, any>;

  const tick = (count: number) => {
    for (let i = 0; i < count; i++) {
      (world.worldClock as any)._tick$.next([i * 16, 16]);
    }
  };
  const rows = (meter: PerformanceMeterEntity) =>
    meter.avgReport.entries.filter(([name]) => name !== 'Physics simulation');

  beforeEach(async () => {
    clock = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => clock);
    world = new MockWorld();
    await world.init();
  });

  afterEach(() => {
    world.dispose();
    jest.restoreAllMocks();
  });

  it('reports every entity on its own row by default, smallest ones collapsed into "Rest"', () => {
    const meter = new PerformanceMeterEntity(10, 4);
    world.addEntity(meter);
    world.addEntity(group('level', ...Array.from({ length: 6 }, (_, i) => new CostlyEntity(`prop_${i}`, 1))));
    world.addEntity(new CostlyEntity('car', 3));
    tick(10);

    const entries = meter.avgReport.entries;
    expect(entries.length).toBe(4);
    expect(entries[0]).toEqual(['car', 3]);
    expect(entries[3][0]).toMatch(/^Rest \(\d+\)$/);
    expect(meter.avgReport.totalTime).toBeAround(9);
    // nothing counted twice: the rows add up to the total
    expect(entries.reduce((sum, [, value]) => sum + value, 0)).toBeAround(9);
  });

  it('groups entities by parent in hierarchy mode, expanding the heaviest group into indented rows', () => {
    const meter = new PerformanceMeterEntity(10, 15, true);
    world.addEntity(meter);
    world.addEntity(group('level', ...Array.from({ length: 6 }, (_, i) => new CostlyEntity(`prop_${i}`, 1))));
    world.addEntity(new CostlyEntity('car', 3));
    tick(10);

    expect(rows(meter)).toEqual([
      ['level [7]', 6, 0],
      ...Array.from({ length: 6 }, (_, i) => [`prop_${i}`, 1, 1]),
      ['car', 3, 0],
    ]);
  });

  it('keeps within maxRows, collapsing a group into a nested "Rest" row and leaving lighter groups folded', () => {
    const meter = new PerformanceMeterEntity(10, 6, true);
    world.addEntity(meter);
    world.addEntity(group('level', ...Array.from({ length: 6 }, (_, i) => new CostlyEntity(`prop_${i}`, 1 + i))));
    world.addEntity(new CostlyEntity('hud', 0.5));
    world.addEntity(group('traffic', new CostlyEntity('car_a', 2), new CostlyEntity('car_b', 2)));
    tick(10);

    const entries = meter.avgReport.entries;
    // top level: level, traffic, hud and the physics step - two rows left for the heaviest group
    expect(entries.length).toBe(6);
    expect(entries.slice(0, 3)).toEqual([
      ['level [7]', 21, 0],
      ['prop_5', 6, 1],
      ['Rest (5)', 15, 1],
    ]);
    // no room left to expand "traffic" into two rows
    expect(entries.map(e => e[0])).toContain('traffic [3]');
    expect(entries.map(e => e[0])).not.toContain('car_a');
  });

  it("reports a group's own tick as a '(self)' row among its children", () => {
    const meter = new PerformanceMeterEntity(10, 15, true);
    world.addEntity(meter);
    const parent = new CostlyEntity('spawner', 2);
    parent.addChildren(new CostlyEntity('child', 1));
    world.addEntity(parent);
    tick(10);

    expect(rows(meter)).toEqual([
      ['spawner [2]', 3, 0],
      ['spawner (self)', 2, 1],
      ['child', 1, 1],
    ]);
  });

  it("peak of a group is the heaviest sample of the whole group, not a sum of its members' peaks", () => {
    const meter = new PerformanceMeterEntity(10, 15, true);
    world.addEntity(meter);
    let frame = 0;
    const a = new CostlyEntity('a', 0);
    const b = new CostlyEntity('b', 0);
    // a spikes on even frames, b on odd ones
    a.tick$.subscribe(() => (clock += frame % 2 === 0 ? 5 : 1));
    b.tick$.subscribe(() => (clock += frame % 2 === 1 ? 5 : 1));
    meter.tick$.subscribe(() => frame++);
    world.addEntity(group('pair', a, b));
    tick(10);

    expect(meter.peakReport.entries.find(([name]) => name === 'pair [3]')).toEqual(['pair [3]', 6, 0]);
  });

  it('rebuilds the reports at once when hierarchy is switched', () => {
    const meter = new PerformanceMeterEntity(10, 15);
    world.addEntity(meter);
    world.addEntity(group('level', new CostlyEntity('prop', 1)));
    tick(10);
    expect(rows(meter).map(e => e[0])).toEqual(['prop', 'level']);

    meter.hierarchy = true;
    expect(rows(meter).map(e => e[0])).toEqual(['level [2]', 'prop']);
  });

  it('keeps its reports while paused, regrouping the same frames, and measures again once resumed', () => {
    const meter = new PerformanceMeterEntity(10, 15);
    world.addEntity(meter);
    const prop = new CostlyEntity('prop', 1);
    world.addEntity(group('level', prop));
    tick(10);

    meter.paused = true;
    prop.cost = 4;
    tick(10);
    expect(rows(meter)[0]).toEqual(['prop', 1]);
    meter.hierarchy = true;
    expect(rows(meter)[0]).toEqual(['level [2]', 1, 0]);

    meter.paused = false;
    tick(10);
    expect(rows(meter)[0]).toEqual(['level [2]', 4, 0]);
  });

  it('finishes a sample started before a pause made within the same frame', () => {
    const meter = new PerformanceMeterEntity(10, 15);
    world.addEntity(meter);
    const pauser = new CostlyEntity('pauser', 2);
    pauser.tick$.subscribe(() => (meter.paused = true));
    world.addEntity(pauser);
    tick(1);

    meter.paused = false;
    meter.hierarchy = true; // rebuilds the reports from what was collected
    expect(rows(meter)).toEqual([['pauser', 0.2, 0]]);
  });
});
