// usage: node scripts/shot.mjs <hash> <out.png> [--w 1440] [--h 1000] [--mobile] [--dark] [--full] [--click "selector"] [--wait "js condition"]
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const a = process.argv.slice(2);
const flag = (n) => a.includes(`--${n}`);
const opt = (n, d) => (a.includes(`--${n}`) ? a[a.indexOf(`--${n}`) + 1] : d);
const [hash, out] = a;
const page = process.env.OQF_PAGE ?? join(here, '..', 'dist', 'oqf-viewer.html');
const c = await launch();
try {
  await c.viewport({ width: Number(opt('w', flag('mobile') ? 390 : 1440)), height: Number(opt('h', flag('mobile') ? 844 : 1000)), mobile: flag('mobile'), scheme: flag('dark') ? 'dark' : 'light' });
  await c.goto(`${pathToFileURL(page).href}#${hash}`);
  await c.waitFor(opt('wait', "!!document.querySelector('.layout, .landing, .alert--error')"));
  for (let i = 0; i < a.length; i++) if (a[i] === '--click') { await c.eval(`document.querySelector(${JSON.stringify(a[i + 1])}).click()`); await new Promise((r) => setTimeout(r, 400)); }
  await c.shot(out, { full: flag('full') });
} finally { c.close(); }
