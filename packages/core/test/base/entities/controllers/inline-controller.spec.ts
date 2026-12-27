import { createInlineTickController, IEntity } from '../../../../src';
import { MockWorld } from '../../../mocks/world.mock';

describe('createInlineTickController', () => {
  let world: MockWorld;
  let worldDisposed: boolean;

  beforeEach(async () => {
    world = new MockWorld();
    worldDisposed = false;
    await world.init();
    // ticks only through step(), one at a time
    world.worldClock.start();
    world.worldClock.pause();
  });

  afterEach(() => {
    if (!worldDisposed) {
      world.dispose();
    }
  });

  const inlineControllers = () => world.children.filter(c => c.constructor.name === 'InlineTickController');

  it('adds nothing until subscribed', () => {
    const ticks$ = createInlineTickController(world, 100, 'Glue');
    expect(inlineControllers()).toHaveLength(0);
    const sub = ticks$.subscribe();
    expect(world.getEntityByName('Glue').tickOrder).toBe(100);
    sub.unsubscribe();
  });

  it('shares one entity between subscribers and removes it when the last one unsubscribes', () => {
    const ticks$ = createInlineTickController(world, 100, 'Glue');
    const a: number[] = [];
    const b: number[] = [];
    const subA = ticks$.subscribe(([, delta]) => a.push(delta));
    const subB = ticks$.subscribe(([, delta]) => b.push(delta));
    expect(inlineControllers()).toHaveLength(1);
    const entity = world.getEntityByName('Glue');

    world.worldClock.step(10);
    subA.unsubscribe();
    expect(entity.world).toBe(world);
    expect(subB.closed).toBe(false);
    world.worldClock.step(20);
    expect(a).toEqual([10]);
    expect(b).toEqual([10, 20]);

    subB.unsubscribe();
    expect(entity.world).toBeNull();
    expect(entity.disposed).toBe(true);
    expect(inlineControllers()).toHaveLength(0);
  });

  it('adds a new entity under the same name on a subscription after the last one ended', () => {
    const ticks$ = createInlineTickController(world, 100, 'Glue');
    ticks$.subscribe().unsubscribe();

    const deltas: number[] = [];
    const sub = ticks$.subscribe(([, delta]) => deltas.push(delta));
    const entity = world.getEntityByName('Glue');
    expect(entity.disposed).toBe(false);
    world.worldClock.step(10);
    expect(deltas).toEqual([10]);
    sub.unsubscribe();
    expect(entity.disposed).toBe(true);
  });

  it('ticks at the given tick order', () => {
    const log: string[] = [];
    class Marker extends IEntity {
      static readonly entityTypeName: string = 'Marker';
      constructor(readonly tickOrder: number) {
        super();
        this.tick$.subscribe(() => log.push('marker'));
      }
    }
    world.addEntity(new Marker(300));
    const after = createInlineTickController(world, 350).subscribe(() => log.push('after'));
    const before = createInlineTickController(world, 250).subscribe(() => log.push('before'));
    world.worldClock.step(10);
    expect(log).toEqual(['before', 'marker', 'after']);
    after.unsubscribe();
    before.unsubscribe();
  });

  it('errors the subscription when its name is taken, and works once the name is free', () => {
    const holder = createInlineTickController(world, 100, 'Glue').subscribe();
    const ticks$ = createInlineTickController(world, 100, 'Glue');
    const error = jest.fn();
    ticks$.subscribe({ error });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('"Glue"') }));
    expect(inlineControllers()).toHaveLength(1);

    holder.unsubscribe();
    const deltas: number[] = [];
    const sub = ticks$.subscribe(([, delta]) => deltas.push(delta));
    world.worldClock.step(10);
    expect(deltas).toEqual([10]);
    sub.unsubscribe();
  });

  it('completes every subscriber when the world is disposed', () => {
    const ticks$ = createInlineTickController(world, 100, 'Glue');
    const complete = jest.fn();
    ticks$.subscribe({ complete });
    ticks$.subscribe({ complete });
    world.dispose();
    worldDisposed = true;
    expect(complete).toHaveBeenCalledTimes(2);
  });
});
