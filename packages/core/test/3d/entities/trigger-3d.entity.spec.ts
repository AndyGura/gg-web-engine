import { Subject } from 'rxjs';
import { Entity3d, IBodyComponent, ITrigger3dComponent, Qtrn, Trigger3dEntity } from '../../../src';
import { mock3DBody } from '../../mocks/body.mock';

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
  } as unknown as ITrigger3dComponent;
  return { component, entered, left };
};

describe('Trigger3dEntity', () => {
  it("starts at its trigger's pose, as the factory placed it", () => {
    const { component } = mockTrigger();
    const rotation = Qtrn.fromEuler({ x: 0, y: 0, z: 1 });
    Object.assign(component, { position: { x: 5, y: 6, z: 7 }, rotation });
    const entity = new Trigger3dEntity(component);
    expect(entity.position).toEqual({ x: 5, y: 6, z: 7 });
    expect(entity.rotation).toEqual(rotation);
  });

  describe('onEntityLeft', () => {
    it('emits null when the adapter could not tell which body left', () => {
      const { component, left } = mockTrigger();
      const values: unknown[] = [];
      new Trigger3dEntity(component).onEntityLeft.subscribe(e => values.push(e));
      left.next(null);
      expect(values).toEqual([null]);
    });

    it('emits null for a body that belongs to no entity', () => {
      const { component, left } = mockTrigger();
      const values: unknown[] = [];
      new Trigger3dEntity(component).onEntityLeft.subscribe(e => values.push(e));
      left.next(mock3DBody());
      expect(values).toEqual([null]);
    });

    it("emits the body's entity", () => {
      const { component, left } = mockTrigger();
      const body = mock3DBody();
      const entity = new Entity3d({ objectBody: body });
      body.entity = entity;
      const values: unknown[] = [];
      new Trigger3dEntity(component).onEntityLeft.subscribe(e => values.push(e));
      left.next(body);
      expect(values).toHaveLength(1);
      expect(values[0]).toBe(entity);
    });
  });

  describe('onEntityEntered', () => {
    it("emits the body's entity, or null for a body that belongs to no entity", () => {
      const { component, entered } = mockTrigger();
      const body = mock3DBody();
      const entity = new Entity3d({ objectBody: body });
      body.entity = entity;
      const values: unknown[] = [];
      new Trigger3dEntity(component).onEntityEntered.subscribe(e => values.push(e));
      entered.next(body);
      entered.next(mock3DBody());
      expect(values).toHaveLength(2);
      expect(values[0]).toBe(entity);
      expect(values[1]).toBeNull();
    });
  });
});
