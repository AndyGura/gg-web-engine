/**
 * Tuning of the replica-correction helpers (`RigidBodyCorrection`, `MoverCorrection`). Gains are
 * per-second and get scaled by the tick delta, so frame rate doesn't change how a correction feels.
 * See {@link DEFAULT_CORRECTION_TUNING} for the defaults.
 */
export interface CorrectionTuning {
  /** Position error (world units) below which nothing is corrected. Default 0.02. */
  deadzone: number;
  /** Rotation error (radians) below which nothing is corrected. Default 1° (π/180). */
  rotationDeadzone: number;
  /** Position error (world units) above which the replica is snapped outright. Default 2. */
  snapDistance: number;
  /**
   * Per-second gain of position convergence: for a mover the fraction of the error removed per
   * second, for a dynamic body how fast its velocity converges to the corrective target velocity,
   * for a kinematic body the per-second lerp factor of its position. Default 6.
   */
  positionGain: number;
  /** Per-second gain turning a dynamic body's position error into extra velocity. Default 4. */
  velocityGain: number;
  /** Per-second slerp/lerp factor of rotation convergence. Default 8. */
  rotationGain: number;
  /** Upper bound of how far (ms) a snapshot is extrapolated forward along its velocity. Default 250. */
  extrapolateMaxMs: number;
  /**
   * When no newer snapshot has arrived for longer than `extrapolateMaxMs`, the owner's stream stalled
   * and the latest one has nothing more to say about where its entity is now. Until that silence
   * (`NetworkApplyContext.sinceReceivedMs`) lasts this long (ms), a moving replica is left to its own
   * simulation instead of being pulled back to the point the extrapolation stopped at - the next
   * snapshot will most likely find the replica about where it should be. Past it, the replica is
   * corrected to that point again. 0 turns coasting off. Default 1000.
   */
  coastMaxMs: number;
}

/**
 * Default correction tuning (frozen): deadzone 0.02, rotation deadzone 1°, snap distance 2,
 * position gain 6, velocity gain 4, rotation gain 8, extrapolation up to 250 ms, coasting up to
 * 1000 ms. A network layer merges its own overrides and each entity's
 * {@link INetworkSyncable.networkTuning} over it.
 */
export const DEFAULT_CORRECTION_TUNING: Readonly<CorrectionTuning> = Object.freeze({
  deadzone: 0.02,
  rotationDeadzone: Math.PI / 180,
  snapDistance: 2,
  positionGain: 6,
  velocityGain: 4,
  rotationGain: 8,
  extrapolateMaxMs: 250,
  coastMaxMs: 1000,
});

/**
 * What a replica gets alongside the owner's state in {@link INetworkSyncable.applyNetworkState}.
 */
export interface NetworkApplyContext {
  /** ms elapsed on the owner's clock since `state` was captured (after clock-offset correction) */
  ageMs: number;
  /**
   * ms elapsed on this peer since `state` arrived. Unlike `ageMs` it doesn't include the link's
   * latency, so it tells a stalled stream (it keeps growing) from a slow link (it stays below the
   * send interval). A replica coasts only by this; without it, it never does.
   */
  sinceReceivedMs?: number;
  /** this tick's delta, ms */
  dt: number;
  /** true when the controller demands an exact state (late join, takeover, structural snap) */
  snap: boolean;
  /** correction tuning in effect for this entity: the network layer's default merged with the
   * entity's own {@link INetworkSyncable.networkTuning} override */
  tuning: CorrectionTuning;
}

/**
 * The mapping between a world's local coordinates and the global ones a network layer sends - see
 * `Gg3dWorld.frame` (`Frame3d` implements it for `Point3`/`Point4`). Positions go through the point
 * methods, anything that is a vector rather than a place (velocities, angular velocity vectors,
 * offsets) through the direction methods, orientations through the rotation methods. 2D worlds
 * have no frame: their network state is in world coordinates as is.
 */
export interface NetworkFrame<D = unknown, R = unknown> {
  /** Maps a local position to a global one (rotation, then translation). */
  toGlobalPoint(p: D): D;
  /** Maps a global position to a local one; the inverse of `toGlobalPoint`. */
  toLocalPoint(p: D): D;
  /** Maps a local vector (velocity, offset, normal) to a global one: rotation only. */
  toGlobalDirection(v: D): D;
  /** Maps a global vector to a local one: rotation only; the inverse of `toGlobalDirection`. */
  toLocalDirection(v: D): D;
  /** Maps a local orientation to a global one. */
  toGlobalRotation(r: R): R;
  /** Maps a global orientation to a local one; the inverse of `toGlobalRotation`. */
  toLocalRotation(r: R): R;
}

/** What a correction ended up doing - handy for tests and debug overlays. */
export type CorrectionOutcome = 'none' | 'blend' | 'snap' | 'sleep' | 'coast';

