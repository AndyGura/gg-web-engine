import {
  Body2DOptions,
  BodyShape2DDescriptor,
  BodyType,
  Pnt2,
  Point2,
  Shape2DDescriptor,
  warnOnce,
} from '@gg-web-engine/core';
import { Bodies, Body, Common, IChamferableBodyDefinition, Vector, Vertices } from 'matter-js';
import * as decomp from 'poly-decomp';
import { MatterRigidBodyComponent } from './components/matter-rigid-body.component';
import { fromMatterPoint, MATTER_INERTIA_SCALE, toMatterLength, toMatterPoint } from './matter-units';

/**
 * `Bodies.fromVertices` (used for the `POLYGON` shape below) only actually decomposes a concave
 * vertex set into convex parts when a decomposition library is registered via `Common.setDecomp` -
 * without it, matter-js silently falls back to the convex hull of the given vertices, so a concave
 * `POLYGON` would render/collide as if it were convex. Registering `poly-decomp` here, once, at
 * module load makes `Bodies.fromVertices` actually decompose concave outlines everywhere it's used.
 */
Common.setDecomp(decomp);

/**
 * `kinematic_pos`/`kinematic_vel`/`ccd` have no native matter-js equivalent at all - unlike
 * `packages/ammo`/`packages/rapier2d`/`packages/rapier3d`, this package can only warn and fall
 * back rather than actually implement either (see `transformOptions`'s own doc). Warned once per
 * distinct message (via core's `warnOnce`) rather than once per body/tick - an app that spawns many
 * kinematic props (or requests `ccd` on many fast-moving bodies) would otherwise flood the console
 * with an identical warning on every single one, which teaches a developer to ignore the console
 * rather than to fix the one call site that needs it.
 */
function warnUnsupportedOnce(message: string): void {
  warnOnce(`[@gg-web-engine/matter] ${message}`);
}

/**
 * Builds a rigid body for `MatterFactory.createRigidBody`. A plain function because building one
 * never needs the world (it's added to one later, in `addToWorld`), which lets
 * `MatterRigidBodyComponent.clone()` rebuild its body from its own shape and options without a
 * factory instance at hand, and without importing the factory module: that module imports
 * `MatterTriggerComponent`, which extends `MatterRigidBodyComponent`, so importing it from the
 * rigid body's own module is a circular import that breaks the `extends`.
 */
export function buildMatterRigidBody(
  descriptor: BodyShape2DDescriptor,
  transform?: {
    position?: Point2;
    rotation?: number;
  },
): MatterRigidBodyComponent {
  // every shape goes through `createShapeParts`, which converts the descriptor's meters into
  // matter-js's native units (see `matter-units.ts`); a single-part shape is used as the body itself
  const nativeBody = createShapeBody(descriptor.shape, transformOptions(descriptor.body));
  const centreOfMass = fromMatterPoint(nativeBody.position);
  const bodyType: BodyType = descriptor.body.bodyType ?? (descriptor.body.mass ? 'dynamic' : 'static');
  if (bodyType === 'dynamic') {
    applyMass(nativeBody, descriptor.body.mass || 1);
  } else {
    restoreStaticMaterial(nativeBody, descriptor.body);
  }
  placeBody(nativeBody, centreOfMass, transform);
  const component = new MatterRigidBodyComponent(
    nativeBody,
    descriptor.shape,
    bodyType,
    !!descriptor.body.ccd,
    descriptor.body.canSleep !== false,
    centreOfMass,
  );
  // `transformOptions` (used to build `nativeBody` above) only ever reads
  // `bodyType`/`mass`/`restitution`/`friction` - `ownCollisionGroups`/`interactWithCollisionGroups`
  // must be applied through the component's own setters afterward (same as
  // `MatterCharacterControllerComponent`'s constructor already does for a character), or a
  // configured collision group is silently dropped in favor of the "all groups" default every
  // `MatterRigidBodyComponent` otherwise starts with.
  if (descriptor.body.ownCollisionGroups !== undefined) {
    component.ownCollisionGroups = descriptor.body.ownCollisionGroups;
  }
  if (descriptor.body.interactWithCollisionGroups !== undefined) {
    component.interactWithCollisionGroups = descriptor.body.interactWithCollisionGroups;
  }
  return component;
}

