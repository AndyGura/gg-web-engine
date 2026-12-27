#!/usr/bin/env node
// Proves a change to TypeScript sources touched comments only: every changed .ts file under
// packages/ is parsed before (git HEAD) and after, printed back without comments, and compared.
// Run it after a doc-comment pass; it exits 1 and names the file when anything else changed.
//
//   node scripts/check-comments-only.mjs            every .ts file changed since HEAD
//   node scripts/check-comments-only.mjs FILE...    just these (repo-relative paths)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { REPO_ROOT } from './lib/config.mjs';

const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
const files = process.argv.length > 2 ? process.argv.slice(2) : git('diff', '--name-only', 'HEAD', '--', 'packages').split('\n').filter(f => f.endsWith('.ts'));
const printer = ts.createPrinter({ removeComments: true });
const strip = (name, text) => printer.printFile(ts.createSourceFile(name, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS));

let bad = 0;
for (const file of files) {
  if (!existsSync(`${REPO_ROOT}/${file}`)) {
    console.log(`DELETED   ${file}`);
    bad++;
    continue;
  }
  let before;
  try {
    before = git('show', `HEAD:${file}`);
  } catch {
    console.log(`NEW FILE  ${file}`);
    bad++;
    continue;
  }
  const after = readFileSync(`${REPO_ROOT}/${file}`, 'utf8');
  if (strip(file, before) !== strip(file, after)) {
    console.log(`CODE      ${file}`);
    bad++;
  }
}
console.log(bad ? `\n${bad} of ${files.length} files changed more than comments` : `${files.length} files: comments only`);
process.exit(bad ? 1 : 0);
