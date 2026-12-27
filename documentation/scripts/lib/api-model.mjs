// Builds the API model the site renders from TypeDoc's JSON: one page per exported name per
// package, with members, inheritance, rendered signatures and doc comments. Nothing here is
// hand-curated, so a symbol added, changed or deleted in packages/*/src shows up, changes or
// disappears on the next build.
import { readFileSync } from 'node:fs';
import { BASE, PACKAGES, REPO_ROOT, REPO_URL, SOURCE_REF } from './config.mjs';
import { Renderer, esc } from './render.mjs';

export const KIND = {
  2: 'module',
  4: 'namespace',
  8: 'enum',
  16: 'enum-member',
  32: 'variable',
  64: 'function',
  128: 'class',
  256: 'interface',
  512: 'constructor',
  1024: 'property',
  2048: 'method',
  262144: 'accessor',
  2097152: 'type',
  4194304: 'reference',
};

/** Sidebar group labels for source folders; anything unlisted is title-cased from its name. */
const FOLDER_LABELS = {
  '': 'Package',
  '2d': '2D',
  '3d': '3D',
  base: 'Base',
  dev: 'Dev tools (debug only)',
  'gg-car': 'GG car',
  p2p: 'Peer to peer',
  'ammo.js': 'Ammo.js bindings',
  'data-structures': 'Data structures',
};

const label = seg => FOLDER_LABELS[seg] ?? seg.replace(/(^|-)(\w)/g, (_, d, c) => (d ? ' ' : '') + c.toUpperCase());

/** Repo-relative path of a TypeDoc source file name, plus the library name when it's a dependency. */
function sourcePath(fileName) {
  const nm = fileName.lastIndexOf('node_modules/');
  if (nm !== -1) {
    const path = fileName.slice(nm + 'node_modules/'.length);
    const lib = path.startsWith('@') ? path.split('/').slice(0, 2).join('/') : path.split('/')[0];
    return { path, library: lib.replace('@types/', '') };
  }
  const i = fileName.indexOf('packages/');
  return { path: i === -1 ? fileName : fileName.slice(i) };
}

const isHidden = r => r.flags?.isPrivate || r.name.startsWith('_') || r.name.startsWith('#');

