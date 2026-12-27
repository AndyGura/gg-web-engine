// The public API as a flat list of symbols with a hash of each one's signature, so two versions
// can be compared: what was added, removed, changed, or moved to another class in the hierarchy.
// A class's inherited members are part of its API, so they are in its list too; a member that
// moved from a class to its parent shows as "moved", not as removed and added. The diff lists an
// inherited member once, on the class it comes from.
//
// data/api-snapshot.json holds the last release's list; data/api-changes/X.json the difference
// release X made; data/api-history.json one row of counts per release. `--release X` (the release
// job) writes all three; every other build compares the sources with the snapshot ("Unreleased").
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DOCS_ROOT, PACKAGES } from './config.mjs';
import { Renderer } from './render.mjs';

const DATA = `${DOCS_ROOT}/data`;
const plain = new Renderer(() => undefined);
const text = t =>
  plain
    .type(t)
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"');

const KIND = { 8: 'enum', 16: 'enum-member', 32: 'variable', 64: 'function', 128: 'class', 256: 'interface', 512: 'constructor', 1024: 'property', 2048: 'method', 262144: 'accessor', 2097152: 'type' };

function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const sigText = s =>
  `${(s.typeParameters || []).map(tp => tp.name).join(',')}(${(s.parameters || [])
    .map(p => `${p.flags?.isRest ? '...' : ''}${p.name}${p.flags?.isOptional || p.defaultValue ? '?' : ''}:${text(p.type)}`)
    .join(',')}):${text(s.type)}`;

function signatureOf(r) {
  if (r.signatures) return r.signatures.map(sigText).join('|');
  if (r.getSignature || r.setSignature) return `${r.getSignature ? 'get' : ''}${r.setSignature ? 'set' : ''}:${text(r.getSignature?.type ?? r.setSignature?.parameters?.[0]?.type)}`;
  if (r.kind === 128 || r.kind === 256) {
    return [(r.typeParameters || []).map(tp => tp.name).join(','), (r.extendedTypes || []).map(text).join(','), (r.implementedTypes || []).map(text).join(',')].join(';');
  }
  if (r.type?.type === 'reflection' && r.type.declaration?.children?.length) return 'object';
  return `${r.flags?.isOptional ? '?' : ''}${r.flags?.isReadonly ? 'ro ' : ''}${text(r.type)}`;
}

const visible = m => !m.flags?.isPrivate && !m.name.startsWith('_') && !m.name.startsWith('#');

/** `{ [pkg:Name(.member)]: "kind|hash|declaring class" }` for a TypeDoc project. */
export function snapshotOf(project) {
  const out = {};
  for (const mod of project.children || []) {
    if (mod.kind !== 2) continue;
    const pkg = mod.name.replace(/\/src$/, '');
    for (const r of mod.children || []) {
      if (r.kind === 4 || r.kind === 4194304) continue;
      if ((r.sources?.[0]?.fileName || '').includes('node_modules/')) continue;
      out[`${pkg}:${r.name}`] = `${KIND[r.kind]}|${hash(signatureOf(r))}|`;
      const members = r.children || (r.type?.type === 'reflection' ? r.type.declaration?.children : null) || [];
      for (const m of members) {
        if (!visible(m)) continue;
        const from = m.inheritedFrom?.name?.split('.')[0] || r.name;
        out[`${pkg}:${r.name}.${m.flags?.isStatic ? 'static ' : ''}${m.name}`] = `${KIND[m.kind] || m.kind}|${hash(signatureOf(m))}|${from}`;
      }
    }
  }
  return out;
}

/**
 * What changed from snapshot `a` to `b`: `{ added, removed, changed, moved }`, each a list of
 * `{ key, pkg, name, kind, member }` (`member` true for class members), plus `counts`.
 */
