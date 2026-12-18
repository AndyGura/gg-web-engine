import { Entity3d, Gg3dWorld, Pnt3, SurfaceFollowingEntity } from '@gg-web-engine/core';
import { Rapier3dWorldComponent } from '../../src';

describe('SurfaceFollowingEntity on Rapier3d', () => {
  it('carries a fast body on its PLANE with no other ground', async () => {
    const physics = new Rapier3dWorldComponent();
    const world = new Gg3dWorld({ physicsWorld: physics as any });
    await world.init();
    world.worldClock.start();
    world.worldClock.pause();
    physics.gravity = { x: 0, y: 0, z: -9.82 };
    const body = physics.factory.createRigidBody(
      {
        shape: { shape: 'BOX', dimensions: { x: 1, y: 1, z: 1 } },
        body: { bodyType: 'dynamic', mass: 1000, friction: 0 },
      },
      { position: { x: 100, y: 50, z: 5.5 } },
    );
    world.addEntity(new Entity3d({ objectBody: body }));
    // a road 5 m up, rising 1 m per 100 m along y
    const surface = new SurfaceFollowingEntity(
      p => ({
        position: { x: p.x, y: p.y, z: 5 + 0.01 * (p.y - 50) },
        normal: Pnt3.norm({ x: 0, y: -0.01, z: 1 }),
      }),
      { friction: 0 },
    );
    world.addEntity(surface);
    surface.addCollider(body);
    body.linearVelocity = { x: 0, y: 20, z: 0 };
    for (let i = 0; i < 120; i++) {
      world.worldClock.step(1000 / 60);
    }
    // 2 s at about 20 m/s: about 40 m along the road, resting on it, not fallen through
    expect(body.position.y).toBeGreaterThan(85);
    expect(body.position.z).toBeCloseTo(5.5 + 0.01 * (body.position.y - 50), 1);
    world.dispose();
  });
});