/**
 * Per-entity networked-state contract, the network counterpart of `ISerializableEntity`: each
 * entity class decides what it broadcasts (`S` is whatever the class chooses, as long as it is plain
 * JSON) and how a replica reconciles toward it. Core never knows who owns an entity or how state
 * travels - a network layer (e.g. `@gg-web-engine/multiplayer`) calls `captureNetworkState` on the
 * owner, ships the result, and calls `applyNetworkState` on every other peer's copy. Built-in
 * entities implement it by delegating to `RigidBodyCorrection`/`MoverCorrection`.
 *
 * **State is global.** In a 3D world with a non-identity `Gg3dWorld.frame`, peers simulate in
 * different local coordinates, so every pose, velocity or direction in `S` (and in an
 * `INetworkInputDriven` payload) must be expressed globally: convert local → global in
 * `captureNetworkState`/`captureFullNetworkState` and global → local in `applyNetworkState`, through
 * the world's frame helpers (`world.toGlobalPoint`/`toLocalPoint`, `toGlobalDirection`/
 * `toLocalDirection`, `toGlobalRotation`/`toLocalRotation`), and read the frame at apply time, never
 * cache it. The correction helpers do this when given the frame (`RigidBodyCorrection.capture(body,
 * frame)`, `correct(..., tuning, frame)`; the same on `MoverCorrection`). Values a frame doesn't
 * change (a gear, a crouch flag, a body-relative move direction) pass as they are. With the default
 * identity frame - and in every 2D world - local and global are the same. Quantise what you send
 * (`quantizeNetPosition`/`quantizeNetVelocity`/`quantizeNetRotation`): global coordinates can be
 * large, and full doubles make the JSON long.
 */
export interface INetworkSyncable<S = unknown> {
  /** Owner side: the state to broadcast now. Must be plain JSON. */
  captureNetworkState(): S;

  /**
   * Replica side: reconcile local state toward `target`. The entity decides how (blend, velocity
   * bias, `move()` displacement, snap) - typically by delegating to a correction helper. May return
   * what the correction did (the helpers' own return value), which a network layer only uses for
   * diagnostics, e.g. counting the replicas it had to snap.
   */
  applyNetworkState(target: S, ctx: NetworkApplyContext): CorrectionOutcome | void;

  /**
   * Optional: state for a peer that has no local copy yet (late join / takeover). Defaults to
   * `captureNetworkState()`. Override when the tick payload is a delta or omits rarely-changing
   * fields.
   */
  captureFullNetworkState?(): S;

  /**
   * Optional: `false` makes a network layer ignore this entity entirely (neither captured nor
   * corrected) - e.g. an `Entity3d` with no rigid body, or with a static one that never moves.
   * Read when the entity is registered. Absent means `true`.
   */
  readonly isNetworkSyncEnabled?: boolean;

  /** Optional per-entity override of the network layer's correction tuning. */
  readonly networkTuning?: Partial<CorrectionTuning>;
}

/**
 * Returns whether `entity` implements {@link INetworkSyncable}, judged by the presence of both
 * `captureNetworkState` and `applyNetworkState` methods (duck typing, no `instanceof`). Does not
 * read `isNetworkSyncEnabled`.
 */
export function isNetworkSyncable(entity: unknown): entity is INetworkSyncable {
  return (
    !!entity &&
    typeof (entity as Partial<INetworkSyncable>).captureNetworkState === 'function' &&
    typeof (entity as Partial<INetworkSyncable>).applyNetworkState === 'function'
  );
}

/**
 * Per-entity input contract for entities a player can drive (a character, a car). A replica that
 * knows what the possessor is pressing predicts far better than one extrapolating from velocity
 * alone, since a released key is a discontinuity extrapolation cannot see. Not every possessable
 * entity is input-driven: one moved purely by game logic on its possessor's side reaches replicas as
 * state alone.
 */
export interface INetworkInputDriven<I = unknown> {
  /** Possessor side: what the local input driver has set on this entity since last sample. */
  captureLocalInput(): I;

  /**
   * Replica side: apply the possessor's input. `null` means "neutral" (takeover, lost or released
   * possessor) - the entity defines neutral (car: throttle 0, brake 1; character: no movement).
   */
  applyRemoteInput(input: I | null): void;
}

/**
 * Returns whether `entity` implements {@link INetworkInputDriven}, judged by the presence of both
 * `captureLocalInput` and `applyRemoteInput` methods (duck typing, no `instanceof`).
 */
export function isNetworkInputDriven(entity: unknown): entity is INetworkInputDriven {
  return (
    !!entity &&
    typeof (entity as Partial<INetworkInputDriven>).captureLocalInput === 'function' &&
    typeof (entity as Partial<INetworkInputDriven>).applyRemoteInput === 'function'
  );
}
