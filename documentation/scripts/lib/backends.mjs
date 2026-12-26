// The Backends page's data: which adapter class implements which core contract (derived from the
// API model's `implements`/`extends`), the bundle-size table etc/bundle_sizes.mjs keeps in the
// README, and the README FAQ's list of known behavior differences between physics backends.
import { readFileSync } from 'node:fs';
import { marked } from 'marked';
import { PACKAGES, REPO_ROOT } from './config.mjs';

/** "IRigidBody3dComponent" -> "Rigid body". */
const contractLabel = name =>
  name
    .replace(/^I(?=[A-Z])/, '')
    .replace(/[23]d/g, '')
    .replace(/Component$|Entity$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/^\w/, c => c.toUpperCase())
    .trim();

function matrices(api) {
  const groups = [
    { id: 'physics-3d', title: '3D physics', packages: ['rapier3d', 'ammo'] },
    { id: 'physics-2d', title: '2D physics', packages: ['rapier2d', 'matter'] },
    { id: 'rendering-3d', title: '3D rendering', packages: ['three'] },
    { id: 'rendering-2d', title: '2D rendering', packages: ['pixi'] },
    { id: 'audio', title: 'Audio', packages: ['audio'] },
  ];
  return groups.map(g => {
    const rows = new Map();
    for (const pkg of g.packages) {
      for (const page of Object.values(api.pages).filter(p => p.pkg === pkg && p.kind === 'class')) {
        for (const d of page.decls) {
          for (const ref of [...(d.implements || []), ...(d.extends || [])]) {
            if (ref.page?.pkg !== 'core') continue;
            const key = ref.page.name;
            if (!rows.has(key)) rows.set(key, { contract: ref.page, label: contractLabel(key), cells: {} });
            rows.get(key).cells[pkg] = { name: page.name, url: page.url };
          }
        }
      }
    }
    const list = [...rows.values()];
    // one package implementing both the 2D and the 3D contract (audio) gets the dimension in the label
    for (const row of list) {
      if (list.filter(r => r.label === row.label).length > 1) row.label += /3d/i.test(row.contract.name) ? ' (3D)' : ' (2D)';
    }
    return { ...g, rows: list.sort((a, b) => a.label.localeCompare(b.label)) };
  });
}

function bundleSizes() {
  const readme = readFileSync(`${REPO_ROOT}/README.md`, 'utf8');
  const block = readme.split('<!-- bundle-sizes:start -->')[1]?.split('<!-- bundle-sizes:end -->')[0] || '';
  const version = block.match(/Measured for ([\d.]+)/)?.[1];
  const kb = s => {
    const m = s.match(/([\d.]+)\s*(kB|MB)/);
    return m ? Number(m[1]) * (m[2] === 'MB' ? 1000 : 1) : 0;
  };
  const rows = [];
  for (const line of block.split('\n')) {
    const m = line.match(/^\| `@gg-web-engine\/([\w-]+)` \| ([^|]+) \| ([^|]+) \|$/);
    if (!m) continue;
    const lib = m[3].trim();
    const libName = lib.match(/`([^`]+)`/)?.[1] || (lib === '-' ? null : lib.replace(/^[\d.]+\s*(kB|MB)\s*/, ''));
    rows.push({ pkg: m[1], own: kb(m[2]), lib: kb(lib), libLabel: libName, libNote: lib === '-' ? null : lib.replace(/^[\d.]+\s*(kB|MB)\s*/, '').replace(/`/g, '') });
  }
  const templates = [];
  for (const line of block.split('\n')) {
    const m = line.match(/^\| `([\w-]+)` \| ([^|]+) \| ([^|]+) \|$/);
    if (m && !m[1].startsWith('@')) templates.push({ name: m[1], stack: m[2].trim(), size: kb(m[3]) });
  }
  return { version, rows, templates, notes: marked.parse(block.split('\n').filter(l => /^Core|^Core's/.test(l)).join('\n')) };
}

function differences() {
  const readme = readFileSync(`${REPO_ROOT}/README.md`, 'utf8');
  const start = readme.indexOf('<summary><b>Do all physics backends behave the same?</b></summary>');
  if (start === -1) return null;
  const body = readme.slice(start).split('</details>')[0].split('\n').slice(1).join('\n');
  const sections = body.split(/^\*\*(.+)\*\*$/m);
  const intro = marked.parse(sections[0].trim());
  const groups = [];
  for (let i = 1; i < sections.length; i += 2) {
    const tokens = marked.lexer(sections[i + 1]);
    const items = tokens
      .filter(t => t.type === 'list')
      .flatMap(t => t.items)
      .map(item => {
        const m = item.text.match(/^\*\*(.+?)\*\*\s*([\s\S]*)$/);
        return m ? { topic: m[1].replace(/\.$/, ''), html: marked.parseInline(m[2].trim()) } : { topic: '', html: marked.parseInline(item.text) };
      });
    groups.push({ title: sections[i], items });
  }
  return { intro, groups };
}

export function buildBackends(api) {
  return {
    packages: PACKAGES.filter(p => p.role !== 'core'),
    matrices: matrices(api),
    bundles: bundleSizes(),
    differences: differences(),
  };
}
