import {
  Body3DOptions,
  BodyShape3DDescriptor,
  BodyType,
  CharacterController3dOptions,
  getCylinderRadii,
  IPhysicsBody3dComponentFactory,
  meshShapeArrays,
  Pnt3,
  Point3,
  Point4,
  Qtrn,
  Shape3DDescriptor,
  warnIfMeshTrigger,
  warnOnce,
} from '@gg-web-engine/core';
import Ammo from './ammo.js/ammo';
import { AmmoRigidBodyComponent } from './components/ammo-rigid-body.component';
import { AmmoTriggerComponent, shapeHasConcave } from './components/ammo-trigger.component';
import { AmmoWorldComponent } from './components/ammo-world.component';
import { AmmoPhysicsTypeDocRepo } from './types';
import { AmmoRaycastVehicleComponent } from './components/ammo-raycast-vehicle.component';
import { AmmoCharacterControllerComponent } from './components/ammo-character-controller.component';
import { discardShape, ownShape, useShape } from './owned-shapes';

/** btCollisionObject::CF_STATIC_OBJECT - not exposed as a numeric constant by the Ammo.js embind
 * bindings (only as the string-keyed `btCollisionObject_CollisionFlags` type), same reason this
 * package inlines `CF_KINEMATIC_OBJECT`/`CF_CHARACTER_OBJECT`/`CF_NO_CONTACT_RESPONSE` elsewhere
 * (see `AmmoCharacterControllerComponent`'s own doc on `CF_CHARACTER_OBJECT`). */
const CF_STATIC_OBJECT = 1;
/** btCollisionObject::CF_KINEMATIC_OBJECT - see `CF_STATIC_OBJECT`'s doc above. Marks a body as
 * position-driven and immovable by forces/collisions of its own, without the "two immovable
 * objects never need a real collision response" broadphase shortcuts `CF_STATIC_OBJECT` implies -
 * Bullet still lets a kinematic body push/wake the dynamic bodies it moves into, which is the
 * entire reason `BodyOptions.kinematic_pos`/`kinematic_vel` exist as distinct from `static`. */
const CF_KINEMATIC_OBJECT = 2;
/** btCollisionObject::DISABLE_DEACTIVATION - an activation *state* (`setActivationState`, not a
 * collision *flag*), reused from `AmmoRaycastVehicleComponent`'s own identical inline use on its
 * chassis body. A kinematic body's transform is moved entirely by this adapter's own `position`/
 * `rotation` writes (see `AmmoBodyComponent`'s setters) - Bullet's own inactivity-based sleep
 * logic has no way to know those writes are still happening and would otherwise eventually freeze
 * the body (and anything resting on it) mid-move, so kinematic bodies must never be allowed to
 * sleep at all. */
const DISABLE_DEACTIVATION = 4;

/**
 * The Ammo.js (Bullet) `IPhysicsBody3dComponentFactory` (`AmmoWorldComponent.factory`): builds
 * Bullet collision shapes and wraps them in rigid bodies (`btRigidBody`), triggers
 * (`btPairCachingGhostObject`), raycast vehicles and character controllers. Shapes are Z-up:
 * capsules, cylinders and cones use Bullet's `Z` variants, and a `'PLANE'` is the XY plane with its
 * normal along `+Z`.
 */
export class AmmoFactory implements IPhysicsBody3dComponentFactory<AmmoPhysicsTypeDocRepo> {
  /**
   * The triangle count from which a `MESH` shape's BVH is built without quantized AABB compression:
   * a compressed node keeps a triangle's index in 21 bits (Bullet's `MAX_NUM_PARTS_IN_BITS` is 10).
   */
  static readonly MAX_QUANTIZED_BVH_TRIANGLES = 1 << 21;

  constructor(protected readonly world: AmmoWorldComponent) {}

  createRigidBody(
    descriptor: BodyShape3DDescriptor,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): AmmoRigidBodyComponent {
    return this.createRigidBodyFromShape(
      this.createShape(descriptor.shape),
      descriptor.shape,
      descriptor.body,
      transform,
    );
  }

