#!/usr/bin/env node
// Doc-comment coverage of the public API, straight from the sources (TypeDoc in memory, nothing
// written), with the TypeDoc warnings (broken {@link}s, unknown tags) that concern a path.
//
//   node scripts/doc-coverage.mjs                         coverage per package
//   node scripts/doc-coverage.mjs packages/core/src/3d    also list what under that path has no doc
//                                                         comment, and its TypeDoc warnings
import { runTypedoc } from './lib/typedoc.mjs';
import { coverageOf } from './lib/coverage.mjs';

const scope = process.argv[2]?.replace(/\/$/, '');
const { json, warnings } = await runTypedoc({ quiet: true });
const { packages } = coverageOf(json);
const rows = Object.entries(packages).map(([name, p]) => [name, p.public, p.documented, ((p.documented / p.public) * 100).toFixed(1) + '%']);
console.log('package           public  documented  share');
for (const [n, a, b, s] of rows) console.log(`${n.padEnd(17)} ${String(a).padStart(6)}  ${String(b).padStart(10)}  ${s.padStart(6)}`);
if (scope) {
  const missing = Object.values(packages).flatMap(p => p.missing).filter(m => m.file?.startsWith(scope));
  console.log(`\n${missing.length} public symbols under ${scope} without a doc comment:`);
  for (const m of missing.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) console.log(`  ${m.file}:${m.line}  ${m.kind} ${m.name}`);
  const mine = warnings.filter(w => w.includes(scope) || /comment for/.test(w));
  console.log(`\n${mine.length} TypeDoc warnings (broken links, unknown tags):`);
  for (const w of mine) console.log('  ' + w.replace(/\x1b\[[0-9;]*m/g, '').split('\n')[0]);
}
