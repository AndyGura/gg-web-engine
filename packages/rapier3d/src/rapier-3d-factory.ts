import {
  Body3DOptions,
  BodyShape3DDescriptor,
  CharacterController3dOptions,
  getCylinderRadii,
  IPhysicsBody3dComponentFactory,
  Pnt3,
  Point3,
  Point4,
  Qtrn,
  Shape3DDescriptor,
  warnIfMeshTrigger,
} from '@gg-web-engine/core';
import { ActiveEvents, ColliderDesc, HalfSpace, Quaternion, RigidBodyDesc, Vector3 } from '@dimforge/rapier3d-compat';
import { Rapier3dRigidBodyComponent } from './components/rapier-3d-rigid-body.component';
import { Rapier3dTriggerComponent } from './components/rapier-3d-trigger.component';
import { Rapier3dRaycastVehicleComponent } from './components/rapier-3d-raycast-vehicle.component';
import { Rapier3dCharacterControllerComponent } from './components/rapier-3d-character-controller.component';
import { Rapier3dWorldComponent } from './components/rapier-3d-world.component';
import { Rapier3dPhysicsTypeDocRepo } from './types';

const DEFAULT_CHARACTER_CONTROLLER_OPTIONS: Required<Omit<CharacterController3dOptions, 'radius' | 'centersDistance'>> =
  {
    offset: 0.01,
    maxStepHeight: 0.3,
    minStepWidth: 0.2,
    maxSlopeClimbAngleRad: (50 * Math.PI) / 180,
    snapToGroundDistance: 0.3,
    up: Pnt3.Z,
    ownCollisionGroups: 'all',
    interactWithCollisionGroups: 'all',
    // used by `Rapier3dCharacterControllerComponent`'s own hand-rolled `pushDynamicBodies`, not by
    // Rapier's `setCharacterMass`/`setApplyImpulsesToDynamicBodies` (see its `addToWorld`)
    pushMass: 80,
  };

/**
 * The Rapier 3D `IPhysicsBody3dComponentFactory` (`Rapier3dWorldComponent.factory`): builds Rapier
 * body and collider descriptors and wraps them in rigid bodies, triggers, raycast vehicles and
 * character controllers; the native objects are created when a component joins the world. Shapes
 * are Z-up: capsules, cylinders and cones are turned to lie along `Z`, and a `'PLANE'` is a
 * half-space below the body's local XY plane. Rigid bodies default to friction 0.5, restitution 0.1
 * and the world's `mainCollisionGroup`. Character controllers default to `offset` 0.01,
 * `maxStepHeight` 0.3, `minStepWidth` 0.2, a 50° slope limit, `snapToGroundDistance` 0.3, `up`
 * along `+Z`, `pushMass` 80, owning the main collision group and interacting with all.
 */
export class Rapier3dFactory implements IPhysicsBody3dComponentFactory<Rapier3dPhysicsTypeDocRepo> {
  constructor(protected readonly world: Rapier3dWorldComponent) {}

