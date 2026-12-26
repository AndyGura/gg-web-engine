// Examples for the gallery, from examples/examples.json. Each example gets three kinds of tags:
// its dimension (from `dir`), one tag per add-on package it depends on (from its package.json), and
// the topic tags examples.json lists for it, which must come from the registry's `tags` vocabulary.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, DEMOS_URL, DOCS_ROOT, REPO_ROOT, REPO_URL } from './config.mjs';

/** Tags every example gets without listing them: the key is what examples.json may not repeat. */
const DIMENSION_TAGS = { '3d': '3D', '2d': '2D' };
const PACKAGE_TAGS = {
  '@gg-web-engine/multiplayer': ['multiplayer', 'Multiplayer'],
  '@gg-web-engine/audio': ['audio', 'Audio'],
  '@gg-web-engine/mobile-controls': ['touch', 'Touch controls'],
};

/** The file name a banner for example `dir` is stored under in public/examples/. */
export const bannerFile = dir => `${dir.replace(/\//g, '-')}.jpg`;

export function buildExamples() {
  const registry = JSON.parse(readFileSync(`${REPO_ROOT}/examples/examples.json`, 'utf8'));
  const vocabulary = registry.tags || {};
  const errors = [];
  const tags = [
    ...Object.entries(DIMENSION_TAGS).map(([id, label]) => ({ id, label, group: 'dimension' })),
    ...Object.values(PACKAGE_TAGS).map(([id, label]) => ({ id, label, group: 'package' })),
    ...Object.entries(vocabulary).map(([id, label]) => ({ id, label, group: 'topic' })),
  ];
  const examples = registry.examples.map(e => {
    const dimension = e.dir.split('/')[0];
    const pkg = JSON.parse(readFileSync(`${REPO_ROOT}/examples/${e.dir}/package.json`, 'utf8'));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    const packageTags = Object.entries(PACKAGE_TAGS)
      .filter(([dep]) => deps.includes(dep))
      .map(([, [id]]) => id);
    for (const tag of e.tags || []) {
      if (!vocabulary[tag]) errors.push(`examples.json: ${e.dir} has tag "${tag}", which is not in the top-level "tags" list`);
    }
    const banner = bannerFile(e.dir);
    return {
      dir: e.dir,
      title: e.title,
      description: e.description,
      dimension,
      physics: e.physics,
      visual: e.visual,
      tags: { dimension: [dimension], package: packageTags, topic: e.tags || [] },
      allTags: [dimension, ...packageTags, ...(e.tags || [])],
      engine: deps.filter(d => d.startsWith('@gg-web-engine/')).map(d => d.replace('@gg-web-engine/', '')),
      banner: existsSync(`${DOCS_ROOT}/public/examples/${banner}`) ? `${BASE}/examples/${banner}` : null,
      play: `${DEMOS_URL}/?example=${e.dir}`,
      source: `${REPO_URL}/tree/main/examples/${e.dir}`,
      stackblitz:
        `https://stackblitz.com/github/${registry.repository}/tree/${registry.version}/examples/${e.dir}` +
        `?file=${encodeURIComponent(e.entryFile ?? 'index.ts')}`,
    };
  });
  if (errors.length) throw new Error(errors.join('\n'));
  return { version: registry.version, tags, examples };
}

/** Every .ts file of an example, minus dependencies and build output. */
function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

/**
 * Which examples import which engine symbol: a map from `pkg:Name` to the example dirs whose
 * sources import `Name` from `@gg-web-engine/pkg`. The API pages list these as "Used in".
 */
export function scanExampleUsage(examples) {
  const usage = new Map();
  const importRe = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]@gg-web-engine\/([\w-]+)['"]/g;
  for (const e of examples) {
    const seen = new Set();
    for (const file of sourceFiles(`${REPO_ROOT}/examples/${e.dir}`)) {
      const text = readFileSync(file, 'utf8');
      for (const [, names, pkg] of text.matchAll(importRe)) {
        for (const raw of names.split(',')) {
          const name = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
          if (name) seen.add(`${pkg}:${name}`);
        }
      }
    }
    for (const key of seen) {
      if (!usage.has(key)) usage.set(key, []);
      usage.get(key).push(e.dir);
    }
  }
  return usage;
}
