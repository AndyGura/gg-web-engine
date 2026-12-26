import {
  MutablePoint3,
  Particle,
  ParticleInit,
  ParticleSimulation,
  ParticleSimulationOptions,
  Pnt3,
  Point3,
  Point4,
  Qtrn,
  TickOrder,
} from '../../base';
import { IPositionable3d } from '../interfaces/i-positionable-3d';
import { Gg3dWorldTypeDocVPatch, VisualTypeDocRepo3D } from '../gg-3d-world';
import { IRenderable3dEntity } from './i-renderable-3d.entity';
import { IFrameSwitchable } from '../interfaces/i-frame-switchable';
import { Frame3d } from '../models/frame-3d';
import { Attachment } from '../../base/entities/attachment';

/**
 * Settings of a `ParticleSystem3dEntity`: the simulation (see `ParticleSimulationOptions` - every
 * duration in seconds) plus where the emitter is.
 * @template T - The type of `Particle.data`
 */
export type ParticleSystem3dOptions<T = any> = ParticleSimulationOptions<Point3, T> & {
  /**
   * Something to follow (any entity, or anything with a `position` and `rotation`): the emitter sits
   * at `offset` in its frame, re-read on every tick and on every `emit()` call. Can be changed later
   * with `attachTo()`/`detach()`. While it is an entity outside any world (removed, or not added
   * yet), the particle system is hidden and paused.
   */
  attachTo?: IPositionable3d | null;
  /** The emitter's position in the frame of `attachTo`. Default: its origin. */
  offset?: Point3;
};

/**
 * A 3D particle system: sprites spawned by the app or by a rate/bursts, simulated in core
 * (`ParticleSimulation`, available as {@link simulation}) and drawn by the visual adapter's
 * `IParticleSystem3dComponent` in one draw call. Create one with `Gg3dWorld.addParticleSystem`, or
 * construct it around `visualScene.factory.createParticleSystem(...)` and add it to a world.
 *
 * Runs on the world clock (it pauses with the world), once per world tick right before rendering,
 * or in fixed steps with `fixedTimeStep`. The emitter is this entity's `position`/`rotation`, or
 * follows another entity (`attachTo`) with a local `offset`; particles are spawned in world space
 * and stay there (or move with the emitter, with `space: 'local'`).
 *
 * Following an entity doesn't tie the particle system's lifetime to it: while the target is outside
 * any world (removed, or not added yet) the system is hidden and paused (no particle moves, ages or
 * spawns), and it carries on when the target is back. Make it a child of the entity it follows
 * (`addChildren`) to have it removed and disposed with it.
 *
 * @example
 * ```ts
 * const smoke = world.addParticleSystem(
 *   { capacity: 200, texture, blending: 'normal' },
 *   { lifetime: [0.8, 1.2], opacityOverLife: [0.6, 0], sizeOverLife: [0.5, 2], gravity: { x: 0, y: 0, z: 0.4 } },
 * );
 * smoke.attachTo(car);
 * smoke.emit(1, (p, ctx) => {
 *   p.position = ctx.pointToSim(rearLeftWheel);
 *   p.size = { x: 0.75 * slide, y: 0.38 * slide };
 * });
 * ```
 * @template VTypeDoc - The visual type document repository (as the app's world is parametrized)
 * @template T - The type of `Particle.data`
 */