  createRigidBody(
    descriptor: BodyShape3DDescriptor,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): Rapier3dRigidBodyComponent {
    // `Rapier3dRigidBodyComponent.onCollisionStart`/`onCollisionEnd` are backed by Rapier's own
    // collision-event queue (drained centrally by `Rapier3dWorldComponent.simulate`), which only
    // reports a contact pair when *at least one* of its two colliders has `COLLISION_EVENTS` active
    // (triggers already set this on their own sensor collider - see `createTrigger` below - but an
    // ordinary rigid-body-vs-rigid-body contact needs it here too, since neither side had it before).
    const colliderDescr = this.createColliderDescr(descriptor.shape);
    colliderDescr.forEach(c => c.setActiveEvents(ActiveEvents.COLLISION_EVENTS));
    return new Rapier3dRigidBodyComponent(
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
    descriptor: Shape3DDescriptor,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): Rapier3dTriggerComponent {
    warnIfMeshTrigger(descriptor);
    const colliderDescr = this.createColliderDescr(descriptor);
    colliderDescr.forEach(c => {
      c.isSensor = true;
      c.setActiveEvents(ActiveEvents.COLLISION_EVENTS);
    });
    return new Rapier3dTriggerComponent(
      this.world,
      colliderDescr,
      descriptor,
      this.createRigidBodyDescr({ bodyType: 'static' }, transform),
    );
  }

  createRaycastVehicle(chassis: Rapier3dRigidBodyComponent): Rapier3dRaycastVehicleComponent {
    return new Rapier3dRaycastVehicleComponent(this.world, chassis);
  }

  createCharacterController(
    options: CharacterController3dOptions,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): Rapier3dCharacterControllerComponent {
    const resolvedOptions: Required<CharacterController3dOptions> = {
      ...DEFAULT_CHARACTER_CONTROLLER_OPTIONS,
      ownCollisionGroups: [this.world.mainCollisionGroup],
      ...options,
    };
    const bodyDescr = RigidBodyDesc.kinematicPositionBased();
    const pos = transform?.position || Pnt3.O;
    const rot = transform?.rotation || Qtrn.O;
    bodyDescr.setTranslation(pos.x, pos.y, pos.z).setRotation(new Quaternion(rot.x, rot.y, rot.z, rot.w));
    return new Rapier3dCharacterControllerComponent(this.world, resolvedOptions, bodyDescr);
  }

  /**
   * Builds the Rapier collider descriptors for a shape: one per part of a `COMPOUND` (nested
   * compounds flattened, each part's offset and rotation composed into the outer frame), one for
   * any other shape. A cylinder with different X and Y radii is approximated by a 32-segment
   * convex hull; a `'MESH'` becomes a triangle mesh. `createRigidBody` and `createTrigger` turn on
   * collision events on the result.
   * @throws Error for a shape this factory has no collider for.
   */
  public createColliderDescr(descriptor: Shape3DDescriptor): ColliderDesc[] {
    const yToZUp = Qtrn.rotAround(Qtrn.O, Pnt3.X, Math.PI / 2);
    switch (descriptor.shape) {
      case 'PLANE':
        // ColliderDesc has no halfspace() shortcut in this build, but takes the shape itself
        return [new ColliderDesc(new HalfSpace(new Vector3(0, 0, 1)))];
      case 'BOX':
        return [
          ColliderDesc.cuboid(descriptor.dimensions.x / 2, descriptor.dimensions.y / 2, descriptor.dimensions.z / 2),
        ];
      case 'CAPSULE':
        const capsule = ColliderDesc.capsule(descriptor.centersDistance / 2, descriptor.radius);
        capsule.setRotation(new Quaternion(yToZUp.x, yToZUp.y, yToZUp.z, yToZUp.w));
        return [capsule];
      case 'CYLINDER': {
        const { radiusX, radiusY } = getCylinderRadii(descriptor);
        if (radiusX === radiusY) {
          const cylinder = ColliderDesc.cylinder(descriptor.height / 2, radiusX);
          cylinder.setRotation(new Quaternion(yToZUp.x, yToZUp.y, yToZUp.z, yToZUp.w));
          return [cylinder];
        }
        // Rapier/parry has no native elliptical-radius primitive (unlike Bullet's
        // btCylinderShapeZ, which takes independent X/Y half-extents) - approximate with a
        // convex hull over the two elliptical end-cap rings instead.
        const ellipseSegments = 32;
        const halfHeight = descriptor.height / 2;
        const vertices: number[] = [];
        for (let i = 0; i < ellipseSegments; i++) {
          const angle = (i / ellipseSegments) * Math.PI * 2;
          const x = radiusX * Math.cos(angle);
          const y = radiusY * Math.sin(angle);
          vertices.push(x, y, -halfHeight, x, y, halfHeight);
        }
        return [ColliderDesc.convexHull(new Float32Array(vertices))!];
      }
      case 'CONE':
        const cone = ColliderDesc.cone(descriptor.height / 2, descriptor.radius);
        cone.setRotation(new Quaternion(yToZUp.x, yToZUp.y, yToZUp.z, yToZUp.w));
        return [cone];
      case 'SPHERE':
        return [ColliderDesc.ball(descriptor.radius)];
      case 'COMPOUND':
        const res: ColliderDesc[] = [];
        for (const item of descriptor.children) {
          const subDescr = this.createColliderDescr(item.shape);
          subDescr.forEach(d => {
            // a nested child's own offset is in its parent's frame, so it turns with the parent
            const p = Pnt3.add(item.position || Pnt3.O, Pnt3.rot(d.translation, item.rotation || Qtrn.O));
            const r = Qtrn.combineRotations(item.rotation || Qtrn.O, d.rotation);
            d.setTranslation(p.x, p.y, p.z);
            d.setRotation(new Quaternion(r.x, r.y, r.z, r.w));
          });
          res.push(...subDescr);
        }
        return res;
      case 'CONVEX_HULL':
        return [
          ColliderDesc.convexHull(
            new Float32Array(
              descriptor.vertices
                .map(p => [p.x, p.y, p.z])
                .reduce((acc, curVal) => {
                  return acc.concat(curVal);
                }, []),
            ),
          )!,
        ];
      case 'MESH':
        return [
          ColliderDesc.trimesh(
            new Float32Array(
              descriptor.vertices
                .map(p => [p.x, p.y, p.z])
                .reduce((acc, curVal) => {
                  return acc.concat(curVal);
                }, []),
            ),
            new Uint32Array(
              descriptor.faces.reduce((acc, curVal) => {
                return acc.concat(curVal);
              }, [] as number[]),
            ),
          ),
        ];
    }
    throw new Error(`Shape "${(descriptor as any).shape}" not implemented for Rapier 3D`);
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
    options: Partial<Body3DOptions>,
    transform?: { position?: Point3; rotation?: Point4 },
    colliderDescr: ColliderDesc[] = [],
  ): RigidBodyDesc {
    const pos = transform?.position || Pnt3.O;
    const rot = transform?.rotation || Qtrn.O;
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
      // Mass is set on the collider(s) (`ColliderDesc.setMass`), not as `RigidBodyDesc.mass` -
      // that field is "additional" mass layered on top of whatever the colliders themselves
      // contribute (see its own doc: "the total mass of the rigid-body is equal to the sum of this
      // additional mass and the mass computed from the colliders"), and critically, additional mass
      // contributes no extra rotational inertia of its own - it behaves like a point mass exactly at
      // the body's center of mass. Setting it there instead of on the collider(s) used to leave every
      // dynamic body's rotational inertia derived from the collider's un-scaled default density (1),
      // regardless of how large `options.mass` actually was - correct enough for the many demos that
      // never depend on rotational dynamics, but confirmed to visibly break `Rapier3dRaycastVehicleComponent`:
      // a heavy (mass: 800) chassis with a barely-there (~4kg, density-1-derived) rotational inertia
      // spun wildly on any steering input (huge angular acceleration for a given torque, since inertia
      // is what resists it) while still translating at a realistic, correctly-scaled 800kg pace.
      // `setMass` instead asks Rapier to auto-derive inertia from the shape *scaled to that mass*, the
      // same computation an un-overridden default density would produce, just correctly sized. Split
      // evenly across every sub-collider of a `COMPOUND` shape here, so the sum equals the requested
      // total mass; `Rapier3dRigidBodyComponent.addToWorld` re-spreads it by each native collider's
      // volume and moves the centre of mass to the body origin (see `applyMassProperties`).
      const mass = options.mass || 1;
      const perColliderMass = mass / (colliderDescr.length || 1);
      colliderDescr.forEach(c => c.setMass(perColliderMass));
      // Only a dynamic body can tunnel through geometry it crosses within a single step - a fixed
      // or kinematic body is never the one doing the moving-too-fast-to-detect part of that, so CCD
      // is meaningless for either (see `BodyOptions.ccd`'s own doc).
      bodyDesc.setCcdEnabled(!!options.ccd);
      bodyDesc.setCanSleep(options.canSleep !== false);
    }
    return bodyDesc.setTranslation(pos.x, pos.y, pos.z).setRotation(new Quaternion(rot.x, rot.y, rot.z, rot.w));
  }
}
