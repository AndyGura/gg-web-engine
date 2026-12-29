import { takeUntil } from 'rxjs';
import { BodyOptions, CollisionGroup, IEntity, Pnt2, Pnt3, Point3, Point4, Qtrn, TickOrder } from '../../base';
import { Gg3dWorld, Gg3dWorldTypeDocPPatch, PhysicsTypeDocRepo3D } from '../gg-3d-world';
import { Shape3DDescriptor } from '../models/shapes';
import { Frame3d } from '../models/frame-3d';
import { IFrameSwitchable, switchBodyFrame } from '../interfaces/i-frame-switchable';

/**
 * What a `SurfaceFollowingEntity` keeps for a collider in a world: its group, its plane, the debug
 * mesh cache, and which of the collider's lists the group was added to.
 */
type ColliderSetup<B> = [
  CollisionGroup,
  B,
  { lastDebugStartPos?: Point3; lastDebugSettingsRev?: number },
  { own: boolean; interact: boolean },
];

/**
 * Represents a function that calculates the surface position and normal
 * for a given point in 3D space.
 */
export type SurfaceFollowFunc = (p: Point3) => { position: Point3; normal: Point3 };

/**
 * Represents an entity that follows a surface dynamically by adjusting
 * its position and orientation based on a given surface function.
 *
 * Every collider added gets its own infinite plane, in a collision group only that collider and
 * the plane share, moved under the collider every tick to `followFunc`'s position and normal. The
 * collider keeps its own and interaction groups and gains that group in both, until it is removed;
 * a collider in every group (`'all'`) already has it and stays in every group.
 * The planes are `static` bodies: a road surface doesn't move, so a plane must have zero velocity even
 * though it is teleported every tick. A kinematic plane would get a velocity derived from each
 * teleport (the collider's own speed, plus a spin whenever the orientation changes), and the solver
 * would push that velocity into the collider's chassis on every contact. A plane's orientation is
 * the shortest-arc rotation from `+Z` to the surface normal (`Qtrn.fromTo`), so it has no twist
 * around the normal that could change from tick to tick.
 *
 * @template PTypeDoc - The physics type document repository.
 */