export function buildApiModel(project, { exampleUsage = new Map() } = {}) {
  // ------------------------------------------------------------ index every reflection by id
  const byId = new Map();
  const parentOf = new Map();
  // object types of a type: `{ ... }`, and the ones inside `A & { ... }` or `A | { ... }`
  const objectTypes = t =>
    t?.type === 'reflection' && t.declaration ? [t.declaration] : t?.type === 'intersection' || t?.type === 'union' ? t.types.flatMap(objectTypes) : [];
  const walk = (r, parent) => {
    byId.set(r.id, r);
    if (parent) parentOf.set(r.id, parent);
    for (const c of r.children || []) walk(c, r);
    for (const s of r.signatures || []) walk(s, r);
    for (const p of r.parameters || []) walk(p, r);
    for (const d of objectTypes(r.type)) walk(d, r);
  };
  walk(project);

  // ------------------------------------------------------------ pages: one per (package, lowercased name)
  const pages = new Map(); // key `${pkg}/${slug}`
  const symbolOf = new Map(); // top-level reflection id -> { pkg, slug, page }
  const modules = project.children.filter(m => m.kind === 2);
  for (const mod of modules) {
    const pkg = mod.name.replace(/\/src$/, '');
    for (const r of mod.children || []) {
      if (r.kind === 4194304) continue; // re-export alias of another symbol
      const slug = r.name.toLowerCase().replace(/[^a-z0-9_$-]/g, '-');
      const key = `${pkg}/${slug}`;
      let page = pages.get(key);
      if (!page) {
        page = { key, pkg, slug, name: r.name, url: `${BASE}/api/${pkg}/${slug}/`, decls: [] };
        pages.set(key, page);
      }
      page.decls.push(r);
      symbolOf.set(r.id, { pkg, slug, page });
    }
  }
  // re-exports (`export { X as Y }`) point at the original page
  for (const mod of modules) {
    for (const r of mod.children || []) {
      if (r.kind === 4194304 && symbolOf.has(r.target)) symbolOf.set(r.id, symbolOf.get(r.target));
    }
  }

  const anchorOf = r => (r.flags?.isStatic ? `static-${r.name}` : r.name);

  /** Where reflection `id` is documented: its page, or its page plus the member's anchor. */
  const SIGNATURES = [4096, 16384, 524288, 1048576];
  const resolve = id => {
    const top = symbolOf.get(id);
    if (top) return { url: top.page.url, name: top.page.name };
    // climb to the top-level symbol (from a parameter, a signature, a member of an object type);
    // `chain` holds the reflections passed on the way, the top-level symbol's child last
    const chain = [];
    for (let r = byId.get(id); r; r = parentOf.get(r.id)) {
      if (!symbolOf.has(r.id)) {
        chain.push(r);
        continue;
      }
      const { page } = symbolOf.get(r.id);
      // the page has an anchor for a class's, interface's or enum's member, and for a member of the
      // symbol's own object type (`type X = { a, b: { c } }` - `c` goes to `b`), not for a function's
      // signature or a member of `A & { a }`
      let member = chain.at(-1);
      if (member?.kind === 65536) member = r.type?.type === 'reflection' && r.type.declaration === member && !member.signatures?.length ? chain.at(-2) : undefined;
      else if (SIGNATURES.includes(member?.kind)) member = undefined;
      if (!member || isHidden(member)) return { url: page.url, name: page.name };
      return { url: `${page.url}#${anchorOf(member)}`, name: `${r.name}.${member.name}` };
    }
    return undefined;
  };
  const render = new Renderer(resolve);

  const refTarget = t => (t?.type === 'reference' && typeof t.target === 'number' ? t.target : undefined);
  const pageRef = id => {
    const s = symbolOf.get(id);
    return s ? { name: s.page.name, url: s.page.url, pkg: s.pkg } : undefined;
  };

  // ------------------------------------------------------------ members
  const sourceOf = r => {
    const src = r.sources?.[0];
    if (!src) return null;
    const { path, library } = sourcePath(src.fileName);
    return {
      path,
      line: src.line,
      library,
      url: library ? null : `${REPO_URL}/blob/${SOURCE_REF}/${path}#L${src.line}`,
    };
  };

  const sigModel = (sig, opts) => ({
    html: render.signature(sig, opts),
    doc: render.comment(sig.comment, opts.owner),
    typeParams: (sig.typeParameters || []).map(tp => ({ name: tp.name, doc: render.comment(tp.comment, opts.owner) })),
    params: (sig.parameters || []).map(p => ({
      name: p.name,
      type: render.type(p.type),
      optional: !!(p.flags?.isOptional || p.defaultValue),
      rest: !!p.flags?.isRest,
      default: p.defaultValue && p.defaultValue !== '...' ? p.defaultValue : undefined,
      doc: render.comment(p.comment, opts.owner),
    })),
    returns: sig.type ? render.type(sig.type) : undefined,
    returnsDoc: sig.comment?.blockTags?.find(b => b.tag === '@returns'),
  });

  /** A member's doc comment, falling back to the doc of what it implements, overrides or inherits. */
  const memberComment = (m, owner, siblings) => {
    let c = m.comment;
    let docFrom;
    if (!c && m.kind === 262144) {
      c = m.getSignature?.comment || m.setSignature?.comment;
      if (!c) {
        const backing = siblings.find(s => s.name === `_${m.name}` && s.comment);
        if (backing) {
          c = backing.comment;
          docFrom = backing.name;
        }
      }
    }
    if (!c && (m.kind === 2048 || m.kind === 512)) c = m.signatures?.find(s => s.comment)?.comment;
    return { doc: render.comment(c, owner), docFrom };
  };

  const memberModel = (m, owner, siblings) => {
    const kind = KIND[m.kind];
    const { doc, docFrom } = memberComment(m, owner, siblings);
    const inherited = m.inheritedFrom ? resolve(refTarget(m.inheritedFrom)) : undefined;
    const base = {
      name: m.name,
      anchor: anchorOf(m),
      kind,
      static: !!m.flags?.isStatic,
      protected: !!m.flags?.isProtected,
      abstract: !!m.flags?.isAbstract,
      optional: !!m.flags?.isOptional,
      readonly: !!m.flags?.isReadonly,
      inheritedFrom: m.inheritedFrom ? { name: m.inheritedFrom.name.split('.')[0], url: inherited?.url } : undefined,
      overrides: m.overwrites ? { name: m.overwrites.name, url: resolve(refTarget(m.overwrites))?.url } : undefined,
      implementationOf: m.implementationOf ? { name: m.implementationOf.name, url: resolve(refTarget(m.implementationOf))?.url } : undefined,
      doc,
      docFrom,
      source: sourceOf(m),
      deprecated: !!(doc?.blocks.some(b => b.tag === 'deprecated')),
    };
    const sigOpts = { name: m.name, kind, owner, isStatic: base.static, isAbstract: base.abstract, isProtected: base.protected };
    if (m.kind === 2048 || m.kind === 512) {
      base.signatures = (m.signatures || []).map(s => sigModel(s, { ...sigOpts, name: m.kind === 512 ? owner.split('.')[0] : m.name }));
      base.typeHtml = base.signatures.map(s => s.html).join('\n');
    } else if (m.kind === 262144) {
      const t = m.getSignature?.type ?? m.setSignature?.parameters?.[0]?.type;
      base.type = render.type(t);
      base.readonly = !m.setSignature;
      base.writeonly = !m.getSignature;
      base.typeHtml = `${base.static ? '<span class="tk-k">static</span> ' : ''}${m.getSignature ? '<span class="tk-k">get</span> ' : ''}${m.setSignature && !m.getSignature ? '<span class="tk-k">set</span> ' : ''}<span class="tk-fn">${esc(m.name)}</span>: ${base.type}${m.setSignature && m.getSignature ? ' <span class="tk-c">// get, set</span>' : ''}`;
    } else if (m.kind === 16) {
      base.value = m.type ? render.type(m.type) : undefined;
      base.typeHtml = `<span class="tk-fn">${esc(m.name)}</span>${base.value ? ` = ${base.value}` : ''}`;
    } else {
      // property, or a method declared as a function-typed property
      base.type = render.type(m.type);
      base.default = m.defaultValue && m.defaultValue !== '...' ? m.defaultValue : undefined;
      const mods = [base.protected && 'protected', base.static && 'static', base.readonly && 'readonly', base.abstract && 'abstract'].filter(Boolean);
      base.typeHtml = `${mods.map(x => `<span class="tk-k">${x}</span> `).join('')}<span class="tk-fn">${esc(m.name)}</span>${base.optional ? '?' : ''}: ${base.type}${base.default ? ` = ${esc(base.default)}` : ''}`;
    }
    return base;
  };

  const membersOf = (children, owner) => {
    const all = children || [];
    // an implicit constructor (no parameters, no comment) says nothing worth a row
    const implicitCtor = m => m.kind === 512 && (m.signatures || []).every(sig => !sig.parameters?.length && !sig.comment) && !m.comment;
    return all.filter(m => !isHidden(m) && KIND[m.kind] && m.kind !== 4194304 && !implicitCtor(m)).map(m => memberModel(m, `${owner}.${m.name}`, all));
  };

  // ------------------------------------------------------------ declarations
  const declModel = (r, pkg) => {
    const kind = KIND[r.kind];
    const owner = `${pkg}:${r.name}`;
    const source = sourceOf(r);
    const d = {
      id: r.id,
      name: r.name,
      kind,
      source,
      external: source?.library ? { library: source.library } : undefined,
      doc: render.comment(r.comment, owner),
      abstract: !!r.flags?.isAbstract,
      typeParams: render.typeParams(r.typeParameters, { multiline: true }),
      typeParamDocs: (r.typeParameters || []).filter(tp => tp.comment).map(tp => ({ name: tp.name, doc: render.comment(tp.comment, owner) })),
    };
    if (r.kind === 128 || r.kind === 256) {
      d.extends = (r.extendedTypes || []).map(t => ({ html: render.type(t), id: symbolOf.has(refTarget(t)) ? refTarget(t) : undefined }));
      d.implements = (r.implementedTypes || []).map(t => ({ html: render.type(t), id: symbolOf.has(refTarget(t)) ? refTarget(t) : undefined }));
      d.extendedBy = (r.extendedBy || []).map(t => t.target).filter(id => symbolOf.has(id));
      d.implementedBy = (r.implementedBy || []).map(t => t.target).filter(id => symbolOf.has(id));
      d.members = membersOf(r.children, r.name);
      if (!d.doc && r.signatures) d.doc = render.comment(r.signatures[0].comment, owner);
    } else if (r.kind === 8) {
      d.members = membersOf(r.children, r.name);
    } else if (r.kind === 64) {
      d.signatures = (r.signatures || []).map(s => sigModel(s, { name: r.name, kind: 'function', owner }));
      if (!d.doc) d.doc = render.comment(r.signatures?.find(s => s.comment)?.comment, owner);
    } else if (r.kind === 2097152 || r.kind === 32) {
      const t = r.type;
      const decl = t?.type === 'reflection' ? t.declaration : undefined;
      if (decl?.children?.length && !decl.signatures?.length) {
        d.members = membersOf(decl.children, r.name);
        d.typeHtml = kind === 'type' ? `<span class="tk-k">type</span> <span class="tk-fn">${esc(r.name)}</span>${d.typeParams} = { … }` : `<span class="tk-k">const</span> <span class="tk-fn">${esc(r.name)}</span>: { … }`;
      } else if (decl?.signatures?.length && kind === 'variable') {
        d.signatures = decl.signatures.map(s => sigModel(s, { name: r.name, kind: 'function', owner }));
        if (!d.doc) d.doc = render.comment(decl.signatures.find(s => s.comment)?.comment, owner);
      } else {
        const body = render.type(t);
        d.typeHtml =
          kind === 'type'
            ? `<span class="tk-k">type</span> <span class="tk-fn">${esc(r.name)}</span>${d.typeParams} = ${body}`
            : `<span class="tk-k">const</span> <span class="tk-fn">${esc(r.name)}</span>: ${body}${r.defaultValue && r.defaultValue.length < 80 && r.defaultValue !== '...' ? ` = ${esc(r.defaultValue)}` : ''}`;
      }
    } else if (r.kind === 4) {
      d.members = (r.children || []).map(c => ({ name: c.name, kind: KIND[c.kind] || 'member', anchor: c.name, typeHtml: `<span class="tk-fn">${esc(c.name)}</span>` }));
    }
    d.deprecated = !!d.doc?.blocks.some(b => b.tag === 'deprecated');
    return d;
  };

  // ------------------------------------------------------------ assemble pages
  const out = { packages: [], pages: {}, brokenLinks: render.brokenLinks, unplacedLinks: render.unplacedLinks };
  for (const page of pages.values()) {
    const first = page.decls[0];
    const decls = page.decls.map(r => declModel(r, page.pkg));
    const src = decls.find(d => d.source)?.source;
    const folder = src && !src.library ? src.path.replace(/^packages\/[^/]+\/src\/?/, '').split('/').slice(0, -1) : ['__external'];
    const used = exampleUsage.get(`${page.pkg}:${page.name}`) || [];
    out.pages[page.key] = {
      key: page.key,
      pkg: page.pkg,
      slug: page.slug,
      name: page.name,
      url: page.url,
      kind: decls.map(d => d.kind).find(k => k !== 'variable') || decls[0].kind,
      folder,
      external: decls.every(d => d.external) ? decls[0].external : undefined,
      brief: decls.map(d => d.doc?.brief).find(Boolean) || '',
      deprecated: decls.every(d => d.deprecated),
      decls,
      usedIn: used,
    };
    void first;
  }

  // inheritance links between pages (ids -> page refs), and tick order defaults
  for (const page of Object.values(out.pages)) {
    for (const d of page.decls) {
      for (const key of ['extendedBy', 'implementedBy']) if (d[key]) d[key] = d[key].map(pageRef).filter(Boolean);
      for (const key of ['extends', 'implements']) if (d[key]) d[key] = d[key].map(x => ({ ...x, page: x.id ? pageRef(x.id) : undefined }));
      const tick = d.members?.find(m => m.name === 'tickOrder' && !m.static);
      if (tick?.default) page.tickOrder = tick.default;
    }
  }

  // sidebar groups per package: nested by the first one or two source folders
  for (const p of PACKAGES) {
    const list = Object.values(out.pages).filter(x => x.pkg === p.name);
    const groups = new Map();
    for (const x of list) {
      let path;
      if (x.folder[0] === '__external') path = ['Re-exported from ' + (x.external?.library || 'dependencies')];
      else if (p.name === 'core' && !x.folder.length) path = ['Package root'];
      else if (p.name === 'core') path = [label(x.folder[0]), x.folder[1] ? label(x.folder[1]) : 'General'];
      else path = [label(x.folder[0] ?? '')];
      const gk = path.join(' › ');
      if (!groups.has(gk)) groups.set(gk, { path, pages: [] });
      groups.get(gk).pages.push(x.key);
    }
    for (const g of groups.values()) g.pages.sort((a, b) => out.pages[a].name.localeCompare(out.pages[b].name));
    const pkgJson = JSON.parse(readFileSync(`${REPO_ROOT}/packages/${p.name}/package.json`, 'utf8'));
    out.packages.push({
      ...p,
      description: pkgJson.description,
      libraryVersion: p.libraryPackage ? pkgJson.dependencies?.[p.libraryPackage]?.replace(/^[\^~]/, '') : undefined,
      npm: `@gg-web-engine/${p.name}`,
      url: `${BASE}/api/${p.name}/`,
      pageCount: list.length,
      groups: [...groups.values()].sort((a, b) => groupOrder(a.path) - groupOrder(b.path) || a.path.join().localeCompare(b.path.join())),
    });
  }
  return out;
}

const groupOrder = path => {
  const first = path[0];
  if (first === 'Package' || first === 'Package root') return 0;
  if (first.startsWith('Re-exported')) return 9;
  if (first === 'Dev tools (debug only)') return 8;
  return { Base: 1, '3D': 2, '2D': 3 }[first] ?? 4;
};
