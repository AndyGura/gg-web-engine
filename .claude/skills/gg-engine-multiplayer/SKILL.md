---
name: gg-engine-multiplayer
description: Work on packages/multiplayer (the @gg-web-engine/multiplayer shared-world networking package - NetworkController, ownership/possession, WebRTC mesh transport, Firebase/BroadcastChannel signaling, zoning, the room directory/lobby and its backends) or on the core networking contracts it drives (INetworkSyncable/INetworkInputDriven, RigidBodyCorrection/MoverCorrection, GgWorld.eventAuthority/commandGuard). Also covers making an entity class network-aware, adding possession to a game, and writing a new transport, signaling or lobby backend.
---

# Working on multiplayer

`@gg-web-engine/multiplayer` lets 2–8 peers share one physics world on any physics adapter. Read
the package `README.md` first for the consumer-facing picture; this file is about how it works and
what bit while building it.

## The model in one paragraph

**Ownership decides whose broadcast wins, never who simulates.** Every peer simulates every entity;
exactly one peer *owns* each networked entity and broadcasts its state, every other peer's copy (a
*replica*) is corrected toward that state. A peer *possesses* the entities its player drives - it
owns them until `release()` or a takeover; every other (*Free*) entity is arbitrated by an
`IOwnershipStrategy` (`NearestPeerOwnership`: distance + contact rules). Core knows nothing about
peers: it only defines how an entity is captured and corrected.

## Layout

```
packages/core/src/base/interfaces/i-network-syncable.ts   INetworkSyncable, INetworkInputDriven,
                                                          NetworkApplyContext, CorrectionTuning
packages/core/src/base/network/                           RigidBodyCorrection, MoverCorrection,
                                                          net-math (internal, 2D/3D at runtime)
packages/multiplayer/src/sync/   transport-agnostic: NetworkController (+ 2D/3D), wire types,
                                 ITransport, LoopbackHub/LoopbackTransport, VirtualScheduler,
                                 ClockSync, chunking, ownership strategies, LinkConditioner
packages/multiplayer/src/p2p/    WebRtcMeshTransport, ISignalingChannel, FirebaseSignaling (+ the
                                 shared resolveFirebaseApp/signInToFirebase), BroadcastChannelSignaling,
                                 zoning, room URL helpers
packages/multiplayer/src/lobby/  room directory and lobby above signaling: ILobbyBackend,
                                 RoomDirectory, Lobby, FirebaseLobbyBackend,
                                 BroadcastChannelLobbyBackend
packages/multiplayer/firebase/   deployable rules + optional sweep function (not in the npm package)
packages/multiplayer/test/       sync unit tests, in-process harness (all 4 physics adapters),
                                 p2p tests (fake RTCPeerConnection, fake Firebase), lobby tests
```

`src/sync` must never import from `src/p2p` or `src/lobby` - it is the half a future
dedicated-server package reuses. `src/lobby` knows nothing of the controller: an app joins a room,
then hands `lobby.roomId`/`lobby.localPeerId` to its transport.

## Core contracts (what an entity implements)

- `INetworkSyncable<S>`: `captureNetworkState(): S` (plain JSON) on the owner,
  `applyNetworkState(target, ctx)` on replicas (may return the helper's `CorrectionOutcome`, used
  only for diagnostics), optional `captureFullNetworkState()` (join/takeover),
  optional `isNetworkSyncEnabled` (`false` = ignored entirely) and `networkTuning`.
  `NetworkApplyContext` = `{ ageMs, sinceReceivedMs, dt, snap, tuning }` - `ageMs` is how old the
  snapshot is on the owner's clock (latency included), `sinceReceivedMs` how long ago it arrived
  here; `tuning` is the controller's merged with the entity's override, so helpers need no extra
  argument.
- `INetworkInputDriven<I>`: `captureLocalInput()` on the possessor, `applyRemoteInput(input | null)`
  on replicas; `null` = neutral (entity defines it).
- Built-ins: `Entity2d`/`Entity3d` (rigid-body snapshot; enabled only with a non-static body),
  `GgCarEntity` (chassis snapshot + gear/steering/throttle/brake/handbrake and `shiftMs`, the gear
  change in progress, adopted by age so a replica reconnects its engine when the owner does;
  input-driven;
  `autoShiftEnabled`, auto-suspended while remote input drives it; the snapshot's driving state is
  adopted only without remote input), both character entities
  (`MoverNetState`, input incl. `jumpSeq` = `jumpCount`, `externalDisplacement`, `actualVelocity`,
  `ISerializableEntity` with a `state` block the `"Player"` loader class applies).
