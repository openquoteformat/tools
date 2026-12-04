// usage: node scripts/open-package.mjs <package dir> <out.png> [--w 1440] [--h 1000] [--mobile] [--dark] [--full] [--hash "product=x&view=cases"] [--click sel]
// Opens a package folder in the built viewer (as a zip, through window.oqfOpen) and takes a screenshot. For local checks only.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeZip } from '../test/helpers.js';
import { launch } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const a = process.argv.slice(2);
const flag = (n) => a.includes(`--${n}`);
const opt = (n, d) => (a.includes(`--${n}`) ? a[a.indexOf(`--${n}`) + 1] : d);
const [dir, out] = a;
const files = new Map();
const walk = (d) => { for (const e of readdirSync(d)) { const p = join(d, e); statSync(p).isDirectory() ? walk(p) : files.set(relative(dir, p).split('\\').join('/'), new Uint8Array(readFileSync(p))); } };
walk(dir);
const c = await launch();
try {
  await c.viewport({ width: Number(opt('w', flag('mobile') ? 390 : 1440)), height: Number(opt('h', flag('mobile') ? 844 : 1000)), mobile: flag('mobile'), scheme: flag('dark') ? 'dark' : 'light' });
  await c.goto(`${pathToFileURL(join(here, '..', 'dist', process.env.PAGE ?? 'oqf-viewer.html')).href}#${opt('hash', '')}`);
  await c.waitFor('typeof window.oqfOpen === "function"');
  await c.eval(`window.oqfOpen(Uint8Array.from(atob(${JSON.stringify(Buffer.from(makeZip(files)).toString('base64'))}), ch => ch.charCodeAt(0)))`);
  await c.waitFor("!!document.querySelector('.layout, .alert--error')");
  for (let i = 0; i < a.length; i++) if (a[i] === '--click') { await c.eval(`document.querySelector(${JSON.stringify(a[i + 1])}).click()`); await new Promise((r) => setTimeout(r, 500)); }
  const errors = await c.eval("[...document.querySelectorAll('.alert--error')].map(e => e.textContent)");
  if (errors.length) console.log('page errors:', errors);
  await c.shot(out, { full: flag('full') });
} finally { c.close(); }
