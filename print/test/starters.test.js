// starters.test.js: each starter of spec/print/0.2/starters/ is copied into the roller-shutter example (as Part 3 §14 says),
// listed as a model, built and checked; the four page layouts are called from a Markdown page.
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { build } from '../src/build.js';
import { check } from '../src/check.js';
import { validatePrint } from '../src/validate.js';
import { EXAMPLES, hasSpec } from './support.js';

const STARTERS = path.join(EXAMPLES, '..', 'print', '0.2', 'starters');
const skip = (!hasSpec && 'spec examples not found') || (!fs.existsSync(STARTERS) && 'starters not found');
const tmp = [];
after(() => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); });
const copyExample = () => { const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-starter-')), 'roller-shutter'); tmp.push(path.dirname(d)); fs.cpSync(path.join(EXAMPLES, 'roller-shutter'), d, { recursive: true }); return d; };
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const seal = (pkg) => {
  const file = path.join(pkg, 'manifest.json'), m = JSON.parse(fs.readFileSync(file, 'utf8'));
  m.files = [...(m.files ?? []).filter((f) => !f.path.startsWith('print/')), ...walk(path.join(pkg, 'print')).map((f) => ({ path: path.relative(pkg, f).split(path.sep).join('/'), sha256: sha(f) }))];
  fs.writeFileSync(file, JSON.stringify(m, null, 2));
};
/** The package with one starter copied as `print/models/<name>/`, the layouts in `print/shared/layouts/`, and the model listed. */
function withStarter(name, extra = (pkg, m) => {}) {
  const pkg = copyExample(), print = path.join(pkg, 'print');
  fs.cpSync(path.join(STARTERS, name), path.join(print, 'models', name), { recursive: true });
  // the starters bring everything they need: the layouts of the example are removed first
  fs.rmSync(path.join(print, 'shared/layouts'), { recursive: true, force: true }); fs.mkdirSync(path.join(print, 'shared/layouts'), { recursive: true });
  for (const f of fs.readdirSync(path.join(STARTERS, 'layouts')).filter((x) => x.endsWith('.liquid'))) fs.copyFileSync(path.join(STARTERS, 'layouts', f), path.join(print, 'shared/layouts', f));
  const mf = path.join(print, 'manifest.json'), m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  m.models.push({ id: `starter-${name}`, label: { en: name }, pattern: 'price-list', scopes: ['tariff'], path: `models/${name}/`, template: 'main.liquid', rights: ['tariff.read', 'price.compute'] });
  extra(pkg, m); fs.writeFileSync(mf, JSON.stringify(m, null, 2)); seal(pkg); return pkg;
}

describe('starter models (Part 3 §14)', { skip }, () => {
  for (const name of ['classic', 'modern', 'inventive', 'catalogue', 'dense-list']) {
    test(`${name}: copied into the example, the package is valid, the price list builds and passes the check`, async () => {
      const pkg = withStarter(name), v = validatePrint(pkg);
      assert.deepEqual(v.violations, [], JSON.stringify(v.violations));
      const out = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-starter-out-')); tmp.push(out);
      const r = await build({ package: pkg, model: `starter-${name}`, out });
      assert.ok(r.report.amounts > 0, 'the list prints amounts');
      const c = await check({ package: pkg, html: r.file });
      assert.equal(c.ok, true, JSON.stringify({ m: c.report.replay.mismatches, u: c.report.unmarked, e: c.report.errors, raw: c.report.raw_ids, remote: c.report.resources }));
    });
  }
  test('the templates read show.contents, show.images, show.thumbnail_price and layout.thumbnails', async () => {
    const html = async (name, patch = {}) => {
      const pkg = withStarter(name);
      const sf = path.join(pkg, 'print/models', name, 'settings.json'), s = JSON.parse(fs.readFileSync(sf, 'utf8'));
      s.images = { rules: Object.fromEntries(['vr_alu37', 'vr_alu46'].map((p) => [p, { file: 'print/images/shutter.svg' }])) };
      for (const k of Object.keys(patch)) s[k] = { ...(s[k] ?? {}), ...patch[k] };
      fs.writeFileSync(sf, JSON.stringify(s)); seal(pkg);
      const out = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-starter-out-')); tmp.push(out);
      return (await build({ package: pkg, model: `starter-${name}`, out })).parts[0].html;
    };
    const cat = await html('catalogue');
    assert.match(cat, /<section class="oqf-thumbs oqf-thumbs--cards"/); assert.match(cat, /<span class="thumb__price">/);
    assert.doesNotMatch(await html('catalogue', { show: { thumbnail_price: false } }), /<span class="thumb__price">/);
    assert.doesNotMatch(await html('catalogue', { show: { images: false } }), /<section class="oqf-thumbs/);
    assert.doesNotMatch(await html('catalogue', { layout: { thumbnails: null } }), /<section class="oqf-thumbs/);
    assert.match(await html('classic'), /class="oqf-toc/); assert.doesNotMatch(await html('classic', { show: { contents: false } }), /class="oqf-toc/);
    assert.doesNotMatch(await html('dense-list'), /<section class="oqf-thumbs/);
  });
  test('a model extends a starter and the four page layouts work in a Markdown page', async () => {
    const pkg = withStarter('classic', (p, m) => {
      const dir = path.join(p, 'print/models/mine'); fs.mkdirSync(path.join(dir, 'pages'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ id: 'mine', extends: 'models/classic/settings.json', theme: { '--oqf-accent-color': '#0b5aa2' } }));
      fs.writeFileSync(path.join(dir, 'pages/01.md'), '# Layouts\n\n[table-and-photo vr_alu37 photo=shutter.svg side=left]\n\n[photo shutter.svg caption="A shutter"]\n\n[two-columns left="Left text" right="Right text"]\n\n[product-page vr_alu37 photo=shutter.svg]\n');
      m.models.push({ id: 'mine', label: { en: 'Mine' }, pattern: 'catalogue', scopes: ['tariff'], path: 'models/mine/', pages: ['pages/01.md'], rights: ['tariff.read', 'price.compute'] });
    });
    assert.deepEqual(validatePrint(pkg).violations, []);
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-starter-out-')); tmp.push(out);
    const r = await build({ package: pkg, model: 'mine', out });
    const html = r.parts[0].html;
    for (const cls of ['class="tp tp--left"', 'class="photo"', 'class="two"', 'class="pp"']) assert.ok(html.includes(cls), cls);
    assert.doesNotMatch(html, /data-oqf-error=/);
    const c = await check({ package: pkg, html: r.parts[0].file });
    assert.equal(c.ok, true, JSON.stringify({ m: c.report.replay.mismatches, u: c.report.unmarked, e: c.report.errors }));
  });
});
