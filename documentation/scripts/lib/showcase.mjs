// The Showcase page's entries, from data/showcase.json (hand-curated, added by pull request).
import { existsSync, readFileSync } from 'node:fs';
import { BASE, DOCS_ROOT } from './config.mjs';

export function buildShowcase() {
  const { entries } = JSON.parse(readFileSync(`${DOCS_ROOT}/data/showcase.json`, 'utf8'));
  return entries.map(e => {
    if (!existsSync(`${DOCS_ROOT}/public/showcase/${e.image}`)) {
      throw new Error(`data/showcase.json: "${e.title}" has image ${e.image}, missing from public/showcase/`);
    }
    return { ...e, image: `${BASE}/showcase/${e.image}`, host: new URL(e.url).host };
  });
}
