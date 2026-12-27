---
title: Introduction
description: GG Web Engine is an open-source TypeScript game engine for the browser. Peer-to-peer multiplayer physics with no game server, cars and character controllers built in, on Three.js or Pixi.js with Rapier, Ammo.js or Matter.js.
sidebar:
  order: 1
sources:
  - README.md
  - packages/core/package.json
verified: '6483a582'
---

**Multiplayer physics games in the browser, with no game server. Cars and character controllers
built in. TypeScript end to end.**

GG Web Engine is an open-source TypeScript game engine for the browser. A small, strictly typed core
(worlds, entities, clocks, input, levels, networking) drives battle-tested libraries plugged in
behind it: [Three.js](https://threejs.org/) or [Pixi.js](https://pixijs.com/) for rendering,
[Rapier](https://rapier.rs/), [Ammo.js](https://github.com/kripken/ammo.js) or
[Matter.js](https://brm.io/matter-js/) for physics.

[Live demos](https://gg-web-demos.guraklgames.com/) ·
[GitHub](https://github.com/AndyGura/gg-web-engine) ·
[npm](https://www.npmjs.com/package/@gg-web-engine/core) ·
[Changelog](/changelog/)

## What it is best at

- **Shared physics worlds over WebRTC, peer to peer.** 2-8 players in one physics world, in 2D or
  3D. Ownership, late join, reconnection and replica correction are built in; the only backend is a
  signaling channel (Firebase on its free plan, or none between tabs of one browser).
- **Driving games.** A car model with engine, torque table and gearbox, plus raycast vehicles.
- **Character games.** First- and third-person controllers in 3D and a platformer controller in 2D,
  on every physics backend.
- **Levels as data.** JSON levels with your own entity classes, blueprint-wired events and a
  serialization round trip. 3D scenes can be authored in Blender with the bundled exporter add-on.

Switching to another physics backend of the same dimension takes one line and, apart from a few
gaps listed on the [Backends](/backends/) page, needs no gameplay-code changes. Each backend keeps
its own simulation behavior, so expect to retune physics after a switch.

## How it fits together

Pick the core, one renderer and one physics engine of the same dimension:

| Combination | Install |
|---|---|
| 3D: Three.js + Rapier | `npm install @gg-web-engine/core @gg-web-engine/three @gg-web-engine/rapier3d` |
| 3D: Three.js + Ammo.js | `npm install @gg-web-engine/core @gg-web-engine/three @gg-web-engine/ammo` |
| 2D: Pixi.js + Rapier | `npm install @gg-web-engine/core @gg-web-engine/pixi @gg-web-engine/rapier2d` |
| 2D: Pixi.js + Matter.js | `npm install @gg-web-engine/core @gg-web-engine/pixi @gg-web-engine/matter` |

Each adapter brings the exact library version it is built against. Optional add-ons plug into the
same world: `@gg-web-engine/multiplayer` (peer-to-peer shared worlds), `@gg-web-engine/audio`
(positional audio), `@gg-web-engine/mobile-controls` (on-screen touch controls).

3D worlds are Z-up: `{x, y}` is the ground plane and `+Z` points to the sky.

## Where to go next

- [Installation](/learn/start/installation/): packages, starter templates, StackBlitz.
- [Your first scene](/learn/start/first-scene/): a world, a camera and falling boxes in 30 lines.
- [Entities and the tick loop](/learn/concepts/entities-and-tick-loop/): the mental model the
  rest of the engine builds on.
- [Examples](/examples/): 17 runnable demos, each on every physics backend of its dimension.
- [API reference](/api/): every package, generated from the TypeScript sources.

## Building with an AI coding agent

The repository ships Claude Code skills that teach an agent the engine's mental model, API and
pitfalls:

```bash
npx skills add AndyGura/gg-web-engine --skill gg-engine-app-development -y
```

Other agents get the same guide without a step: it ships as
`node_modules/@gg-web-engine/core/AGENTS.md`. Before installing anything, an agent can read the
whole engine in one request from [llms-full.txt](/llms-full.txt) (pitch, install lines, the guide
and one complete game per dimension), or start from the [llms.txt](/llms.txt) index. More in
[Working with coding agents](/learn/shipping/ai-agents/).

## Status

Releases so far are `0.0.N`, and the API can change between any two of them. Starting with 0.1.0,
breaking changes come only in a minor release (`0.1.x` to `0.2.0`), each listed in the
[changelog](/changelog/) with a migration note; the README's "Project status" has the full
versioning policy. The [README](https://github.com/AndyGura/gg-web-engine#readme) has an honest
"when to use it, and when not to" comparison with Three.js, Babylon.js, Phaser and Godot.
