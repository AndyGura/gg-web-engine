#!/usr/bin/env node
// The docs checks pull requests run (after scripts/build-data.mjs):
//
// 1. Every TypeScript code block in a guide compiles against the local packages. A block may start
//    with setup the reader doesn't see, ended by a `// ---cut---` line (see lib/remark-cut.mjs);
//    a block whose meta has `nocheck` (```ts nocheck) is skipped - use it for fragments only.
// 2. Every <Api name="..."> / <ApiCards names={[...]}> in a guide names a symbol that exists, and
//    every root-relative Markdown link (`/learn/...`, `/api/...`) points at a page of the site.
// 3. No package has more public symbols without a doc comment than at the last release
//    (data/api-history.json), and no doc comment links to a symbol that doesn't resolve or that no
//    page documents.
// 4. Guides whose `sources` changed since the commit in their `verified` front matter, uncommitted
//    changes included, without the guide being edited in the same commit are listed with their
//    `known-bug:` comments (a warning, not a failure): an agent or a person re-reads them against the code.
//
//   node scripts/check-docs.mjs                 all checks
//   node scripts/check-docs.mjs --only FILE...  checks 1 and 2 for these guides only, plus MDX syntax
//                                               (safe to run while other runs are going)
//   node scripts/check-docs.mjs --stale         only list stale guides
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { DOCS_ROOT, GENERATED, REPO_ROOT } from './lib/config.mjs';
import { CUT } from './lib/remark-cut.mjs';

const CONTENT = `${DOCS_ROOT}/src/content/docs`;
const failures = [];
const warnings = [];

function guides(dir = CONTENT, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) guides(path, out);
    else if (/\.mdx?$/.test(name)) out.push(path);
  }
  return out;
}

