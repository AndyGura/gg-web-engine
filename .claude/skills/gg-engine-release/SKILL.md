---
name: gg-engine-release
description: Cut a new gg-web-engine release — version bump commit convention, the publish pipeline across all packages, and post-release manual follow-ups. Use when the task is to release/publish a new version of the engine's npm packages, not ordinary feature development.
---

# Releasing gg-web-engine

All `@gg-web-engine/*` packages are released **together, at the same version number**, driven by a
single commit convention plus one orchestration script. There is no per-package independent
versioning.

## Trigger

A push to `main` whose latest commit message matches `^\[pre-release\] \[X\.Y\.Z\]` runs
`.github/workflows/release_action.yml`. Any other commit message on `main` makes the job exit early
(`PRE_RELEASE=false`) — it's a no-op, not a failure. So "cutting a release" in practice means
landing a commit on `main` with that exact message prefix and the target version.

## Choosing the version number

The README's "Project status" holds the versioning policy, in force from 0.1.0: breaking changes
come only in a minor release (`0.1.x` to `0.2.0`), and a patch release only fixes bugs and adds
backwards-compatible API. Breaking includes a physics-backend simulation change a game would have
to retune; the dev console and the wrapped libraries' native objects are outside the public API.
So before picking `X.Y.Z`, read `Unreleased` in `CHANGELOG.md`: any breaking entry means a minor
bump, and every breaking entry needs a migration note (add it before the trigger commit if one is
missing).

## `CHANGELOG.md` is rolled by the pipeline, not by hand

