import { Pnt2 } from '@gg-web-engine/core';
import { Bodies } from 'matter-js';
import { MatterFactory, MatterRigidBodyComponent, MatterWorldComponent } from '../../src';

describe('MatterRigidBodyComponent.bodyOptions', () => {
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

  it('reads back the mass/friction/restitution a dynamic body was actually created with', () => {
    const body = factory.createRigidBody(
      {
        shape: { shape: 'CIRCLE', radius: 0.2 },
        body: { bodyType: 'dynamic', mass: 5, friction: 0.3, restitution: 0.7 },
      },
      { position: { x: 0, y: 0 } },
    );
    body.addToWorld({ physicsWorld: world } as any);

    expect(body.bodyOptions.bodyType).toBe('dynamic');
    expect(body.bodyOptions.mass).toBe(5);
    expect(body.bodyOptions.friction).toBe(0.3);
    expect(body.bodyOptions.restitution).toBe(0.7);
    expect(body.bodyOptions.ccd).toBe(false);
  });

  it('echoes the originally-requested bodyType/ccd even though matter-js degrades both', () => {
    const body = factory.createRigidBody(
      {
        shape: { shape: 'BOX', dimensions: { x: 0.5, y: 0.5 } },
        body: { bodyType: 'kinematic_pos', mass: 1, ccd: true },
      },
      { position: { x: 0, y: 0 } },
    );

    expect(body.bodyOptions.bodyType).toBe('kinematic_pos');
    expect(body.bodyOptions.ccd).toBe(true);
  });

  it('reports a trigger, and its clone, as a static body of mass 0', () => {
    const trigger = factory.createTrigger({ shape: 'BOX', dimensions: { x: 1, y: 1 } });
    for (const t of [trigger, trigger.clone()]) {
      expect(t.nativeBody.isStatic).toBe(true);
      expect(t.bodyType).toBe('static');
      expect(t.bodyOptions.bodyType).toBe('static');
      expect(t.bodyOptions.mass).toBe(0);
    }
  });

  it('takes the body type of a native body it wraps when given none', () => {
    const wrap = (isStatic: boolean) =>
      new MatterRigidBodyComponent(Bodies.rectangle(0, 0, 20, 20, { isStatic }), {
        shape: 'BOX',
        dimensions: { x: 0.2, y: 0.2 },
      });
    expect(wrap(true).bodyType).toBe('static');
    expect(wrap(true).bodyOptions.mass).toBe(0);
    expect(wrap(false).bodyType).toBe('dynamic');
  });

  it('reflects a mutated ownCollisionGroups/interactWithCollisionGroups live', () => {
    const body = factory.createRigidBody(
      { shape: { shape: 'CIRCLE', radius: 0.2 }, body: { bodyType: 'static', mass: 0 } },
      { position: { x: 0, y: 0 } },
    );

    body.ownCollisionGroups = [3];
    body.interactWithCollisionGroups = [5, 6];

    expect(body.bodyOptions.ownCollisionGroups).toEqual([3]);
    expect(body.bodyOptions.interactWithCollisionGroups).toEqual([5, 6]);
  });
});

describe('MatterRigidBodyComponent.rotation', () => {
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

  it('rotates via Body.setAngle, preserving angular velocity and actually rotating the vertices', () => {
    const body = factory.createRigidBody(
      { shape: { shape: 'BOX', dimensions: { x: 0.4, y: 0.2 } }, body: { bodyType: 'dynamic', mass: 1 } },
      { position: { x: 0, y: 0 } },
    );
    body.addToWorld({ physicsWorld: world } as any);

    body.rotation = Math.PI / 2;
    world.simulate(60);

    expect(body.rotation).toBeCloseTo(Math.PI / 2);
    expect(body.angularVelocity).toBeCloseTo(0);

    // A 0.4x0.2 m box rotated 90 degrees should report swapped width/height bounds - proof the
    // underlying vertices were actually rotated, not just the `.angle` field bumped. The native
    // body is in matter-js's own units (100 per meter), so the bounds read 20 by 40.
    const width = body.nativeBody.bounds.max.x - body.nativeBody.bounds.min.x;
    const height = body.nativeBody.bounds.max.y - body.nativeBody.bounds.min.y;
    expect(width).toBeCloseTo(20);
    expect(height).toBeCloseTo(40);
  });
});

