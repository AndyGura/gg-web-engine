import { Camera3dEntity, ICamera3dComponent, Qtrn } from '../../../src';
import { mock3DObject } from '../../mocks/object.mock';

describe('Camera3dEntity', () => {
  it("starts at its camera's pose", () => {
    const camera = mock3DObject() as unknown as ICamera3dComponent;
    const rotation = Qtrn.fromEuler({ x: 0.5, y: 0, z: 1 });
    camera.position = { x: 1, y: 2, z: 3 };
    camera.rotation = rotation;
    const entity = new Camera3dEntity(camera);
    expect(entity.position).toEqual({ x: 1, y: 2, z: 3 });
    expect(entity.rotation).toEqual(rotation);
  });

  it('places the camera when its pose is set', () => {
    const camera = mock3DObject() as unknown as ICamera3dComponent;
    const entity = new Camera3dEntity(camera);
    entity.position = { x: 4, y: 5, z: 6 };
    expect(camera.position).toEqual({ x: 4, y: 5, z: 6 });
    expect(entity.position).toEqual({ x: 4, y: 5, z: 6 });
  });
});