The root `CHANGELOG.md` (Keep-a-Changelog format) has an `## [Unreleased]` section that every PR
with a user-visible change appends to (the PR template's checklist asks for it). The release job
rolls it itself, as its very first step after parsing the version out of the trigger commit and
before any install/build/publish — `etc/roll_changelog.sh X.Y.Z`:

1. Asserts the literal string `[Unreleased]` occurs **exactly twice** in the file: the
   `## [Unreleased]` heading and the `[Unreleased]: <repo>/compare/<prev-tag>...HEAD` link line.
   It also asserts `[X.Y.Z]` isn't already mentioned. Any mismatch prints the offending lines and
   exits non-zero, failing the job within seconds, before `core` is anywhere near npm. This is
   why the file's own preamble spells the marker as `` `Unreleased` `` without brackets: a third
   occurrence anywhere (prose, a code span, a stray link) aborts the release.
2. Renames the heading to `## [X.Y.Z] - YYYY-MM-DD` (UTC today) and inserts a fresh, empty
   `## [Unreleased]` heading above it.
3. Rewrites the link line into two: `[Unreleased]: <repo>/compare/X.Y.Z...HEAD` followed by
   `[X.Y.Z]: <repo>/compare/<prev-tag>...X.Y.Z` (the previous tag is read from the old link, so a
   skipped/failed version number is handled automatically).

The rolled file is picked up by the workflow's "Update version in git" step along with the
`package.json` bumps, in the `X.Y.Z release` commit. `etc/publish_new_version.sh` never touches
`CHANGELOG.md`.

So the `[pre-release] [X.Y.Z]` trigger commit needs **no** changelog edit; it can be an empty
commit. Before pushing it, only check the two-marker invariant holds on `main` (a quick
`grep -c -F '[Unreleased]' CHANGELOG.md` should print `2`), and if `[Unreleased]` is empty (a
rebuild-only release such as a CI fix) add a one-line note under it saying what the release
re-publishes and why, so the version sequence in the file stays gap-free except for genuinely
failed attempts (which the file's preamble already explains). The script can be run locally
against a copy to preview the result: `etc/roll_changelog.sh X.Y.Z /path/to/copy.md` (it's
BSD/GNU-portable — plain `grep`/`awk`, no `sed -i`).

## What the pipeline does (`etc/publish_new_version.sh X.Y.Z`)

0. Before `etc/publish_new_version.sh` even runs, `release_action.yml` rolls `CHANGELOG.md` (see
   the section above — this is where a malformed changelog aborts the job), runs
   `npm run check:agents-md` (fails when `packages/core/AGENTS.md`, which ships in the core tarball,
   differs from the `gg-engine-app-development` skill it is generated from — regenerate it with
   `npm run agents-md` and commit), and then does a plain workspace `npm install`,
   `npm run check:level-schema` (fails when `packages/core/schema/level-{3d,2d}.schema.json`, which
   also ship in the core tarball, differ from the level loader types they are generated from -
   regenerate them with `npm run level-schema` and commit; it runs after the install because the
   generator is a devDependency), `npm run build` and `npm run test` at the repo root (the same commands
   `pull_request_build.yml` runs on every PR) and fails the job right there if any of it errors —
   so an outright broken commit never gets as far as publishing `core`. This is a different install
   mode than the rest of the pipeline (workspace-hoisted, not each package's own standalone
   install — see the `--workspaces=false` note below), so it's a sanity check on the source tree,
   not a substitute for the per-package build failures the rest of this section covers.
1. Bumps `packages/core/package.json` version, clean-installs, `prettier-format`, builds, and
   `npm publish`es core first.
2. Polls `npm view @gg-web-engine/core version` until the just-published version is live (up to 5
   minutes) before touching dependents.
3. In parallel, for every package in its `libs` array (`three`, `ammo`, `rapier2d`, `rapier3d`,
   `pixi`, `matter`, `audio`, `multiplayer`): bumps its own version **and** its `@gg-web-engine/core` dependency
   version, clean-installs, formats, builds. Every `npm i` in this script passes
   `--workspaces=false` — even though `packages/*` is an npm workspace for local dev (see
   `gg-engine-core-development`), the release build must install the just-published real
   `@gg-web-engine/core` from the registry as a sanity check, not silently resolve it back to the
   local workspace symlink, and the parallel per-package installs would otherwise race on one
   shared root lockfile.
4. Publishes each of those packages to npm, then polls npm again until every one is live.
5. Bumps `@gg-web-engine/*` dependency versions in every example listed in
   `examples/examples.json`, sets each example's pin of a library an engine package declares as a
   peer dependency (`firebase`, `rxjs`) to that package's own pin (`sync_peer_pins`), and
   reinstalls them, in parallel. Between releases an example keeps the peer pins of the published
   packages it installs: an engine package whose peer moved on (firebase 12 to 13, say) would make
   the example fail to install until that version is published.
6. Bumps `@gg-web-engine/*` dependency versions in every starter template under `templates/*/`,
   and sets each template's peer pins the same way. Then, in parallel, installs and builds every
   template against the just-published packages and deletes `node_modules`, `dist` and the
   lockfile again (templates commit no lockfile). A template that no longer compiles or installs
   fails the job here, before the release commit.
7. Rewrites the top-level `version` of `examples/examples.json` to the new version - the git tag the
   gallery's "Edit in StackBlitz" links open the examples at. It replaces whatever is there, a commit
   hash too (see `gg-engine-examples` for when the examples are pinned to a commit between releases).

After the script, the workflow rewrites the README's bundle-size table (`npm run bundle-sizes --
--write`, i.e. `etc/bundle_sizes.mjs`: esbuild-minified, gzipped sizes of every package, the
library it wraps and each starter template, between the `<!-- bundle-sizes:start/end -->` markers),
builds the docs site (`npm ci && npm run generate -- --release X.Y.Z` in `documentation/`, see
`gg-engine-docs`): TypeDoc over every package, the Astro build into `documentation/site` and
`llms.txt`/`llms-full.txt`, with source links pointing at the `X.Y.Z` tag. `--release` also writes
`documentation/data/api-changes/X.Y.Z.json` (the API diff against the previous release's
`data/api-snapshot.json`), appends X.Y.Z's row to `data/api-history.json` (the baseline PR CI's
doc-coverage check compares against) and replaces the snapshot. The workflow then commits the
version bump, the rolled changelog and `documentation/data` back to `main`, tags the release, copies
`gh-pages`'s `blender-extensions/` into `documentation/site` and deploys the site with
`keep_files: false`, so the previous site's pages (symbols that no longer exist) are removed while
the Blender extensions repository stays. The job checks out the full history (`fetch-depth: 0`):
each guide's "Last updated" date is its file's last commit, and a shallow clone would give every
guide the release commit's date.

The copy clones `gh-pages` (three attempts). When every attempt fails, the job stops there, before
the deploy, because deploying without the copy would delete every published add-on version. npm,
the release commit and the tag are done by then; the site still shows the previous release and
the add-on isn't published. Don't rerun the job (it would fail at `npm publish`). Check out the
`X.Y.Z` tag, `npm install` at the root and `npm ci` in `documentation/`, then run
`DOCS_SOURCE_REF=X.Y.Z bash documentation/generate.sh` (no `--release`: the release's `data/` is
already committed). In a `gh-pages` clone, replace everything except `blender-extensions/` with
`documentation/site`, commit and push. Then publish the add-on by hand as described below.

## The runner image is pinned

`release_action.yml` runs on an explicit `ubuntu-24.04`, never `ubuntu-latest`, like every other
workflow here, so a runner-image change never lands in the middle of a release. The docs build
needs only Node (no Python since the site moved off mkdocs).

## The Blender add-on steps run last

`release_action.yml` builds and deploys the Blender add-on after everything else: npm publishing,
the `X.Y.Z release` commit and tag, and the docs deploy. The docs deploy already carried the
existing `blender-extensions/` over, so a failed add-on step leaves the old add-on versions
installable. If only those steps fail, the engine
release is complete. Don't cut a new version, and don't rerun the job: it would start again from
`npm publish`, which rejects the existing version. The runner downloads Blender from
`download.blender.org` in "Install Blender". That server can answer the runner with a 403 while
the same URL answers 200 from a desktop, and the job then fails within a second (`curl: (22)`).

Publish the add-on by hand instead, on a machine with Blender 4.2+ (any newer Blender builds the
same zip):

1. `blender --command extension build --source-dir=gg_web_engine_exporter --output-dir=<dir>`
   from `blender-addon/` (on macOS the binary is `/Applications/Blender.app/Contents/MacOS/Blender`).
2. `git clone --depth 1 --branch gh-pages` the repo, copy its `blender-extensions/` (every zip
   published so far and `index.json`) into a fresh repo directory, add the new zip, and run
   `blender --command extension server-generate --repo-dir=<repo dir>`. A warning about
   duplicates for `gg_web_engine_exporter` is expected: every version shares one id.
3. Copy the repo directory back into the clone's `blender-extensions/`, commit and push
   `gh-pages`. Pages serves the new `index.json` within a few minutes.

The examples gallery doesn't depend on the add-on, so the post-release steps go ahead either way.

## Known failure modes when a package is new to the release

A package's first-ever appearance in a release (freshly added to `libs`, e.g. `audio`) hits two
npm-registry quirks that already-released packages never trigger, both already fixed in
`etc/publish_new_version.sh` — noted here so a future "new package" addition doesn't reintroduce
either:

- **Private-by-default on first publish.** A brand-new scoped package's first `npm publish`
  defaults to restricted/private access unless told otherwise — npm only remembers "public" once a
  first publish has established it. `core` passes `npm publish --access public` explicitly; the
  per-package publish loop for `libs` now does too, for the same reason. Without it, a new
  package's first release fails with `402 Payment Required - You must sign up for private
  packages`, while every already-released package keeps working with a bare `npm publish` (their
  public access was established long ago).
- **`npm view` 404s instead of returning a stale version.** `wait_package_publish` polls
  `npm view "$package_name" version` until it equals the just-published version. For an
  already-released package, before the new version propagates `npm view` still succeeds and just
  returns the old version, so the loop's not-equal check prints and retries normally. For a
  package's first-ever publish, npm hasn't indexed it at all yet, so `npm view` exits non-zero
  (`404 Not Found`) instead. The script has `set -e`, and that failing command sits in a plain
  `var=$(...)` assignment, so the *whole script* dies immediately on that 404 — no retry, no
  timeout message, just an abrupt failure right after the npm error. Fixed by swallowing the
  failure (`npm view ... 2>/dev/null || echo ""`) so a 404 is treated as just another "not yet
  available" tick and the loop keeps polling until the package is indexed or the 15-minute timeout
  hits.

If a release fails partway (some packages published at `X.Y.Z`, one failed before publishing),
don't retry the same version — `npm publish` rejects re-publishing a version that already exists
for a package. Cut the next attempt as `[pre-release] [X.Y.(Z+1)]` instead; the packages that did
succeed at the old version are harmless leftovers on npm.

**A per-package build failure inside `upgrade()`/the core install block used to publish anyway.**
`three@0.0.71` shipped to npm with no `dist/` at all (just `package.json`, `README.md`, and
whatever else `.npmignore` didn't exclude) even though the release job reported success. Root
cause: `upgrade()`'s body was one `&&`-joined line (`rm -rf ... && npm i --workspaces=false && npm
run prettier-format && npm run build`) followed by `popd`. Bash's `set -e` only aborts a script on
the failure of the *last* command in an `&&`/`||` list — every earlier command in such a list is
explicitly exempted from triggering errexit, and when one of them fails the list just
short-circuits (skipping the rest of that one line) and execution falls through to the *next
statement* as if nothing happened. Here that `npm i --workspaces=false` failed on a real
dependency conflict (an adapter's own devDependency needed a version range compatible with another
test devDependency's peer constraint, and only the release script's standalone/non-workspace
install exposed it — the workspace-hoisted local dev install papered over it with a warning
instead of a hard error), `npm run build` never ran, and `popd` still executed — so the function
"succeeded", the background job's exit code (checked via `wait $pid`) was 0, and
`npm publish --access public` ran against whatever was left in the package directory after `rm -rf
dist/` had already deleted the old build output. The fix, applied throughout the script (the core
install block, `upgrade()`, and `upgrade_example()`/its final wait loop): put each step on its own
line instead of chaining with `&&`, and check every background job's exit status individually
(`for pid in "${pids[@]}"; do wait $pid || exit 1; done`, never a bare `wait` with no per-pid
check). A `release_action.yml` preflight (see step 0 above) reduces how often this class of bug
bites, but doesn't replace it — the preflight uses a workspace install, which is exactly the install
mode that didn't reproduce this particular conflict.

## Adding a new package to the release

A new adapter package (see `gg-engine-visual-adapter` / `gg-engine-physics-adapter`) is **silently
excluded** from releases until you add it to:

- the `libs` array in `etc/publish_new_version.sh`
- the per-package build/test step list in `.github/workflows/pull_request_build.yml`
- the root `tsconfig.json`'s `references` array (so `npm run build:watch` picks it up locally —
  not required for releases themselves, but easy to forget at the same time)

Keep such a package's `devDependencies` free of *other* `@gg-web-engine/*` adapter packages (only
`@gg-web-engine/core`, which step 3 bumps): the standalone `npm i --workspaces=false` of step 3 would
install the previous release of those adapters, whose exact `peerDependencies` on the previous core
conflict with the just-published one. A package whose tests need adapters (e.g. `multiplayer`'s
in-process harness) maps their sources in its jest config and resolves them through the workspace.

It does **not** need registering anywhere for local dev linking: `packages/*` is an npm workspace,
so a new package directory is picked up by the next `npm install` automatically (see
`gg-engine-core-development`).

## Releasing end to end

When asked to release, pushing the trigger commit is only the start. Without asking again:

1. Watch the `Release new version` run (`gh run list --workflow release_action.yml`, then
   `gh run view <id>`) until it finishes. If it fails, stop and report; don't go on to the steps
   below.
2. `git pull` on `main`, expecting exactly one new commit, the pipeline's `X.Y.Z release`. If
   anything else comes in, stop and report.
3. Build the examples gallery: `bash examples/build_examples.sh`. It builds every example in
   `examples/examples.json` in parallel, each with a fresh `npm i` against the just-published
   packages, and must exit 0 with a `dist/` in every example's directory. Call it through `bash`:
   the script isn't committed as executable, so `./build_examples.sh` fails with `permission
   denied` (exit 126). It deletes and regenerates each example's `package-lock.json`, and against
   the release commit's lockfiles the tree comes out clean.
   - An `E404` on a `@gg-web-engine/*-X.Y.Z.tgz` right after the release does not mean a package
     is missing. `npm view` already reports the new version (the pipeline waited for that), but
     the tarball itself can 404 for several minutes after publishing. Check with
     `curl -s -o /dev/null -w '%{http_code}' https://registry.npmjs.org/@gg-web-engine/<pkg>/-/<pkg>-X.Y.Z.tgz`,
     and rerun the build once it returns 200.
4. Smoke-test the builds: `node documentation/scripts/capture-banners.mjs --check` (after
   `npm install` in `documentation/`) loads every built example in headless Chromium and fails on
   one that throws a page error or draws a blank frame - the kind of break a green build hides
   (webpack 5.114.0-5.114.2's minifier shipped every 2D demo blank, 5.114.5's made every 2D demo
   and two Ammo ones throw on load). `--check` writes nothing. When an example fails, run the same
   check against the deployed gallery (`--check --base https://gg-web-demos.guraklgames.com
   <dirs>`): if it passes there, the new build broke it, and a webpack released since the last
   deploy is the first suspect (compare `node_modules/webpack` with the previous release's
   lockfile; `gg-engine-examples` has the known bad versions). Don't deploy; the gallery keeps
   serving the previous release until the fix is in.
   `--force` instead re-captures the docs gallery's screenshots in
   `documentation/public/examples/`, replacing hand-picked ones too; only use it to refresh them,
   then keep the ones that improved and commit them in a follow-up PR (they reach the site with the
   next release).
   Locally a cached Playwright Chromium can stand in for the version Playwright expects:
   `PLAYWRIGHT_CHROMIUM=<path to the cached chrome binary>`.
5. Only after the build and the smoke test succeed, deploy it: `bash examples/deploy.sh`. It syncs the gallery page,
   `examples.json`, the shared assets and every example's `dist/` to the `gg-web-engine-demos` S3
   bucket under the `andygura` AWS profile, then invalidates the CloudFront distribution.

## Manual follow-ups (the script prints these — don't skip them)

1. Double-check the code sample in the root `README.md` quickstart still matches the current API.
2. Rebuild, smoke-test and redeploy the examples gallery (steps 3–5 above).
3. Spot-check the StackBlitz links for all examples still open correctly at the new tag.

## Things not to do

- Don't hand-edit `packages/core/src/version.ts` — it's generated by core's own `build` script
  (`update-version`) from `package.json`, and the release script bumps `package.json`, not this
  file, directly.
- Don't publish an adapter package independently of core, or at a different version number — every
  adapter's `peerDependencies`/`devDependencies` pin an exact `@gg-web-engine/core` version, and
  apps are expected to install matching versions across all `@gg-web-engine/*` packages.
- The Blender add-on in `blender-addon/` rides along on every engine release — this same pipeline
  (`release_action.yml`) builds and publishes it too, no separate tag needed. It does keep its own
  version number in `blender_manifest.toml`, though: bump that (and `bl_info["version"]`) yourself
  when `blender-addon/` actually changes, since a core/adapter version bump doesn't imply the add-on
  changed. Publishing an unchanged add-on version alongside a core/adapter release is a harmless
  no-op (Blender's Get Extensions UI just won't show an update). See `blender-addon/README.md`'s
  "Packaging / releasing" section.
- `blender_manifest.toml`'s `tagline` and every `[permissions]` value (e.g. `files`) are capped at
  64 characters by Blender's extension schema — `blender --command extension build`, which the
  "Build Blender add-on extension zip" release step runs, fails the whole job with a `FATAL_ERROR`
  per offending key if either is longer, even though nothing else in the release (npm publish,
  docs deploy) depends on it. When editing either field, count characters and stay at or under 64.

## Keep this skill current

This file is read by future agents cutting releases, not by end users of the engine. If the
pipeline behaves differently than described here (a new failure mode in `publish_new_version.sh`,
an npm propagation delay longer than the script accounts for, a manual follow-up this file
doesn't list), add a short note (what went wrong, why, the fix) before finishing — folded into the
relevant section rather than left as a loose log entry.

The root `CONTRIBUTING.md` ("Cutting a release (maintainers)") is the human-facing mirror of the
trigger/steps/failed-release parts of this file, for a maintainer not working through Claude
Code. Whenever the *procedure* changes (trigger convention, a new pre-commit check like the
changelog two-marker invariant, a new manual follow-up), update that section in the same change; pipeline
internals and failure-mode forensics stay here only.