export class SurfaceFollowingEntity<PTypeDoc extends PhysicsTypeDocRepo3D = PhysicsTypeDocRepo3D>
  extends IEntity<Point3, Point4, Gg3dWorldTypeDocPPatch<PTypeDoc>>
  implements IFrameSwitchable
{
  static readonly entityTypeName: string = 'SurfaceFollowingEntity';
  /**
   * Determines the execution order for physics simulation.
   */
  readonly tickOrder = TickOrder.PHYSICS_SIMULATION - 1;

  /**
   * Debugging settings for the surface-following entity.
   */
  readonly debugBodySettings: SurfaceFollowingEntityDebugSettings = new SurfaceFollowingEntityDebugSettings();

  private _followFunc: SurfaceFollowFunc;
  /** Maps the coordinates `_followFunc` works in to the world's current local ones (frame switches). */
  private followFuncFrame: Frame3d = Frame3d.IDENTITY;
  private followFuncInFrame: SurfaceFollowFunc;

  /**
   * Function that determines surface position and normal, in the world's current local coordinates.
   * After a frame switch (`Gg3dWorld.switchFrame`) it reads back as the function given, wrapped to
   * take and return coordinates of the new frame; assigning a function means it works in the
   * current frame's coordinates.
   */
  public get followFunc(): SurfaceFollowFunc {
    return this.followFuncInFrame;
  }

  public set followFunc(value: SurfaceFollowFunc) {
    this._followFunc = value;
    this.followFuncFrame = Frame3d.IDENTITY;
    this.followFuncInFrame = value;
  }

  /**
   * `IFrameSwitchable`: makes `followFunc` answer in the new frame (the surface stays where it is
   * globally) and moves every collider's plane by `delta`. The colliders are other entities' bodies,
   * which the world moves itself.
   */
  public onFrameSwitch(delta: Frame3d): void {
    const frame = delta.compose(this.followFuncFrame);
    const inverse = frame.inverse();
    const raw = this._followFunc;
    this.followFuncFrame = frame;
    this.followFuncInFrame = p => {
      const result = raw(inverse.toGlobalPoint(p));
      return { position: frame.toGlobalPoint(result.position), normal: frame.toGlobalDirection(result.normal) };
    };
    for (const item of this.colliders.values()) {
      if (item) {
        switchBodyFrame(item[1], delta);
        // the debug mesh is rebuilt from the surface function
        item[2] = {};
      }
    }
  }

  constructor(
    followFunc: SurfaceFollowFunc,
    /** Optional body configuration. */
    protected bodyOptions: Partial<
      Omit<BodyOptions, 'bodyType' | 'mass' | 'ownCollisionGroups' | 'interactWithCollisionGroups'>
    > = {},
  ) {
    super();
    this._followFunc = followFunc;
    this.followFuncInFrame = followFunc;
  }

  /**
   * Stores colliders and their setup, `null` until the entity is in a world.
   */
  private colliders: Map<PTypeDoc['rigidBody'], ColliderSetup<PTypeDoc['rigidBody']> | null> = new Map();

  /**
   * Sets up a collider by assigning it a collision group and a dynamic plane.
   *
   * @param collider - The physics rigid body to configure.
   */
  private setupCollider(collider: PTypeDoc['rigidBody']) {
    if (!this.world) {
      throw new Error('Cannot setup collider if not added to the world');
    }

    let cg = this.world.physicsWorld!.registerCollisionGroup();
    // a collider in every group ('all') has it already, and keeps it on removal
    const added = {
      own: !collider.ownCollisionGroups.includes(cg),
      interact: !collider.interactWithCollisionGroups.includes(cg),
    };
    if (added.own) {
      collider.ownCollisionGroups = [...collider.ownCollisionGroups, cg];
    }
    if (added.interact) {
      collider.interactWithCollisionGroups = [...collider.interactWithCollisionGroups, cg];
    }
    const { position, normal } = this.followFunc(collider.position);
    let plane = this.world.physicsWorld!.factory.createRigidBody(
      {
        shape: { shape: 'PLANE' },
        body: {
          ...this.bodyOptions,
          bodyType: 'static',
          ownCollisionGroups: [cg],
          interactWithCollisionGroups: [cg],
        },
      },
      // under the collider from the start, not at the world origin until the next tick
      { position, rotation: Qtrn.fromTo(Pnt3.Z, normal) },
    )!;
    if (this.debugBodySettings.customGlobalShape) {
      plane.debugBodySettings.shape = { shape: 'SPHERE', radius: 0.25 };
    } else {
      plane.debugBodySettings.ignoreTransform = true;
    }
    this.addComponents(plane);
    this.colliders.set(collider, [cg, plane, {}, added]);
  }

  /** Removes the collider's plane, takes its group out of the collider's lists it was added to, and frees it. */
  private releaseCollider(collider: PTypeDoc['rigidBody'], [cg, plane, , added]: ColliderSetup<PTypeDoc['rigidBody']>) {
    this.removeComponents([plane], true);
    if (added.own) {
      collider.ownCollisionGroups = collider.ownCollisionGroups.filter(g => g !== cg);
    }
    if (added.interact) {
      collider.interactWithCollisionGroups = collider.interactWithCollisionGroups.filter(g => g !== cg);
    }
    this.world!.physicsWorld!.deregisterCollisionGroup(cg);
  }

  /**
   * Adds a collider to the entity, registering it immediately if the entity
   * is already in a world.
   *
   * @param collider - The physics rigid body to add.
   */
  addCollider(collider: PTypeDoc['rigidBody']) {
    if (this.world) {
      this.setupCollider(collider);
    } else {
      this.colliders.set(collider, null);
    }
  }

  /**
   * Removes a collider and deregisters its associated collision group.
   *
   * @param collider - The physics rigid body to remove.
   */
  removeCollider(collider: PTypeDoc['rigidBody']) {
    if (!this.colliders.has(collider)) {
      return;
    }
    const item = this.colliders.get(collider);
    if (item) {
      this.releaseCollider(collider, item);
    }
    this.colliders.delete(collider);
  }

  /**
   * Called when the entity is added to a world.
   *
   * @param world - The game world instance.
   */
  onSpawned(world: Gg3dWorld<Gg3dWorldTypeDocPPatch<PTypeDoc>>) {
    if (!world.physicsWorld) {
      throw new Error(
        'Cannot add a SurfaceFollowingEntity to a world without physics: pass a `physicsWorld` to the Gg3dWorld constructor',
      );
    }
    super.onSpawned(world);
    for (const [collider] of this.colliders.entries()) {
      this.setupCollider(collider);
    }
    world.physicsWorld.removed$.pipe(takeUntil(this.onRemoved$)).subscribe(c => {
      if (this.colliders.has(c)) {
        this.removeCollider(c);
      }
    });
    this.tick$.pipe(takeUntil(this.onRemoved$)).subscribe(() => {
      this.positionPlanes();
      this.updateDebugView();
    });
    this.positionPlanes();
    this.updateDebugView();
  }

  private customGlobalDebugDummyBody: PTypeDoc['rigidBody'] | null = null;

  /**
   * Updates debug visualization if active.
   */
  private updateDebugView() {
    const updateDebugView = !!this.world!.renderers.find(r => r.physicsDebugViewActive);
    if (updateDebugView) {
      if (this.debugBodySettings.customGlobalShape) {
        if (!this.customGlobalDebugDummyBody) {
          this.customGlobalDebugDummyBody = this.world!.physicsWorld!.factory.createRigidBody({
            shape: { shape: 'BOX', dimensions: Pnt3.O },
            body: { bodyType: 'static' },
          });
          this.customGlobalDebugDummyBody.ownCollisionGroups = [];
          this.customGlobalDebugDummyBody.interactWithCollisionGroups = [];
          this.customGlobalDebugDummyBody.debugBodySettings.type = { type: 'RIGID_STATIC' };
          this.customGlobalDebugDummyBody.debugBodySettings.shape = this.debugBodySettings.customGlobalShape;
          this.addComponents(this.customGlobalDebugDummyBody);
          for (const item of this.colliders.values()) {
            if (item) {
              let [_, plane] = item;
              plane.debugBodySettings.shape = { shape: 'SPHERE', radius: 0.25 };
              plane.debugBodySettings.ignoreTransform = false;
            }
          }
        } else {
          this.customGlobalDebugDummyBody.debugBodySettings.shape = this.debugBodySettings.customGlobalShape;
        }
      } else {
        if (this.customGlobalDebugDummyBody) {
          this.removeComponents([this.customGlobalDebugDummyBody], true);
          this.customGlobalDebugDummyBody = null;
          // reset caches
          for (const item of this.colliders.values()) {
            if (item) {
              item[2] = {};
            }
          }
        }
        for (const [collider, item] of this.colliders.entries()) {
          let [_, plane, debugCache] = item!;
          const { position, normal } = this.followFunc(collider.position);
          let xThreshold = this.debugBodySettings.hexMeshStepDistance;
          let yThreshold = this.debugBodySettings.hexMeshStepDistance * Math.sqrt(3);
          let zThreshold = this.debugBodySettings.hexMeshStepDistance * 2;
          let hexMeshStartPosition = {
            x: Math.round(position.x / xThreshold) * xThreshold,
            y: Math.round(position.y / yThreshold) * yThreshold,
            z: Math.round(position.z / zThreshold) * zThreshold,
          };
          if (
            debugCache.lastDebugSettingsRev != this.debugBodySettings.revision ||
            !debugCache.lastDebugStartPos ||
            Pnt3.dist(debugCache.lastDebugStartPos, hexMeshStartPosition) > 1
          ) {
            let { vertices, faces } = buildHexMeshAlongSurface(
              hexMeshStartPosition,
              this.followFunc,
              this.debugBodySettings.hexMeshDepth,
              this.debugBodySettings.hexMeshStepDistance,
            );
            plane.debugBodySettings.shape = {
              shape: 'MESH',
              vertices,
              faces,
            };
            plane.debugBodySettings.ignoreTransform = true;
            debugCache.lastDebugStartPos = hexMeshStartPosition;
            debugCache.lastDebugSettingsRev = this.debugBodySettings.revision;
          }
        }
      }
    }
  }

  /**
   * Called when the entity is removed from the world.
   */
  onRemoved() {
    for (const [collider, item] of this.colliders) {
      if (item) {
        this.releaseCollider(collider, item);
      }
    }
    this.colliders.clear();
    super.onRemoved();
  }

  /**
   * Positions planes based on the surface-follow function.
   */
  protected positionPlanes() {
    if (!this.world) {
      return;
    }
    for (const [collider, item] of this.colliders.entries()) {
      let [_, plane] = item!;
      const { position, normal } = this.followFunc(collider.position);
      plane.position = position;
      plane.rotation = Qtrn.fromTo(Pnt3.Z, normal);
    }
  }
}