  createTrigger(
    descriptor: Shape3DDescriptor,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): AmmoTriggerComponent {
    warnIfMeshTrigger(descriptor);
    if (shapeHasConcave(descriptor)) {
      // see AmmoTriggerComponent.checkOverlaps(), case 2
      warnOnce(
        'Ammo: Bullet has no collision test between two concave shapes, so a trigger whose shape ' +
          'contains a MESH or PLANE reports a MESH or PLANE body (level geometry, terrain, a ground ' +
          'plane) whenever their bounding boxes overlap, not only when their surfaces cross.',
      );
    }
    return this.createTriggerFromShape(this.createShape(descriptor), descriptor, transform);
  }

  createRaycastVehicle(chassis: AmmoRigidBodyComponent): AmmoRaycastVehicleComponent {
    return new AmmoRaycastVehicleComponent(this.world, chassis);
  }

  createCharacterController(
    options: CharacterController3dOptions,
    transform?: {
      position?: Point3;
      rotation?: Point4;
    },
  ): AmmoCharacterControllerComponent {
    return new AmmoCharacterControllerComponent(this.world, options, transform);
  }

  protected createShape(descriptor: Shape3DDescriptor): Ammo.btCollisionShape {
    let shape!: Ammo.btCollisionShape;
    switch (descriptor.shape) {
      // Bullet's shape constructors copy their vectors, and `addChildShape` its transform
      case 'PLANE': {
        const normal = new Ammo.btVector3(0, 0, 1);
        shape = new Ammo.btStaticPlaneShape(normal, 0);
        Ammo.destroy(normal);
        break;
      }
      case 'BOX': {
        const halfExtents = new Ammo.btVector3(
          descriptor.dimensions.x / 2,
          descriptor.dimensions.y / 2,
          descriptor.dimensions.z / 2,
        );
        shape = new Ammo.btBoxShape(halfExtents);
        Ammo.destroy(halfExtents);
        break;
      }
      case 'CAPSULE':
        shape = new Ammo.btCapsuleShapeZ(descriptor.radius, descriptor.centersDistance);
        break;
      case 'CYLINDER': {
        const { radiusX, radiusY } = getCylinderRadii(descriptor);
        const halfExtents = new Ammo.btVector3(radiusX, radiusY, descriptor.height / 2);
        shape = new Ammo.btCylinderShapeZ(halfExtents);
        Ammo.destroy(halfExtents);
        break;
      }
      case 'CONE':
        shape = new Ammo.btConeShapeZ(descriptor.radius, descriptor.height);
        break;
      case 'SPHERE':
        shape = new Ammo.btSphereShape(descriptor.radius);
        break;
      case 'COMPOUND':
        let cs: Ammo.btCompoundShape = new Ammo.btCompoundShape();
        const childShapes: Ammo.btCollisionShape[] = [];
        try {
          for (const item of descriptor.children) {
            const subShape = this.createShape(item.shape);
            childShapes.push(subShape);
            const subShapeTransform = AmmoFactory.newTransform(item.position, item.rotation);
            cs.addChildShape(subShapeTransform, subShape);
            Ammo.destroy(subShapeTransform);
          }
        } catch (e) {
          // a child that can't be built: no body will ever own the children built before it
          Ammo.destroy(cs);
          childShapes.forEach(discardShape);
          throw e;
        }
        shape = cs;
        ownShape(cs, { children: childShapes });
        break;
      case 'CONVEX_HULL':
        const s = new Ammo.btConvexHullShape();
        const tmpVector = new Ammo.btVector3();
        for (const v of descriptor.vertices) {
          tmpVector.setValue(v.x, v.y, v.z);
          s.addPoint(tmpVector);
        }
        Ammo.destroy(tmpVector);
        s.recalcLocalAabb();
        shape = s;
        break;
      case 'MESH': {
        // the descriptor is indexed already: each vertex goes in once, in order, and each face by
        // its indices. `addTriangle` with welding searched every earlier vertex for each corner
        // (quadratic in the vertex count); without it, it stored three vertices per triangle
        const { positions, indices } = meshShapeArrays(descriptor);
        if (indices.length === 0) {
          // with no triangles, Bullet's BVH build writes out of bounds and then overflows the stack
          throw new Error('A MESH shape needs at least one face for Ammo.js');
        }
        const mesh = new Ammo.btTriangleMesh(true, true);
        const vertex = new Ammo.btVector3();
        for (let i = 0; i < positions.length; i += 3) {
          vertex.setValue(positions[i], positions[i + 1], positions[i + 2]);
          mesh.findOrAddVertex(vertex, false);
        }
        Ammo.destroy(vertex);
        for (let i = 0; i < indices.length; i += 3) {
          mesh.addTriangleIndices(indices[i], indices[i + 1], indices[i + 2]);
        }
        // quantized AABB compression: a quarter of the BVH's memory, for a static mesh at no cost in
        // collisions (the quantized boxes only grow, the triangles are tested exactly). Its nodes
        // keep a triangle's index in 21 bits, the rest naming the mesh part: from 2^21 triangles
        // on, Bullet would read parts that don't exist, so a mesh that big gets the full-size BVH
        shape = new Ammo.btBvhTriangleMeshShape(
          mesh,
          indices.length / 3 < AmmoFactory.MAX_QUANTIZED_BVH_TRIANGLES,
          true,
        );
        ownShape(shape, { mesh });
        break;
      }
      default:
        throw new Error(`Shape "${(descriptor as any).shape}" not implemented for Ammo.js`);
    }
    if (descriptor.shape !== 'COMPOUND' && descriptor.shape !== 'MESH') {
      ownShape(shape);
    }
    if (descriptor.collisionMargin !== undefined) {
      shape.setMargin(descriptor.collisionMargin);
    }
    return shape;
  }

