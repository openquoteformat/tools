// usage: node scripts/bench.mjs <package dir>...   (Node and headless Chrome, one JSON line per package and engine)
// Reads each folder, zips it, and measures opening and re-evaluation in Node and in the browser bundle.
import { readdirSync, readFileSync, statSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { measure } from './measure.mjs';
import { makeZip } from '../test/helpers.js';
import { launch } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dirs = process.argv.slice(2);
const load = (dir) => { const m = new Map(); const walk = (d) => { for (const e of readdirSync(d)) { const p = join(d, e); statSync(p).isDirectory() ? walk(p) : m.set(relative(dir, p).split('\\').join('/'), new Uint8Array(readFileSync(p))); } }; walk(dir); return m; };

// the browser bundle of the measurement code
const esbuild = await import(pathToFileURL([join(here, '..', 'node_modules'), process.env.OQF_NODE_MODULES, join(here, '..', '..', '..', 'studio', 'node_modules')].filter(Boolean).map((p) => join(p, 'esbuild', 'lib', 'main.js')).find((p) => { try { statSync(p); return true; } catch { return false; } })).href);
const built = await esbuild.build({ entryPoints: [join(here, 'bench-entry.js')], bundle: true, write: false, format: 'iife', target: 'es2022', logLevel: 'error' });
const tmp = mkdtempSync(join(tmpdir(), 'oqf-bench-'));
writeFileSync(join(tmp, 'bench.html'), `<!doctype html><body><script>${built.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></body>`);
const chrome = await launch();
await chrome.viewport({ width: 800, height: 600 });
await chrome.goto(pathToFileURL(join(tmp, 'bench.html')).href);
await chrome.waitFor('typeof window.oqfMeasure === "function"');
for (const dir of dirs) {
  const files = load(dir);
  const zip = makeZip(files);
  const node = await measure(zip, { gzipBytes: async (f) => gzipSync(Buffer.concat([...f].filter(([p]) => p.endsWith('.json')).map(([, b]) => Buffer.from(b)))).length });
  const browser = await chrome.eval(`window.oqfMeasure(${JSON.stringify(Buffer.from(zip).toString('base64'))})`);
  console.log(JSON.stringify({ name: dir.split('/').pop(), node, browser }));
}
chrome.close();