/**
 * Moves a body built in its shape's own frame (see `createShapeBody`) so that the frame's origin
 * lands on `transform.position`, turned by `transform.rotation` about that origin. matter-js keeps
 * `position` at the centre of mass, which is at `centreOfMass` (meters) in the shape's frame.
 *
 * Through `Body.setPosition`/`Body.setAngle`, never raw `position`/`angle` field writes: matter-js
 * moves a body's `vertices`/`bounds` (what every collision query reads) only in those functions, so
 * a raw write changes what `position` reports and leaves the collision geometry where it was, until
 * a simulation step happens to drag it along (see `gg-engine-physics-adapter-matter`).
 */
function placeBody(body: Body, centreOfMass: Point2, transform?: { position?: Point2; rotation?: number }): void {
  const angle = transform?.rotation || 0;
  Body.setPosition(body, toMatterPoint(Pnt2.add(transform?.position ?? Pnt2.O, Pnt2.rot(centreOfMass, angle))));
  Body.setAngle(body, angle);
}

/**
 * Puts back the friction and restitution a static body was asked for: `Body.setStatic` (run for
 * `isStatic: true`) replaces them with 1 and 0 on every part. matter-js gives a pair the smaller of
 * the two frictions and the larger restitution, so those values leave both to the other body, and
 * stay for whichever of the two wasn't asked for.
 */
function restoreStaticMaterial(body: Body, options: Partial<Body2DOptions>): void {
  for (const part of body.parts) {
    if (options.friction !== undefined) {
      part.friction = options.friction;
    }
    if (options.restitution !== undefined) {
      part.restitution = options.restitution;
    }
  }
}

/**
 * Sets a dynamic body's mass (kg) and the moment of inertia that goes with it, after the body was
 * built at the origin and before it is moved to its transform. Not `mass` in the `Body.create`
 * options: `Body.create` computes the inertia for the default-density mass first and then applies
 * the `mass` option in the same `Body.set` call as an `inertia` override captured before the mass
 * change, so a body built that way keeps the default-density inertia whatever mass was asked for.
 * `Body.setMass` after creation scales the inertia with the mass, but a compound body's native
 * inertia is the plain sum of its parts' own (`Body.setParts` has no parallel-axis term), so the
 * inertia is recomputed here from every part's vertices about the body's centre of mass, with the
 * mass shared between parts by area, and matter-js's own `_inertiaScale` on top (see
 * `MATTER_INERTIA_SCALE`).
 */
function applyMass(body: Body, mass: number): void {
  const parts = body.parts.length === 1 ? [body] : body.parts.slice(1);
  const partsMass = parts.reduce((sum, part) => sum + part.mass, 0);
  let inertia = 0;
  for (const part of parts) {
    const aboutCentre = part.vertices.map(v => Vector.sub(v, body.position));
    inertia += Vertices.inertia(aboutCentre, (mass * part.mass) / partsMass);
  }
  Body.setMass(body, mass);
  Body.setInertia(body, MATTER_INERTIA_SCALE * inertia);
}

/**
 * The leaf part bodies of `shape`, in the shape's own frame and matter-js's native units (every
 * length of the descriptor is meters, converted here - see `matter-units.ts`). A `COMPOUND` is
 * flattened recursively into its leaf parts, each re-homed by its level's `position`/`rotation`.
 */
function createShapeParts(shape: Shape2DDescriptor, options: IChamferableBodyDefinition): Body[] {
  switch (shape.shape) {
    case 'BOX':
      return [Bodies.rectangle(0, 0, toMatterLength(shape.dimensions.x), toMatterLength(shape.dimensions.y), options)];
    case 'CIRCLE':
      return [Bodies.circle(0, 0, toMatterLength(shape.radius), options)];
    case 'CAPSULE':
      return [
        Bodies.rectangle(
          0,
          0,
          toMatterLength(shape.radius * 2),
          toMatterLength(shape.centersDistance + shape.radius * 2),
          {
            ...options,
            chamfer: { radius: toMatterLength(shape.radius) },
          },
        ),
      ];
    case 'CONVEX_HULL': {
      const hull = Pnt2.hull(shape.vertices).map(toMatterPoint);
      return inShapeFrame(Bodies.fromVertices(0, 0, [hull], options), hull);
    }
    case 'POLYGON': {
      const outline = shape.vertices.map(toMatterPoint);
      return inShapeFrame(Bodies.fromVertices(0, 0, [outline], options), outline);
    }
    case 'COMPOUND': {
      const parts: Body[] = [];
      for (const { position, rotation, shape: childShape } of shape.children) {
        const childParts = createShapeParts(childShape, options);
        for (const part of childParts) {
          Body.setPosition(
            part,
            Vector.add(Vector.rotate(part.position, rotation || 0), toMatterPoint(position ?? Pnt2.O)),
          );
          Body.setAngle(part, part.angle + (rotation || 0));
        }
        parts.push(...childParts);
      }
      return parts;
    }
    default:
      throw new Error(`Shape "${(shape as Shape2DDescriptor).shape}" not implemented for Matter.js`);
  }
}

