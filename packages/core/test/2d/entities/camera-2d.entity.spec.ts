import { Camera2dEntity, ICamera2dComponent } from '../../../src';
import { mock2DObject } from '../../mocks/object.mock';

describe('Camera2dEntity', () => {
  it("starts at its camera's pose", () => {
    const camera = mock2DObject() as unknown as ICamera2dComponent;
    camera.position = { x: 1, y: 2 };
    camera.rotation = 0.5;
    const entity = new Camera2dEntity(camera);
    expect(entity.position).toEqual({ x: 1, y: 2 });
    expect(entity.rotation).toBe(0.5);
  });
});