describe('MatterRigidBodyComponent.clone', () => {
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

  it('copies shape, transform and body options into an independent native body', () => {
    const body = factory.createRigidBody(
      {
        shape: { shape: 'BOX', dimensions: { x: 0.4, y: 0.2 } },
        body: { bodyType: 'dynamic', mass: 5, friction: 0.3, restitution: 0.7, canSleep: false },
      },
      { position: { x: 3, y: 4 }, rotation: 0.5 },
    );
    body.ownCollisionGroups = [2];
    body.interactWithCollisionGroups = [3];

    const clone = body.clone();

    expect(clone.nativeBody).not.toBe(body.nativeBody);
    expect(clone.shape).toEqual(body.shape);
    expect(clone.position.x).toBeCloseTo(3);
    expect(clone.position.y).toBeCloseTo(4);
    expect(clone.rotation).toBeCloseTo(0.5);
    expect(clone.bodyOptions).toEqual(body.bodyOptions);

    clone.position = { x: 10, y: 10 };
    expect(body.position.x).toBeCloseTo(3);
  });

  it('clones a body that is already in a world, and the clone can be added too', () => {
    const body = factory.createRigidBody(
      { shape: { shape: 'CIRCLE', radius: 0.2 }, body: { bodyType: 'dynamic', mass: 1 } },
      { position: { x: 0, y: 0 } },
    );
    body.addToWorld({ physicsWorld: world } as any);

    const clone = body.clone();
    clone.addToWorld({ physicsWorld: world } as any);

    expect(world.matterWorld!.bodies).toContain(clone.nativeBody);
    expect(world.matterWorld!.bodies).toContain(body.nativeBody);
  });

  it('keeps a static body static', () => {
    const floor = factory.createRigidBody(
      { shape: { shape: 'BOX', dimensions: { x: 10, y: 1 } }, body: { bodyType: 'static' } },
      { position: { x: 0, y: 5 } },
    );

    const clone = floor.clone();

    expect(clone.nativeBody.isStatic).toBe(true);
    expect(clone.bodyOptions.bodyType).toBe('static');
  });

  it('clones a compound body', () => {
    const body = factory.createRigidBody(
      {
        shape: {
          shape: 'COMPOUND',
          children: [
            { shape: { shape: 'BOX', dimensions: { x: 0.2, y: 0.2 } }, position: { x: -0.2, y: 0 } },
            { shape: { shape: 'CIRCLE', radius: 0.1 }, position: { x: 0.2, y: 0 } },
          ],
        },
        body: { bodyType: 'dynamic', mass: 2 },
      },
      { position: { x: 0, y: 0 } },
    );

    const clone = body.clone();

    expect(clone.nativeBody.parts.length).toBe(body.nativeBody.parts.length);
    expect(clone.bodyOptions.mass).toBeCloseTo(2);
  });
});