/**
 * `Bodies.fromVertices` centres what it builds on its centre of mass, after splitting a concave
 * outline into convex parts: moves it back to where `vertices` are and returns its leaf parts. The
 * centre of mass is the outline's centroid, up to the slivers under 10 native units² that matter-js
 * leaves out of a split.
 */
function inShapeFrame(body: Body, vertices: Vector[]): Body[] {
  Body.setPosition(body, Vertices.centre(vertices));
  return body.parts.length === 1 ? [body] : body.parts.slice(1);
}

/**
 * One native body for `shape`, in the shape's own frame: its vertices where the descriptor puts
 * them, so its `position` (matter-js's centre of mass) is the centre of mass in that frame. A single
 * part is the body itself; a `COMPOUND`'s leaves or a concave `POLYGON`'s convex pieces go into
 * `Body.create({ parts })`.
 */
export function createShapeBody(shape: Shape2DDescriptor, options: IChamferableBodyDefinition): Body {
  const parts = createShapeParts(shape, options);
  return parts.length === 1 && shape.shape !== 'COMPOUND' ? parts[0] : Body.create({ parts, ...options });
}

/**
 * Builds the sensor body of a trigger, for `MatterFactory.createTrigger` and
 * `MatterTriggerComponent.clone()`, with its centre of mass in the shape's frame (meters) for the
 * component (see `MatterRigidBodyComponent.centreOfMass`).
 */
export function buildMatterTriggerBody(
  shape: Shape2DDescriptor,
  transform?: {
    position?: Point2;
    rotation?: number;
  },
): { nativeBody: Body; centreOfMass: Point2 } {
  const nativeBody = createShapeBody(shape, { isSensor: true });
  const centreOfMass = fromMatterPoint(nativeBody.position);
  placeBody(nativeBody, centreOfMass, transform);
  return { nativeBody, centreOfMass };
}

/**
 * matter-js's own body model only has `isStatic` - no distinct kinematic body type (position-
 * driven, but still pushes/wakes dynamic bodies it moves into) and no continuous collision
 * detection at all, at any level. Both are long-standing, documented upstream limitations, not
 * something this adapter package failed to wire up - see `BodyOptions.kinematic_pos`/
 * `ccd`'s own doc in `packages/core` for what each is supposed to do.
 *
 * `kinematic_pos`/`kinematic_vel` fall back to `isStatic: true` - the closest matter-js has - so
 * a caller gets *a* body rather than a thrown error, but with the exact same caveat as
 * teleporting a `static` body's position by hand (see that doc): resting bodies on top won't be
 * pushed or woken correctly. `ccd: true` is silently accepted as a no-op beyond the warning below -
 * a fast-moving or fast-driven body can still tunnel clean through thin geometry in one step.
 */
function transformOptions(options: Partial<Body2DOptions>): IChamferableBodyDefinition {
  if (options.bodyType === 'kinematic_pos' || options.bodyType === 'kinematic_vel') {
    warnUnsupportedOnce(
      `bodyType: '${options.bodyType}' has no matter-js equivalent - falling back to a plain static ` +
        "body. Resting bodies won't be pushed or woken when you move it, the same as manually " +
        "teleporting a static body's position. See Body2DOptions.kinematic_pos/kinematic_vel's doc.",
    );
  }
  if (options.ccd) {
    warnUnsupportedOnce(
      'ccd: true has no matter-js equivalent (no continuous collision detection at all) - ignored. ' +
        'A fast-moving or fast-driven body can still tunnel through thin geometry. See ' +
        "Body2DOptions.ccd's doc.",
    );
  }
  // `mass` is applied after creation by `applyMass`, never here - see its doc
  const res: IChamferableBodyDefinition = {
    isStatic: options.bodyType !== undefined ? options.bodyType != 'dynamic' : !options.mass,
    restitution: options.restitution,
    friction: options.friction,
  };
  for (const key in res) {
    if ((res as any)[key] === undefined) {
      delete (res as any)[key];
    }
  }
  return res;
}