- **An entity nested under a networked entity is never networked itself** - the parent's state
  covers it (a car's own `RaycastVehicle3dEntity` child, an app entity driving a child platform).
- App classes: implement the interfaces, delegate to `RigidBodyCorrection.capture/correct` or
  `MoverCorrection.capture/correct` (the latter needs the `INetworkMover` surface:
  `position/rotation/fallVelocity/airHorizontalVelocity/isCrouching/externalDisplacement/
  actualVelocity`). Payloads are global and quantised - see "Global coordinates on the wire".

`RigidBodyCorrection` (per body kind): extrapolate the snapshot by velocity (capped at
`extrapolateMaxMs`; a dynamic replica of a moving target whose snapshot arrived longer ago than that,
up to `coastMaxMs`, coasts on its own simulation - pinning it to the point extrapolation stopped at
made it snap back every `snapDistance` for as long as the stream stalled. A stall is judged by
`sinceReceivedMs` only: by `ageMs`, a link slower than `extrapolateMaxMs` looks stalled all the time
and its replicas are never corrected), deadzone → nothing (and an awake replica of a sleeping target
is put to sleep), `snap`/beyond `snapDistance` → write outright, else dynamic = steer velocity toward
`targetLv + error·velocityGain` at `positionGain`/s (a *P-controller on velocity*: adding the bias
to the previous tick's velocity accumulates and overshoots badly), sleeping target = glide with zero
velocity, kinematic = transform lerp only, static = never. Below `snapDistance`, `MoverCorrection`
doesn't write the position: the error becomes `externalDisplacement`, consumed by the next `move()`
(above `snapDistance`, or with `ctx.snap`, it snaps). It coasts through a stalled
stream the same way, and extrapolates by `v` (the owner's actual last-tick velocity) - `fallVelocity + airHorizontalVelocity` alone omit grounded
walking, so extrapolating by them makes every replica pull back toward a stale position.

## Global coordinates on the wire (3D world frames)

A 3D world may be one section of a larger open world, simulated near its own origin and placed by
`Gg3dWorld.frame` (`Frame3d`: translation + yaw about +Z). Physics stays local; **everything a peer
sends is global**, so two peers whose worlds have different frames agree on every entity's global
pose. Who converts what:

- **Entities convert their own payloads**, through their world's frame read at the call
  (`networkFrameOf(world)` in `core/src/3d/network-frame.ts`, internal: `null` without a world or
  for the identity frame, so identity-frame values stay bit-exact). `RigidBodyCorrection.capture(body,
  frame)`/`MoverCorrection.capture(mover, frame)` return global state; `correct(..., tuning, frame)`
  converts the global target to local first (`toGlobal`/`toLocal` on both helpers do the conversion
  alone and keep extra fields, for a payload extending the base state). Positions are points,
  `lv`/`av`/`fv`/`ahv`/`v` directions, `r` an orientation. `Entity3d`, `GgCarEntity` (chassis; its
  driving state is scalars) and `CharacterController3dEntity` (state, plus the input's `rotation`;
  its `moveDirection` is relative to the character and passes as is) do this.
- **`Network3dController` converts what it sends itself**, through `worldFrame()` (`null` on the base
  and 2D controllers): heartbeat `pos` (global, so zoning cells - `updateLocalPosition` - and the
  takeover election compare global positions; `localPosition()` itself stays local), and spawn
  descriptors' top-level `position`/`rotation` (`toWireDescriptor`/`fromWireDescriptor`). A
  descriptor with a `position` but no `rotation` was built at the sender's local identity: the
  sender adds its frame's global rotation, and a receiver with a frame turns a still-missing
  rotation into the global identity in its own local terms, so the replica isn't turned by the
  difference of the two yaws. Received heartbeat positions stay global in `PeerInfo.position`
  (`peers$`, `netStats().peers`): an app placing peer markers converts them with
  `world.toLocalPoint`.
  Class-specific vectors inside a descriptor's `config` (the `"Player"` class's `state` velocities)
  are not converted: the full network state applied with `snap` right after the spawn is built
  overwrites them. Received heartbeat positions are stored global and converted to local in
  `peerPositions()` for distance arbitration; a record's `snapshotVelocity` (global) is converted to
  local before it is compared with a body's velocity in contact claims.
- **Buffers stay global.** `rec.latest`, held state, held spawns and `claim.full` are kept as
  received; conversion happens inside `applyNetworkState`, with the frame as it is then. A frame
  change between receiving and applying can never apply a stale frame.
- **Quantisation**: the capture helpers round positions to 1 mm, velocities to 1 mm/s (angular:
  0.001 rad/s) and quaternion components to 5 decimals (`quantizeNet*` in
  `core/src/base/network/net-quantize.ts`); the controller rounds heartbeat positions and
  descriptors the same way. Global coordinates are ~1e5 m, and a full double serializes to 17
  digits; rounding also makes a resting entity's capture identical from tick to tick. A quantised
  quaternion is a little off unit length - `correct` normalizes the target, the character's
  `applyRemoteInput` its input rotation, and `fromWireDescriptor` a spawn descriptor's rotation
  (with or without a frame), so an entity that is not `INetworkSyncable` is built with a unit
  quaternion too. The unit-scaled default `deadzone` never goes below `2e-3` (twice the worst
  3D rounding error of a position): with a small `unitScale` the scaled 0.02 m would fall inside the
  1 mm wire step and a resting replica would keep blending toward rounding noise, never sleeping. An
  explicitly passed `tuning.deadzone` is used as given.
- **A frame switch needs nothing from the network layer.** `Gg3dWorld.switchFrame` moves a peer's
  content between two ticks without changing anything globally, and since nothing here caches a
  local coordinate (every conversion reads the frame at the call), the other peers see no change:
  no snap, no jump, owner or replica side alike.
- **2D worlds have no frame**: their state is in world coordinates as is (still quantised).
- Tests: `test/harness/world-frame.spec.ts` (3D adapters) runs two worlds ~100 km from the origin,
  yawed against each other; a mutation that skips either the entity-side or the controller-side
  conversion fails it. `test/harness/switch-frame.spec.ts` switches the owner's or the replica
  peer's frame while a possessed car drives, and checks that neither peer sees the car or its
  replica move further in one tick around the switch than just outside it (setting `world.frame`
  without moving the content fails it).

## Tick integration

`NetworkController` ticks at `TickOrder.NETWORK_IN` (100): process newly added entities, apply
remote input (only when a new packet arrived) and corrections (every tick - extrapolation keeps
moving), arbitrate every `arbitrationIntervalTicks`. Capture + send happen on
`tickForwardedTo$('PHYSICS_WORLD')` (right after the physics step), at `sendRate` with a keepalive for
unchanged state. Everything that must run while the world clock is paused (heartbeats, clock sync,
join handshakes, link latency) runs on the injected `NetScheduler`, never on `tick$`.

While a session is joined the controller also holds three neutral hooks on its world, installed and
restored together (`installSessionHooks`/`uninstallSessionHooks`): `eventAuthority`, `commandGuard`,
and `localPauseAllowed = false`. The last one is what a pause menu obeys: core's `ScreenManager`
does not pause a covered screen's world while it is `false`, so opening a menu never freezes the
shared world for the other peers (the local player's input is still switched off).
`world.pauseWorld()` itself is not blocked - a join handshake relies on it.

## Things that bit, and the rule each one left behind

- **Classify entities lazily, at the next `NETWORK_IN` tick, never inside `entityAdded$`.** Whether an
  entity is shared or a runtime spawn is often decided *after* `addEntity` (`markShared` right after
  `attachToChunk`, a level group parented after a generator self-added its entity). Pending entities
  wait until the session is joined.
- **While any remote spawn is being built, don't classify pending entities at all.** A generator
  (e.g. `"Primitive"` → `addPrimitiveRigidBody`) adds the entity to the world under a provisional
  auto-name *before* `createEntity` resolves and renames it; a tick in between registered it as a
  local spawn and bounced a copy back - an endless spawn ping-pong between peers. A `possess()` of an
  entity that can't be registered yet (this case, or a session that isn't `'joined'`) goes to
  `desiredPossessions`, drained every joined tick, after `connect()` and after a resync - never
  return `false` for it: games ignore the result, and a dropped possession leaves the player's own
  character Free, so another peer may take it.
- **A link can open long after joining.** Join dumps only cover the links open during `connect()`;
  a slow or retried connection opens late. Each side then sends the other a `spawn` of every runtime
  spawn it owns (`sendOwnedSpawns`), or the other never builds them and drops their state as unknown.
  Spawns are idempotent: a peer still joining may get the same entity from a `spawn` and its dump,
  and `spawnFromItem` skips an id already built or being built.
- **Departed ≠ out of range.** With zoning, a peer leaving the connect ring is still in the room and
  still owns its things; a takeover election for it causes split-brain ownership. The transport
  reports `peerLeft$` only when a peer leaves the signaling presence - also for one whose connection
  aged out earlier (`announced` survives the age-out); the controller's `departed` set (peerLeft or
  heartbeat timeout *while connected*) is the only thing that makes an owner "unavailable", and
  owner-silence claims apply only to connected owners.
- **Out of view is its own state, and only exists with interest management.** `streamTargets()`
  returning a list (zoning) turns it on; `undefined` (full mesh, the default) means nothing is ever
  out of view and none of the following runs. An owner is out of view for a record when it is not
  the local peer, not `departed`, outside the stream range (`transport.inStreamRange(owner)` is
  `false`), and the record got no state for `outOfViewGraceMs` - both conditions, because the two
  peers' rings change at slightly different moments, and silence alone is just a bad link. Distance
  must be the only reason: `inStreamRange` answers from the peer's published cell, connected or not,
  so a connection that dropped while the peer is in range, a crashed tab or a hidden one never count
  (those end in a takeover, or keep the entities frozen until the peer is back) - judging by "not
  among `streamTargets()`" instead makes props vanish whenever a link fails. For such a record, every tick: no correction (a
  replica steered to a frozen snapshot while the possessor's last input still drives it snaps back
  forever) and neutral input, once. At arbitration cadence (`updateView`, right after `arbitrate`):
  possessed + shared → **hidden** (`hide`: removed from the world without dispose, record kept,
  `hiddenParent` remembered); possessed runtime spawn, or Free runtime spawn nobody claimed →
  `discard` (unregister + local removal); Free shared → left alone, simulated locally. `arbitrate`
  treats an out-of-view owner like an unavailable one, so the nearest local player claims first.
  Hidden only applies to shared content because that is the content that can't be rebuilt from a
  descriptor.
