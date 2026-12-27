import {
  Body2DOptions,
  BodyShape2DDescriptor,
  CharacterController2dOptions,
  IPhysicsBody2dComponentFactory,
  Pnt2,
  Point2,
  Shape2DDescriptor,
} from '@gg-web-engine/core';
import { ActiveEvents, ColliderDesc, RigidBodyDesc } from '@dimforge/rapier2d-compat';
import { Rapier2dRigidBodyComponent } from './components/rapier-2d-rigid-body.component';
import { Rapier2dTriggerComponent } from './components/rapier-2d-trigger.component';
import { Rapier2dCharacterControllerComponent } from './components/rapier-2d-character-controller.component';
import { Rapier2dWorldComponent } from './components/rapier-2d-world.component';
import { Rapier2dPhysicsTypeDocRepo } from './types';

const DEFAULT_CHARACTER_CONTROLLER_OPTIONS: Required<Omit<CharacterController2dOptions, 'radius' | 'centersDistance'>> =
  {
    offset: 0.01,
    maxStepHeight: 0.3,
    minStepWidth: 0.2,
    maxSlopeClimbAngleRad: (50 * Math.PI) / 180,
    snapToGroundDistance: 0.3,
    up: Pnt2.nY,
    ownCollisionGroups: 'all',
    interactWithCollisionGroups: 'all',
    pushMass: 80,
  };

/**
 * The Rapier 2D `IPhysicsBody2dComponentFactory` (`Rapier2dWorldComponent.factory`): builds Rapier
 * body and collider descriptors and wraps them in rigid bodies, triggers and character controllers;
 * the native objects are created when a component joins the world. Rigid bodies default to friction
 * 0.5, restitution 0.1 and the world's `mainCollisionGroup`. Character controllers default to
 * `offset` 0.01, `maxStepHeight` 0.3, `minStepWidth` 0.2, a 50° slope limit, `snapToGroundDistance`
 * 0.3, `up` along `-Y` (up on screen), `pushMass` 80, owning the main collision group and
 * interacting with all.
 */
export class Rapier2dFactory implements IPhysicsBody2dComponentFactory<Rapier2dPhysicsTypeDocRepo> {
  constructor(protected readonly world: Rapier2dWorldComponent) {}

  createRigidBody(
    descriptor: BodyShape2DDescriptor,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): Rapier2dRigidBodyComponent {
    const colliderDescr = this.createColliderDescr(descriptor.shape);
    return new Rapier2dRigidBodyComponent(
      this.world,
      colliderDescr,
      descriptor.shape,
      this.createRigidBodyDescr(descriptor.body, transform, colliderDescr),
      {
        friction: 0.5,
        restitution: 0.1,
        ownCollisionGroups: [this.world.mainCollisionGroup],
        interactWithCollisionGroups: [this.world.mainCollisionGroup],
        ccd: false,
        canSleep: true,
        ...descriptor.body,
      },
    );
  }

  createTrigger(
    descriptor: Shape2DDescriptor,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): Rapier2dTriggerComponent {
    const colliderDescr = this.createColliderDescr(descriptor);
    colliderDescr.forEach(c => {
      c.isSensor = true;
    });
    return new Rapier2dTriggerComponent(
      this.world,
      colliderDescr,
      descriptor,
      this.createRigidBodyDescr({ bodyType: 'static' }, transform),
    );
  }

  createCharacterController(
    options: CharacterController2dOptions,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): Rapier2dCharacterControllerComponent {
    const resolvedOptions: Required<CharacterController2dOptions> = {
      ...DEFAULT_CHARACTER_CONTROLLER_OPTIONS,
      ownCollisionGroups: [this.world.mainCollisionGroup],
      ...options,
    };
    const bodyDescr = RigidBodyDesc.kinematicPositionBased();
    const pos = transform?.position || Pnt2.O;
    const rot = transform?.rotation || 0;
    bodyDescr.setTranslation(pos.x, pos.y).setRotation(rot);
    return new Rapier2dCharacterControllerComponent(this.world, resolvedOptions, bodyDescr);
  }

