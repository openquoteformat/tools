// render-scope.test.js: what a form template can see and find (Part 4 sections 2.4, 3.6, 8.1): lookup of templates form by form, variables by right,
// `uses.print`, and a hostile value in the plan. Each case works on a copy of the render fixture package, with its manifest written again.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFactoryPackage, makePlan, FactoryError } from '../src/index.js';
import { renderPlan } from '../src/render.js';
import { loadPdf } from '@openquoteformat/print/pdfdoc';
import { buildOrder, win, door, shutter } from './helpers.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'render-pkg');
const base = loadFactoryPackage(SRC);
const REQ = { locale: 'en', generatedOn: '2026-12-18' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-scope-'));
let n = 0;
const next = (what) => path.join(tmp, `${what}-${++n}`);

const walk = (dir, root = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), root) : [path.relative(root, path.join(dir, e.name)).split(path.sep).join('/')]));
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const readJson = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));

/** A copy of the fixture package that `edit(dir)` changes; the manifest is written again (`print` is a module when there is a print/ folder). */
function variant(edit) {
  const dir = next('pkg');
  fs.cpSync(SRC, dir, { recursive: true });
  edit(dir);
  // a package that has print/ lists `print` in modules and has its print/manifest.json (Part 1 section 1.1)
  if (fs.existsSync(path.join(dir, 'print')) && !fs.existsSync(path.join(dir, 'print/manifest.json'))) {
    write(dir, 'print/manifest.json', JSON.stringify({ print: '0.3', id: 'p', name: { en: 'Print' }, version: '1.0.0', defaultLocale: 'en', target: { tariff: 'demo_factory' }, models: [] }));
  }
  const files = walk(dir).filter((f) => f !== 'manifest.json').sort();
  const modules = ['factory', ...(files.some((f) => f.startsWith('print/')) ? ['print'] : [])];
  const manifest = { oqf: '0.3', tariff: { id: 'demo_factory', version: '2026.1' }, modules, files: files.map((f) => ({ path: f, sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex') })) };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return dir;
}
const order = (pkg, items) => buildOrder(items, { tariff: { id: 'demo_factory', version: '2026.1', sha256: pkg.tariffSha256 } });
const sectionOf = (html, form) => html.split('<section class="oqf-page').slice(1).filter((s) => s.includes(`data-form="${form}"`)).join('\n');
const edit = (dir, rel, fn) => { const f = path.join(dir, rel); fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8'))); };

/** Adds the form `shutter-card` (a sheet for the roller shutter) next to `door-card`. */
function addShutterCard(dir, template) {
  const fm = readJson(dir, 'factory/manifest.json');
  fm.forms.push({ id: 'shutter-card', label: { en: 'Shutter card' }, layout: 'sheet', serves: { products: ['shutter_roller'], level: 'item' }, path: 'forms/shutter-card/', template: 'main.liquid', mapping: 'mapping.json', entries: { mode: 'per-unit' }, rights: ['forms.fill'] });
  write(dir, 'factory/manifest.json', JSON.stringify(fm, null, 2));
  write(dir, 'factory/forms/shutter-card/mapping.json', JSON.stringify({ form: 'shutter-card', slots: { mark: { scope: 'entry', type: 'text', from: { item: 'mark' } } } }));
  write(dir, 'factory/forms/shutter-card/main.liquid', template);
}

test('two forms of one document that have a partial of the same name each get their own (section 2.4)', async () => {
  const dir = variant((d) => {
    addShutterCard(d, '<div class="sc">{% slot "mark", w: 40, h: 7 %}{% render "part" %}</div>');
    write(d, 'factory/forms/door-card/part.liquid', '<i>PART-OF-DOOR</i>');
    write(d, 'factory/forms/shutter-card/part.liquid', '<i>PART-OF-SHUTTER</i>');
    edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', '{% render "part" %}<div class="foot">'));
  });
  const pkg = loadFactoryPackage(dir);
  const plan = makePlan(order(pkg, [door(1, 'D1'), shutter(2, 'S1')]), pkg, REQ);
  const r = await renderPlan(plan, pkg, { out: next('out') });
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  assert.equal(r.documents.length, 1, 'one document holds both forms');
  assert.match(sectionOf(html, 'door-card'), /PART-OF-DOOR/);
  assert.doesNotMatch(sectionOf(html, 'door-card'), /PART-OF-SHUTTER/);
  assert.match(sectionOf(html, 'shutter-card'), /PART-OF-SHUTTER/);
  assert.doesNotMatch(sectionOf(html, 'shutter-card'), /PART-OF-DOOR/, 'no shadowing between forms');
});

test('lookup order: the folder of the form, then factory/shared/; a design `render` block looks the same way', async () => {
  const dir = variant((d) => {
    write(d, 'factory/shared/part.liquid', '<i>PART-SHARED</i>');
    write(d, 'factory/forms/door-card/part.liquid', '<i>PART-OF-DOOR</i>');
    edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', '{% render "part" %}<div class="foot">'));
    const dsg = readJson(d, 'factory/forms/order-table/design.json');
    dsg.footer.push({ render: 'part', h: 4 });
    dsg.legend.pop(); // the page keeps its room
    write(d, 'factory/forms/order-table/design.json', JSON.stringify(dsg, null, 2));
  });
  const pkg = loadFactoryPackage(dir);
  const plan = makePlan(order(pkg, [win(1, 'W1'), door(2, 'D1')]), pkg, REQ);
  const r = await renderPlan(plan, pkg, { out: next('out') });
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  assert.match(sectionOf(html, 'door-card'), /PART-OF-DOOR/, 'the folder of the form comes first');
  assert.match(sectionOf(html, 'order-table'), /PART-SHARED/, 'a form with no such file gets factory/shared/');
  assert.doesNotMatch(sectionOf(html, 'order-table'), /PART-OF-DOOR/);
});

const probe = '<div class="probe">[plan:{{ plan.package.tariff.id }}][order:{{ order.order.id }}][tariff:{{ tariff.id }}][market:{{ market }}][tax:{{ tax }}][report:{{ report }}]'
  + '[show:{{ show.banner }}][footer:{{ footer.text }}][logo:{{ logo }}][format:{{ format.decimal }}][theme:{{ theme.accent }}][settings:{{ settings.footer.text }}][lang:{{ lang }}]</div>';
const withSettings = (d) => write(d, 'factory/forms/door-card/settings.json', JSON.stringify({ show: { banner: 'SHOW-ON' }, footer: { text: 'FOOT-TEXT' }, logo: 'LOGO-FILE', format: { decimal: ',' }, theme: { accent: '#123456' } }));

test('a form with only forms.fill sees settings, theme, show, footer, logo, format, and never market, tax, report; one that reads plan, order or tariff is refused (F7)', async () => {
  const noRead = probe.replace(/\[plan:[^\]]*\]\[order:[^\]]*\]\[tariff:[^\]]*\]/, '');
  const dir = variant((d) => { withSettings(d); edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', `${noRead}<div class="foot">`)); });
  const pkg = loadFactoryPackage(dir);
  const o = order(pkg, [door(1, 'D1')]);
  const r = await renderPlan(makePlan(o, pkg, REQ), pkg, { out: next('out'), order: o });
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  assert.match(html, /\[market:\]\[tax:\]\[report:\]/, 'no market, tax, report');
  assert.match(html, /\[show:SHOW-ON\]\[footer:FOOT-TEXT\]\[logo:LOGO-FILE\]\[format:,\]\[theme:#123456\]\[settings:FOOT-TEXT\]\[lang:en\]/);
  // the same template reading plan, order and tariff without their rights is refused before it is drawn
  const bad = loadFactoryPackage(variant((d) => { withSettings(d); edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', `${probe}<div class="foot">`)); }));
  await assert.rejects(renderPlan(makePlan(order(bad, [door(1, 'D1')]), bad, REQ), bad, { out: next('out'), order: o }), (e) => e instanceof FactoryError && e.rule === 'F7');
});

test('order.read gives `plan` and `order`; tariff.read gives the tariff of Part 3 section 5.5, which has no amount; market, tax and report stay out', async () => {
  const dir = variant((d) => {
    withSettings(d);
    const fm = readJson(d, 'factory/manifest.json');
    fm.rights = ['forms.fill', 'order.read', 'tariff.read'];
    fm.forms.find((f) => f.id === 'door-card').rights = ['forms.fill', 'order.read', 'tariff.read'];
    write(d, 'factory/manifest.json', JSON.stringify(fm, null, 2));
    edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', `${probe}<div class="tj">{{ tariff | json }}</div><div class="foot">`));
  });
  const pkg = loadFactoryPackage(dir);
  const o = order(pkg, [door(1, 'D1')]);
  const r = await renderPlan(makePlan(o, pkg, REQ), pkg, { out: next('out'), order: o });
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  assert.match(html, /\[plan:demo_factory\]\[order:D-2026-00417\]\[tariff:demo_factory\]\[market:\]\[tax:\]\[report:\]/);
  const json = html.match(/<div class="tj">([\s\S]*?)<\/div>/)[1].replace(/&quot;/g, '"');
  const tariff = JSON.parse(json);
  assert.deepEqual(tariff.products.map((p) => p.id).sort(), ['door_entry', 'gate', 'motor_basic', 'pergola', 'shutter_roller', 'win_reno']);
  // each product is under its own range, once (Part 3 section 5.5)
  assert.deepEqual(tariff.ranges.flatMap((g) => g.products.map((p) => p.id)).sort(), tariff.products.map((p) => p.id).sort());
  for (const g of tariff.ranges) for (const p of g.products) assert.equal(p.range, g.id);
  assert.doesNotMatch(json, /"(price|prices|amount|cost|total)"/i, 'the tariff of a form carries no amount (Part 3 section 5.5)');
});

test('uses.print: a style sheet, its font, an image and a template of print/ are read; an unlisted file is not', async () => {
  const dir = variant((d) => {
    write(d, 'print/shared/theme.css', '@font-face { font-family: "UsesSans"; src: url("../fonts/uses-sans.woff2"); }\n.oqf-page { --uses-marker: 1; }\n.hidden-font { src: url("../fonts/not-listed.woff2"); }');
    write(d, 'print/fonts/uses-sans.woff2', 'not a real font, listed and hashed');
    write(d, 'print/fonts/not-listed.woff2', 'a font that uses.print does not list');
    write(d, 'print/images/mark.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
    write(d, 'print/shared/from-print.liquid', '<i>PART-FROM-PRINT</i>');
    write(d, 'print/shared/secret.liquid', '<i>PART-NOT-LISTED</i>');
    const fm = readJson(d, 'factory/manifest.json');
    fm.uses = { print: ['shared/theme.css', 'fonts/uses-sans.woff2', 'images/mark.svg', 'shared/from-print.liquid'] };
    write(d, 'factory/manifest.json', JSON.stringify(fm, null, 2));
    edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', '{% render "from-print" %}{% pick slot: "hand", value: "left", label: "Left", image: "print/images/mark.svg", w: 4 %}<div class="foot">'));
  });
  const pkg = loadFactoryPackage(dir);
  const out = next('out');
  const r = await renderPlan(makePlan(order(pkg, [door(1, 'D1')]), pkg, REQ), pkg, { out });
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  assert.match(html, /--uses-marker: 1/, 'shared/theme.css of print/ is in the page');
  assert.match(html, /url\("uses\/fonts\/uses-sans\.woff2"\)/, 'its font is addressed next to the HTML');
  assert.ok(fs.existsSync(path.join(out, 'uses', 'fonts', 'uses-sans.woff2')), 'and copied');
  assert.match(html, /PART-FROM-PRINT/, 'a listed template of print/ is found');
  assert.ok(fs.existsSync(path.join(out, 'images', 'print-images-mark.svg')) || /images\/[^"]*mark\.svg/.test(html), 'a listed image is copied');
  assert.deepEqual(r.errors.map((e) => e.code), ['uses-print-unlisted'], 'the font that is not listed is one counted error, and is not copied');
  assert.ok(!fs.existsSync(path.join(out, 'uses', 'fonts', 'not-listed.woff2')));
  // a template of print/ that is not listed cannot be found
  const dir2 = variant((d) => {
    write(d, 'print/shared/secret.liquid', '<i>PART-NOT-LISTED</i>');
    write(d, 'print/shared/ok.liquid', '<i>x</i>');
    const fm = readJson(d, 'factory/manifest.json');
    fm.uses = { print: ['shared/ok.liquid'] };
    write(d, 'factory/manifest.json', JSON.stringify(fm, null, 2));
    edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', '{% render "secret" %}<div class="foot">'));
  });
  const pkg2 = loadFactoryPackage(dir2);
  const r2 = await renderPlan(makePlan(order(pkg2, [door(1, 'D1')]), pkg2, REQ), pkg2, { out: next('out') });
  assert.equal(r2.ok, false);
  assert.doesNotMatch(fs.readFileSync(r2.documents[0].html, 'utf8'), /PART-NOT-LISTED/);
});

test('uses.print names only hashed files of print/, and print is a module (rule F1)', () => {
  const edits = (fn) => () => loadFactoryPackage(variant(fn));
  const uses = (d, files) => { const fm = readJson(d, 'factory/manifest.json'); fm.uses = { print: files }; write(d, 'factory/manifest.json', JSON.stringify(fm, null, 2)); };
  assert.throws(edits((d) => { write(d, 'print/a.css', 'x'); uses(d, ['b.css']); }), (e) => e instanceof FactoryError && e.rule === 'F1' && /uses\.print/.test(e.message));
  assert.throws(edits((d) => uses(d, ['a.css'])), (e) => e instanceof FactoryError && e.rule === 'F1');
  assert.doesNotThrow(edits((d) => { write(d, 'print/a.css', 'x'); uses(d, ['a.css']); }));
});

test('a hostile value of the plan is escaped in the HTML, in a design and in a template, and is a plain text in the field', async () => {
  const evil = `"'><img src=x onerror=alert(1)><script>alert(2)</script>`;
  const pkg = base;
  const o = order(pkg, [win(1, evil), door(2, evil)]);
  const r = await renderPlan(makePlan(o, pkg, REQ), pkg, { out: next('out') });
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  // what is left of the page once every quoted attribute value is taken out: the value must not have opened an element or closed an attribute
  const outside = html.slice(html.indexOf('<body>')).replace(/=("[^"]*"|'[^']*')/g, '=""');
  assert.doesNotMatch(outside, /<img src=x/, 'no element made from the value');
  assert.doesNotMatch(outside, /<script/);
  assert.doesNotMatch(outside, /onerror/, 'no attribute made from the value');
  assert.ok((html.match(/&lt;img src=x onerror=alert\(1\)&gt;/g) ?? []).length >= 2, 'the value is in the page, as text (escaped), for both forms');
  assert.ok((html.match(/value="&quot;'&gt;&lt;img/g) ?? []).length >= 2, 'and in the value of the input, escaped');
  const form = (await loadPdf(fs.readFileSync(r.documents[0].pdf))).getForm();
  assert.equal(form.getTextField('order-table__s1__r1__mark').getText(), evil, 'the field of the PDF holds the text as it is');
  assert.equal(form.getTextField('door-card__s1__r1__mark').getText(), evil);
});

test('the same fault of the same cell is counted once', async () => {
  const o = order(base, [win(1, 'Łódź')]);
  const r = await renderPlan(makePlan(o, base, REQ), base, { out: next('out') });
  const keys = r.errors.map((e) => `${e.code}|${e.form}|${e.sheet}|${e.slot}`);
  assert.equal(new Set(keys).size, keys.length);
});

test('renderPlan refuses a template that uses a function without its right (F7) and a literal amount (F10), before rendering (section 3.6)', async () => {
  const refusal = (edits, rule) => async () => {
    const pkg = loadFactoryPackage(variant(edits));
    const plan = makePlan(order(pkg, [door(1, 'D1')]), pkg, REQ);
    const dest = next('out');
    await assert.rejects(renderPlan(plan, pkg, { out: dest }), (e) => e instanceof FactoryError && e.rule === rule && e.message.includes(rule));
    assert.ok(!fs.existsSync(dest), 'nothing is written');
  };
  // `calc` without pdf.script
  await refusal((d) => edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', '{% field name: "total", calc: "1+1", w: 20, h: 6 %}<div class="foot">')), 'F7')();
  // an amount written in a template
  await refusal((d) => edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', '<p>Deposit 120,00 EUR</p><div class="foot">')), 'F10')();
});

test('a template cannot reach a sibling folder whose name begins with the same letters (forms/a against forms/ab)', async () => {
  const pkg = loadFactoryPackage(variant((d) => {
    write(d, 'factory/forms/door-card2/secret.liquid', '<i>SIBLING-SECRET</i>');
    edit(d, 'factory/forms/door-card/main.liquid', (t) => t.replace('<div class="foot">', '{% render "../door-card2/secret" %}<div class="foot">'));
  }));
  const r = await renderPlan(makePlan(order(pkg, [door(1, 'D1')]), pkg, REQ), pkg, { out: next('out') });
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  assert.doesNotMatch(html, /SIBLING-SECRET/);
  assert.ok(r.errors.length > 0, 'the escape is a visible, counted error');
});
