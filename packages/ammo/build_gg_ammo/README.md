This is a place where I build proprietary ammo.js for gg-web-engine.

The build fetches [AndyGura/ammo.js](https://github.com/AndyGura/ammo.js) (my own fork, itself
originally forked from the now-deleted `i12345/ammo.js`, which was in turn a more up-to-date fork
of the unmaintained upstream [kripken/ammo.js](https://github.com/kripken/ammo.js)) at the pinned
commit in `Makefile`, then applies the patches below on top before compiling. Whichever ammo.js
repo `AMMOJS_GIT_REPO` points at only supplies the JS/TS build tooling (Emscripten/CMake/
webidl2ts wiring) - the actual Bullet source is fetched separately from `BULLET_GIT_REPO` at its
own pinned commit (see `Makefile`), and `ammo.idl` plus the vehicle raycaster source are replaced
wholesale by `patch_files/` regardless of what the fetched repo ships, so this build isn't
sensitive to the fetched ammo.js repo's own Bullet submodule pin or `ammo.idl` version.

Reasons to build own ammo.js instead of using a stock upstream one:
1) The crucial feature, which bullet does not have: use collision groups for raycast vehicle. I
   already made a [PR](https://github.com/bulletphysics/bullet3/pull/4559) to bullet.
1) Expose `m_erp2` property of `btContactSolverInfo`, needed for fighting with object clipping
   problem, which appeared in bullet 2.84. Also made a PR to the (now-deleted) `i12345/ammo.js`
   about it.

(A third reason used to live here: `ammo.d.ts` was missing the `getPointer`/`compare` module
functions, hand-patched into the generated output. That's no longer necessary - the
[PR](https://github.com/anotherpit/webidl2ts/pull/2) fixing it in `webidl2ts` merged, and
`AndyGura/ammo.js`'s `package.json` depends on `github:anotherpit/webidl2ts` unpinned, so a fresh
`npm i` already pulls the fix.)

`patch_files/CMakeLists.txt` and `patch_files/Dockerfile` are a different kind of patch: not a
gg-web-engine feature, but keeping the build itself compiling against a moving Emscripten. The
`Dockerfile` pins `emscripten/emsdk` to an exact tag instead of `:latest`, and `CMakeLists.txt`
merges `EXTRA_EXPORTED_RUNTIME_METHODS` into `EXPORTED_RUNTIME_METHODS` and links the final
`ammo.js`/`ammo.wasm.js` with `em++` instead of `emcc` - both required once this build was re-run
against a current Emscripten (removed `EXTRA_EXPORTED_RUNTIME_METHODS` outright, and `emcc` no
longer defaults to C++ linkage the way it used to, so linking Bullet's C++ objects with plain
`emcc` fails with "undefined symbol: operator new"). If a future emsdk bump breaks the build again,
expect it to show up as one of these symptoms first.

A third symptom, since the `emsdk:6.0.8` bump: newer Emscripten's Node-detection shell code emits
`require("node:fs")` (the `node:`-prefixed scheme specifier) instead of bare `require("fs")` in the
generated `ammo.js`/`ammo.wasm.js`. That require is dead code in a browser bundle (it's gated
behind a runtime check for a Node environment), but webpack 5 treats `node:`-prefixed requires as
an unhandled URI scheme (`UnhandledSchemeError: Reading from "node:fs" is not handled by plugins`)
at bundle time regardless, and every consumer's `resolve.fallback: { fs: false }` - which already
handles the bare `require("fs")` case - has no effect on scheme-prefixed requests. The `copy`
Makefile target sed-strips the `node:` prefix back to the bare specifier automatically, so this
shouldn't resurface after a rebuild unless a future emsdk version starts prefixing other core
modules (`node:path`, etc.) the same way - if so, add them to that same `sed` invocation.

All changed file diffs in ammo.js and bullet can be found [here](./ammo_patches.txt) and [here](./bullet_patches.txt) appropriately


### What it builds

One file, `ammo.js`: Bullet as WebAssembly, with the binary inlined into Emscripten's JavaScript glue
(`-s WASM=1 -s SINGLE_FILE=1` in `patch_files/CMakeLists.txt`), so the adapter imports it like any
module and a consumer's bundler has no `.wasm` file to emit or serve. The heap starts at 64 MB and
grows when Bullet needs more (`ALLOW_MEMORY_GROWTH=1`). `make copy` also normalizes the regenerated
TypeScript declarations (`declare module Ammo` -> `declare namespace Ammo`, formatted with the repo's
prettier config), since the upstream `webidl2ts` is unpinned; with an unchanged `ammo.idl` they come
out identical to the committed ones.

### How to build
1) Docker has to be installed and started
1) enter this directory and run `make all`
1) commit the resulting changes under `../src/ammo.js` along with any `Makefile`/`*_patches.txt`
   changes

It works on macOS and on a Linux host alike. The compile container runs as root, so on Linux what it
writes into `ammo.js/builds/` is root's; the `build` target hands that folder back to the calling
user before the host's `npm run build:export` writes the typings there. A failed compile stops
`make` there, instead of exporting an empty `builds/` and leaving the committed binary in place.

Or trigger the `Rebuild self-built ammo.js` GitHub Actions workflow (`workflow_dispatch`) instead -
it runs the same `make all` in CI and commits the result back to the branch, so this no longer
requires a local Docker install. That workflow also runs automatically (without committing) on any
PR touching this directory, as a check that the build recipe still works - see
`.github/workflows/build_ammo.yml`.
