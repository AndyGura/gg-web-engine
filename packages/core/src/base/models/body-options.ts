/**
 * Identifier of a collision group, as returned by `IPhysicsWorldComponent.registerCollisionGroup`
 * (or `mainCollisionGroup`). Its numeric value is adapter-specific.
 */
export type CollisionGroup = number;

/**
 * How a rigid body moves:
 * - `'dynamic'`: simulated - moved by gravity, forces and collisions, according to its `mass`.
 * - `'static'`: never moves; other bodies collide with it.
 * - `'kinematic_pos'`: moved by the app writing `position`/`rotation`; not affected by forces or
 *   collisions, but pushes the dynamic bodies it moves into.
 * - `'kinematic_vel'`: moved by the velocity the app sets (`linearVelocity`/`angularVelocity`),
 *   which it keeps; not affected by forces or collisions.
 *
 * An adapter whose engine lacks a kinematic mode falls back to the closest native one and warns
 * once (matter-js treats both kinematic types as static).
 */
export type BodyType = 'dynamic' | 'static' | 'kinematic_pos' | 'kinematic_vel';

/**
 * Construction settings of a rigid body: how it moves, its mass and surface material, and which
 * collision groups it belongs to and collides with. Factories take a `Partial` of it and fill in
 * the rest with the adapter's defaults; `IRigidBodyComponent.bodyOptions` reads the full set back.
 */
export interface BodyOptions {
  /**
   * How the body moves; see {@link BodyType}. When left out, adapters make a body with a non-zero
   * `mass` dynamic and one without static.
   */
  bodyType: BodyType;
  /**
   * Total mass of a dynamic body in kg; 1 when left out or 0. Bodies of the other types have mass 0.
   * In 3D the body's centre of mass is its origin, whatever its shape
   * (a `COMPOUND`'s parts don't move it), so where a model's origin sits is where its weight is -
   * low between the wheels for a car chassis. How rotational inertia follows from the shape is up
   * to each physics adapter.
   */
  mass: number;
  /** Bounciness of the surface: 0 absorbs an impact, 1 bounces back with no energy loss. */
  restitution: number;
  /** Sliding friction coefficient of the surface; 0 is frictionless. */
  friction: number;
  /**
   * Collision groups the body belongs to, or `'all'` (every one of the 16). Two bodies collide only
   * when each one's own groups intersect the other's `interactWithCollisionGroups`. Default: the
   * physics world's main group, on every backend.
   */
  ownCollisionGroups: ReadonlyArray<CollisionGroup> | 'all';
  /**
   * Collision groups the body collides with, or `'all'` (every one of the 16). Two bodies collide
   * only when each one's own groups intersect the other's `interactWithCollisionGroups`. Default:
   * the physics world's main group, on every backend.
   */
  interactWithCollisionGroups: ReadonlyArray<CollisionGroup> | 'all';
  /**
   * Continuous collision detection: sweeps a fast dynamic body's motion over each step so it can't
   * pass through thin geometry. Costs performance; only meaningful for a dynamic body. An adapter
   * without CCD (matter-js) warns once and ignores it.
   */
  ccd: boolean;
  /**
   * Whether the physics engine may put this body to sleep once it comes to rest. Default `true`.
   * A sleeping body is skipped by the solver until something wakes it up (a collision with an
   * awake body, a velocity write, `wakeUp()`); `false` keeps it simulated every step - for a body
   * whose motion matters even when it momentarily stops, e.g. one that should keep reacting to its
   * collision groups being changed under it. Only meaningful for a dynamic body: static bodies
   * never move and kinematic ones never sleep anyway.
   */
  canSleep: boolean;
}

/**
 * What kind of body the physics debug view draws, which picks its default color. A trigger and a
 * dynamic body carry a callback the view polls for their current state.
 */
export type DebugBodyType =
  | { type: 'RIGID_KINEMATIC' }
  | { type: 'RIGID_STATIC' }
  | { type: 'TRIGGER'; activated: () => boolean }
  | { type: 'RIGID_DYNAMIC'; sleeping: () => boolean };

/**
 * What the physics debug view (`IRendererComponent.physicsDebugViewActive`) draws for one body:
 * its kind, shape and color. Every body component carries one as `debugBodySettings`; the 2D and 3D
 * subclasses fix the shape type.
 * @typeParam S - Shape descriptor type (`Shape2DDescriptor`/`Shape3DDescriptor`)
 */
export abstract class DebugBodySettings<S> {
  // this value changes on each change inside the settings.
  // Debug view skips updating anything if value stays the same
  private _revision: number = 0;
  /**
   * Counter that grows on every change of these settings, including a change of the computed
   * default `color`. A debug view rebuilds the body's shape when it differs from the value it saw
   * last.
   */
  public get revision(): number {
    // force check of color
    let _ = this.color;
    return this._revision;
  }

  /** Kind of body drawn; picks the default color. Setting it bumps `revision`. */
  get type(): DebugBodyType {
    return this._type;
  }

  set type(value: DebugBodyType) {
    this._type = value;
    this._revision++;
  }

  /** Shape drawn for the body. Setting it bumps `revision`. */
  get shape(): S {
    return this._shape;
  }

  set shape(value: S) {
    this._shape = value;
    this._revision++;
  }

  /**
   * When `true`, the debug view draws `shape` as is instead of placing it at the body's position
   * and rotation - for a shape already given in world coordinates. Default `false`. Setting it bumps
   * `revision`.
   */
  get ignoreTransform(): boolean {
    return this._ignoreTransform;
  }

  set ignoreTransform(value: boolean) {
    this._ignoreTransform = value;
    this._revision++;
  }

  private lastRetrievedColorCache: number = 0;

  /**
   * Color the shape is drawn in, as a `0xRRGGBB` number: the value set, or when none (`undefined`)
   * a default by `type` - red for an awake dynamic body, blue for a sleeping one, green for static,
   * purple for kinematic, yellow for a trigger and orange for an activated one.
   */
  get color(): number {
    let color = 0;
    if (this._color !== undefined) {
      color = this._color;
    } else {
      switch (this.type.type) {
        case 'RIGID_DYNAMIC':
          color = this.type.sleeping() ? 0x4dabf7 : 0xff4d4d;
          break;
        case 'RIGID_STATIC':
          color = 0x51cf66;
          break;
        case 'RIGID_KINEMATIC':
          color = 0xae77ff;
          break;
        case 'TRIGGER':
          color = this.type.activated() ? 0xff922b : 0xffd43b;
          break;
      }
    }
    if (color !== this.lastRetrievedColorCache) {
      this._revision++;
      this.lastRetrievedColorCache = color;
    }
    return color;
  }

  set color(value: number | undefined) {
    this._color = value;
  }

  protected constructor(
    private _type: DebugBodyType,
    private _shape: S,
    private _ignoreTransform: boolean = false,
    private _color: number | undefined = undefined,
  ) {}
}
