import { Pnt2 } from '@gg-web-engine/core';
import { MatterFactory, MatterWorldComponent } from '../../src';

const STEP = 1000 / 60;

describe('MatterRigidBodyComponent force API', () => {
  let world: MatterWorldComponent;
  let factory: MatterFactory;

  beforeEach(async () => {
    if (world) {
      world.dispose();
    }
    world = new MatterWorldComponent();
    factory = new MatterFactory(world);
    await world.init();
    world.gravity = Pnt2.O;
  });

  afterAll(() => {
    world.dispose();
  });

  const circle = (mass = 2) => {
    const body = factory.createRigidBody(
      { shape: { shape: 'CIRCLE', radius: 0.2 }, body: { bodyType: 'dynamic', mass } },
      { position: { x: 0, y: 0 } },
    );
    body.addToWorld({ physicsWorld: world } as any);
    // matter-js damps every body's velocity by `frictionAir` (1% a step) by default; off, so the
    // integration below is checkable against F / m exactly
    body.nativeBody.frictionAir = 0;
    return body;
  };

  it('a force re-applied every tick accelerates the body by F / m', () => {
    const body = circle(2);
    for (let i = 0; i < 60; i++) {
      body.applyForce({ x: 10, y: 0 });
      world.simulate(STEP);
    }
    expect(body.linearVelocity.x).toBeCloseTo(5, 1);
    expect(body.linearVelocity.y).toBeCloseTo(0, 6);
  });

  it('a force acts on the next simulate() call only', () => {
    const body = circle(2);
    body.applyForce({ x: 10, y: 0 });
    world.simulate(STEP);
    const afterOne = body.linearVelocity.x;
    expect(afterOne).toBeGreaterThan(0);
    world.simulate(STEP);
    expect(body.linearVelocity.x).toBeCloseTo(afterOne, 6);
  });

  it('a force applied while the body is out of the world is dropped, not banked', () => {
    const body = circle(2);
    body.removeFromWorld({ physicsWorld: world } as any);
    for (let i = 0; i < 60; i++) {
      body.applyForce({ x: 10, y: 0 });
    }
    body.addToWorld({ physicsWorld: world } as any);
    world.simulate(STEP);
    expect(body.linearVelocity.x).toBeCloseTo(0, 6);
  });

  it('an impulse changes the velocity by J / m at once', () => {
    const body = circle(2);
    body.applyImpulse({ x: 0, y: 4 });
    expect(body.linearVelocity.y).toBeCloseTo(2, 6);
  });

  it('a torque over one second equals the same torque impulse', () => {
    const spun = circle(2);
    for (let i = 0; i < 60; i++) {
      spun.applyTorque(3);
      world.simulate(STEP);
    }
    const kicked = circle(2);
    kicked.applyTorqueImpulse(3);
    expect(spun.angularVelocity).toBeGreaterThan(0);
    expect(spun.angularVelocity).toBeCloseTo(kicked.angularVelocity, 2);
  });

  it('a torque impulse spins the body by L / I, with I the physical inertia in kg·m²', () => {
    // a 1 kg disc of radius 0.2 m has I = m·r² / 2 = 0.02 kg·m² (matter-js approximates the circle
    // by a polygon, whose inertia is a little under the disc's)
    const body = factory.createRigidBody(
      { shape: { shape: 'CIRCLE', radius: 0.2 }, body: { bodyType: 'dynamic', mass: 1 } },
      { position: { x: 0, y: 0 } },
    );
    body.addToWorld({ physicsWorld: world } as any);
    body.applyTorqueImpulse(0.1);
    expect(body.angularVelocity).toBeGreaterThan(4.5);
    expect(body.angularVelocity).toBeLessThan(5.5);
  });

  it("inertia follows the requested mass and, for a compound body, the parts' distance from the centre", () => {
    // matter-js computes a body's inertia for its default-density mass before applying a `mass`
    // option, and sums a compound's part inertias without the parallel-axis term - the adapter sets
    // both itself. Two 0.2 m boxes of 1 kg each at ±0.1 m: I = 2 · (1 · 0.08 / 12 + 1 · 0.1²) = 1/30
    const heavy = factory.createRigidBody(
      { shape: { shape: 'CIRCLE', radius: 0.2 }, body: { bodyType: 'dynamic', mass: 2 } },
      { position: { x: 0, y: 0 } },
    );
    heavy.addToWorld({ physicsWorld: world } as any);
    heavy.applyTorqueImpulse(0.2);
    expect(heavy.angularVelocity).toBeGreaterThan(4.5);
    expect(heavy.angularVelocity).toBeLessThan(5.5);

    const compound = factory.createRigidBody(
      {
        shape: {
          shape: 'COMPOUND',
          children: [
            { position: { x: -0.1, y: 0 }, shape: { shape: 'BOX', dimensions: { x: 0.2, y: 0.2 } } },
            { position: { x: 0.1, y: 0 }, shape: { shape: 'BOX', dimensions: { x: 0.2, y: 0.2 } } },
          ],
        },
        body: { bodyType: 'dynamic', mass: 2 },
      },
      { position: { x: 0, y: 0 } },
    );
    compound.addToWorld({ physicsWorld: world } as any);
    compound.applyTorqueImpulse(0.1);
    expect(compound.angularVelocity).toBeCloseTo(3, 3);
  });

  it('angularVelocity is in rad/s: a body set spinning turns by that much per second', () => {
    const body = circle(1);
    body.angularVelocity = 2;
    expect(body.angularVelocity).toBeCloseTo(2, 6);
    for (let i = 0; i < 30; i++) {
      world.simulate(STEP);
    }
    expect(body.rotation).toBeCloseTo(1, 1);
  });

  it('a force at a point off the centre of mass also spins the body', () => {
    const body = circle(2);
    body.applyForce({ x: 0, y: 10 }, { x: 0.2, y: 0 });
    world.simulate(STEP);
    expect(body.linearVelocity.y).toBeGreaterThan(0);
    expect(body.angularVelocity).toBeGreaterThan(0);
    const kicked = circle(2);
    kicked.applyImpulse({ x: 0, y: 1 }, { x: 0.2, y: 0 });
    expect(kicked.angularVelocity).toBeGreaterThan(0);
  });

  it("takes a point's lever arm from the centre of mass, not from the shape's origin", () => {
    // a triangle whose centre of mass, (1/3, 1/3), is off its origin
    const triangle = factory.createRigidBody(
      {
        shape: { shape: 'POLYGON', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] },
        body: { bodyType: 'dynamic', mass: 1 },
      },
      { position: { x: 2, y: 3 } },
    );
    triangle.addToWorld({ physicsWorld: world } as any);
    const centre = { x: 2 + 1 / 3, y: 3 + 1 / 3 };
    triangle.applyImpulse({ x: 0, y: 1 }, centre);
    expect(triangle.angularVelocity).toBeCloseTo(0);
    expect(triangle.linearVelocity.y).toBeCloseTo(1);
    triangle.applyForce({ x: 0, y: 10 }, centre);
    world.simulate(STEP);
    expect(triangle.angularVelocity).toBeCloseTo(0);
    triangle.applyImpulse({ x: 0, y: 1 }, triangle.position);
    expect(triangle.angularVelocity).toBeLessThan(-0.1);
  });

  it('a static body ignores forces and impulses', () => {
    const body = factory.createRigidBody(
      { shape: { shape: 'BOX', dimensions: { x: 0.5, y: 0.5 } }, body: { bodyType: 'static', mass: 0 } },
      { position: { x: 0, y: 0 } },
    );
    body.addToWorld({ physicsWorld: world } as any);
    body.applyForce({ x: 10, y: 0 });
    body.applyImpulse({ x: 10, y: 0 });
    body.applyTorque(1);
    body.applyTorqueImpulse(1);
    world.simulate(STEP);
    expect(body.position).toEqual({ x: 0, y: 0 });
  });

  it('a force wakes a sleeping body', () => {
    const body = circle(2);
    body.sleep();
    expect(body.isSleeping).toBe(true);
    body.applyForce({ x: 10, y: 0 });
    expect(body.isSleeping).toBe(false);
    world.simulate(STEP);
    expect(body.linearVelocity.x).toBeGreaterThan(0);
  });
});