/**
 * Stores debug settings for a SurfaceFollowingEntity, allowing customization
 * of the debug mesh.
 */
export class SurfaceFollowingEntityDebugSettings {
  private _revision: number = 0;
  /**
   * A counter raised by every change to these settings, so a physics debug view knows to rebuild
   * the debug mesh.
   */
  public get revision(): number {
    return this._revision;
  }

  /**
   * Spacing of the hexagonal debug mesh drawn along the surface under each collider, in meters
   * (the length of one step out from the center). Default `4`.
   */
  get hexMeshStepDistance(): number {
    return this._hexMeshStepDistance;
  }

  set hexMeshStepDistance(value: number) {
    this._hexMeshStepDistance = value;
    this._revision++;
  }

  /** How many rings of hexagons the debug mesh has around its center. Default `6`. */
  get hexMeshDepth(): number {
    return this._hexMeshDepth;
  }

  set hexMeshDepth(value: number) {
    this._hexMeshDepth = value;
    this._revision++;
  }

  /**
   * A shape drawn in the debug view instead of the hexagonal meshes (e.g. the whole road surface),
   * the planes then shown as small spheres; `null` (the default) draws the meshes.
   */
  get customGlobalShape(): Shape3DDescriptor | null {
    return this._customGlobalShape;
  }

