// gallery.test.js: what the printing of the specification examples needs from the official tool, one test per point:
// fonts, Markdown pages and page models, page layouts, the `from` replay, negative surcharges, composite examples, the short price syntax,
// data tables for matrix / cell / price_text, what a template receives, language variants of print/ and the rights of each model.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from '../src/pdfdoc.js';
import { build, loadPrintModel } from '../src/build.js';
import { check, hasPoppler } from '../src/check.js';
import { validatePrint, rightsViolations } from '../src/validate.js';
import { renderSeries, availableEngines, gotenbergFiles } from '../src/pdf.js';
import { loadReader } from '../src/node.js';
import { EXAMPLES, hasSpec, fresh, attrs, pkgDir } from './support.js';

const skip = !hasSpec && 'spec examples not found';
const poppler = hasPoppler();
const tmp = [];
const mkdir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-gallery-')); tmp.push(d); return d; };
/** A copy of an example in a temporary folder (hashes of the copy are not kept up to date: the tests build and check, they do not validate hashes). */
const copyExample = (name) => { const d = path.join(mkdir(), name); fs.cpSync(path.join(EXAMPLES, name), d, { recursive: true }); return d; };
/** Writes again the `files` of the package manifest of a copy: the reader refuses a package whose hashes do not match. */
const seal = (pkg) => {
  const file = path.join(pkg, 'manifest.json'), m = JSON.parse(fs.readFileSync(file, 'utf8')), walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const keep = (m.files ?? []).filter((f) => !f.path.startsWith('print/')).map((f) => f.path), sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  m.files = [...keep.map((p) => ({ path: p, sha256: sha(path.join(pkg, p)) })), ...walk(path.join(pkg, 'print')).map((f) => ({ path: path.relative(pkg, f).split(path.sep).join('/'), sha256: sha(f) }))];
  fs.writeFileSync(file, JSON.stringify(m, null, 2)); return pkg;
};
const manifestOf = (pkg) => JSON.parse(fs.readFileSync(path.join(pkg, 'print/manifest.json'), 'utf8'));
const writeManifest = (pkg, m) => fs.writeFileSync(path.join(pkg, 'print/manifest.json'), JSON.stringify(m, null, 2));
const write = (pkg, rel, text) => { const f = path.join(pkg, 'print', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const engines = hasSpec ? await availableEngines({}) : { chrome: false, gotenberg: false };
const withGotenberg = process.env.GOTENBERG_URL && (await availableEngines({ gotenberg: process.env.GOTENBERG_URL })).gotenberg;
after(() => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); });

/** Checks an HTML fragment against the reader: writes it as a document next to the example and runs the replay. */
async function replay(example, fragment) {
  const o = await fresh(example), html = await o.render(fragment), dir = mkdir(), file = path.join(dir, 'fragment.html');
  fs.writeFileSync(file, html);
  const c = await check({ package: pkgDir(example), html: file });
  return { html, report: c.report, errors: o.api.errors };
}

