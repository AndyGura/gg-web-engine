import { Subject } from 'rxjs';
import { Entity2d, IBodyComponent, ITrigger2dComponent, Trigger2dEntity } from '../../../src';
import { mock2DBody } from '../../mocks/body.mock';

const mockTrigger = () => {
  const entered = new Subject<IBodyComponent<any, any> | null>();
  const left = new Subject<IBodyComponent<any, any> | null>();
  const component = {
    entity: null,
    onEntityEntered: entered,
    onEntityLeft: left,
    checkOverlaps() {},
    addToWorld() {},
    removeFromWorld() {},
    dispose() {},
  } as unknown as ITrigger2dComponent;
  return { component, entered, left };
};

describe('Trigger2dEntity', () => {
  it("starts at its trigger's pose, as the factory placed it", () => {
    const { component } = mockTrigger();
    Object.assign(component, { position: { x: 5, y: 6 }, rotation: 0.25 });
    const entity = new Trigger2dEntity(component);
    expect(entity.position).toEqual({ x: 5, y: 6 });
    expect(entity.rotation).toBe(0.25);
  });

  describe('onEntityLeft', () => {
    it('emits null when the adapter could not tell which body left', () => {
      const { component, left } = mockTrigger();
      const values: unknown[] = [];
      new Trigger2dEntity(component).onEntityLeft.subscribe(e => values.push(e));
      left.next(null);
      expect(values).toEqual([null]);
    });

    it('emits null for a body that belongs to no entity', () => {
      const { component, left } = mockTrigger();
      const values: unknown[] = [];
      new Trigger2dEntity(component).onEntityLeft.subscribe(e => values.push(e));
      left.next(mock2DBody());
      expect(values).toEqual([null]);
    });

    it("emits the body's entity", () => {
      const { component, left } = mockTrigger();
      const body = mock2DBody();
      const entity = new Entity2d({ objectBody: body });
      body.entity = entity;
      const values: unknown[] = [];
      new Trigger2dEntity(component).onEntityLeft.subscribe(e => values.push(e));
      left.next(body);
      expect(values).toHaveLength(1);
      expect(values[0]).toBe(entity);
    });
  });

  describe('onEntityEntered', () => {
    it("emits the body's entity, or null for a body that belongs to no entity", () => {
      const { component, entered } = mockTrigger();
      const body = mock2DBody();
      const entity = new Entity2d({ objectBody: body });
      body.entity = entity;
      const values: unknown[] = [];
      new Trigger2dEntity(component).onEntityEntered.subscribe(e => values.push(e));
      entered.next(body);
      entered.next(mock2DBody());
      expect(values).toHaveLength(2);
      expect(values[0]).toBe(entity);
      expect(values[1]).toBeNull();
    });
  });
});