- **A hidden record has an entity outside the world.** Everything that walks `records` must skip it
  or handle it: `networkIn` and `arbitrate` skip, `onEntityRemoved` ignores it (that removal is the
  hide itself), and removing one goes through `discard`/`discardHidden`, which dispose the entity -
  `removeLocally` is a no-op for an entity without a world, so it would leak. It wakes (`wake`:
  re-added under its parent, next correction snaps) when state for it is accepted
  (`acceptStateItem`/`applySpawnItem`), when the local peer becomes its owner (`setOwner`: takeover,
  `leave()`, a `claim` naming it), or when its owner departs. A hidden entity sits at the pose it had
  when its owner went out of view, and whoever owns it broadcasts that pose - so an owner handing an
  entity to another peer under interest management puts its full state in the `claim` (`full`, `ts`),
  and the candidate applies it with `snap` if the record was hidden. Never wake on a mere owner change to another remote peer:
  it would show up at a stale position until that peer's state arrives. Its disposal by somebody
  else (the chunk it belongs to unloads) is noticed through `onRemoved$` completing. If the game
  builds a new entity under a hidden record's name, `tryRegister` gives the new entity the old
  record's owner, epoch, possessor and snapshot and hides it at once.
- **Hiding removes an entity from the world and adds it again later.** An entity class must survive
  that: a subscription made in `onSpawned` has to end at removal (core's `whileSpawned(source)`, or
  `onTick(handler)` for `tick$`), or every re-add stacks another per-tick update. The same holds for
  `NetworkController` itself, which an app may remove and add again (multiplayer off and on): its
  `onSpawned` subscriptions go into `subscriptions`, ended by `onRemoved`, or through `onTick`.