describe('MatterRigidBodyComponent on a static surface', () => {
  let world: MatterWorldComponent;
  let factory: MatterFactory;
  const ggWorld = () => ({ physicsWorld: world }) as any;
  const step = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) world.simulate(1000 / 60);
  };

  beforeEach(async () => {
    world = new MatterWorldComponent();
    factory = new MatterFactory(world);
    await world.init();
  });

  afterEach(() => {
    world.dispose();
  });

  // matter-js combines a pair's friction as the smaller one and its restitution as the larger one,
  // so a static surface decides both as often as the body on it

  it('lets a body slide on a static floor with friction 0 without slowing down', () => {
    const floor = factory.createRigidBody(
      { shape: { shape: 'BOX', dimensions: { x: 40, y: 1 } }, body: { bodyType: 'static', friction: 0 } },
      { position: { x: 0, y: 0.5 } },
    );
    floor.addToWorld(ggWorld());
    const box = factory.createRigidBody(
      { shape: { shape: 'BOX', dimensions: { x: 0.5, y: 0.5 } }, body: { bodyType: 'dynamic', mass: 1, friction: 0.5 } },
      { position: { x: -10, y: -0.26 } },
    );
    box.nativeBody.frictionAir = 0;
    box.addToWorld(ggWorld());
    step(0.5);
    box.linearVelocity = { x: 3, y: 0 };
    step(1);
    expect(box.linearVelocity.x).toBeGreaterThan(2.9);
  });

  it('bounces a body off a static floor with restitution 1', () => {
    const floor = factory.createRigidBody(
      { shape: { shape: 'BOX', dimensions: { x: 40, y: 1 } }, body: { bodyType: 'static', restitution: 1 } },
      { position: { x: 0, y: 0.5 } },
    );
    floor.addToWorld(ggWorld());
    const ball = factory.createRigidBody(
      { shape: { shape: 'CIRCLE', radius: 0.2 }, body: { bodyType: 'dynamic', mass: 1, restitution: 0 } },
      { position: { x: 0, y: -1 } },
    );
    ball.addToWorld(ggWorld());
    let fastestUp = 0;
    for (let i = 0; i < 90; i++) {
      world.simulate(1000 / 60);
      fastestUp = Math.max(fastestUp, -ball.linearVelocity.y);
    }
    // it hits the floor at about 4 m/s (0.8 m of fall)
    expect(fastestUp).toBeGreaterThan(2);
  });
});

describe('MatterFactory shapes', () => {
  const factory = new MatterFactory(new MatterWorldComponent());
  const box = (x: number, y: number) => ({ shape: 'BOX' as const, dimensions: { x, y } });

  it('puts the centre of mass of a static COMPOUND at its centroid, as for a dynamic one', () => {
    // a 1 x 1 box at the origin and a 3 x 1 box at x = 2.5: the centroid is at (3 * 2.5) / 4
    const shape = {
      shape: 'COMPOUND' as const,
      children: [{ shape: box(1, 1) }, { shape: box(3, 1), position: { x: 2.5, y: 0 } }],
    };
    for (const bodyType of ['static', 'dynamic'] as const) {
      const body = factory.createRigidBody({ shape, body: { bodyType, mass: 1 } }, { position: { x: 4, y: 0 } });
      expect(body.centreOfMass.x).toBeCloseTo(1.875);
      expect(body.centreOfMass.y).toBeCloseTo(0);
      expect(body.position.x).toBeCloseTo(4);
      expect(body.nativeBody.isStatic).toBe(bodyType === 'static');
    }
  });

  it('refuses a concave POLYGON so small that matter-js drops all of its parts, saying why', () => {
    // a 3 cm L: each convex part is under the 0.001 m² matter-js keeps
    const tinyL = [
      { x: 0, y: 0 },
      { x: 0.03, y: 0 },
      { x: 0.03, y: 0.01 },
      { x: 0.01, y: 0.01 },
      { x: 0.01, y: 0.03 },
      { x: 0, y: 0.03 },
    ];
    const shape = { shape: 'POLYGON' as const, vertices: tinyL };
    expect(() => factory.createRigidBody({ shape, body: { bodyType: 'dynamic', mass: 1 } })).toThrow(
      /POLYGON too small.*0\.001 m²/,
    );
  });
});

describe('MatterFactory capsule rigid body', () => {
  it('applies body options to a capsule, like every other shape', async () => {
    const world = new MatterWorldComponent();
    await world.init();
    const capsule = new MatterFactory(world).createRigidBody(
      {
        shape: { shape: 'CAPSULE', radius: 0.5, centersDistance: 1 },
        body: { bodyType: 'dynamic', mass: 3, friction: 0.2 },
      },
      { position: { x: 0, y: 0 } },
    );

    expect(capsule.nativeBody.mass).toBeCloseTo(3);
    expect(capsule.nativeBody.friction).toBe(0.2);
    world.dispose();
  });
});