describe('1. fonts of print/ travel with the document', { skip }, () => {
  test('build copies the fonts named by url() next to the HTML, with no data: address', async () => {
    const out = mkdir(), r = await build({ rights: 'warn', package: path.join(EXAMPLES, 'car'), model: 'price-list', out });
    const urls = [...r.html.matchAll(/url\(\s*["']?(fonts\/[^)"']+)["']?\s*\)/g)].map((m) => m[1]);
    assert.ok(urls.length >= 2, 'the style sheet of the theme names fonts');
    for (const u of urls) assert.ok(fs.existsSync(path.join(out, u)), `${u} copied`);
    assert.doesNotMatch(r.html, /url\(["']?data:font/);
  });
  test('Gotenberg gets the fonts as flat files and the address follows', async () => {
    const out = mkdir(); const r = await build({ rights: 'warn', package: path.join(EXAMPLES, 'car'), model: 'price-list', out });
    const files = gotenbergFiles(r.file), names = files.map((f) => f.name), body = files[0].content.toString();
    assert.equal(names[0], 'index.html');
    assert.ok(names.some((n) => n.endsWith('.woff2')), 'a font file is sent');
    assert.doesNotMatch(body, /url\(["']?fonts\//); assert.match(body, /url\(["']?[\w-]+\.woff2/);
    assert.equal(new Set(names).size, names.length, 'no name twice');
  });
  /** A copy of the car example with a model whose text uses a font of print/fonts (the family name of its @font-face: "Instrument Sans"). */
  const probe = () => {
    const pkg = copyExample('car');
    write(pkg, 'models/probe/settings.json', '{"id":"probe","css":["style.css"]}'); write(pkg, 'models/probe/style.css', '.probe { font-family: "Instrument Sans"; font-size: 30pt; }');
    write(pkg, 'models/probe/main.liquid', '{% layout "layouts/flow" %}{% block body %}<p class="probe">Fonts of the package</p>{% endblock %}');
    const m = manifestOf(pkg); m.models.push({ id: 'probe', label: { en: 'P' }, path: 'models/probe/', template: 'main.liquid' }); writeManifest(pkg, m);
    return seal(pkg);
  };
  test('Chrome embeds the fonts of the package in the PDF', { skip: !engines.chrome || !poppler }, async () => {
    const out = mkdir(), r = await build({ package: probe(), model: 'probe', out, rights: 'off' }), pdf = path.join(out, 'out.pdf');
    await renderSeries(r.parts.map((p) => ({ id: p.id, html: p.file })), pdf, { engine: 'chrome' });
    assert.match(execFileSync('pdffonts', [pdf], { encoding: 'utf8' }), /Instrument ?Sans/);
  });
  test('Gotenberg embeds the fonts of the package in the PDF', { skip: !withGotenberg || !poppler }, async () => {
    const out = mkdir(), r = await build({ package: probe(), model: 'probe', out, rights: 'off' }), pdf = path.join(out, 'out.pdf');
    await renderSeries(r.parts.map((p) => ({ id: p.id, html: p.file })), pdf, { engine: 'gotenberg', gotenberg: process.env.GOTENBERG_URL });
    assert.match(execFileSync('pdffonts', [pdf], { encoding: 'utf8' }), /Instrument ?Sans/);
  });
});

describe('2. Markdown pages: layout in the front matter, short name of a page layout', { skip }, () => {
  const LAYOUT = '{% comment %} order: title {% endcomment %}<section class="two">{% block body %}{% endblock %}<aside>{{ title | default: page.title }}</aside></section>';
  const setup = (pages) => {
    const pkg = copyExample('car'), m = manifestOf(pkg), cat = m.models.find((x) => x.id === 'catalogue');
    cat.pages = pages.map((p) => `pages/${p.name}`); writeManifest(pkg, m);
    write(pkg, 'shared/layouts/two.liquid', LAYOUT);
    for (const p of pages) write(pkg, `models/catalogue/pages/${p.name}`, p.text);
    return pkg;
  };
  test('`layout:` wraps the page, the body does not disappear', async () => {
    const pkg = setup([{ name: 'a.md', text: '---\nlayout: two\ntitle: Side\n---\n# Heading\n\nBody text of the page.\n' }]);
    const r = await build({ package: seal(pkg), model: 'catalogue', out: mkdir(), rights: 'off' });
    const body = r.html.slice(r.html.indexOf('<body'));
    assert.match(body, /<section class="two">[\s\S]*Body text of the page\.[\s\S]*<aside>Side<\/aside>/);
  });
  test('[name values] calls a page layout like [layout name values]', async () => {
    const pkg = setup([{ name: 'a.md', text: '---\ntitle: T\n---\n[two Hello]\n\n[layout two Again]\n' }]);
    const r = await build({ package: seal(pkg), model: 'catalogue', out: mkdir(), rights: 'off' });
    assert.equal((r.html.match(/<section class="two">/g) ?? []).length, 2);
    assert.match(r.html, /<aside>Hello<\/aside>/); assert.match(r.html, /<aside>Again<\/aside>/);
  });
});

describe('3. build and render a page model (Markdown pages, papers, footer, fields)', { skip }, () => {
  test('build gives one HTML per page, pages.json, the paper of each page and a footer that counts the whole document', async () => {
    const out = mkdir(), r = await build({ rights: 'warn', package: path.join(EXAMPLES, 'car'), model: 'catalogue', out });
    assert.equal(r.parts.length, 5);
    const list = JSON.parse(fs.readFileSync(path.join(out, 'pages.json'), 'utf8'));
    assert.deepEqual(list.map((x) => x.id), ['01-cover', '02-welcome', '03-range', '04-sedan', '05-contact']);
    assert.ok(list.every((x) => fs.existsSync(path.join(out, x.html))));
    assert.match(r.parts[2].html, /@bottom-right \{ content: "3 \/ 5"/);
    assert.equal(r.report.pages.length, 5);
  });
  test('a page chooses its paper: `paper`, or `page` (a paper token or a named page of the manifest)', async () => {
    const pkg = copyExample('car'), m = manifestOf(pkg); m.page.named = { wide: 'A3-landscape' };
    m.models.find((x) => x.id === 'catalogue').pages = ['pages/a.md', 'pages/b.md', 'pages/c.md']; writeManifest(pkg, m);
    write(pkg, 'models/catalogue/pages/a.md', '---\npaper: A5 portrait\n---\nA\n'); write(pkg, 'models/catalogue/pages/b.md', '---\npage: wide\n---\nB\n'); write(pkg, 'models/catalogue/pages/c.md', 'C\n');
    const r = await build({ package: seal(pkg), model: 'catalogue', out: mkdir(), rights: 'off' });
    assert.deepEqual(r.parts.map((p) => p.paper.token), ['A5', 'A3-landscape', 'A4']);
    assert.match(r.parts[1].html, /size: A3 landscape/);
  });
  test('the example catalogue is rendered, merged and checked (Chrome)', { skip: !engines.chrome || !poppler }, async () => {
    const out = mkdir(), r = await build({ rights: 'warn', package: path.join(EXAMPLES, 'car'), model: 'catalogue', out }), pdf = path.join(out, 'catalogue.pdf');
    const s = await renderSeries(r.parts.map((p) => ({ id: p.id, html: p.file })), pdf, { engine: 'chrome' });
    assert.equal((await PDFDocument.load(fs.readFileSync(pdf))).getPageCount(), 5);
    for (const x of s.parts) { const c = await check({ package: path.join(EXAMPLES, 'car'), html: x.html, pdfs: { chrome: x.pdf } }); assert.equal(c.ok, true, JSON.stringify(c.report.replay.mismatches)); }
  });
  test('the form fields of a template are real PDF fields after renderSeries (Chrome)', { skip: !engines.chrome }, async () => {
    const out = mkdir(), r = await build({ rights: 'warn', package: path.join(EXAMPLES, 'showcase'), model: 'order-form', out, language: 'en' }), pdf = path.join(out, 'form.pdf');
    const s = await renderSeries(r.parts.map((p) => ({ id: p.id, html: p.file })), pdf, { engine: 'chrome' });
    assert.ok(s.parts[0].fields.fields.length >= 3);
    assert.ok((await PDFDocument.load(fs.readFileSync(pdf))).getForm().getFields().length >= 3);
  });
});

describe('5. `from` and `minimum` print what the check replays', { skip }, () => {
  for (const [example, product] of [['showcase', 'win_comfort'], ['showcase', 'door_premium'], ['showcase', 'rs_comfort'], ['showcase', 'pg_bio'], ['roller-shutter', 'vr_alu37']]) {
    test(`${example}.${product}: from, minimum | euros and price are replayed with no gap`, async () => {
      const { html, report, errors } = await replay(example, `{% from product: "${product}" %} {{ "${product}" | minimum | euros }}`);
      assert.deepEqual(errors, []); assert.equal(report.replay.mismatches.length, 0, JSON.stringify(report.replay.mismatches));
      assert.ok(report.replay.amounts >= 2);
      for (const a of html.matchAll(/<span class="oqf-price"[^>]*>/g)) assert.equal(attrs(a[0])['data-line'], undefined, 'the unit total is marked, not a line');
    });
  }
});

describe('6. options with dimensions: every surcharge is replayable, negative ones too', { skip }, () => {
  for (const [example, product, property] of [['pergola', 'screen_zip', 'operation'], ['showcase', 'aw_comfort', 'operation'], ['showcase', 'door_premium', 'lock'], ['showcase', 'sw_comfort', 'bar'], ['showcase', 'win_comfort', 'opening']]) {
    test(`${example}.${product}.${property}`, async () => {
      const o = await fresh(example), ref = o.api.tariff.reference(product);
      const tag = `{% options product: "${product}", property: "${property}"${Object.entries(ref).map(([k, v]) => `, ${k}: ${JSON.stringify(v)}`).join('')} %}`;
      const { html, report, errors } = await replay(example, tag);
      assert.deepEqual(errors, []); assert.ok(report.replay.amounts >= 1);
      assert.equal(report.replay.mismatches.length, 0, JSON.stringify(report.replay.mismatches)); assert.deepEqual(report.unmarked, []);
      if (example === 'pergola') assert.doesNotMatch(html, /data-amount="-/, 'a free value is not a negative surcharge over the base price');
    });
  }
  test('a surcharge that is a difference of two totals names the input it is compared with', async () => {
    const { html, report } = await replay('showcase', '{% option "is_comfort.kind.fixed", display: "price", width: 600, height: 1000 %}'); // another base price: cheaper
    const a = attrs(html.match(/<span class="oqf-option__price[^>]*>/)[0]);
    assert.equal(a['data-line'], undefined); assert.ok(a['data-versus']); assert.match(a['data-amount'], /^-/);
    assert.deepEqual(report.replay.mismatches, []);
  });

});

describe('7. example with components', { skip }, () => {
  test('the rows (own lines and components) add up to the total, and the whole is replayed', async () => {
    const o = await fresh('bicycle'), want = String(o.reader.evaluate(o.pkg, { product: 'city_bike', values: { usage: 'race', frame_size: 's', colour: 'red' } }).unitTotal);
    const { html, report, errors } = await replay('bicycle', '{% example product: "city_bike", usage: "race", frame_size: "s", colour: "red" %}');
    assert.deepEqual(errors, []); assert.equal(report.replay.mismatches.length, 0, JSON.stringify(report.replay.mismatches));
    const rows = [...html.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/g)].map((m) => m[0]), amountOf = (r) => Number(attrs(r.match(/<td class="oqf-price"[^>]*>/)[0])['data-amount']);
    const total = rows.find((r) => /oqf-example__total/.test(r)), parts = rows.filter((r) => !/oqf-example__total|oqf-example__eco/.test(r));
    assert.equal(attrs(total.match(/<td class="oqf-price"[^>]*>/)[0])['data-amount'], want);
    assert.ok(parts.some((r) => /data-component="front_wheel"/.test(r)) && parts.some((r) => /data-component="rear_wheel"/.test(r)));
    assert.equal(Math.round(parts.reduce((n, r) => n + amountOf(r), 0) * 100), Math.round(Number(want) * 100));
  });
  test('`components` chooses inside a component, the total follows the reader', async () => {
    const o = await fresh('bicycle');
    const want = String(o.reader.evaluate(o.pkg, { product: 'city_bike', values: { usage: 'race' }, components: { front_wheel: [{ values: { rim: 'carbon' } }] } }).unitTotal);
    const base = String(o.reader.evaluate(o.pkg, { product: 'city_bike', values: { usage: 'race' } }).unitTotal);
    assert.notEqual(want, base, 'the choice changes the price');
    const { html, report } = await replay('bicycle', '{% example product: "city_bike", usage: "race", components: "front_wheel.rim=carbon" %}');
    assert.equal(report.replay.mismatches.length, 0, JSON.stringify(report.replay.mismatches));
    const total = html.match(/<tr class="oqf-example__total"><td>[^<]*<\/td>(<td class="oqf-price"[^>]*>)/)[1];
    assert.equal(attrs(total)['data-amount'], want);
  });
  test('an unknown component or property is a visible error', async () => {
    const { html, errors } = await replay('bicycle', '{% example product: "city_bike", components: "side_wheel.rim=carbon" %}');
    assert.match(html, /oqf-error/); assert.equal(errors.length, 1);
  });
});

describe('8. short syntax {price …} with width= and height=', { skip }, () => {
  test('English names, French aliases and w/h give the same price', async () => {
    const o = await fresh('roller-shutter'), { createPages } = await import('../src/index.js'), md = (await import('node:module')).createRequire(import.meta.url)('markdown-it'), pages = createPages(o.api, { markdownit: md });
    const want = String(o.reader.evaluate(o.pkg, { product: 'vr_alu37', values: { width: 1200, height: 1500 } }).unitTotal);
    for (const form of ['{price vr_alu37.base width=1200 height=1500}', '{price vr_alu37.base largeur=1200 hauteur=1500}', '{price vr_alu37.base w1200 h1500}', '{prix vr_alu37.base height=1500 width=1200}']) {
      const r = await pages.render(form);
      assert.equal(attrs(r.html.match(/<span class="oqf-price"[^>]*>/)[0])['data-amount'], want, form);
    }
    const r = await pages.render('{price vr_alu37.base width=1200 height=1500 min}'); assert.match(r.html, /oqf-from/);
    const op = await pages.render('{price vr_alu37.operation.radio width=1200 height=1500}'); assert.match(attrs(op.html.match(/<span class="oqf-option__price[^>]*>/)[0])['data-input'], /"width":1200,"height":1500/);
  });
});

describe('9. matrix, cell and price_text read the tables the package carries in print/data', { skip }, () => {
  test('a template reads `data.<file>` and calls the filters', async () => {
    const pkg = copyExample('roller-shutter');
    write(pkg, 'data/spec.json', JSON.stringify({ cell: { table: 'colors', key: 'grey', column: 'surcharge_pct' }, text: { table: 'colors', key: 'grey', column: 'surcharge_pct', format: 'pct', plus: true } }));
    write(pkg, 'models/data-test/settings.json', '{"id":"data-test"}');
    write(pkg, 'models/data-test/main.liquid', '{{ data.spec.cell | cell }}|{{ data.spec.text | price_text }}');
    const m = manifestOf(pkg); m.models.push({ id: 'data-test', label: { en: 'x' }, path: 'models/data-test/', template: 'main.liquid', rights: ['tariff.read'] }); writeManifest(pkg, m);
    const r = await build({ package: seal(pkg), model: 'data-test', out: mkdir(), rights: 'off' });
    assert.match(r.html, /^8\|\+\s8\s%$/u);
  });
  test('the data of a model wins over print/data', async () => {
    const pkg = copyExample('roller-shutter');
    write(pkg, 'data/x.json', '{"v":"base"}'); write(pkg, 'models/data-test/data/x.json', '{"v":"model"}');
    write(pkg, 'models/data-test/settings.json', '{"id":"data-test"}'); write(pkg, 'models/data-test/main.liquid', '{{ data.x.v }}');
    const m = manifestOf(pkg); m.models.push({ id: 'data-test', label: { en: 'x' }, path: 'models/data-test/', template: 'main.liquid' }); writeManifest(pkg, m);
    assert.equal((await build({ package: seal(pkg), model: 'data-test', out: mkdir(), rights: 'off' })).html, 'model');
  });
});

describe('10. what a template receives', { skip }, () => {
  test('settings, layout, theme, show, footer, logo, format, model, scope, lang, paper, report, data', async () => {
    const pkg = copyExample('car');
    write(pkg, 'models/probe/settings.json', JSON.stringify({ id: 'probe', name: 'Probe', layout: { thumbnails: 'cards' }, theme: { '--oqf-accent-color': '#123456' }, show: { cover: false }, footer: { left: 'L' }, format: { thousands: '.' }, paper: 'A3-landscape' }));
    write(pkg, 'models/probe/main.liquid', '{{ settings.name }}|{{ layout.thumbnails }}|{{ theme["--oqf-accent-color"] }}|{{ show.cover }}|{{ footer.left }}|{{ format.thousands }}|{{ model.id }}|{{ scope }}|{{ lang }}|{{ paper.token }}|{{ paper.size }}|{{ paper.orientation }}|{{ tax }}|{{ report.errors.size }}|{{ tariff.id }}');
    const m = manifestOf(pkg); m.models.push({ id: 'probe', label: { en: 'Probe' }, scopes: ['product'], path: 'models/probe/', template: 'main.liquid', page: { size: 'A3', orientation: 'landscape' } }); writeManifest(pkg, m);
    const r = await build({ package: seal(pkg), model: 'probe', out: mkdir(), rights: 'off', language: 'fr' });
    assert.equal(r.html, 'Probe|cards|#123456|false|L|.|probe|product|fr|A3-landscape|A3|landscape|excl|0|demo_car');
  });
});

describe('(a) language variants of print/ (Part 3 §6.6)', { skip }, () => {
  const setup = () => {
    const pkg = copyExample('car'), page = 'models/catalogue/pages/02-welcome.md', base = fs.readFileSync(path.join(pkg, 'print', page), 'utf8');
    write(pkg, page, '---\ntitle: base\n---\nBASE TEXT\n'); write(pkg, `locales/fr/${page}`, '---\ntitle: fr\n---\nTEXTE FR\n'); write(pkg, `locales/fr-BE/${page}`, '---\ntitle: fr-BE\n---\nTEXTE BELGE\n');
    return { pkg, base };
  };
  const welcome = (r) => r.parts[1].html;
  test('fr-BE reads its variant, fr-CA falls back to fr, de to the base file, a language with none to the base', async () => {
    const { pkg } = setup(), m = manifestOf(pkg); m.locales = ['en', 'fr', 'fr-BE', 'fr-CA', 'de']; writeManifest(pkg, m);
    const text = async (language) => welcome(await build({ package: seal(pkg), model: 'catalogue', out: mkdir(), language, rights: 'off' }));
    assert.match(await text('fr-BE'), /TEXTE BELGE/); assert.match(await text('fr'), /TEXTE FR/); assert.match(await text('fr-CA'), /TEXTE FR/);
    assert.match(await text('de'), /BASE TEXT/); assert.match(await text('en'), /BASE TEXT/);
  });
  test('the default language is the last stop before the base file', async () => {
    const { pkg } = setup(); write(pkg, 'locales/en/models/catalogue/pages/02-welcome.md', 'ENGLISH VARIANT\n');
    const r = await build({ package: seal(pkg), model: 'catalogue', out: mkdir(), language: 'de', rights: 'off' });
    assert.match(welcome(r), /ENGLISH VARIANT/);
  });
  test('templates, partials and settings have variants too', async () => {
    const pkg = copyExample('car');
    write(pkg, 'models/probe/settings.json', '{"id":"probe","name":"base name"}'); write(pkg, 'locales/fr/models/probe/settings.json', '{"id":"probe","name":"nom fr"}');
    write(pkg, 'models/probe/main.liquid', '{{ settings.name }} {% render "components/hello" %}'); write(pkg, 'components/hello.liquid', 'hello'); write(pkg, 'locales/fr/components/hello.liquid', 'bonjour');
    const m = manifestOf(pkg); m.models.push({ id: 'probe', label: { en: 'P' }, path: 'models/probe/', template: 'main.liquid' }); writeManifest(pkg, m);
    assert.equal((await build({ package: seal(pkg), model: 'probe', out: mkdir(), language: 'fr', rights: 'off' })).html, 'nom fr bonjour');
    assert.equal((await build({ package: seal(pkg), model: 'probe', out: mkdir(), language: 'en', rights: 'off' })).html, 'base name hello');
  });
  test('the files of locales/ are files of the package: not listed, rule P3', () => {
    const pkg = copyExample('car'); write(pkg, 'locales/fr/models/catalogue/pages/extra.md', 'new\n');
    const v = validatePrint(pkg).violations;
    assert.ok(v.some((x) => x.rule === 'P3' && x.path === 'print/locales/fr/models/catalogue/pages/extra.md'));
  });
});

describe('(b) rights of each model (Part 3 §3.4, rule P8)', { skip }, () => {
  const setup = (rights, template = '{% price product: "sedan" %}') => {
    const pkg = copyExample('car'), m = manifestOf(pkg);
    write(pkg, 'models/rt/settings.json', '{"id":"rt"}'); write(pkg, 'models/rt/main.liquid', template);
    m.rights = ['tariff.read', 'price.compute', 'forms.fill'];
    m.models.push({ id: 'rt', label: { en: 'RT' }, path: 'models/rt/', template: 'main.liquid', ...(rights ? { rights } : {}) }); writeManifest(pkg, m);
    return pkg;
  };
  test('a model has only the rights it declares: none when `rights` is absent', () => {
    assert.ok(rightsViolations(setup(undefined), 'rt').some((x) => /price/.test(x.message) && /price\.compute/.test(x.message)));
    assert.deepEqual(rightsViolations(setup(['tariff.read', 'price.compute']), 'rt'), []);
  });
  test('the right of one model does not cover another model', () => {
    const pkg = setup(['tariff.read', 'price.compute']); assert.deepEqual(rightsViolations(pkg, 'rt'), []);
    write(pkg, 'models/rt2/settings.json', '{"id":"rt2"}'); write(pkg, 'models/rt2/main.liquid', '{% field name: "a", type: "text" %}');
    const m = manifestOf(pkg); m.models.push({ id: 'rt2', label: { en: 'x' }, path: 'models/rt2/', template: 'main.liquid', rights: ['tariff.read'] }); writeManifest(pkg, m);
    assert.ok(rightsViolations(pkg, 'rt2').some((x) => /forms\.fill/.test(x.message))); assert.deepEqual(rightsViolations(pkg, 'rt'), []);
  });
  test('a right of a model must be among those of the module', () => {
    const pkg = setup(['tariff.read', 'pdf.script']); assert.ok(rightsViolations(pkg, 'rt').some((x) => /pdf\.script/.test(x.message) && /module/.test(x.message)));
  });
  test('the rights follow the layouts and components a template reaches', () => {
    const pkg = setup(['tariff.read'], '{% layout "layouts/wrap" %}{% block body %}x{% endblock %}'); write(pkg, 'shared/layouts/wrap.liquid', '{% render "components/p" %}{% block body %}{% endblock %}'); write(pkg, 'components/p.liquid', '{% from product: "sedan" %}');
    assert.ok(rightsViolations(pkg, 'rt').some((x) => x.path === 'print/components/p.liquid'));
  });
  test('validatePrint reports P8 per model, and build refuses (or warns)', async () => {
    const pkg = setup(undefined);
    assert.ok(validatePrint(pkg).violations.some((x) => x.rule === 'P8'));
    await assert.rejects(() => build({ package: seal(pkg), model: 'rt', out: mkdir() }), /P8/);
    await build({ package: seal(pkg), model: 'rt', out: mkdir(), rights: 'warn' });
  });
});

describe('(c) a package manifest 0.2 accompanies a tariff 0.1', { skip }, () => {
  test('the reader loads the example: manifest oqf 0.2, tariff oqf 0.1, module print', async () => {
    const reader = await loadReader(), dir = path.join(EXAMPLES, 'car');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).oqf, '0.2');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'tariff.json'), 'utf8')).oqf, '0.1');
    const pkg = reader.loadTariff(dir), o = await fresh('roller-shutter'), T = o.api.tariff;
    assert.ok(T.ids().some((id) => T.minimum(id)), 'the reader prices the products');
    assert.ok(pkg.document.tariff.id);
  });
});

// the margin boxes (footer, header) take the font of the model: @page cannot read :root variables, so the engine resolves it
describe('font of the page margins', { skip }, () => {
  test('@page and its margin boxes carry the font of the body of the model', async () => {
    const out = mkdir(), r = await build({ package: path.join(EXAMPLES, 'bathroom-vanity'), model: 'catalogue', out, rights: 'warn' });
    const html = fs.readFileSync(r.parts[0].file, 'utf8');
    assert.match(html, /@page \{ size: [^;]+; font-family: Outfit, Helvetica, sans-serif;/);
    assert.match(html, /@bottom-right \{[^}]*font-family: Outfit, Helvetica, sans-serif;/);
  });
  test('Chrome prints the footer of a Markdown page without Times', { skip: !engines.chrome || !poppler }, async () => {
    const out = mkdir(), r = await build({ package: path.join(EXAMPLES, 'bathroom-vanity'), model: 'catalogue', out, rights: 'warn' }), pdf = path.join(out, 'out.pdf');
    await renderSeries(r.parts.map((p) => ({ id: p.id, html: p.file })), pdf, { engine: 'chrome' });
    assert.doesNotMatch(execFileSync('pdffonts', [pdf], { encoding: 'utf8' }), /Times/i);
  });
});

describe('from and minimum on a product whose price depends on a required choice without default', { skip }, () => {
  test('from = the smallest total over the values of the choice, marked with the choice kept, and the check replays it', async () => {
    const out = mkdir(), pkg = copyExample('car');
    write(pkg, 'models/probe/settings.json', '{"id":"probe"}');
    write(pkg, 'models/probe/main.liquid', '{% layout "layouts/flow" %}{% block body %}<p>{% from product: "sedan", text: "" %}</p>{% endblock %}');
    const m = manifestOf(pkg); m.models.push({ id: 'probe', label: { en: 'P' }, path: 'models/probe/', template: 'main.liquid', rights: ['tariff.read', 'price.compute'] }); writeManifest(pkg, m);
    const r = await build({ package: seal(pkg), model: 'probe', out, rights: 'off' }), html = fs.readFileSync(r.parts[0].file, 'utf8');
    assert.match(html, /data-input='[^']*"trim":"essential"/, 'the cheapest value of trim is the input kept');
    const c = await check({ package: pkg, html: r.parts[0].file, pdfs: {} });
    assert.deepEqual(c.report.replay.mismatches, []); assert.ok(c.report.replay.amounts >= 1);
  });
});

describe('validate --model and amounts shown in code', { skip }, () => {
  test('validatePrint with a model reports only that model', () => {
    const pkg = copyExample('car');
    write(pkg, 'models/price-list/bad.liquid', 'Hand-written 12,00 €');
    write(pkg, 'models/product-sheet/bad2.liquid', 'Hand-written 15,00 €');
    seal(pkg);
    const all = validatePrint(pkg).violations.filter((x) => x.rule === 'P1').map((x) => x.path);
    assert.ok(all.some((p) => p.includes('price-list/bad.liquid')) && all.some((p) => p.includes('product-sheet/bad2.liquid')));
    const one = validatePrint(pkg, { model: 'price-list' }).violations.filter((x) => x.rule === 'P1').map((x) => x.path);
    assert.ok(one.some((p) => p.includes('price-list/bad.liquid')) && !one.some((p) => p.includes('product-sheet')));
  });
  test('an amount in <pre>, <code> or {% raw %} is documentation: listed, not unmarked, not a P1', async () => {
    const { unmarkedAmounts, documentedAmounts } = await import('../src/validate.js');
    const html = '<p>Write <code>12,00 €</code></p><pre>{price x} gives 15,00 €</pre><p>and 9,00 € loose</p>';
    assert.deepEqual(unmarkedAmounts(html), ['9,00 €']);
    assert.equal(documentedAmounts(html).length, 2);
    const pkg = copyExample('car');
    write(pkg, 'models/price-list/doc.md', 'Use `{price a}` to print 12,00 €.\n\n{% raw %}costs 15,00 €{% endraw %}\n\n```\n20,00 €\n```\n');
    seal(pkg);
    assert.deepEqual(validatePrint(pkg).violations.filter((x) => x.rule === 'P1' && x.path.endsWith('doc.md')).map((x) => x.message.match(/"(.*?)"/)[1]), ['12,00 €']);
  });
});

describe('render-examples keeps the summary of the earlier runs', { skip: skip || !engines.chrome || !poppler }, () => {
  test('two runs with --model complete summary.json instead of replacing it', () => {
    const bin = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../bin/render-examples.mjs'), out = mkdir();
    const run = (model) => execFileSync('node', [bin, out, '--only', 'car', '--languages', 'en', '--engines', 'chrome', '--model', model, '--rights', 'warn'], { encoding: 'utf8' });
    run('price-list'); run('product-sheet');
    const sum = JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8'));
    assert.deepEqual(sum.results.map((r) => r.model).sort(), ['price-list', 'product-sheet']);
    assert.equal(sum.ok, true);
  });
});
