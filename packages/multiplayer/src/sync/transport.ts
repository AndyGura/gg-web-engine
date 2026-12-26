import { Observable } from 'rxjs';
import { WireChannel, WireMessage } from './wire';

/**
 * The seam between the transport-agnostic sync layer (`NetworkController`) and whatever moves
 * bytes: the P2P `WebRtcMeshTransport`, the in-process `LoopbackTransport`, or a future websocket
 * transport to a dedicated server. A transport with a single channel kind satisfies the interface by
 * ignoring the channel hint.
 */
export interface ITransport {
  /** This peer's id in the room; every other peer addresses it and sees its messages under it. */
  readonly localPeerId: string;

  /** ids of currently connected peers */
  readonly peers$: Observable<ReadonlyArray<string>>;

  /** snapshot of `peers$` */
  readonly peers: ReadonlyArray<string>;

  /**
   * Send `msg` to one peer, a list of peers (serialized once for all of them) or every connected
   * peer. `reliable` = ordered and guaranteed (ownership, spawns, join dumps, ...); `unreliable` =
   * unordered, may drop (the state stream).
   */
  send(to: string | 'all' | ReadonlyArray<string>, channel: WireChannel, msg: WireMessage): void;

  /** Every message received from another peer, with the sender's peer id, already deserialized. */
  readonly messages$: Observable<{ from: string; msg: WireMessage }>;

  /** emits a peer id once its connection is gone for good */
  readonly peerLeft$: Observable<string>;

  /**
   * Joins the room and opens connections to the peers already in it; resolves once those are open
   * (or the transport gives up waiting for some), so `peers` lists who was there. Called by
   * `NetworkController.connect`.
   */
  connect(): Promise<void>;

  /**
   * Leaves the room and closes every connection, so the other peers report this one on `peerLeft$`.
   * Called by `NetworkController.leave`; `connect()` may be called again afterwards.
   */
  disconnect(): void;

  /**
   * Optional interest management: the connected peers state should be streamed to (e.g. the
   * zoning 3×3 ring). Absent, or returning `undefined`, means every connected peer.
   */
  streamTargets?(): ReadonlyArray<string> | undefined;

  /**
   * Optional, with `streamTargets()`: whether `peerId` is inside the stream range, connected or not.
   * `false` means it is out of range and nothing else - a peer whose connection dropped, or that is
   * silent, while in range still answers `true`. Absent, a peer counts as in range exactly while it
   * is among `streamTargets()`.
   */
  inStreamRange?(peerId: string): boolean;

  /**
   * Optional: tell the transport where the local player is, so a zoning transport can publish its
   * cell. Called by `NetworkController` every heartbeat with `localPosition()` in global coordinates
   * (converted through a 3D world's `frame`), so peers in differently placed worlds share one grid.
   */
  updateLocalPosition?(position: unknown | null): void;
}