- **With interest management, runtime spawns follow the stream ring, not the link.** They are sent
  when a peer enters the stream targets (`syncStreamTargets`, from `flushState`), a new spawn goes
  to the stream targets only, and a join dump for a peer out of view leaves them out - otherwise a
  peer inside the connect ring but outside the stream ring builds an entity only to remove it after
  the grace period. The sender only re-sends after it saw the peer leave its own targets, so the
  receiver has a pull as well: state for an unknown id from its owner triggers one
  `stateRequest { spawn: true }`, answered with whole runtime spawns (shared ids are not answered).
  For the same reason `arbitrate` hands a runtime spawn only to a peer it was sent to (a stream
  target that is in `streamedTo`), whatever the strategy proposes: a peer that never built it answers
  the `claim` with `relinquish`, and the two bounce ownership every cooldown. Shared content can go
  to any connected peer - it exists there.
- **A peer without a position keeps its last zoning cell.** An empty cell (`''`) counts as inside every
  ring - right for a peer never placed yet, but a hidden tab (heartbeat `pos: null`) or a spectator
  publishing it would make every peer in the room connect and stream full state to the one peer that
  needs the least. `ZoneTracker.update(null)` keeps the current cell.
- **Shared levels registered after joining are new content, not a mismatch.** Two peers connecting
  at once each see the other's dump list only the first level; the level check runs only for sources
  registered before `connect()` (not on resync).