  set customGlobalShape(value: Shape3DDescriptor | null) {
    this._customGlobalShape = value;
    this._revision++;
  }

  constructor(
    private _hexMeshStepDistance: number = 4,
    private _hexMeshDepth: number = 6,
    private _customGlobalShape: Shape3DDescriptor | null = null,
  ) {}
}

const buildHexMeshAlongSurface = (
  start: Point3,
  surfaceFunc: SurfaceFollowFunc,
  depth: number,
  stepDistance: number,
): {
  vertices: Point3[];
  faces: [number, number, number][];
} => {
  type PointDescr = { position: Point3; normal: Point3; vertexIndex: number };
  let startPoint = surfaceFunc(start);
  const vertices = [startPoint.position];
  const faces: [number, number, number][] = [];
  let lastLoop: PointDescr[] = [
    {
      position: startPoint.position,
      normal: startPoint.normal,
      vertexIndex: 0,
    },
  ];

  const traverse = (point: { position: Point3; normal: Point3 }, angle: number): Point3 => {
    let pnt2 = Pnt2.rot(Pnt2.scalarMult(Pnt2.X, stepDistance), angle);
    let snorm = Pnt3.toSpherical(point.normal);
    let spnt = Pnt3.toSpherical({ ...pnt2, z: 0 });
    return Pnt3.add(
      point.position,
      Pnt3.fromSpherical({ ...spnt, phi: spnt.phi + Math.cos(snorm.theta - spnt.theta) * snorm.phi }),
    );
  };

  for (let i = 0; i < depth; i++) {
    let newLoop: PointDescr[] = [];
    if (i == 0) {
      for (let j = 0; j < 6; j++) {
        let point = surfaceFunc(traverse(startPoint, (j * Math.PI) / 3));
        newLoop.push({ ...point, vertexIndex: j + 1 });
        faces.push([0, j + 1, j < 5 ? j + 2 : 1]);
      }
    } else {
      for (let j = 0; j < lastLoop.length; j++) {
        let startPoint = lastLoop[j];
        let angle = (Math.floor((j * 6) / lastLoop.length) * Math.PI) / 3;
        let rightNeighbour = lastLoop[j < lastLoop.length - 1 ? j + 1 : 0];
        if (j % (lastLoop.length / 6) == 0) {
          // hex corner vertex, add new vertex in this loop. Each next loop has +6 vertices
          let pointF = surfaceFunc(traverse(startPoint, angle));
          let vi = vertices.length + newLoop.length;
          newLoop.push({ ...pointF, vertexIndex: vi });
          faces.push([startPoint.vertexIndex, j > 0 ? vi - 1 : vi + lastLoop.length + 5, vi]);
        }
        let pointR = surfaceFunc(Pnt3.avg(traverse(startPoint, angle + Math.PI / 3), traverse(rightNeighbour, angle)));
        let vi = vertices.length + newLoop.length;
        newLoop.push({ ...pointR, vertexIndex: vi });
        faces.push([startPoint.vertexIndex, vi - 1, vi]);
        faces.push([rightNeighbour.vertexIndex, startPoint.vertexIndex, vi]);
      }
    }
    vertices.push(...newLoop.map(({ position }) => position));
    lastLoop = newLoop;
  }
  return { vertices, faces };
};
