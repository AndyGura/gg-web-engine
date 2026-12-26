// The sidebar of the API pages: every package, and the current package's symbols grouped by the
// source folder they live in (Base > Entities, 3D > Components, ...). Only the current symbol's
// group starts open.
import { api, KIND_LABEL } from './data';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
const strip = (u: string) => (u.startsWith(base) ? u.slice(base.length) : u);
/** Packages with more exports than this list only the open group's symbols in the sidebar. */
const FULL_SIDEBAR_LIMIT = 150;
export const groupAnchor = (path: string[]) => path.join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-');

type Item = { label: string; link?: string; items?: Item[]; collapsed?: boolean; badge?: any; attrs?: Record<string, string> };

export function apiSidebar(pkgName: string, currentKey?: string): Item[] {
  const { packages, pages } = api();
  const pkg = packages.find(p => p.name === pkgName)!;
  const nested = new Map<string, Item>();
  const top: Item[] = [];
  for (const g of pkg.groups) {
    const items = g.pages.map(key => {
      const p = pages[key];
      return { label: p.name, link: strip(p.url), attrs: { 'data-kind': KIND_LABEL[p.kind] ?? p.kind } };
    });
    const open = !!currentKey && g.pages.includes(currentKey);
    const compact = pkg.pageCount > FULL_SIDEBAR_LIMIT && !open;
    const groupItem: Item = compact
      ? { label: `${g.path[g.path.length - 1]} (${g.pages.length})`, link: `${strip(pkg.url)}#${groupAnchor(g.path)}` }
      : { label: g.path[g.path.length - 1], items, collapsed: !open };
    if (g.path.length === 1) {
      top.push(groupItem);
      continue;
    }
    const [first, second] = g.path;
    if (!nested.has(first)) {
      const item: Item = { label: first, items: [], collapsed: true };
      nested.set(first, item);
      top.push(item);
    }
    const parent = nested.get(first)!;
    if (open) parent.collapsed = false;
    parent.items!.push(groupItem);
  }
  return [
    { label: 'API reference', link: '/api/' },
    {
      label: 'Packages',
      collapsed: !!currentKey,
      items: packages.map(p => ({ label: p.npm, link: strip(p.url) })),
    },
    { label: pkg.npm, items: [{ label: 'Overview', link: strip(pkg.url) }, ...top] },
  ];
}
