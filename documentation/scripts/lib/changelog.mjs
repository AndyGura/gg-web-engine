// Release notes from the root CHANGELOG.md (Keep a Changelog format), split into releases,
// sections (Added / Changed / Fixed / ...) and items. An item's leading "core, three: " prefix
// becomes its package list, which the Changelog page filters by.
import { readFileSync } from 'node:fs';
import { marked } from 'marked';
import { PACKAGES, REPO_ROOT } from './config.mjs';

const KNOWN = new Set([...PACKAGES.map(p => p.name), 'examples', 'templates', 'blender-addon', 'blender', 'docs', 'all']);

export function buildChangelog() {
  const text = readFileSync(`${REPO_ROOT}/CHANGELOG.md`, 'utf8');
  const compare = Object.fromEntries([...text.matchAll(/^\[([^\]]+)\]: (\S+)$/gm)].map(m => [m[1], m[2]]));
  const releases = [];
  const parts = text.split(/^## /m).slice(1);
  for (const part of parts) {
    const [heading, ...rest] = part.split('\n');
    const m = heading.match(/^\[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?/);
    if (!m) continue;
    const version = m[1];
    const body = rest.join('\n');
    const sections = [];
    for (const sec of body.split(/^### /m).slice(1)) {
      const [title, ...lines] = sec.split('\n');
      const tokens = marked.lexer(lines.join('\n'));
      const items = [];
      for (const token of tokens) {
        if (token.type !== 'list') continue;
        for (const item of token.items) {
          const raw = item.text.trim();
          const prefix = raw.match(/^([a-z0-9-]+(?:,\s*[a-z0-9-]+)*):\s/);
          const packages = prefix ? prefix[1].split(/,\s*/).filter(p => KNOWN.has(p)) : [];
          items.push({ html: marked.parse(raw), packages });
        }
      }
      sections.push({ title: title.trim(), items });
    }
    releases.push({
      version,
      date: m[2] || null,
      compare: compare[version] || null,
      sections,
      counts: Object.fromEntries(sections.map(s => [s.title, s.items.length])),
    });
  }
  return { releases };
}