export class ParticleSystem3dEntity<VTypeDoc extends VisualTypeDocRepo3D = VisualTypeDocRepo3D, T = any>
  extends IRenderable3dEntity<Gg3dWorldTypeDocVPatch<VTypeDoc>>
  implements IPositionable3d, IFrameSwitchable
{
  static readonly entityTypeName: string = 'ParticleSystem3dEntity';
  // after every controller, animator and physics sync of the frame, so an attached emitter reads its
  // target's final transform, and right before the renderers draw what was simulated
  public readonly tickOrder = TickOrder.RENDERING - 10;

  /**
   * The simulation behind this system: the particle pool (sized by the component's `capacity`), its
   * emission and motion settings (`simulation.options`), and the render buffers handed to the
   * component. The entity advances it on its tick; the members it proxies (`emit`, `emitting`,
   * `count`, ...) are the usual way in.
   */
  public readonly simulation: ParticleSimulation<Point3, T>;

  private readonly attachment = new Attachment<Point3, Point4>(
    Pnt3.O,
    (position, rotation, offset) => Pnt3.add(position, Pnt3.rot(offset, rotation)),
    () => this.updateVisibility(),
  );

  private _position: Point3 = Pnt3.O;
  /** The emitter's position (with `attachTo`, where the target and offset put it at the last update). */
  public get position(): Point3 {
    return this._position;
  }

  /** Moves the emitter. Ignored while attached (it follows the target then). */
  set position(value: Point3) {
    if (this.attachment.target) {
      return;
    }
    this._position = value;
    this.applyLocalSpaceTransform();
  }

  private _rotation: Point4 = Qtrn.O;
  /** The emitter's rotation (with `attachTo`, the target's). */
  public get rotation(): Point4 {
    return this._rotation;
  }

  /** Turns the emitter. Ignored while attached (it follows the target then). */
  set rotation(value: Point4) {
    if (this.attachment.target) {
      return;
    }
    this._rotation = value;
    this.applyLocalSpaceTransform();
  }

  /** Whether particles live in the emitter's frame (`space: 'local'`) rather than in world space. */
  public get isLocalSpace(): boolean {
    return this.simulation.options.space === 'local';
  }

  /**
   * Wraps `particleSystem` in an entity with a new simulation built from `options`. Without
   * `attachTo`, the emitter starts at the origin with no rotation.
   * @param particleSystem - The visual component this entity owns and draws through, from
   * `visualScene.factory.createParticleSystem`; added as the entity's component, so it joins and
   * leaves the scene with the entity and is disposed with it. Its `capacity` bounds the live
   * particles.
   * @param options - The simulation settings (durations in seconds) and what the emitter follows
   */
  constructor(
    public readonly particleSystem: VTypeDoc['particleSystem'],
    options: ParticleSystem3dOptions<T> = {},
  ) {
    super();
    this.simulation = new ParticleSimulation<Point3, T>(particleSystem.capacity, 3, options);
    this.simulation.transform = {
      pointToSim: local => this.pointToSim(local),
      directionToSim: local => this.directionToSim(local),
    };
    this.addComponents(this.particleSystem);
    if (options.attachTo) {
      this.attachTo(options.attachTo, options.offset);
    } else {
      this.applyLocalSpaceTransform();
    }
    this.tick$.subscribe(([, delta]) => this.update(delta / 1000));
  }

  /**
   * Makes the emitter follow `target` (an entity, or anything with a `position` and `rotation`), at
   * `offset` in the target's frame. Particles already spawned are not affected (in world space).
   */
  public attachTo(target: IPositionable3d, offset: Point3 = Pnt3.O): void {
    this.attachment.attach(target, offset);
    this.syncAttachment();
  }

  /** Stops following the target; the emitter stays where it was (and is shown again, if hidden for it). */
  public detach(): void {
    this.syncAttachment();
    this.attachment.detach();
  }

  /** What the emitter follows, if anything. */
  public get attachedTo(): IPositionable3d | null {
    return this.attachment.target;
  }

  /** The emitter's position in the frame of what it follows. */
  public get offset(): Point3 {
    return this.attachment.offset;
  }

  public set offset(value: Point3) {
    this.attachment.offset = value;
    this.syncAttachment();
  }

  /** Whether `rate`/`bursts` spawn particles (`emit()` always works). */
  public get emitting(): boolean {
    return this.simulation.emitting;
  }

  public set emitting(value: boolean) {
    this.simulation.emitting = value;
  }

  /** Live particles. */
  public get count(): number {
    return this.simulation.count;
  }

  /**
   * Spawns up to `count` particles now (see `ParticleSimulation.emit`). Each starts at the emitter's
   * origin with the options' defaults; the options' `init`, then `init` given here, set it up. The
   * context's `pointToSim`/`directionToSim` map emitter-local points (relative to the attached
   * target, offset included) into the particles' space.
   * @returns How many were spawned
   */
  public emit(count: number, init?: ParticleInit<Point3, T>): number {
    this.syncAttachment();
    return this.simulation.emit(count, init);
  }

  /** Calls `callback` for every live particle, oldest first. */
  public forEachParticle(callback: (particle: Particle<Point3, T>) => void): void {
    this.simulation.forEachParticle(callback);
  }

  /**
   * `IFrameSwitchable`: moves the emitter by `delta` (an attached one follows its target, which the
   * world moves itself) and, in world space, every live particle: position (also the one before the
   * last step, which interpolation draws from) rotated and translated, velocity and own
   * acceleration rotated. A local-space system's particles move with the emitter. The options'
   * `gravity` is not touched: it is meant along `+Z`, which a frame switch never turns.
   */
  public onFrameSwitch(delta: Frame3d): void {
    this._position = delta.toGlobalPoint(this._position);
    this._rotation = delta.toGlobalRotation(this._rotation);
    if (!this.isLocalSpace) {
      this.simulation.forEachParticle(p => {
        p.position = delta.toGlobalPoint(p.position);
        const prev = delta.toGlobalPoint(p.prevPosition);
        p.prevPosition.x = prev.x;
        p.prevPosition.y = prev.y;
        p.prevPosition.z = prev.z;
        p.velocity = delta.toGlobalDirection(p.velocity);
        p.acceleration = delta.toGlobalDirection(p.acceleration);
      });
    }
    this.applyLocalSpaceTransform();
    this.particleSystem.setParticles(this.simulation.writeRenderBuffers());
  }

  /** Kills every particle. */
  public clear(): void {
    this.simulation.clear();
    this.particleSystem.setParticles(this.simulation.buffers);
  }

  /**
   * Advances the simulation by `delta` seconds and hands the result to the visual component. The
   * world calls it every tick; call it yourself only to drive a system outside of a world.
   */
  public update(delta: number): void {
    this.syncAttachment();
    if (this.attachment.away) {
      return;
    }
    this.simulation.advance(delta);
    this.particleSystem.setParticles(this.simulation.writeRenderBuffers());
  }

  /**
   * Shows or hides the particles according to `worldVisible`, hiding them also while the entity the
   * emitter follows is outside any world, then updates the children.
   */
  public updateVisibility(): void {
    this.particleSystem.visible = this.worldVisible && !this.attachment.away;
    super.updateVisibility();
  }

  private syncAttachment(): void {
    const pose = this.attachment.update();
    if (!pose) {
      return;
    }
    this._position = pose.position;
    this._rotation = pose.rotation;
    this.applyLocalSpaceTransform();
  }

  private applyLocalSpaceTransform(): void {
    if (this.isLocalSpace) {
      this.particleSystem.position = this._position;
      this.particleSystem.rotation = this._rotation;
    }
  }

  private pointToSim(local: Point3): MutablePoint3 {
    if (this.isLocalSpace) {
      return { x: local.x, y: local.y, z: local.z };
    }
    const r = Pnt3.rot(local, this._rotation);
    return { x: this._position.x + r.x, y: this._position.y + r.y, z: this._position.z + r.z };
  }

  private directionToSim(local: Point3): MutablePoint3 {
    if (this.isLocalSpace) {
      return { x: local.x, y: local.y, z: local.z };
    }
    const r = Pnt3.rot(local, this._rotation);
    return { x: r.x, y: r.y, z: r.z };
  }
}