- **Tombstones only mean removed shared content.** A `despawn` of shared content carries
  `shared: true`, and only those are tombstoned (and listed in join dumps) - a runtime spawn's id
  never is: tombstones live forever, and a stale one makes a joiner drop the live entity that later
  reused the name (a player's character legitimately comes back under the same name after leaving a
  car). A runtime spawn also clears a tombstone for its id.
- **`despawn` works for non-networked shared content** (a coin trigger): broadcast and remove by name,
  and pending/joined entities whose name is tombstoned are removed on processing.
- **Peers' clocks share no origin.** `performance.now()` counts from each tab's start, so a remote
  timestamp means nothing before that peer's clock sync is `ready` (`toLocalTime` returns "now"
  until then). A duration crosses the wire as two timestamps of one sender - a spawn's lifetime is
  `expiresAt - ts`, added to the receiver's own clock - never as one converted absolute time.
- **A peer's clock offset must never step.** Replicas are extrapolated by sender timestamp, so a
  change of the offset by `d` ms moves the target of everything that peer owns by `speed × d` at
  once (70 m/s × 40 ms = 2.8 m: a teleport, or a lunge below `snapDistance`). A LAN never shows it.
  Three rules follow. (1) One ping/pong only bounds the offset (`t2 - t3 <= offset <= t1 - t0`), and
  its midpoint is off by half of whatever one leg was delayed (network, or a busy main thread
  delaying the handler that stamps the time) - so `ClockSync` never averages: it takes the tightest
  bound of each direction over a window of the latest samples, and a delayed sample just isn't one
  of them. (2) Pings and pongs travel `unreliable`: a retransmitted or head-of-line-blocked one
  measures the retransmission, a lost one is only a missing sample. A pong is valid whenever it
  arrives (it carries its own `t0`). (3) Once `ready` (3 samples, which the burst of pings on a
  newly opened link delivers within half a second), `offset` slews toward the estimate at a few
  ms/s as `advance(now)` is called, and steps only for a gross error or when a sample contradicts
  the window (the remote clock itself jumped). In a test, give a peer its own clock origin by
  wrapping the shared scheduler with a shifted `now()`.
