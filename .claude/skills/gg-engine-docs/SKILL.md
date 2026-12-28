---
name: gg-engine-docs
description: Work on gg-web-engine's documentation site (documentation/, Astro + Starlight, deployed to andygura.github.io/gg-web-engine) - write or update a guide, keep doc comments in packages/*/src complete, add an example's tags or screenshot, add a showcase entry, change the site's pages, components or data scripts. Use after any change that alters engine behavior a guide describes, when adding public API (it needs doc comments), or when asked to work on the docs.
---

# The documentation site

`documentation/` is an Astro + Starlight site. Everything about the code is **generated at build
time** from the repository; the guides are **written**, and checked against the code. A symbol
added, changed or deleted in `packages/*/src` appears, changes or disappears on the next build
with no edit here. Behavior a guide describes is what needs a person or an agent.

| Part | Source | Who updates it |
|---|---|---|
| API reference (`/api/<pkg>/<name>/`, ~900 pages) | TypeDoc over `packages/*/src`: doc comments, signatures, inheritance | Generated. Write doc comments in the code. |
| Backend matrices (`/backends/`) | Which adapter class implements which core contract (TypeDoc `implements`/`extends`) | Generated |
| Download sizes, backend differences | `README.md` (`etc/bundle_sizes.mjs` writes the size table at release; the FAQ entry "Do all physics backends behave the same?") | Edit the README |
| Examples gallery (`/examples/`) | `examples/examples.json` (+ `tags`), screenshots in `documentation/public/examples/` | Registry by hand, screenshots by script |
| Changelog (`/changelog/`) | `CHANGELOG.md`; API changes per release from `documentation/data/api-changes/*.json` | Generated (snapshot written by the release job) |
| Showcase (`/showcase/`) | `documentation/data/showcase.json` + `public/showcase/*.jpg` | By pull request |
| Guides (`/learn/...`) | `documentation/src/content/docs/learn/**.mdx` | Written; re-checked when their `sources` change |
| `llms.txt` / `llms-full.txt` | `etc/generate_agent_docs.mjs --llms` (app-development skill, the Introduction guide, examples) | Generated at build |

## Commands (run in `documentation/`)

Run `npm install` at the repo root first: TypeDoc compiles the packages' sources, which import
their libraries from the root `node_modules`.

- `npm run generate` (`generate.sh`): the whole build - data, `astro build` into `site/`, `llms*.txt`.
  `generate.sh --release X.Y.Z` (the release job) also records release X in `data/`.
- `npm run dev`: data, then `astro dev` with hot reload of pages and guides. Rerun
  `node scripts/build-data.mjs` after changing code or doc comments (it takes ~4 s; `--cached`
  reuses the last TypeDoc run when only the data scripts changed).
- `npm run check` (`scripts/check-docs.mjs`, after `build-data`): guide code blocks compile,
  `<Api>` and page links resolve, doc coverage didn't drop, doc-comment `{@link}`s resolve. PR CI
  runs it. `node scripts/check-docs.mjs --stale` lists guides whose sources changed since checked,
  with their known-bug passages.
- `node scripts/doc-coverage.mjs [path]`: coverage per package; with a path, everything under it
  without a doc comment, plus the TypeDoc warnings.
- `node scripts/check-comments-only.mjs [files]`: proves a doc-comment pass changed comments only
  (each changed file vs `HEAD`, comments stripped).
- `npm run banners -- [dir...]` (`scripts/capture-banners.mjs`): example screenshots, see below.

`.generated/` (data) and `site/` (output) are not committed. `data/` is.

## Doc comments (the API reference)

Every public symbol and member needs a doc comment; `check-docs` fails when a package has more
undocumented ones than at the last release, so new public API comes with its docs.

