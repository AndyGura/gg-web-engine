import { EntityJson } from '@gg-web-engine/core';

/**
 * One entity's slice of a `state` message.
 */
export interface StateItem {
  /** entity name - names are the ids on the wire */
  id: string;
  /** current owner; lets every peer compute event authority locally */
  owner: string;
  /** ownership generation; an older epoch is dropped */
  epoch: number;
  /** per-sender monotonic sequence; an older seq is dropped */
  seq: number;
  /** owner clock, ms */
  ts: number;
  /** the entity's `INetworkSyncable` payload */
  s: unknown;
  /** the entity's `INetworkInputDriven` payload, present only while possessed */
  i?: unknown;
  /** possessor, present only while possessed */
  pp?: string;
}

/**
 * Everything a peer without a local copy needs to reproduce one entity: in a join dump, a state
 * reply, or a takeover resync.
 */
export interface SpawnItem {
  /** The entity's name, its id on the wire. */
  entityId: string;
  /** level-JSON descriptor; present for runtime spawns only (shared content is built locally) */
  descriptor?: EntityJson;
  /** Peer id of the entity's current owner. */
  owner: string;
  /** Ownership generation the owner holds it at; adopted by the receiver along with the owner. */
  epoch: number;
  /** Peer id of the peer possessing the entity, `null` when it is Free. */
  possessor: string | null;
  /** owner clock, ms, when `full` was captured */
  ts: number;
  /** `captureFullNetworkState()` */
  full: unknown;
  /** owner clock, ms, after which the entity despawns */
  expiresAt?: number;
}

/**
 * Every message `NetworkController`s exchange (`t` tells the kind); plain JSON, carried by an
 * {@link ITransport} on the channel {@link channelOf} names. The kinds:
 * - `state` - the state stream: owned entities' snapshots (`StateItem`s), unreliable;
 * - `claim`, `possess`, `release`, `relinquish`, `takeover` - ownership and possession changes;
 * - `spawn`, `despawn` - runtime spawns (with a level-JSON descriptor) and removals;
 * - `joinRequest`/`joinDump`, `stateRequest`/`stateReply` - catching a joiner (or a peer that
 *   loaded shared content) up with the room;
 * - `app` - game-level messages ({@link NetworkController.send});
 * - `ping`/`pong` - clock sync, unreliable; `heartbeat` - position and away flag;
 * - `chunk` - one frame of a reliable message split by the transport.
 */
export type WireMessage =
  /** `n` counts the sender's state messages, so a receiver can tell how many never arrived */
  | { t: 'state'; items: StateItem[]; n?: number }
  /**
   * `full` (with `ts`, sender clock): the entity's full state, when its owner hands it to `candidate`
   * under interest management - that peer may hold no recent state of it
   */
  | { t: 'claim'; entityId: string; epoch: number; candidate: string; full?: unknown; ts?: number }
  | { t: 'possess'; entityId: string; epoch: number; peerId: string }
  | { t: 'release'; entityId: string; epoch: number }
  | {
      t: 'spawn';
      entityId: string;
      descriptor: EntityJson;
      owner: string;
      epoch: number;
      possessor: string | null;
      ts: number;
      expiresAt?: number;
      full: unknown;
    }
  /** `shared`: removed shared content - receivers keep a tombstone, so it stays removed for good */
  | { t: 'despawn'; entityId: string; epoch: number; shared?: true }
  | { t: 'joinRequest' }
  | {
      t: 'joinDump';
      /** shared level sources this peer has loaded */
      sharedLevels: string[];
      entities: SpawnItem[];
      /** shared entities removed for good (`despawn`), so a joiner removes them after loading */
      despawned: string[];
      /** ms this peer has been in the room - the joiner takes `app` from the most senior peer */
      since: number;
      app?: unknown;
    }
  /** `spawn`: the sender has no such entities - reply with whole runtime spawns (descriptor included) */
  | { t: 'stateRequest'; ids: string[]; spawn?: true }
  | { t: 'stateReply'; entities: SpawnItem[] }
  | { t: 'relinquish'; ids: string[] }
  | {
      t: 'takeover';
      /** the peer that went away */
      peerId: string;
      entityIds: string[];
      epochs: number[];
    }
  | { t: 'app'; data: unknown }
  | { t: 'ping'; t0: number }
  | { t: 'pong'; t0: number; t1: number; t2: number }
  | { t: 'heartbeat'; pos: unknown | null; away?: boolean }
  | { t: 'chunk'; id: string; idx: number; count: number; data: string };

/**
 * How a message travels: `'reliable'` is ordered and guaranteed, `'unreliable'` is unordered and may
 * be dropped (the state stream, clock-sync pings). A transport with one channel kind ignores it.
 */
export type WireChannel = 'reliable' | 'unreliable';

/** The channel each message kind travels on: everything but the state stream and the clock-sync pings is reliable. */
export function channelOf(msg: WireMessage): WireChannel {
  return msg.t === 'state' || msg.t === 'ping' || msg.t === 'pong' ? 'unreliable' : 'reliable';
}