- **Contact claims compare pre-impact speeds** (the latest snapshot's `lv`), never the bodies' current
  velocities - those are post-solve, and the hit body is then often the faster one, which made it
  "claim" the hitter right back. Some adapters (Ammo) report impulse 0 on a contact's first step;
  `ContactContext.estimatedImpulse` (closing speed × lighter mass) is the adapter-independent stand-in.
- **2D worlds are meters, like 3D.** Every distance default (deadzone, snap distance, ownership
  floor, impulse threshold) is scaled by `unitScale`, which is 1 on both `Network2dController` and
  `Network3dController`; only a world that deliberately uses another unit passes it.
- **One prefixing controller per process.** The default-name middleware (`prefixEntityNames`) is
  process-wide, because names are generated at construction, before an entity has a world. It is
  registered while the controller is in a world (`onSpawned` to `onRemoved`), not only while
  connected: an entity built before `connect()` (the player's character) still needs a peer-unique
  name once it is networked. A second prefixing controller warns and doesn't register, so prefixes
  never stack. The in-process harness turns prefixing off for every peer. Shared content must be named
  explicitly, because its auto-generated names differ between peers.
- **`connect()` must not decide whom to wait for before presence is known** - wait for the first
  presence snapshot containing the local peer, plus the signaling's `discoveryDelayMs`
  (`BroadcastChannelSignaling` peers only answer a newcomer's announcement), or a joiner thinks it is
  alone and claims everything.
- **Every `await` in a join path is a cancellation point.** `leave()` can run while `connect()` or
  `returnFromAway()` waits on the transport or on join dumps, and `disconnect()` while the transport's
  own `connect()` waits on signaling. Both bump a generation counter that the suspended code checks
  after each `await`. The teardown also resolves a pending join and resumes a world paused for it, so
  nothing finishes joining a session that was left. A failed join (transport error, level mismatch)
  tears the session down to `'idle'`, so `connect()` can be retried; never leave it in `'connecting'`.
- **A departed peer's possessed entities stay in the world.** The takeover election (nearest remaining
  peer) only moves ownership to the taker and clears possession; removing a departed player's
  character is the game's decision. The pattern: on `peers$` and `ownershipChanged$`, `despawn` every
  character whose player isn't in `[localPeerId, ...peerInfos]` and that is `isNetworked` and
  `isLocallyOwned` - so only the taker removes it. Two traps: a hidden tab (`goAway`) triggers the same
  takeover while its peer stays in `peerInfos` (with `away: true`), so check presence, never just
  "possessor became null"; and `isLocallyOwned` is `true` for a not-yet-classified (not networked)
  entity, hence the `isNetworked` guard. A peer back from away should respawn its character if it's
  gone (`resynced$`).
- **`takeoverPossessed: false` pins possessed entities to their peer.** The takeover election (departure,
  heartbeat timeout, a hidden tab's `goAway`) then skips what the gone peer possesses: owner and
  possessor stay, replicas get `applyRemoteInput(null)` (the last input would otherwise drive them on
  forever) and freeze on the last snapshot; the peer's next state packet brings the input back.
  Arbitration never touches a possessed record, so nothing else can move it. Every peer must use the
  same value. It doesn't cover an entity not possessed *yet* (a shared entity whose player hasn't
  connected is Free and gets arbitrated until that player's `possess` arrives).
- **Silence is never measured across a local stall.** A frozen main thread (or a throttled timer)
  resumes with everything the others sent still queued behind the timer or tick that runs first, so
  every peer looks silent for the whole freeze - the stalled peer would declare them all departed and
  take over everything. `checkStall()` runs at the start of both the world tick and the heartbeat
  timer; a gap of over two heartbeat intervals since either last ran refreshes every peer's
  `lastHeard` and every remote record's `lastStateAt`. Anything new that judges silence must call it
  first. In the harness, a stall is `scheduler.time += N` (all peers at once).
- **Every record always has an owner, also outside a session.** `leave()` makes the local peer owner
  of everything (it is alone) and keeps its possessions, queued in `desiredPossessions`. Without that,
  a reconnect started from stale owners - one that left the room meanwhile was neither connected nor
  `departed`, so nothing ever reclaimed its entities, frozen on its last snapshot. A `connect()` after
  a session is a *rejoin*: dumps are applied with force (the room's ownership wins whatever the
  epochs), the queued possessions are taken at once, and a non-shared record nobody vouched for is
  gone from the room - removed if it was a remote spawn, re-announced (`spawn`) if it was our own.
- **Presence `ts` is refreshed every 2 minutes**, because the optional backstop sweep deletes presence
  older than 10 minutes. The sweep needs the Blaze plan and the default project runs without it, so
  the client must never depend on it - `onDisconnect()` removal is the cleanup mechanism.
- **A rules change is a contract change.** `firebase/database.rules.json` is deployed by hand
  (`firebase deploy --only database`); keep it and the package README's rule list in agreement when
  changing what the client writes. The in-memory stub (`test/stubs/firebase.ts`) doesn't enforce rules,
  so a mismatch only shows up live, as `PERMISSION_DENIED` in the browser console.

## Rooms and lobby (`src/lobby`)

`RoomDirectory` (room list, create, join - one operation at a time, a fresh peer id per join) and
`Lobby` (one room the local peer is in) are backend-agnostic; an `ILobbyBackend` only stores and
enforces. Everything derived - host, readiness, the stale-match cleanup, `'lost'` detection - is
computed by `Lobby` from the backend's `LobbyRoomSnapshot`s, so both backends behave the same.
`NetworkController.waitForPeers(peersOrCount, timeoutMs)` is the session-side half: it resolves on
open links (`peerInfos`), never on presence, and `false` on timeout or when the session ends.

- **Host = senior member, computed, never elected or stored**: earliest `joinedAt` (backend time),
  ties by peer id. Every peer sorts the same records the same way. `isHost` is also `false` while
  `connected$` is: a peer cut off from the backend must not act as host. A stored "host" field
  would need migration on every leave and crash; seniority migrates by itself.
- **Admission must be atomic, and the rules can't count.** Firebase: a member counts only with a
  `seats/{index}` node taken by `runTransaction` (index below capacity, its holder's member record
  present). A member record without a seat is a join in progress or a refused one, and is never
  listed - so the room never shows a 9th player for a moment. A check-after-write scheme (write the
  record, then count and back out if over) shows that flicker and lets two equal-ranked joins both
  in. BroadcastChannel has no transactions: a join announces a claim, listens for `settleMs`, and
  goes in only if members plus claims that started earlier leave a free place.
- **`onDisconnect().remove()` is registered before the node it removes is written** (the member
  record, and on create the room's seat 0 too) - removing a node that doesn't exist is allowed by
  the rules, so this works before the room exists. A tab closed in between otherwise leaves a ghost
  member forever. The one exception is a seat taken by a transaction: its index is only known after
  the commit, and arming removals for seats it might not get would delete somebody else's seat on
  disconnect. A seat orphaned in that gap (its member record removed by its own `onDisconnect`) is
  not counted, the rules let anyone remove it, and the next join does.
- **Never cancel an `onDisconnect` on leave**: send the removals, leave the registrations armed
  (harmless once the nodes are gone). Cancelling first leaves the member in the room forever when the
  tab goes away before the removal is sent. `Lobby.leave()` closes locally first and sends the
  removal before any `await`.
- **A lost connection means the member is gone.** `Lobby` closes with `'lost'` when `connected$`
  drops or its member record disappears, and still sends its own removal: a short drop the server
  didn't notice would otherwise leave a ghost (the removal lands whenever the connection is back,
  and only touches this peer's own, never-reused records).
- **Build from `match.roster`, never from live members**: a join or leave racing `startMatch`
  makes the member lists differ between peers. Seat creation is refused while `match` exists. A
  member that slipped in between the host reading the members and writing the match is in the room
  but not in the roster; when no roster member is left the host ends the match itself, or the room
  would never admit anyone again.
- **Rounds key everything that repeats** (ready, start, results), so a value from the previous race
  is never read as the current one, and nothing has to be cleared between rounds. A new round's
  result replaces the old one for that subject; the same round's first write wins (Firebase: a
  transaction committing only on `null` or another round; BroadcastChannel: the earliest `(at, by)`
  on every tab, so `writeResult` waits `settleMs` before answering).
- **App values are JSON strings in Firebase**: the database drops `null`s and empty objects/arrays
  and refuses `.`/`#`/`$`/`[`/`]`/`/` in keys, so `meta`, member `data`, `state` and result values
  are stored stringified, and the rules cap their length. Result subjects are keys, hence
  `[0-9A-Za-z_-]{1,64}`.
- **A disposed backend completes `room$`**, which closes the lobby as `'left'`.

## Testing

- **In-process harness** (`test/harness/harness.ts`): several `GgWorld`s joined by a `LoopbackHub` on
  one `VirtualScheduler`; `step()` advances network time and every world clock in lockstep
  (`worldClock.step` on paused worlds). `in-process.spec.ts` runs every scenario on rapier2d, matter,
  rapier3d and ammo (`describe.each(ADAPTERS)`); add new scenarios there. Use `adapter.at/up/along` and
  compare distances in meters (`dist / adapter.unit`). matter-js never falls asleep on its own.
  `LoopbackHub.partition`/`heal` simulate a crashed peer (silent, noticed by heartbeat timeout);
  `cutLink`/`openLink` simulate two peers out of each other's zoning connect ring (no link, nobody
  left); `cutStream`/`openStream` two peers linked but outside each other's stream ring. The hub
  only reports stream targets (so out-of-view handling only runs) once `interestManagement` is on -
  `cutStream` turns it on, set it by hand to combine it with `cutLink` alone.
- `Entity3d.position`/`rotation` read a cached value, refreshed from the body by each tick's
  transform binding. A test that writes `objectBody.position` directly and reads `entity.position`
  before the next tick reads the old pose (a frame-switch simulation looked like a 100 m snap that
  way); write through `entity.position`, or read `objectBody.position`.
- Adapter sources are mapped in jest (`@gg-web-engine/<adapter>` → `../<adapter>/src`) and resolve
  through the workspace - **don't add adapter packages to `devDependencies`**: the release script
  installs each package standalone against the freshly published core, and the old adapter versions'
  peer ranges would conflict.
- `firebase/*` is mapped to `test/stubs/firebase.ts`, an in-memory Realtime Database (with real-RTDB
  pruning of empty nodes) - `FirebaseSignaling` and `FirebaseLobbyBackend` are tested against it.
  It has `get`, an atomic `runTransaction` (`state.denyTransactions` makes it fail like a refused
  write), `serverTimestamp()` = `state.serverTime` (give two joins different times, or seniority
  falls to the random peer ids), and `fakeFirebase.write(path, value)` for server-side values such
  as `.info/connected` (`null` until written - a `Lobby` is never host then). `onDisconnect`
  registrations belong to the uid current at the call: switch clients with `asNewClient()` only
  between one client's completed operations.
- jsdom has no `BroadcastChannel`; the lobby spec installs node's (`worker_threads`), which has the
  browser's semantics (no delivery to the posting instance, delivery to other instances in the
  process), so each "tab" is one backend instance. Use a fresh `channelName` per test and dispose
  every backend, or its heartbeat interval keeps jest alive. `test/p2p/fakes.ts` has a fake
  `RTCPeerConnection` and an in-memory signaling hub for `WebRtcMeshTransport`.
- **Real connection timing** is never tested automatically. `WebRtcMeshTransport.setupTimes` holds each
  link's setup time; with every peer on one machine it measured 71–680 ms. That is a best case, since
  peers on one machine connect over local host candidates and real peers add STUN (and possibly TURN)
  round trips. Check zoning cell sizes against it: speed × setup time must fit in the one-cell margin.
- **A clean link hides timing bugs.** Loopback and same-machine WebRTC deliver in under a millisecond,
  in order, with nothing lost. `LoopbackHub` conditions (latency, jitter, loss) cover tests;
  `LinkConditioner` (`controller.conditioner`, the `net_lag` console command) reproduces a real link
  on the receive path of a live peer: jitter, delivery stalls released as a burst, and reliable
  messages delayed like a retransmission, holding back the sender's later ones (one queue per sender
  drained by one timer at a time: timers of their own don't keep the order, since a host cuts a delay
  to whole milliseconds and two messages due at the same moment then fire in either order). The `net_panel`
  command shows what the link is doing while it happens (`NetDebugPanel`, fed by
  `controller.netStats`): a per-peer offset that keeps slewing or a snapshot age that jumps is the
  clock, a rising `loss` is the link, and `jump`/`lunges`/`snaps` say whether a replica's target
  actually moved (`jump` is the distance between the old and the new snapshot, both extrapolated to
  the moment the new one arrives - near zero for steady motion whatever the latency). Snaps are
  counted from what `applyNetworkState` returns, so an app entity that wants to show up there returns
  its correction helper's outcome. Loss comes from the counter `n` on every state message; a
  transport that splits a state message must keep `n` on every part. A late message takes back a loss
  only if its own counter was counted as lost (a gap after a paused stream never is). Every outgoing message must go through the
  controller's `transmit()`, never `transport.send()` directly, or the stats miss it.