- The **first sentence** stands alone: member tables, cards, the sidebar and search show only it.
  Start with a verb or noun phrase ("Removes the entity from its world.", "Wheel radius, in
  meters."), never "This method...".
- Then what a caller needs: units, conventions (3D is Z-up), when it's null, side effects, which
  tick it runs in, dispose rules, backend differences. Read the implementation; never guess.
- `@param name - text` when the name and type don't say it; `@returns` when the value needs
  explaining; `@example` with a ```` ```ts ```` fence; `@typeParam` (not `@typeparam`).
- `{@link Name}` / `{@link Name.member}` link to exported symbols only; anything else is a broken
  link that fails `check-docs`. A link to a member of a type alias's own object type
  (`type X = { a }`) goes to that member's anchor; a member of `A & { a }`, of a nested object
  type, or a parameter goes to the symbol's page (a parameter: its constructor or method).
- TypeDoc shows accessors, not their backing fields: put the comment on the getter.
- A member implementing an interface member inherits its doc; document it only for what the
  implementation adds. A class or interface does **not** get away with that: without a comment of
  its own TypeDoc shows its parent's, which describes the wrong thing, so coverage counts it as
  missing.
- A constructor's `@param` also documents a parameter property (`constructor(readonly url: string)`),
  and `@property name - text` tags on a one-line object type document its members: no need to
  reformat code to fit a comment in.
- Level settings types, and every type they reach (`BodyOptions`, the shape descriptors, `Point3`,
  ...), feed `packages/core/schema/level-*.schema.json`: their comments become the schema's
  descriptions, and "Default `0.5`." in one becomes its `default`. Run `npm run level-schema` at the
  root after editing any of them, a doc comment alone included (PR CI checks it).
- `packages/core/src/version.ts` is rewritten by core's build (`update-version`), comment included:
  change its comment in that script.
- Comments are plain English, factual, no history ("used to", "now").

## Guides

Guides live in `src/content/docs/learn/<section>/<slug>.mdx`, sections `start`, `concepts`,
`building`, `shipping` (the sidebar groups; order with `sidebar.order`). URL:
`/learn/<section>/<slug>/`. `introduction.md` stays plain Markdown with no components:
`etc/generate_agent_docs.mjs` embeds it in `llms-full.txt`.

```mdx
---
title: Entities and the tick loop
description: One sentence for search results and link previews.
sidebar:
  order: 2
sources:
  - packages/core/src/base/entities/i-entity.ts
  - packages/core/src/base/gg-world.ts
verified: '35a1eee7'  # the commit the page was last checked against (git rev-parse --short HEAD), quoted
---
import Api from '../../../../components/guides/Api.astro';
import { Aside, Tabs, TabItem, Steps } from '@astrojs/starlight/components';
```

- **`sources`** lists the files or folders whose behavior the page describes. `check-docs --stale`
  lists the page when one of them changed after `verified` (uncommitted changes included) in a
  commit, or a working tree, that doesn't also edit the page, and prints the page's known-bug
  passages. Re-read it against the code and fix what changed, in the same change as the code; when
  nothing needs rewriting, set `verified` to the current commit (`git rev-parse --short HEAD`).
  Either edit marks the page as checked for that change. Quote the hash: YAML reads an all-digit
  one as a number, and the build rejects it. The release job's `X.Y.Z release` commit (versions,
  bundle sizes, the rolled changelog) never counts as a source change. A `verified` commit that
  isn't in the history (made on a branch that was squash-merged) is replaced by the commit that
  last changed the guide's `verified` line.
- **Known bugs.** A passage that describes a bug, or a workaround for one (a missing default, an
  option a backend ignores), gets a comment next to it: `{/* known-bug: <the bug>. Rewrite this
  paragraph with the fix: <card link> */}` (inline at the end of a list item, on its own line
  before a paragraph). The fix rewrites the passage to the fixed behavior and deletes the comment.
  `grep -rn known-bug src/content/docs` lists them all.
- **Every claim checked against the code**: read the implementation (and tests, examples) of
  what you describe. A guide explains how and why; the API reference holds the full member list,
  so link there instead of repeating it.
- **Code blocks** (` ```ts `) are type-checked as standalone modules against the local packages
  (strict). Imports and setup the reader doesn't need go above a `// ---cut---` line: compiled,
  not shown. ` ```ts nocheck ` skips the check; use it only for fragments that can't compile alone
  (a class body excerpt). Use APIs exactly as they are: `check-docs` fails otherwise.
- **Links**: `<Api name="IEntity" />`, `<Api name="IEntity.onTick" />`,
  `<Api name="three:ThreeSceneComponent" />` link to API pages and **fail the build** when the
  symbol is gone. Other pages: root-relative Markdown links (`/learn/concepts/worlds/`,
  `/examples/`, `/api/core/`); the base path is added automatically, and `check-docs` fails on a
  link to a page that doesn't exist.
- Write for a game developer who knows TypeScript but not this engine. Short paragraphs, real
  names, no marketing, no "simply"/"just", no history of the code.

Components for guides (import from `src/components/...`; Starlight's own: `Aside`, `Tabs`/`TabItem`,
`Steps`, `Card`/`CardGrid`, `LinkCard`, `FileTree`, `Badge`, `Code`):

| Component | Use |
|---|---|
| `guides/Api.astro` `name label? plain?` | Link to an API page (build fails if missing) |
| `guides/ApiCards.astro` `names={[...]}` | "Related API" grid: kind, package, first sentence |
| `guides/TickOrder.astro` | The tick order track, generated from `TickOrder` and every class's default `tickOrder` |
| `guides/EntityLifecycle.astro` | Entity lifecycle diagram (constructed / in a world / removed / disposed) |
| `guides/BackendMatrix.astro` `group` | One backend matrix: `physics-3d`, `physics-2d`, `rendering-3d`, `rendering-2d`, `audio` |
| `guides/ExampleCards.astro` `dirs={[...]}` or `tag` | Example cards with screenshots (build fails for an unknown dir) |
| `charts/BundleSizeChart.astro` | Download size per package |
| `StackPicker.astro` | Install command per renderer + physics pair |
| `ArchitectureGrid.astro` | Package diagram |

## Examples: tags and screenshots

`examples/examples.json` has a top-level `tags` vocabulary (topic tags with labels); an example's
`tags` must come from it (the build fails otherwise). Dimension (`3d`/`2d`, from `dir`) and add-on
tags (`multiplayer`, `audio`, `touch`, from the example's `package.json`) are derived - don't list
them. Add a topic to the vocabulary only when several examples share it.

Screenshots are `public/examples/<dir with / as ->.jpg` (640x360). `scripts/capture-banners.mjs`
opens each built example in headless Chromium (Playwright), waits, and saves a frame; it fails
for an example that throws or draws nothing, which makes it a smoke test of the builds. Per-example
settings go in examples.json as `"banner": { "waitMs": 6000, "click": "#play" }`. A hand-picked
image committed under the same name works too (any 16:9 JPEG; the cards crop to fill): the script
skips existing files unless `--force`, which re-captures and replaces them. `--check` runs the
smoke test on every example and writes nothing; the release uses that. The examples gallery
(`examples/index.html`) shows the same files by their URL on the deployed site, so renaming one, or
the naming scheme, leaves that example without a picture in the gallery.

## Showcase

`data/showcase.json`: title, url, image (a 1200x630 JPEG in `public/showcase/`), imageAlt,
description (one paragraph, facts only), up to three `facts`, free-text `tags`. Added by pull
request; the build fails when the image is missing.

## Releases

The release job runs `generate.sh --release X.Y.Z` after publishing: it writes
`data/api-changes/X.Y.Z.json` (the diff against `data/api-snapshot.json`), appends a row to
`data/api-history.json` (public symbols and documented share per package, which the coverage
ratchet compares against) and replaces the snapshot. The diff lists an inherited member once, on
the class it comes from (on each subclass only when that class isn't exported), and a move only on
the class the member moved from or to. `DOCS_SOURCE_REF=X.Y.Z` makes source links
point at the release tag. The job commits `data/` with the release and deploys `site/` to
GitHub Pages, replacing the whole site except `blender-extensions/`.

## Site code

- `scripts/build-data.mjs` orchestrates `scripts/lib/*`: `typedoc.mjs` (TypeDoc over all packages
  at once, `@gg-web-engine/*` mapped to local sources by `typedoc.tsconfig.json`), `api-model.mjs`
  (pages, members, inheritance, sidebar groups), `render.mjs` (types and comments to HTML),
  `examples.mjs`, `changelog.mjs`, `coverage.mjs`, `backends.mjs`, `snapshot.mjs`, `showcase.mjs`.
  Package metadata (role, dimension, wrapped library) is `PACKAGES` in `lib/config.mjs`: add a new
  package there.
- Pages in `src/pages` read `.generated/*.json` through `src/lib/data.ts`, which resolves it from
  `process.cwd()`: astro must run from `documentation/` (pages are bundled into `site/.prerender`
  before they run, so a path relative to the source file breaks).
- Starlight overrides in `src/components/overrides` (header tabs, home hero, mobile menu, the
  sources box under guides). API pages are `StarlightPage`s with their own `sidebar` prop; the core
  package lists only the open folder's symbols to keep pages small.
- Astro 7 parses Markdown with Sätteri by default; remark plugins need `@astrojs/markdown-remark`
  and go in `markdown.processor: unified({ remarkPlugins })` (MDX inherits it). Starlight sidebar
  autogenerate entries go inside a group's `items`.
- Charts follow the dataviz rules: the validated `--gg-series-1`/`--gg-series-2` pair (theme-aware),
  a legend for two series, a table view and hover tooltips (`charts/ChartFrame.astro`).

## Keep this skill current

When work on the site hits a pitfall this file doesn't mention, or something here turns out wrong,
fix this file in the same change - describing the current state, not the change.