function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  if (!m) return {};
  const fm = {};
  const sources = m[1].match(/^sources:\s*\n((?:\s+-\s+.+\n?)+)/m);
  if (sources) fm.sources = [...sources[1].matchAll(/-\s+(.+)/g)].map(x => x[1].trim().replace(/^['"]|['"]$/g, ''));
  const verified = m[1].match(/^verified:\s*['"]?([0-9a-f]+)['"]?/m);
  if (verified) fm.verified = verified[1];
  return fm;
}

// ---------------------------------------------------------------- 4. stale guides
// A source change counts as checked when the same commit also edits the guide (for uncommitted
// changes: when the guide has uncommitted edits too), which is the rule "update the guide in the
// same change". A stale guide is listed with its `known-bug:` comments, the passages a bug fix rewrites.
// The release job's `X.Y.Z release` commit (versions, bundle sizes, the rolled changelog) changes no
// behavior a guide describes, so it doesn't count.
const RELEASE_COMMIT = /^\d+\.\d+\.\d+ release$/;
function staleGuides(files) {
  const git = args => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const isAncestor = commit => {
    try {
      git(['merge-base', '--is-ancestor', commit, 'HEAD']);
      return true;
    } catch {
      return false;
    }
  };
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const fm = frontmatter(text);
    if (!fm.sources?.length) continue;
    const rel = relative(REPO_ROOT, file);
    if (!fm.verified) {
      warnings.push(`${rel}: has sources but no \`verified\` commit`);
      continue;
    }
    // A `verified` commit made on a branch that was squash-merged isn't in this history: the commit
    // that last set the guide's `verified` line (the squash commit) stands in for it.
    const since = isAncestor(fm.verified) ? fm.verified : git(['log', '-1', '--format=%H', '-G^verified:', '--', rel]).trim();
    if (!since) {
      warnings.push(`${rel}: verified commit ${fm.verified} is not in this checkout's history`);
      continue;
    }
    const changed = new Set();
    // one NUL-led record per commit: its subject, then the files it touched among the guide and its sources
    for (const commit of git(['log', '--format=%x00%s', '--name-only', `${since}..HEAD`, '--', rel, ...fm.sources]).split('\0').slice(1)) {
      const [subject, ...names] = commit.split('\n').filter(Boolean);
      if (RELEASE_COMMIT.test(subject)) continue;
      if (!names.includes(rel)) names.forEach(n => changed.add(n));
    }
    if (!git(['status', '--porcelain', '--', rel]).trim()) {
      for (const n of git(['diff', '--name-only', 'HEAD', '--', ...fm.sources]).split('\n').filter(Boolean)) changed.add(n);
      for (const n of git(['ls-files', '--others', '--exclude-standard', '--', ...fm.sources]).split('\n').filter(Boolean)) changed.add(n);
    }
    if (!changed.size) continue;
    const bugs = text.split('\n').flatMap((line, i) => (line.includes('known-bug:') ? [`line ${i + 1}: ${line.trim()}`] : []));
    warnings.push(
      `${rel}: sources changed since ${fm.verified.slice(0, 7)} without an edit to the guide:\n    ${[...changed].join('\n    ')}` +
        (bugs.length ? `\n  its known-bug passages:\n    ${bugs.join('\n    ')}` : ''),
    );
  }
}

const onlyIndex = process.argv.indexOf('--only');
const only = onlyIndex === -1 ? null : process.argv.slice(onlyIndex + 1).map(f => (f.startsWith('/') ? f : `${process.cwd()}/${f}`));
const allFiles = guides();
const files = only ?? allFiles;
if (process.argv.includes('--stale')) {
  staleGuides(files);
  console.log(warnings.length ? `Guides to re-check against the code:\n${warnings.map(w => '  ' + w).join('\n')}` : 'No stale guides.');
  process.exit(0);
}

// ---------------------------------------------------------------- 1. code blocks compile
const SNIPPETS = `${GENERATED}/snippets-${process.pid}`;
rmSync(SNIPPETS, { recursive: true, force: true });
mkdirSync(SNIPPETS, { recursive: true });
const snippetOrigin = new Map();
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const re = /^```(ts|typescript)([^\n]*)\n([\s\S]*?)^```/gm;
  let m;
  let n = 0;
  while ((m = re.exec(text))) {
    if (/\bnocheck\b/.test(m[2])) continue;
    const line = text.slice(0, m.index).split('\n').length + 1;
    const name = `${relative(CONTENT, file).replace(/[\/.]/g, '_')}_${++n}.ts`;
    // a block is a module of its own, so two blocks may declare the same names
    writeFileSync(`${SNIPPETS}/${name}`, `${m[3].replace(CUT, '')}\nexport {};\n`);
    snippetOrigin.set(name, { file: relative(REPO_ROOT, file), line, cutLines: 0 });
  }
}
if (snippetOrigin.size) {
  const base = JSON.parse(readFileSync(`${DOCS_ROOT}/typedoc.tsconfig.json`, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  const options = ts.convertCompilerOptionsFromJson(
    {
      ...base.compilerOptions,
      composite: false,
      noEmit: true,
      module: 'es2022',
      target: 'es2022',
      lib: ['ES2022', 'DOM'],
      strict: true,
      skipLibCheck: true,
      baseUrl: REPO_ROOT,
      typeRoots: [`${REPO_ROOT}/node_modules/@types`],
      ignoreDeprecations: '6.0',
      moduleResolution: 'node',
    },
    DOCS_ROOT,
  ).options;
  const roots = [...snippetOrigin.keys()].map(n => `${SNIPPETS}/${n}`);
  const program = ts.createProgram(roots, options);
  const diags = ts.getPreEmitDiagnostics(program).filter(d => d.file && d.file.fileName.startsWith(SNIPPETS));
  for (const d of diags) {
    const name = d.file.fileName.slice(SNIPPETS.length + 1);
    const origin = snippetOrigin.get(name);
    const { line } = d.file.getLineAndCharacterOfPosition(d.start ?? 0);
    failures.push(`${origin.file}:${origin.line + line}: code block does not compile: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }
  console.log(`checked ${snippetOrigin.size} code blocks in ${files.length} guides`);
}

rmSync(SNIPPETS, { recursive: true, force: true });

if (only) {
  const { compile } = await import('@mdx-js/mdx');
  for (const file of only.filter(f => f.endsWith('.mdx'))) {
    try {
      // front matter blanked rather than removed, so error lines match the file's
      await compile(readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, fm => '\n'.repeat(fm.split('\n').length - 1)));
    } catch (e) {
      failures.push(`${relative(REPO_ROOT, file)}:${e.line ?? '?'}: MDX syntax: ${e.reason ?? e.message}`);
    }
  }
}

// ---------------------------------------------------------------- 2. API links resolve
const api = JSON.parse(readFileSync(`${GENERATED}/api.json`, 'utf8'));
const pages = Object.values(api.pages);
const resolves = ref => {
  const [pkg, rest] = ref.includes(':') ? ref.split(':') : [undefined, ref];
  const [name, member] = rest.split(/\.(.+)/);
  const candidates = pages.filter(p => p.decls.some(d => d.name === name) && (!pkg || p.pkg === pkg));
  if (!candidates.length) return false;
  const page = candidates.find(p => p.pkg === 'core') || candidates[0];
  return !member || page.decls.some(d => d.name === name && d.members?.some(m => m.name === member));
};
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const refs = [
    ...[...text.matchAll(/<Api\s+name=["']([^"']+)["']/g)].map(m => m[1]),
    ...[...text.matchAll(/<ApiCards\s+names=\{\[([^\]]*)\]\}/g)].flatMap(m => [...m[1].matchAll(/["']([^"']+)["']/g)].map(x => x[1])),
  ];
  for (const ref of refs) if (!resolves(ref)) failures.push(`${relative(REPO_ROOT, file)}: <Api> link to "${ref}", which is not in the API (renamed or removed?)`);
}

// links between pages: a root-relative Markdown link must point at a page the site has
const routes = new Set(['/', '/api/', '/examples/', '/backends/', '/showcase/', '/changelog/', '/docs-health/', '/llms.txt', '/llms-full.txt']);
for (const f of allFiles) routes.add('/' + relative(CONTENT, f).replace(/\.mdx?$/, '').replace(/(^|\/)index$/, '') + '/');
for (const p of pages) routes.add(p.url.replace(/^\/[^/]+/, ''));
for (const p of api.packages) routes.add(`/api/${p.name}/`);
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const [, target] of text.matchAll(/\]\((\/[^)\s#]*)(?:#[^)\s]*)?\)/g)) {
    const path = target.endsWith('/') || /\.\w+$/.test(target) ? target : target + '/';
    if (!routes.has(path)) failures.push(`${relative(REPO_ROOT, file)}: link to ${target}, which is not a page of the site`);
  }
}

// ---------------------------------------------------------------- 3. coverage ratchet, doc links
if (only) finish();
const coverage = JSON.parse(readFileSync(`${GENERATED}/coverage.json`, 'utf8'));
const historyFile = `${DOCS_ROOT}/data/api-history.json`;
if (existsSync(historyFile)) {
  const last = JSON.parse(readFileSync(historyFile, 'utf8')).releases.at(-1);
  for (const [pkg, p] of Object.entries(coverage.packages)) {
    const before = last.packages[pkg];
    if (!before) continue;
    const missingNow = p.public - p.documented;
    const missingThen = before[0] - before[1];
    if (missingNow > missingThen) {
      const list = p.missing.slice(0, 15).map(m => `      ${m.file}:${m.line} ${m.kind} ${m.name}`).join('\n');
      failures.push(`${pkg}: ${missingNow} public symbols without a doc comment, ${missingThen} at ${last.version}. Document the new ones:\n${list}${p.missing.length > 15 ? '\n      ...' : ''}`);
    }
  }
}
const meta = JSON.parse(readFileSync(`${GENERATED}/meta.json`, 'utf8'));
for (const w of new Set(meta.typedocWarnings)) {
  const plain = w.replace(/\x1b\[[0-9;]*m/g, '').split('\n')[0];
  if (!/Failed to resolve link|links to .* which was resolved but is not included/.test(plain)) continue;
  // comments of symbols re-exported from a dependency (three's GLTFLoader) aren't ours to fix
  const owner = plain.match(/comment for ([\w-]+)\/src\.(\w+)/);
  if (owner && api.pages[`${owner[1]}/${owner[2].toLowerCase()}`]?.external) continue;
  failures.push(`doc comment link: ${plain}`);
}
// links TypeDoc resolved, to something no page of the site documents
for (const link of new Set((meta.unplacedLinks ?? []).map(l => `${l.owner}: {@link ${l.link}}`))) failures.push(`doc comment link with no page to point at: ${link}`);

staleGuides(files);
finish();

function finish() {
  if (warnings.length) console.log(`\nWarnings:\n${warnings.map(w => '  ' + w).join('\n')}`);
  if (failures.length) {
    console.error(`\n${failures.length} docs check failure(s):\n${failures.map(f => '  ' + f).join('\n')}`);
    process.exit(1);
  }
  console.log('docs checks passed');
  process.exit(0);
}