- Live: open an example's `?room=` URL in two tabs (BroadcastChannel signaling needs no backend).
  Automation tabs are hidden: `requestAnimationFrame` doesn't tick and `setTimeout` is clamped to ≥1 s,
  so drive worlds with `worldClock.step(16)` in a loop that yields through a `MessageChannel` (not
  throttled) so network events still run between steps.

## Writing a transport or signaling backend

`ITransport`: `localPeerId`, `peers$`/`peers` (connected), `send(to | to[] | 'all', 'reliable' |
'unreliable', msg)`, `messages$`, `peerLeft$` (left for good), `connect()`, `disconnect()`, optional
`streamTargets()` (interest management) and `updateLocalPosition()` (zoning). A single-channel
transport ignores the channel hint. Serialize a message once per `send()`, whatever the number of
targets: the controller sends each state flush to all of `streamTargets()` in one call. An unreliable message must never
wait in a send queue: delivered late it is useless (a stale snapshot, a clock-sync ping measuring the
queue), and the queue turns one lost packet into a stall. `WebRtcMeshTransport` drops it while the
channel's `bufferedAmount` is above `unreliableBufferLimit` - checked once per message, before its
first frame, so the frames of one split state message aren't starved by each other. `ISignalingChannel`: rooms, presence (with zoning cells), SDP/ICE
relay, optional `discoveryDelayMs`. A server variant pairs a websocket `ITransport` with
`AlwaysServerOwnership`.

`ILobbyBackend`: `rooms$`/`room$` (snapshots listing admitted members only), `connected$`,
`serverTimeOffset$`, `createRoom`/`joinRoom` (atomic within capacity, refused during a match,
`LobbyJoinError`)/`leaveRoom`, `write` (a `LobbyWrite`: member data, ready, state, match, start),
`writeResult` (first write of a round wins). Its doc lists the guarantees; see "Rooms and lobby"
above for how the two built-in backends meet them. A server variant keeps the room in the server's
memory and gets all of them for free.

## Keep this skill current

When work on `packages/multiplayer` or the core networking contracts hits a pitfall this file doesn't
mention, or something here turns out wrong, fold a short note (what went wrong, why, the fix) into the
relevant section before finishing. Describe the current behavior, not the change history - that
belongs in `CHANGELOG.md`/`milestones.md`. Never name a real `examples/*` app here; describe the
scenario generically.
