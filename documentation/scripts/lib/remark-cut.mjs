// Remark plugins for the guides in src/content/docs.
import { BASE } from './config.mjs';

// Code blocks may start with setup the reader doesn't need to see (imports, a `world` to call
// methods on) so that scripts/check-docs.mjs can type-check them as complete files. Everything up
// to and including a `// ---cut---` line is compiled by the check but not shown.
export const CUT = '// ---cut---';

export function remarkCutPreamble() {
  const visit = node => {
    if (node.type === 'code' && typeof node.value === 'string' && node.value.includes(CUT)) {
      node.value = node.value.slice(node.value.indexOf(CUT) + CUT.length).replace(/^\n/, '');
    }
    for (const child of node.children || []) visit(child);
  };
  return tree => visit(tree);
}

// Guides link to other pages by site-root path (`/learn/concepts/worlds/`, `/api/core/ientity/`);
// the site is served under BASE, which Markdown links don't get on their own.
export function remarkBaseLinks() {
  const visit = node => {
    if ((node.type === 'link' || node.type === 'definition') && typeof node.url === 'string' && node.url.startsWith('/') && !node.url.startsWith(`${BASE}/`)) {
      node.url = BASE + node.url;
    }
    for (const child of node.children || []) visit(child);
  };
  return tree => visit(tree);
}
