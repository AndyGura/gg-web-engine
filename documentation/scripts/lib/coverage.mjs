// Doc-comment coverage of the public API, per package. Counted: every exported symbol and every
// public member a class, interface or enum declares itself (inherited members count once, where
// they are declared). A member that implements an interface member inherits its doc. Symbols
// re-exported from a dependency (three's GLTFLoader and friends) are not engine API and are left
// out.
import { BASE } from './config.mjs';

const hasDoc = r =>
  !!(
    r.comment?.summary?.length ||
    r.comment?.blockTags?.length ||
    r.signatures?.some(s => s.comment?.summary?.length) ||
    r.getSignature?.comment?.summary?.length ||
    r.setSignature?.comment?.summary?.length
  );
const isPublic = r => !r.flags?.isProtected && !r.flags?.isPrivate && !r.name.startsWith('_') && !r.name.startsWith('#');
const isExternal = r => (r.sources?.[0]?.fileName || '').includes('node_modules/');
const slugOf = name => name.toLowerCase().replace(/[^a-z0-9_$-]/g, '-');
const KIND = { 8: 'enum', 16: 'enum member', 32: 'variable', 64: 'function', 128: 'class', 256: 'interface', 1024: 'property', 2048: 'method', 262144: 'accessor', 2097152: 'type' };

const summaryText = c => (c?.summary || []).map(p => p.text).join('').trim();

/** Coverage of a TypeDoc project: `{ packages: { [name]: { public, documented, reexported, missing } } }`. */
export function coverageOf(project) {
  const byId = new Map();
  const index = r => {
    byId.set(r.id, r);
    for (const c of r.children || []) index(c);
  };
  index(project);
  // TypeDoc gives a class without a comment of its own the comment of what it extends or
  // implements, which then describes the wrong thing on the class's page: count it as missing
  const inheritsComment = r => {
    if ((r.kind !== 128 && r.kind !== 256) || !r.comment) return false;
    const own = summaryText(r.comment);
    return [...(r.extendedTypes || []), ...(r.implementedTypes || [])].some(t => typeof t.target === 'number' && summaryText(byId.get(t.target)?.comment) === own);
  };
  const packages = {};
  for (const mod of project.children || []) {
    if (mod.kind !== 2) continue;
    const pkg = mod.name.replace(/\/src$/, '');
    const p = (packages[pkg] = { public: 0, documented: 0, reexported: 0, missing: [] });
    const count = (r, owner) => {
      p.public++;
      if ((hasDoc(r) || r.implementationOf) && !inheritsComment(r)) {
        p.documented++;
        return;
      }
      const file = r.sources?.[0]?.fileName?.replace(/^.*?(packages\/)/, '$1');
      const name = owner ? `${owner.name}.${r.name}` : r.name;
      p.missing.push({
        name,
        kind: KIND[r.kind] || String(r.kind),
        file,
        line: r.sources?.[0]?.line,
        url: `${BASE}/api/${pkg}/${slugOf(owner ? owner.name : r.name)}/${owner ? `#${r.flags?.isStatic ? 'static-' : ''}${r.name}` : ''}`,
      });
    };
    for (const r of mod.children || []) {
      if (r.kind === 4 || r.kind === 4194304) continue; // vendored namespaces, re-export aliases
      if (isExternal(r)) {
        p.reexported++;
        continue;
      }
      count(r);
      for (const m of r.children || []) {
        if (m.inheritedFrom || !isPublic(m) || m.kind === 512) continue;
        count(m, r);
      }
    }
  }
  return { packages };
}

export function buildCoverage(project) {
  const { packages } = coverageOf(project);
  const total = Object.values(packages).reduce((a, p) => ({ public: a.public + p.public, documented: a.documented + p.documented }), { public: 0, documented: 0 });
  return { packages, total };
}
