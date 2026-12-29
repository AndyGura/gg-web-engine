import { GgDebuggerUI, GgWorld, IEntity, PerformanceMeterEntity, TickOrder } from '../../src';
import { MockWorld } from '../mocks/world.mock';

// stats.js draws on a canvas, which jsdom lacks; each panel records the ticks it measured
const mockStatsPanels: { begins: number }[] = [];
jest.mock('stats.js', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => {
    const panel = {
      begins: 0,
      dom: document.createElement('div'),
      showPanel() {},
      begin() {
        panel.begins++;
      },
      end() {},
    };
    mockStatsPanels.push(panel);
    return panel;
  }),
}));

class BusyEntity extends IEntity {
  readonly tickOrder: TickOrder = TickOrder.OBJECTS_BINDING;

  constructor(name: string) {
    super();
    this.name = name;
    this.tick$.subscribe(() => {});
  }
}

describe('GgDebuggerUI', () => {
  let world: GgWorld<any, any>;
  let ui: GgDebuggerUI;

  const tick = () => (world.worldClock as any)._tick$.next([0, 16]);
  const animationFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const statRows = () => document.querySelectorAll('#perf_stats_container progress').length;

  beforeEach(async () => {
    world = new MockWorld();
    await world.init();
    ui = new GgDebuggerUI();
  });

  afterEach(() => {
    ui.setShowDebugControls(world, false);
    world.dispose();
  });

  it('keeps the performance stats on screen when the meter is paused', async () => {
    world.addEntity(new PerformanceMeterEntity());
    world.addEntity(new BusyEntity('busy'));
    tick();
    ui.setShowDebugControls(world, true);
    expect(statRows()).toBeGreaterThan(1);

    // no tick between the click and the redraw: the paused meter's report stays the same object
    (document.getElementById('perf_pause_button_id') as HTMLButtonElement).click();
    await animationFrame();
    await animationFrame();

    expect(document.getElementById('perf_pause_button_id')!.textContent).toContain('Resume');
    expect(statRows()).toBeGreaterThan(1);
  });

  it('moves the stats panel to the world the panels are shown for next', async () => {
    const other = new MockWorld();
    await other.init();
    const tickOther = () => (other.worldClock as any)._tick$.next([0, 16]);
    // GgStatic's order: the debug panel first, then the stats
    ui.setShowDebugControls(world, true);
    ui.setShowStats(world, true);
    ui.setShowDebugControls(other, true);
    ui.setShowStats(other, true);
    const panel = mockStatsPanels[mockStatsPanels.length - 1];
    tickOther();
    tickOther();
    tick();
    expect(panel.begins).toBe(2);
    ui.setShowStats(other, false);
    ui.setShowDebugControls(other, false);
    other.dispose();
  });

  it('shows an entity name as written, quotes and markup included', () => {
    const name = `Bob's "car" <img src=x>`;
    world.addEntity(new PerformanceMeterEntity());
    world.addEntity(new BusyEntity(name));
    tick();
    ui.setShowDebugControls(world, true);
    const rows = Array.from(document.querySelectorAll<HTMLSpanElement>('#perf_stats_container span[title]'));
    const row = rows.find(span => span.textContent === name);
    expect(row).toBeDefined();
    expect(row!.title).toBe(name);
    expect(document.querySelector('#perf_stats_container img')).toBeNull();
  });
});
