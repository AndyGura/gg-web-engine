#!/usr/bin/env node
// Generates everything the site renders that comes from the repository rather than from
// src/content: the API model (TypeDoc), examples with their tags, the showcase, the changelog,
// the backend matrices, doc coverage and the API diff. Output goes to .generated/ (not committed),
// which astro.config.mjs and the pages read.
//
//   node scripts/build-data.mjs              full run
//   node scripts/build-data.mjs --cached     reuse .generated/typedoc.json (faster while editing pages)
//   node scripts/build-data.mjs --release X  also record release X: data/api-snapshot.json,
//                                            data/api-changes/X.json and a data/api-history.json row
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { GENERATED } from './lib/config.mjs';
import { runTypedoc } from './lib/typedoc.mjs';
import { buildApiModel } from './lib/api-model.mjs';
import { buildExamples, scanExampleUsage } from './lib/examples.mjs';
import { buildChangelog } from './lib/changelog.mjs';
import { buildCoverage } from './lib/coverage.mjs';
import { buildBackends } from './lib/backends.mjs';
import { snapshotOf, diffSnapshots, readReleaseData, recordRelease } from './lib/snapshot.mjs';
import { buildShowcase } from './lib/showcase.mjs';

const args = process.argv.slice(2);
const cached = args.includes('--cached');
const releaseIndex = args.indexOf('--release');
const release = releaseIndex === -1 ? undefined : args[releaseIndex + 1];

mkdirSync(GENERATED, { recursive: true });
const write = (name, data) => writeFileSync(`${GENERATED}/${name}`, JSON.stringify(data));
const t0 = Date.now();
const step = msg => console.log(`[docs-data +${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);

let typedoc;
if (cached && existsSync(`${GENERATED}/typedoc.json`)) {
  typedoc = JSON.parse(readFileSync(`${GENERATED}/typedoc.json`, 'utf8'));
  step('reused .generated/typedoc.json');
} else {
  const { json, warnings } = await runTypedoc();
  typedoc = { project: json, warnings };
  writeFileSync(`${GENERATED}/typedoc.json`, JSON.stringify(typedoc));
  step(`TypeDoc converted the packages (${warnings.length} warnings)`);
}

const examples = buildExamples();
const usage = scanExampleUsage(examples.examples);
step(`${examples.examples.length} examples, ${examples.tags.length} tags`);

const api = buildApiModel(typedoc.project, { exampleUsage: usage });
step(`${Object.keys(api.pages).length} API pages across ${api.packages.length} packages`);

const coverage = buildCoverage(typedoc.project, api);
const backends = buildBackends(api);
const changelog = buildChangelog();
const showcase = buildShowcase();
step(`${changelog.releases.length} changelog releases, ${showcase.length} showcase entries`);

const current = snapshotOf(typedoc.project);
let releaseData = readReleaseData();
if (release) {
  recordRelease(release, current, coverage, releaseData);
  releaseData = readReleaseData();
  step(`recorded release ${release}`);
}
const unreleased = releaseData.snapshot ? diffSnapshots(releaseData.snapshot.symbols, current) : null;

// a link to a member the target page doesn't render as its own section (re-exported classes,
// namespaces, members of intersection types, hidden implicit constructors) goes to the page itself
const anchorsByUrl = new Map(
  Object.values(api.pages).map(p => [p.url, new Set(p.external ? [] : p.decls.filter(d => d.kind !== 'namespace').flatMap(d => (d.members || []).map(m => m.anchor)))]),
);
const linked = JSON.stringify(api).replace(/(\/[^"#\\]*\/api\/[^"#\\]+\/)#([^"\\]+)/g, (m, url, anchor) =>
  !anchorsByUrl.has(url) || anchorsByUrl.get(url).has(decodeURIComponent(anchor)) ? m : url,
);
writeFileSync(`${GENERATED}/api.json`, linked);
write('examples.json', { ...examples, usage: Object.fromEntries(usage) });
write('coverage.json', coverage);
write('backends.json', backends);
write('changelog.json', { ...changelog, unreleasedApi: unreleased, history: releaseData.history, apiChanges: releaseData.changes });
write('showcase.json', showcase);
write('meta.json', {
  version: JSON.parse(readFileSync(new URL('../../packages/core/package.json', import.meta.url), 'utf8')).version,
  generatedAt: new Date().toISOString(),
  typedocWarnings: typedoc.warnings,
  brokenLinks: api.brokenLinks,
  unplacedLinks: api.unplacedLinks,
});
step('wrote .generated/');
