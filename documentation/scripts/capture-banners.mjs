#!/usr/bin/env node
// Captures the examples gallery's screenshots: opens each built example in headless Chromium
// (Playwright), waits for it to render, and saves a 640x360 JPEG to public/examples/<dir>.jpg.
// It doubles as a smoke test of the example builds: an example that throws, or draws a blank
// frame, fails the run and keeps its old screenshot. --check runs that test on every example and
// writes nothing, so hand-picked screenshots stay as they are.
//
// Build the examples first (examples/build_examples.sh, or `npm ci && npm run build` in each);
// the script serves their dist/ folders with examples/serve_gallery.mjs, laid out like the CDN.
//
//   node scripts/capture-banners.mjs [dir...]           these examples, or all, if they have no screenshot yet
//   node scripts/capture-banners.mjs --force [dir...]   (re)capture these, or all
//   node scripts/capture-banners.mjs --check [dir...]   smoke-test these, or all; write nothing
//   node scripts/capture-banners.mjs --base URL         capture from a deployed gallery instead
//
// Per-example settings in examples/examples.json: "banner": { "waitMs": 6000, "click": "#play",
// "hold": [{ "key": "KeyS", "ms": 1500 }], "hide": [".help"], "physics": "rapier3d" }. A
// hand-picked JPEG committed under the same name is kept (unless --force).
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import sharp from 'sharp';
import { DOCS_ROOT, REPO_ROOT } from './lib/config.mjs';
import { bannerFile } from './lib/examples.mjs';

const args = process.argv.slice(2);
const force = args.includes('--force');
const check = args.includes('--check');
const baseIndex = args.indexOf('--base');
const dirs = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--base');
const registry = JSON.parse(readFileSync(`${REPO_ROOT}/examples/examples.json`, 'utf8'));
const unknown = dirs.filter(d => !registry.examples.some(e => e.dir === d));
if (unknown.length) {
  console.error(`Not in examples/examples.json: ${unknown.join(', ')}`);
  process.exit(1);
}
const todo = registry.examples.filter(
  e => (!dirs.length || dirs.includes(e.dir)) && (force || check || !existsSync(`${DOCS_ROOT}/public/examples/${bannerFile(e.dir)}`)),
);
if (!todo.length) {
  console.log(`${dirs.length ? 'These examples have' : 'Every example has'} a screenshot; pass --force to capture again.`);
  process.exit(0);
}

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is missing: run `npm install` in documentation/ (and `npx playwright install chromium` once).');
  process.exit(1);
}

const freePort = () =>
  new Promise(resolve => {
    const srv = createServer().listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

let base = baseIndex === -1 ? null : args[baseIndex + 1].replace(/\/$/, '');
let server;
if (!base) {
  const missing = todo.filter(e => !existsSync(`${REPO_ROOT}/examples/${e.dir}/dist/index.html`));
  if (missing.length) {
    console.error(`Not built (no dist/): ${missing.map(e => e.dir).join(', ')}. Build them first, or use --base.`);
    process.exit(1);
  }
  const port = await freePort();
  server = spawn(process.execPath, [`${REPO_ROOT}/examples/serve_gallery.mjs`, String(port)], { stdio: 'ignore' });
  base = `http://127.0.0.1:${port}`;
  await new Promise(r => setTimeout(r, 600));
}

// GPU on macOS; SwiftShader (software WebGL) elsewhere, e.g. CI
const gl =
  process.platform === 'darwin'
    ? ['--use-gl=angle', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
    : ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ args: gl, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
const failures = [];
for (const e of todo) {
  const opts = e.banner ?? {};
  const physics = opts.physics ?? e.physics[0];
  const url = `${base}/${e.dir}/index.html?physics=${physics}&visual=${e.visual[0]}`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 60000 });
    if (opts.click) {
      await page.waitForTimeout(opts.clickAfterMs ?? 2500);
      await page.click(opts.click, { timeout: 15000 });
    }
    await page.waitForTimeout(opts.waitMs ?? 6000);
    // keys held in turn before the shot, e.g. to walk the camera away from a wall
    for (const { key, ms } of opts.hold ?? []) {
      await page.keyboard.down(key);
      await page.waitForTimeout(ms);
      await page.keyboard.up(key);
    }
    // the dev console's stats and debug panels are not part of the demo
    await page.evaluate(hide => {
      const gg = window.ggstatic;
      if (gg) {
        gg.showStats = false;
        if ('showDebugControls' in gg) gg.showDebugControls = false;
      }
      for (const sel of hide) for (const el of document.querySelectorAll(sel)) el.style.visibility = 'hidden';
    }, opts.hide ?? []);
    await page.waitForTimeout(300);
    if (errors.length) throw new Error(`page error: ${errors[0]}`);
    const png = await page.screenshot({ type: 'png' });
    const { channels } = await sharp(png).stats();
    if (channels.slice(0, 3).every(c => c.stdev < 4)) throw new Error('blank frame: the example drew nothing');
    if (check) {
      console.log(`ok       ${e.dir}`);
      continue;
    }
    await sharp(png).resize(640, 360).jpeg({ quality: 82, mozjpeg: true }).toFile(`${DOCS_ROOT}/public/examples/${bannerFile(e.dir)}`);
    console.log(`captured ${e.dir}`);
  } catch (err) {
    failures.push(`${e.dir}: ${err.message.split('\n')[0]}`);
    console.error(`FAILED   ${e.dir}: ${err.message.split('\n')[0]}`);
  } finally {
    await page.close();
  }
}
await browser.close();
server?.kill();
if (failures.length) {
  console.error(`\n${failures.length} example(s) failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