  /**
   * Builds a `btRigidBody` around an already-built Bullet shape and wraps it. `createRigidBody`
   * calls it with a shape built from the descriptor; call it directly to share one native shape
   * between bodies. A shape this factory built from a descriptor (for `createRigidBody`,
   * `createTrigger`) is freed once the last native body built on it is destroyed - a clone shares
   * its original's, and so does a body given it here. A shape built by the caller stays the
   * caller's: no body frees it.
   *
   * `bodyType` defaults to `'dynamic'` when `options.mass` is non-zero, `'static'` otherwise. A
   * dynamic body weighs `options.mass`, 1 kg when it is left out or 0; a body of any other type has
   * mass 0. `options` is only read. Friction and restitution default to Bullet's 0.5 and 0. Kinematic
   * bodies, and dynamic ones with `canSleep: false`, never deactivate. `ccd` (dynamic bodies only) uses
   * Bullet's swept-sphere CCD, sized from the body's bounding box. Rolling and spinning friction are
   * fixed at 0.05.
   * @param shapeDescr - the descriptor `nativeShape` was built from, kept as the body's `shape`.
   * @param transform - the starting pose; the origin and identity rotation when left out.
   */
  public createRigidBodyFromShape(
    nativeShape: Ammo.btCollisionShape,
    shapeDescr: Shape3DDescriptor,
    options: Partial<Body3DOptions>,
    transform?: { position?: Point3; rotation?: Point4 },
  ): AmmoRigidBodyComponent {
    const bodyType: BodyType = options.bodyType ?? (options.mass ? 'dynamic' : 'static');
    const mass = bodyType === 'dynamic' ? options.mass || 1 : 0;
    const ammoTransform = AmmoFactory.newTransform(transform?.position, transform?.rotation);
    // lives as long as the body: AmmoRigidBodyComponent.dispose() frees it
    const motionState = new Ammo.btDefaultMotionState(ammoTransform);
    Ammo.destroy(ammoTransform);
    const localInertia = new Ammo.btVector3(0, 0, 0);
    nativeShape.calculateLocalInertia(mass, localInertia);
    // btRigidBody copies what it needs from the construction info and the inertia vector
    const environmentBodyCI = new Ammo.btRigidBodyConstructionInfo(mass, motionState, nativeShape, localInertia);
    if (options.friction !== undefined) {
      environmentBodyCI.set_m_friction(options.friction);
    }
    // Rolling friction (resistance to *spinning*, e.g. what eventually settles a rolling ball) is a
    // physically distinct quantity from sliding friction (resistance to *translating* across a
    // surface) and needs its own, much smaller, independent default - reusing `options.friction`
    // here (a real, shipped bug: this used to read `set_m_rollingFriction(options.friction)`) made
    // every dynamic body's rolling friction match its sliding friction, and at a typical
    // `options.friction` of 0.5 (`defaultBodyOptions`, see `Gg3dLevelLoader`) that was high enough to
    // kill a rolling sphere's spin within a handful of ticks - not just too fast a *decay*, either:
    // the same manifold's rolling-friction constraint was damping out the spin-inducing torque within
    // the very same solver step sliding friction generated it, so a sphere given pure linear velocity
    // and left to slide on a static floor looked like it could never pick up any spin from friction at
    // all (confirmed empirically both ways: reverting only this line reproduced "friction never spins
    // the ball up"; a small nonzero value on its own, no other change, restored natural spin-up).
    //
    // The right *magnitude* for that small value took two rounds to find, both confirmed empirically
    // by giving a resting sphere realistic rolling-without-slipping linear+angular velocity and
    // measuring how many simulated seconds it took to coast to a stop on a static floor: `0.02`
    // (tried first) undershot badly - 8+ simulated seconds to settle, effectively "never stops" for a
    // room this size, since it bounces off several walls first. `0.05` settles the same push in
    // 2-3.5s - long enough to feel like real rolling momentum, short enough to actually come to rest
    // during a normal play session. (Sanity-checked across a spread of values 0.02-0.2: below ~0.03 is
    // "never stops", above ~0.5 - the old, reused-from-`options.friction` value - is "stops almost
    // instantly"; several points in between logged similar 2-3.5s settle times, so this isn't a sharp
    // knife-edge to keep re-tuning by hand if scenarios change slightly.)
    environmentBodyCI.set_m_rollingFriction(0.05);
    if (options.restitution !== undefined) {
      environmentBodyCI.set_m_restitution(options.restitution);
    }
    const nativeBody = new Ammo.btRigidBody(environmentBodyCI);
    Ammo.destroy(environmentBodyCI);
    Ammo.destroy(localInertia);
    useShape(nativeShape);
    // `m_rollingFriction` above only damps spin about an axis *tangent* to the contact normal (the
    // axis that couples to translation via the rolling condition, v = ω × r) - that's the only axis
    // a straight-line push through this character's `pushDynamicBody` can ever put spin on, which is
    // why rolling friction alone looked sufficient at first. But it does nothing at all for spin
    // *about* the contact normal - a sphere spinning in place like a top, with zero linear velocity,
    // has zero relative sliding at its single contact point regardless of how fast that spin is (the
    // contact point's own velocity is `ω × r_contact`, which vanishes whenever `ω` is parallel to
    // `r_contact`, i.e. spin purely about the surface normal) - so neither sliding friction nor
    // `m_rollingFriction` is doing anything to it. Bullet models this as a separate quantity,
    // `m_spinningFriction` (unlike rolling friction, `btRigidBodyConstructionInfo` has no field for
    // it - only settable on the constructed body itself, hence doing it here rather than above).
    // Confirmed empirically this is a real, distinct gap, not just a theoretical corner case: a
    // sphere given *only* vertical-axis angular velocity (no linear velocity, no other-axis spin) sat
    // there spinning at its initial speed, completely undiminished, for 12+ simulated seconds with
    // only the `m_rollingFriction` fix above in place - i.e. it doesn't just decay slowly, it doesn't
    // decay *at all*. A push straight into a ball normally only imparts rolling-axis spin, but any
    // off-center/glancing contact (brushing it at an angle, a wall bounce that isn't perfectly
    // square-on) puts some of that spin on the vertical axis instead, which would otherwise persist
    // forever once the rolling-axis component (and the linear motion it's coupled to) has settled.
    // Reuses the same magnitude as `m_rollingFriction` - both are "resistance to spin" quantities of
    // the same physical character, just about different axes, so there's no reason to expect a very
    // different right order-of-magnitude for one versus the other.
    nativeBody.setSpinningFriction(0.05);
    if (bodyType === 'static') {
      nativeBody.setCollisionFlags(nativeBody.getCollisionFlags() | CF_STATIC_OBJECT);
    } else if (bodyType === 'kinematic_pos' || bodyType === 'kinematic_vel') {
      nativeBody.setCollisionFlags(nativeBody.getCollisionFlags() | CF_KINEMATIC_OBJECT);
      nativeBody.setActivationState(DISABLE_DEACTIVATION);
    } else {
      if (options.canSleep === false) {
        nativeBody.setActivationState(DISABLE_DEACTIVATION);
      }
      if (options.ccd) {
        // CCD only matters for a dynamic body - a fixed/kinematic body is never the one moving too
        // fast to be detected within a single step (see `BodyOptions.ccd`'s own doc). Bullet's CCD
        // is a swept-*sphere* approximation of the real shape rather than a sweep of the shape
        // itself (unlike Rapier's), so it needs an actual radius - derived here from this body's own
        // AABB at its starting transform, following Bullet's own canonical CCD setup (see e.g. the
        // engine's official `Kinematic`/`Chains` demos): trigger the sweep once a step's motion
        // exceeds roughly the body's own size, approximate the swept volume as half that size.
        const aabbMin = new Ammo.btVector3();
        const aabbMax = new Ammo.btVector3();
        nativeBody.getAabb(aabbMin, aabbMax);
        const halfExtents = new Ammo.btVector3(
          (aabbMax.x() - aabbMin.x()) / 2,
          (aabbMax.y() - aabbMin.y()) / 2,
          (aabbMax.z() - aabbMin.z()) / 2,
        );
        const radius = halfExtents.length();
        nativeBody.setCcdMotionThreshold(radius);
        nativeBody.setCcdSweptSphereRadius(radius * 0.5);
        Ammo.destroy(aabbMin);
        Ammo.destroy(aabbMax);
        Ammo.destroy(halfExtents);
      }
    }
    const comp = new AmmoRigidBodyComponent(
      this.world,
      nativeBody,
      shapeDescr,
      bodyType,
      !!options.ccd,
      options.canSleep !== false,
    );
    if (options.ownCollisionGroups && options.ownCollisionGroups !== 'all') {
      comp.ownCollisionGroups = options.ownCollisionGroups;
    }
    if (options.interactWithCollisionGroups && options.interactWithCollisionGroups !== 'all') {
      comp.interactWithCollisionGroups = options.interactWithCollisionGroups;
    }
    return comp;
  }