  /**
   * Builds the Rapier collider descriptors for a shape: one per part of a `COMPOUND` (nested
   * compounds flattened, each part's offset and rotation composed into the outer frame), one for
   * any other shape. A `'POLYGON'` becomes a convex decomposition of its outline, a `'CONVEX_HULL'`
   * the hull of its vertices. Every descriptor has collision events on.
   * @throws Error when Rapier can't build the hull or decomposition, or for an unknown shape.
   */
  public createColliderDescr(descriptor: Shape2DDescriptor): ColliderDesc[] {
    let descrs: ColliderDesc[];
    switch (descriptor.shape) {
      case 'BOX':
        descrs = [ColliderDesc.cuboid(descriptor.dimensions.x / 2, descriptor.dimensions.y / 2)];
        break;
      case 'CIRCLE':
        descrs = [ColliderDesc.ball(descriptor.radius)];
        break;
      case 'CAPSULE':
        descrs = [ColliderDesc.capsule(descriptor.centersDistance / 2, descriptor.radius)];
        break;
      case 'CONVEX_HULL': {
        const points = new Float32Array(descriptor.vertices.length * 2);
        descriptor.vertices.forEach((v, i) => {
          points[i * 2] = v.x;
          points[i * 2 + 1] = v.y;
        });
        const colliderDesc = ColliderDesc.convexHull(points);
        if (!colliderDesc) {
          throw new Error('Rapier 2D: failed to build a convex hull for the given CONVEX_HULL vertices');
        }
        descrs = [colliderDesc];
        break;
      }
      case 'POLYGON': {
        const points = new Float32Array(descriptor.vertices.length * 2);
        descriptor.vertices.forEach((v, i) => {
          points[i * 2] = v.x;
          points[i * 2 + 1] = v.y;
        });
        const segments = new Uint32Array(descriptor.vertices.length * 2);
        descriptor.vertices.forEach((_, i) => {
          segments[i * 2] = i;
          segments[i * 2 + 1] = (i + 1) % descriptor.vertices.length;
        });
        const colliderDesc = ColliderDesc.convexDecomposition(points, segments);
        if (!colliderDesc) {
          throw new Error('Rapier 2D: failed to build a convex decomposition for the given POLYGON vertices');
        }
        descrs = [colliderDesc];
        break;
      }
      case 'COMPOUND': {
        const res: ColliderDesc[] = [];
        for (const item of descriptor.children) {
          const subDescrs = this.createColliderDescr(item.shape);
          subDescrs.forEach(d => {
            // a nested child's own offset is in its parent's frame, so it turns with the parent
            const p = Pnt2.add(item.position || Pnt2.O, Pnt2.rot(d.translation, item.rotation || 0));
            d.setTranslation(p.x, p.y);
            d.setRotation((item.rotation || 0) + d.rotation);
          });
          res.push(...subDescrs);
        }
        descrs = res;
        break;
      }
      default:
        throw new Error(`Shape "${(descriptor as any).shape}" not implemented for Rapier 2D`);
    }
    // Every collider (trigger sensors and ordinary rigid-body colliders alike) needs
    // COLLISION_EVENTS active so `Rapier2dWorldComponent.simulate()` can drain both sensor
    // overlap transitions (trigger enter/exit) and real contact start/stop transitions (rigid
    // body onCollisionStart/onCollisionEnd) from the same event queue - Rapier only needs one
    // side of a pair to have the flag set, but setting it universally here keeps every pair
    // covered regardless of which side is which.
    descrs.forEach(d => d.setActiveEvents(ActiveEvents.COLLISION_EVENTS));
    return descrs;
  }

  /**
   * Builds the Rapier body descriptor for body options at a pose. `bodyType` defaults to
   * `'dynamic'` when `options.mass` is non-zero, `'static'` otherwise. For a dynamic body the mass
   * (default 1 kg) is split evenly over `colliderDescr` with `ColliderDesc.setMass`, which also
   * scales the rotational inertia, and `ccd`/`canSleep` are applied; other body types ignore those
   * three options.
   * @param colliderDescr - the body's collider descriptors, which receive the mass.
   */
  public createRigidBodyDescr(
    options: Partial<Body2DOptions>,
    transform?: { position?: Point2; rotation?: number },
    colliderDescr: ColliderDesc[] = [],
  ): RigidBodyDesc {
    const pos = transform?.position || Pnt2.O;
    const rot = transform?.rotation || 0;
    let bodyDesc!: RigidBodyDesc;
    let bodyType = options.bodyType || (options.mass ? 'dynamic' : 'static');
    if (bodyType === 'static') {
      bodyDesc = RigidBodyDesc.fixed();
    } else if (bodyType === 'kinematic_pos') {
      bodyDesc = RigidBodyDesc.kinematicPositionBased();
    } else if (bodyType === 'kinematic_vel') {
      bodyDesc = RigidBodyDesc.kinematicVelocityBased();
    } else {
      bodyDesc = RigidBodyDesc.dynamic();
      // Mass goes on the collider(s), not `RigidBodyDesc.mass`: that field is extra mass added on
      // top of what the colliders derive from their area at density 1 (a 1 m circle alone weighs
      // π kg then), and it adds no rotational inertia. `ColliderDesc.setMass` makes the body weigh
      // exactly `mass`, with inertia derived from the shape at that mass. Split evenly across the
      // sub-colliders of a `COMPOUND` shape so the total is `mass`.
      const mass = options.mass || 1;
      colliderDescr.forEach(c => c.setMass(mass / colliderDescr.length));
      // Only a dynamic body can tunnel through geometry it crosses within a single step - see
      // `BodyOptions.ccd`'s own doc.
      bodyDesc.setCcdEnabled(!!options.ccd);
      bodyDesc.setCanSleep(options.canSleep !== false);
    }
    return bodyDesc.setTranslation(pos.x, pos.y).setRotation(rot);
  }
}