export function diffSnapshots(a, b) {
  const entry = (key, value) => {
    const [pkg, name] = key.split(':');
    const [kind, , from] = value.split('|');
    return { key, pkg, name, kind, member: name.includes('.'), from };
  };
  const added = [];
  const removed = [];
  const changed = [];
  const moved = [];
  for (const [key, value] of Object.entries(b)) {
    if (!(key in a)) added.push(entry(key, value));
    else {
      const [k1, h1, f1] = a[key].split('|');
      const [k2, h2, f2] = value.split('|');
      if (k1 !== k2 || h1 !== h2) changed.push(entry(key, value));
      else if (f1 && f2 && f1 !== f2) moved.push({ ...entry(key, value), previous: f1 });
    }
  }
  for (const [key, value] of Object.entries(a)) if (!(key in b)) removed.push(entry(key, value));
  // a member of a brand-new class is part of that class, not a change of its own
  const newTop = new Set(added.filter(x => !x.member).map(x => `${x.pkg}:${x.name}`));
  const goneTop = new Set(removed.filter(x => !x.member).map(x => `${x.pkg}:${x.name}`));
  const topOf = x => `${x.pkg}:${x.name.split('.')[0]}`;
  // An inherited member is listed on the class it comes from. `from` is the immediate parent (TypeDoc's
  // inheritedFrom), so a subclass's entry is dropped when the parent's own entry for the member is in
  // the snapshot, and kept when it isn't (the parent isn't exported). A move is listed on the class
  // the member moved from or to, not on every class that inherits it.
  const membersOf = snapshot => new Set(Object.keys(snapshot).map(k => k.slice(k.indexOf(':') + 1)));
  const membersA = membersOf(a);
  const membersB = membersOf(b);
  const own = x => x.name.split('.')[0];
  const listedHere = (x, members) => !x.member || !x.from || x.from === own(x) || !members.has(`${x.from}.${x.name.split(/\.(.+)/)[1]}`);
  const result = {
    added: added.filter(x => (!x.member || !newTop.has(topOf(x))) && listedHere(x, membersB)),
    removed: removed.filter(x => (!x.member || !goneTop.has(topOf(x))) && listedHere(x, membersA)),
    changed: changed.filter(x => listedHere(x, membersB)),
    moved: moved.filter(x => x.previous === own(x) || x.from === own(x)),
  };
  result.counts = {
    added: result.added.length,
    removed: result.removed.length,
    changed: result.changed.length,
    moved: result.moved.length,
    newSymbols: result.added.filter(x => !x.member).length,
    newMembers: result.added.filter(x => x.member).length,
  };
  return result;
}

export function readReleaseData() {
  const read = f => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
  const changes = {};
  if (existsSync(`${DATA}/api-changes`)) {
    for (const f of readdirSync(`${DATA}/api-changes`).filter(f => f.endsWith('.json'))) {
      changes[f.replace(/\.json$/, '')] = read(`${DATA}/api-changes/${f}`);
    }
  }
  return { snapshot: read(`${DATA}/api-snapshot.json`), history: read(`${DATA}/api-history.json`)?.releases || [], changes };
}

/** Records release `version`: its diff against the previous snapshot, its counts, and the new snapshot. */
export function recordRelease(version, current, coverage, data, date = new Date().toISOString().slice(0, 10)) {
  mkdirSync(`${DATA}/api-changes`, { recursive: true });
  if (data.snapshot && data.snapshot.version !== version) {
    const diff = diffSnapshots(data.snapshot.symbols, current);
    writeFileSync(`${DATA}/api-changes/${version}.json`, JSON.stringify({ version, previous: data.snapshot.version, ...diff }, null, 1) + '\n');
  }
  const row = {
    version,
    date,
    public: coverage.total.public,
    documented: coverage.total.documented,
    packages: Object.fromEntries(PACKAGES.filter(p => coverage.packages[p.name]).map(p => [p.name, [coverage.packages[p.name].public, coverage.packages[p.name].documented]])),
  };
  const releases = data.history.filter(r => r.version !== version).concat(row);
  writeFileSync(
    `${DATA}/api-history.json`,
    JSON.stringify({ $comment: 'Public API size and documented share per release, appended by `scripts/build-data.mjs --release X` (the release job). Counted by scripts/lib/coverage.mjs.', releases }, null, 1) + '\n',
  );
  const sorted = Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(
    `${DATA}/api-snapshot.json`,
    JSON.stringify({ $comment: 'The public API of the last release, as `pkg:Name(.member)` -> `kind|signature hash|declaring class`; written by `scripts/build-data.mjs --release X`, read to compute the next release\'s API changes.', version, symbols: sorted }, null, 1) + '\n',
  );
}