  /**
   * Builds a `btPairCachingGhostObject` with no contact response around an already-built Bullet
   * shape and wraps it in an `AmmoTriggerComponent`. `createTrigger` calls it with a shape built from
   * the descriptor (and warns about concave shapes); call it directly to reuse a native shape. The
   * shape is freed as `createRigidBodyFromShape` describes: with its last native body if this
   * factory built it from a descriptor, never if the caller built it.
   * @param shapeDescr - the descriptor `nativeShape` was built from, kept as the trigger's `shape`.
   * @param transform - the starting pose; the origin and identity rotation when left out.
   */
  public createTriggerFromShape(
    nativeShape: Ammo.btCollisionShape,
    shapeDescr: Shape3DDescriptor,
    transform?: { position?: Point3; rotation?: Point4 },
  ): AmmoTriggerComponent {
    const ghostObject = new Ammo.btPairCachingGhostObject();
    ghostObject.setCollisionShape(nativeShape);
    useShape(nativeShape);
    ghostObject.setCollisionFlags(ghostObject.getCollisionFlags() | 4); // 4 is a CF_NO_CONTACT_RESPONSE collision flag
    const ammoTransform = AmmoFactory.newTransform(transform?.position, transform?.rotation);
    ghostObject.setWorldTransform(ammoTransform);
    Ammo.destroy(ammoTransform);
    return new AmmoTriggerComponent(this.world, ghostObject, shapeDescr);
  }

  /** A new `btTransform` (the caller destroys it) at `position` and `rotation`, the origin and identity by default. */
  private static newTransform(position: Point3 = Pnt3.O, rotation: Point4 = Qtrn.O): Ammo.btTransform {
    const origin = new Ammo.btVector3(position.x, position.y, position.z);
    const quaternion = new Ammo.btQuaternion(rotation.x, rotation.y, rotation.z, rotation.w);
    const result = new Ammo.btTransform(quaternion, origin);
    Ammo.destroy(origin);
    Ammo.destroy(quaternion);
    return result;
  }
}
