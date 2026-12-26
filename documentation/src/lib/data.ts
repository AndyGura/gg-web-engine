// Loaders for the generated data in .generated/ (written by scripts/build-data.mjs) and the
// helpers the pages share. Everything is read once per build.
import { readFileSync } from 'node:fs';

// astro runs from documentation/ (generate.sh, npm scripts); pages are bundled elsewhere before
// they run, so a path relative to this file would not survive the build
const GENERATED = `${process.cwd()}/.generated/`;
const cache = new Map<string, any>();
function load<T = any>(name: string): T {
  if (!cache.has(name)) {
    try {
      cache.set(name, JSON.parse(readFileSync(GENERATED + name, 'utf8')));
    } catch (e) {
      throw new Error(`.generated/${name} is missing: run \`node scripts/build-data.mjs\` (or \`npm run generate\`) before building the site`);
    }
  }
  return cache.get(name);
}

export type Segment = { html: string } | { code: string; lang: string };
export interface Doc {
  summary: Segment[];
  brief: string;
  blocks: { tag: string; name?: string; segments: Segment[]; text: string }[];
  modifiers: string[];
  empty: boolean;
}
export interface PageRef {
  name: string;
  url: string;
  pkg: string;
}
export interface Member {
  name: string;
  anchor: string;
  kind: string;
  static: boolean;
  protected: boolean;
  abstract: boolean;
  optional: boolean;
  readonly: boolean;
  writeonly?: boolean;
  inheritedFrom?: { name: string; url?: string };
  overrides?: { name: string; url?: string };
  implementationOf?: { name: string; url?: string };
  doc: Doc | null;
  docFrom?: string;
  source: { path: string; line: number; url: string | null } | null;
  deprecated: boolean;
  typeHtml: string;
  type?: string;
  default?: string;
  value?: string;
  signatures?: Signature[];
}
export interface Signature {
  html: string;
  doc: Doc | null;
  typeParams: { name: string; doc: Doc | null }[];
  params: { name: string; type: string; optional: boolean; rest: boolean; default?: string; doc: Doc | null }[];
  returns?: string;
  returnsDoc?: { content: { text: string }[] };
}
export interface Decl {
  id: number;
  name: string;
  kind: string;
  source: { path: string; line: number; url: string | null; library?: string } | null;
  external?: { library: string };
  doc: Doc | null;
  abstract: boolean;
  typeParams: string;
  typeParamDocs: { name: string; doc: Doc | null }[];
  extends?: { html: string; page?: PageRef }[];
  implements?: { html: string; page?: PageRef }[];
  extendedBy?: PageRef[];
  implementedBy?: PageRef[];
  members?: Member[];
  signatures?: Signature[];
  typeHtml?: string;
  deprecated: boolean;
}
export interface ApiPage {
  key: string;
  pkg: string;
  slug: string;
  name: string;
  url: string;
  kind: string;
  folder: string[];
  external?: { library: string };
  brief: string;
  deprecated: boolean;
  decls: Decl[];
  usedIn: string[];
  tickOrder?: string;
}
export interface ApiPackage {
  name: string;
  role: string;
  dimension: string;
  library: string | null;
  title: string;
  npm: string;
  url: string;
  pageCount: number;
  groups: { path: string[]; pages: string[] }[];
}
export interface Api {
  packages: ApiPackage[];
  pages: Record<string, ApiPage>;
}

export const api = () => load<Api>('api.json');
export const examplesData = () => load('examples.json');
export const coverage = () => load('coverage.json');
export const backends = () => load('backends.json');
export const changelog = () => load('changelog.json');
export const showcase = () => load('showcase.json');
export const meta = () => load('meta.json');

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
/** A site-root path with the base prepended: url('/api/') -> '/gg-web-engine/api/'. */
export const url = (path: string) => `${base}${path}`;

export const KIND_LABEL: Record<string, string> = {
  class: 'class',
  interface: 'interface',
  type: 'type',
  enum: 'enum',
  function: 'function',
  variable: 'const',
  namespace: 'namespace',
};

/**
 * Finds the API page for a name as guides write it: `IEntity`, `IEntity.addChildren`, or
 * `three:ThreeSceneComponent` to pick a package. Core wins when a name exists in several packages.
 */
export function findApi(ref: string): { page: ApiPage; member?: Member; href: string } | undefined {
  const [pkgPart, rest] = ref.includes(':') ? ref.split(':') : [undefined, ref];
  const [name, memberName] = rest.split(/\.(.+)/);
  // a page can hold several declarations whose names differ only in case (`ProceduralSkyBodies`
  // and `proceduralSkyBodies`), so match any declaration on it
  const pages = Object.values(api().pages).filter(p => p.decls.some(d => d.name === name) && (!pkgPart || p.pkg === pkgPart));
  const page = pages.find(p => p.pkg === 'core') || pages[0];
  if (!page) return undefined;
  if (!memberName) return { page, href: page.url };
  for (const d of page.decls.filter(d => d.name === name)) {
    const member = d.members?.find(m => m.name === memberName);
    if (member) return { page, member, href: `${page.url}#${member.anchor}` };
  }
  return undefined;
}
