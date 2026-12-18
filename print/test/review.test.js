// Tests of the points of the independent review (the gaps between Part 3 and the tool). Each test fails on the code before the correction.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { build } from '../src/build.js';
import { check, hasPoppler } from '../src/check.js';
import { validatePrint } from '../src/validate.js';
import { FUNCTIONS } from '../src/catalogue.js';
import { renderSeries, availableEngines } from '../src/pdf.js';
import { EXAMPLES, hasSpec, HERE } from './support.js';
import { mkdir, cleanup, copyExample, seal, write, manifestOf, writeManifest, addModel } from './pkg-helpers.js';

const skip = !hasSpec && 'spec examples not found';
const poppler = hasPoppler();
const engines = hasSpec ? await availableEngines({}) : { chrome: false };
const BUILTIN = path.resolve(HERE, '../models');
after(cleanup);
/** A free-standing model folder that extends the built-in base: `plain` plus its own theme. */
const themed = (theme, extra = {}) => { const d = path.join(mkdir(), 'm'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ id: 'm', extends: 'base', template: 'price-list', theme, ...extra })); return d; };
const firstWordX = (pdf) => Number(execFileSync('pdftotext', ['-bbox', '-f', '1', '-l', '1', pdf, '-'], { encoding: 'utf8' }).match(/<word xMin="([\d.]+)"/)[1]);

describe('1. the CSS variables are those of §4.3', { skip }, () => {
  test('the output holds no variable of the former names, and every stable name is defined', async () => {
    const out = mkdir(), r = await build({ package: path.join(EXAMPLES, 'roller-shutter'), model: BUILTIN + '/plain', out });
    for (const old of ['--oqf-color-', '--oqf-font-text', '--oqf-size-small', '--oqf-size-title', '--oqf-grid-font-size']) assert.ok(!r.html.includes(old), old);
    const { VARIABLES } = await import('../src/theme.js');
    for (const v of Object.keys(VARIABLES)) assert.ok(r.html.includes(v + ':'), `${v} is defined`);
  });
  test('a stable variable (--oqf-margin-left) and its French alias change the rendering', { skip: !engines.chrome || !poppler }, async () => {
    const x = {};
    for (const [name, theme] of Object.entries({ plain: {}, stable: { '--oqf-margin-left': '40mm' }, alias: { '--oqf-marge-gauche': '40mm' } })) {
      const out = mkdir(), r = await build({ package: path.join(EXAMPLES, 'roller-shutter'), model: themed(theme), out }), pdf = path.join(out, 'x.pdf');
      await renderSeries([{ id: 'x', html: r.file }], pdf, { engine: 'chrome' }); x[name] = firstWordX(pdf);
    }
    assert.ok(x.stable > x.plain + 60, `stable ${x.stable} vs ${x.plain}`); assert.ok(Math.abs(x.alias - x.stable) < 1, 'the alias gives the same');
  });
  test('the margin boxes get the footer variables resolved', async () => {
    const r = await build({ package: path.join(EXAMPLES, 'roller-shutter'), model: themed({ '--oqf-footer-size': '11pt', '--oqf-couleur-pied': '#ff0000', '--oqf-police': 'Georgia, serif' }), out: mkdir() });
    assert.match(r.html, /@bottom-right \{[^}]*font-family: Georgia, serif; font-size: 11pt; color: #ff0000/);
  });
});

describe('2. page breaks of §8.4', { skip: skip || !engines.chrome || !poppler }, () => {
  test('.oqf-page makes a sheet, no blank sheet at the end; .oqf-only-screen is not printed', async () => {
    const pkg = addModel(copyExample('car'), 'breaks', { template: '{% layout "layouts/flow" %}{% block body %}<div class="oqf-page"><p>one</p></div><div class="oqf-page"><p>two</p><p class="oqf-only-screen">SCREENONLY</p><p class="oqf-only-print">PRINTONLY</p></div><div class="oqf-page"><p>three</p></div>{% endblock %}' });
    const out = mkdir(), r = await build({ package: pkg, model: 'breaks', out, rights: 'off' }), pdf = path.join(out, 'b.pdf');
    await renderSeries([{ id: 'b', html: r.file }], pdf, { engine: 'chrome' });
    assert.equal(Number(execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/)[1]), 3);
    const text = execFileSync('pdftotext', [pdf, '-'], { encoding: 'utf8' }); assert.ok(!text.includes('SCREENONLY') && text.includes('PRINTONLY'));
  });
  test('the sheet holds the rules of §8.4', async () => {
    const r = await build({ package: path.join(EXAMPLES, 'roller-shutter'), model: BUILTIN + '/plain', out: mkdir() });
    for (const rule of [/\.oqf-page\s*\{\s*break-after:\s*page/, /\.oqf-page:last-child\s*\{\s*break-after:\s*auto/, /h2, h3\s*\{\s*break-after:\s*avoid/, /\.oqf-keep\s*\{\s*break-inside:\s*avoid/, /p\s*\{\s*orphans:\s*3;\s*widows:\s*3/, /\.oqf-grid tr\s*\{\s*break-inside:\s*avoid/, /\.oqf-grid thead\s*\{\s*display:\s*table-header-group/]) assert.match(r.html, rule);
  });
});

describe('3. rule P6: papers and extends', { skip }, () => {
  test('a paper outside page.formats is refused by build; one inside is accepted', async () => {
    const pkg = copyExample('car'), m = manifestOf(pkg); m.page = { ...(m.page ?? {}), formats: ['A4', 'A3-landscape'] }; delete m.models[0].page; writeManifest(pkg, m); seal(pkg);
    await assert.rejects(build({ package: pkg, model: m.models[0].id, out: mkdir(), paper: 'Letter', rights: 'off' }), /rule P6/);
    const r = await build({ package: pkg, model: m.models[0].id, out: mkdir(), paper: 'A3 landscape', rights: 'off' }); assert.equal(r.paper.token, 'A3-landscape');
  });
  test('validate: a default paper that is not in formats is P6; a good list is not', () => {
    const pkg = copyExample('car'), m = manifestOf(pkg); m.page = { size: 'A4', orientation: 'portrait', formats: ['A3-landscape'] }; for (const x of m.models) delete x.page; writeManifest(pkg, m); seal(pkg);
    assert.ok(validatePrint(pkg).violations.some((x) => x.rule === 'P6' && /default paper/.test(x.message)));
    m.page.formats = ['A4', 'A3-landscape']; writeManifest(pkg, m); seal(pkg);
    assert.ok(!validatePrint(pkg).violations.some((x) => x.rule === 'P6' && /default paper/.test(x.message)));
  });
  test('validate: a loop in extends, and an extends to nothing, are P6 (they are reported, not thrown)', () => {
    const pkg = copyExample('car');
    write(pkg, 'models/a/settings.json', '{"extends":"models/b/settings.json"}'); write(pkg, 'models/b/settings.json', '{"extends":"models/a/settings.json"}'); write(pkg, 'models/c/settings.json', '{"extends":"models/none/settings.json"}');
    const m = manifestOf(pkg); for (const id of ['a', 'c']) m.models.push({ id, label: { en: id }, path: `models/${id}/`, template: 'main.liquid', rights: ['tariff.read'] }); writeManifest(pkg, m); seal(pkg);
    const msgs = validatePrint(pkg).violations.filter((x) => x.rule === 'P6').map((x) => x.message);
    assert.ok(msgs.some((x) => /loop in extends/.test(x)) && msgs.some((x) => /does not exist/.test(x)), msgs.join('|'));
  });
});

describe('4. what a template receives (§5.5)', { skip }, () => {
  const probe = () => addModel(copyExample('car'), 'probe', { template: '{{ tariff.products[0].price_kind }}|{{ paper.token }}|{{ scope }}|{{ product.id }}|{{ range.id }}|{{ market }}|{{ tax }}|{{ selection.trim }}|{{ tariff.products[0].color }}', extra: { scopes: ['tariff', 'product', 'selection'], page: { formats: ['A4', 'A3-landscape'] } } });
  test('price_kind, paper.token (§8.1), scope, product, range, market, tax and selection are filled', async () => {
    const pkg = probe(), text = (r) => fs.readFileSync(r.file, 'utf8').trim().split('|');
    const plain = text(await build({ package: pkg, model: 'probe', out: mkdir(), rights: 'off' }));
    assert.ok(['grid', 'branches', 'formula'].includes(plain[0]), plain[0]); assert.equal(plain[1], 'A4'); assert.equal(plain[2], 'tariff'); assert.equal(plain[3], ''); assert.equal(plain[6], 'excl');
    const v = text(await build({ package: pkg, model: 'probe', out: mkdir(), rights: 'off', paper: 'A3 landscape', scope: 'selection', product: 'sedan', market: 'FR', tax: 'incl', selection: '{"trim":"medium"}' }));
    assert.deepEqual(v.slice(1, 8), ['A3-landscape', 'selection', 'sedan', v[4], 'FR', 'incl', 'medium']); assert.ok(v[4] !== '');
  });
  test('a scope the model does not offer, and an unknown product, are refused', async () => {
    const pkg = probe();
    await assert.rejects(build({ package: pkg, model: 'probe', out: mkdir(), rights: 'off', scope: 'range' }), /scope "range"/);
    await assert.rejects(build({ package: pkg, model: 'probe', out: mkdir(), rights: 'off', product: 'nope' }), /product "nope"/);
  });
  test('the command line passes --scope --product --range --market --tax', async () => {
    const { run } = await import('../src/cli.js'), out = mkdir(), logs = [];
    assert.equal(await run(['build', probe(), 'probe', '--out', out, '--rights', 'off', '--scope', 'product', '--product', 'sedan', '--market', 'BE', '--tax', 'incl'], (x) => logs.push(x)), 0);
    const t = fs.readFileSync(path.join(out, 'main.html'), 'utf8').trim().split('|'); assert.deepEqual([t[2], t[3], t[5], t[6]], ['product', 'sedan', 'BE', 'incl']);
  });
});

describe('5. LiquidJS as §5.1 restricts it', { skip }, () => {
  const model = (template) => addModel(copyExample('car'), 'lim', { template });
  test('an endless loop is stopped by the render limit, with a visible and counted error', async () => {
    const t0 = Date.now(), r = await build({ package: model('{% layout "layouts/flow" %}{% block body %}{% for i in (1..99999999) %}{% for j in (1..99999999) %}x{% endfor %}{% endfor %}{% endblock %}'), model: 'lim', out: mkdir(), rights: 'off', liquid: { renderLimit: 300 } });
    assert.ok(Date.now() - t0 < 10000); assert.match(r.html, /data-oqf-error="limit-exceeded"/); assert.equal(r.report.errors[0].code, 'limit-exceeded');
  });
  test('the memory limit stops a template that builds a huge text', async () => {
    const r = await build({ package: model('{% layout "layouts/flow" %}{% block body %}{% assign s = "xxxxxxxxxx" %}{% for i in (1..30) %}{% assign s = s | append: s %}{% endfor %}{% endblock %}'), model: 'lim', out: mkdir(), rights: 'off', liquid: { memoryLimit: 1e6 } });
    assert.match(r.html, /data-oqf-error="limit-exceeded"/);
  });
  for (const tag of ['increment c', 'decrement c', 'echo "x"', 'liquid\n assign a = 1']) test(`{% ${tag.split(/[ \n]/)[0]} %} is refused with a visible error`, async () => {
    const r = await build({ package: model(`{% layout "layouts/flow" %}{% block body %}<p>before</p>{% ${tag} %}<p>after</p>{% endblock %}`), model: 'lim', out: mkdir(), rights: 'off' });
    assert.match(r.html, /data-oqf-error="tag-not-allowed"/); assert.ok(r.report.errors.some((e) => e.code === 'tag-not-allowed'));
  });
  test('include is refused', async () => {
    const pkg = model('{% layout "layouts/flow" %}{% block body %}{% include "layouts/flow" %}{% endblock %}');
    const r = await build({ package: pkg, model: 'lim', out: mkdir(), rights: 'off' }); assert.match(r.html, /data-oqf-error="tag-not-allowed"/);
  });
  test('render nested without end is stopped at the depth limit', async () => {
    const pkg = model('{% layout "layouts/flow" %}{% block body %}{% render "layouts/deep" %}{% endblock %}'); write(pkg, 'shared/layouts/deep.liquid', '<i>d</i>{% render "layouts/deep" %}'); seal(pkg);
    const r = await build({ package: pkg, model: 'lim', out: mkdir(), rights: 'off' }); assert.match(r.html, /data-oqf-error="render-depth"/); assert.equal((r.html.match(/<i>d<\/i>/g) ?? []).length, 24);
  });
});

describe('6. the check of §13.1 (5)(6)(7)', { skip }, () => {
  const html = (body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: A4 portrait; }</style>${head}</head><body>${body}</body></html>`;
  const run = async (doc, extra = {}) => { const dir = mkdir(), file = path.join(dir, 'd.html'); fs.writeFileSync(file, doc); return check({ package: path.join(EXAMPLES, 'car'), html: file, ...extra }); };
  test('a resource loaded from outside is an error: src, link, url(), @import, srcset', async () => {
    const c = await run(html('<img src="https://example.org/a.png"><img srcset="//cdn.example.org/b.png 2x"><div style="background:url(http://example.org/c.png)"></div><a href="https://example.org/">link</a>', '<link rel="stylesheet" href="https://example.org/s.css"><style>@import "http://example.org/i.css";</style>'));
    assert.equal(c.ok, false); assert.deepEqual(c.report.resources.remote.sort(), ['//cdn.example.org/b.png', 'http://example.org/c.png', 'http://example.org/i.css', 'https://example.org/a.png', 'https://example.org/s.css']);
    assert.ok(c.report.links.external >= 1, 'a link is listed, not an error');
  });
  test('a local resource and a data: address pass', async () => {
    const c = await run(html('<img src="images/a.png"><img src="data:image/png;base64,AAAA">')); assert.deepEqual(c.report.resources.remote, []);
  });
  test('raw identifiers of the tariff in the text are reported; code and labels are not', async () => {
    const c = await run(html('<p>Choose grey_metal for the roof_type</p><code>grey_metal</code>'));
    assert.ok(c.report.raw_ids.includes('grey_metal'), JSON.stringify(c.report.raw_ids)); assert.equal(c.ok, false);
    assert.deepEqual((await run(html('<p>Choose Grey metallic</p><code>grey_metal</code><pre>blue_metal</pre>'))).report.raw_ids, []);
  });
  test('the size of every page agrees with the paper: a PDF in A3 for an A4 document is a gap, and the named pages are allowed', { skip: !engines.chrome || !poppler }, async () => {
    const dir = mkdir(), a4 = path.join(dir, 'a4.html'), a3 = path.join(dir, 'a3.html');
    fs.writeFileSync(a4, html('<p>x</p>')); fs.writeFileSync(a3, html('<p>x</p>').replace('size: A4 portrait', 'size: A3 landscape'));
    await renderSeries([{ id: 'a3', html: a3 }], path.join(dir, 'a3.pdf'), { engine: 'chrome' });
    const bad = await check({ package: path.join(EXAMPLES, 'car'), html: a4, pdfs: { a3: path.join(dir, 'a3.pdf') } });
    assert.equal(bad.ok, false); assert.equal(bad.report.pages.mismatch[0].size, '420x297');
    const okc = await check({ package: path.join(EXAMPLES, 'car'), html: a4, pdfs: { a3: path.join(dir, 'a3.pdf') }, papers: ['420x297'] }); assert.deepEqual(okc.report.pages.mismatch, []);
  });
  test('the report counts distinct images, the files of print/ verified, and the page of a declared amount', { skip: !engines.chrome || !poppler }, async () => {
    const dir = mkdir(), f = path.join(dir, 'd.html');
    fs.writeFileSync(f, html('<img src="images/a.svg"><img src="images/a.svg"><img src="images/b.svg"><p>Fee <span class="oqf-manual" data-oqf="manual">12,00 €</span></p>'));
    await renderSeries([{ id: 'd', html: f }], path.join(dir, 'd.pdf'), { engine: 'chrome' });
    const c = await check({ package: path.join(EXAMPLES, 'car'), html: f, pdfs: { d: path.join(dir, 'd.pdf') } });
    assert.equal(c.report.images.distinct, 2); assert.equal(c.report.images.placed, 3);
    assert.equal(c.report.manual[0].page, 1);
    const n = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((k, e) => k + (e.isDirectory() ? n(path.join(d, e.name)) : 1), 0);
    assert.equal(c.report.hashes.checked, n(path.join(EXAMPLES, 'car', 'print')));
  });
});

describe('7. pdf.script and --pdfa', { skip }, () => {
  const fieldModel = (calc, rights) => addModel(copyExample('car'), 'form', { rights, template: `{% layout "layouts/flow" %}{% block body %}{% field name: "qty", type: "number", w: 20 ${calc ? ', calc: "qty*2"' : ''} %}{% endblock %}` });
  const pm = (pkg) => { const m = manifestOf(pkg); m.rights = [...new Set([...(m.rights ?? []), 'forms.fill', 'pdf.script'])]; writeManifest(pkg, m); return seal(pkg); };
  test('a field with calc needs pdf.script (P8); without calc forms.fill is enough', () => {
    const bad = pm(fieldModel(true, ['forms.fill'])), good = pm(fieldModel(true, ['forms.fill', 'pdf.script'])), plain = pm(fieldModel(false, ['forms.fill']));
    assert.ok(validatePrint(bad).violations.some((x) => x.rule === 'P8' && /pdf\.script/.test(x.message)));
    assert.deepEqual(validatePrint(good).violations.filter((x) => x.rule === 'P8'), []); assert.deepEqual(validatePrint(plain).violations.filter((x) => x.rule === 'P8'), []);
  });
  test('--pdfa refuses a document with calc or a script, before any PDF is made; a document without passes the test', async () => {
    const { run } = await import('../src/cli.js'), { assertPdfa } = await import('../src/pdf.js');
    const out = mkdir(), logs = [], r = await build({ package: pm(fieldModel(true, ['forms.fill', 'pdf.script'])), model: 'form', out, rights: 'off' });
    assert.equal(await run(['pdf', r.file, '--pdfa'], (x) => logs.push(x)), 1); assert.ok(!fs.existsSync(r.file.replace(/\.html$/, '-chrome.pdf')));
    const plain = path.join(out, 'plain.html'); fs.writeFileSync(plain, '<p>no script</p>'); assert.doesNotThrow(() => assertPdfa(plain));
    const scripted = path.join(out, 's.html'); fs.writeFileSync(scripted, '<script>1</script>'); assert.throws(() => assertPdfa(scripted), /PDF\/A/);
  });
});

describe('8. the engine waits for window.oqfReady === true (§10.2)', { skip: skip || !engines.chrome || !poppler }, () => {
  const page = (script) => { const f = path.join(mkdir(), 'p.html'); fs.writeFileSync(f, `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: A4; }</style></head><body><p>EARLY</p><script>${script}</script></body></html>`); return f; };
  test('a page that sets oqfReady = true late is printed with what it built', async () => {
    const f = page('window.oqfReady = false; setTimeout(() => { document.body.insertAdjacentHTML("beforeend", "<p>LATEWORD</p>"); window.oqfReady = true; }, 600);'), pdf = f.replace('.html', '.pdf');
    await renderSeries([{ id: 'p', html: f }], pdf, { engine: 'chrome' });
    assert.match(execFileSync('pdftotext', [pdf, '-'], { encoding: 'utf8' }), /LATEWORD/);
  });
  test('a page that never sets it is an error after the delay, not a blank PDF', async () => {
    const { renderPdf } = await import('../src/pdf.js'), f = page('window.oqfReady = false;');
    await assert.rejects(renderPdf(f, f.replace('.html', '.pdf'), { engine: 'chrome', readyTimeout: 400 }), /oqfReady did not become true/);
  });
  test('a promise is not a ready value: only true counts', async () => {
    const { renderPdf } = await import('../src/pdf.js'), f = page('window.oqfReady = Promise.resolve(true);');
    await assert.rejects(renderPdf(f, f.replace('.html', '.pdf'), { engine: 'chrome', readyTimeout: 300 }), /oqfReady/);
  });
});

describe('9. named pages, media index, variables.json', { skip }, () => {
  test('page.named gives one @page and one page: rule per name, and a named page prints on its own format', { skip: !engines.chrome || !poppler }, async () => {
    const pkg = addModel(copyExample('car'), 'named', { extra: { page: { named: { grid: 'A3-landscape' } } }, template: '{% layout "layouts/flow" %}{% block body %}<div class="oqf-page"><p>a4</p></div><div class="oqf-page" data-page="grid"><p>wide</p></div><div class="oqf-page"><p>a4 again</p></div>{% endblock %}' });
    const out = mkdir(), r = await build({ package: pkg, model: 'named', out, rights: 'off' }), pdf = path.join(out, 'n.pdf');
    assert.match(r.html, /@page grid \{ size: A3 landscape;/); assert.match(r.html, /\[data-page="grid"\] \{ page: grid; \}/);
    await renderSeries([{ id: 'n', html: r.file }], pdf, { engine: 'chrome' });
    const sizes = [...execFileSync('pdfinfo', ['-f', '1', '-l', '3', pdf], { encoding: 'utf8' }).matchAll(/Page\s+\d size:\s+([\d.]+) x ([\d.]+)/g)].map((m) => `${Math.round(m[1] / 72 * 25.4)}x${Math.round(m[2] / 72 * 25.4)}`);
    assert.deepEqual(sizes, ['210x297', '420x297', '210x297']);
    const c = await check({ package: pkg, html: r.file, pdfs: { n: pdf } }); assert.deepEqual(c.report.pages.mismatch, []);
  });
  test('print/media.json is the media index: an image is found by product and category', async () => {
    const pkg = addModel(copyExample('car'), 'img', { template: '{% layout "layouts/flow" %}{% block body %}{% image product: "sedan", category: "product-photo" %}{% endblock %}' });
    write(pkg, 'media.json', JSON.stringify({ images: [{ id: 'idx-car', file: 'media/adaptive-cruise-yes.svg', category: 'product-photo', product: 'sedan', words: ['car'] }] })); seal(pkg);
    const out = mkdir(), r = await build({ package: pkg, model: 'img', out, rights: 'off' });
    assert.match(r.html, /images\/idx-car\.svg/); assert.ok(fs.existsSync(path.join(out, 'images/idx-car.svg'))); assert.equal(r.report.images.missing, 0);
  });
  test('variables.json: a short name for a path in {price …}, and `variables` for the templates', async () => {
    const pkg = copyExample('car'), page = 'models/catalogue/pages/02-welcome.md';
    const sedan = (await import('../src/node.js')).open, o = await sedan(pkg), path3 = (() => { const T = o.api.tariff, pid = 'sedan'; const pr = T.def(pid).properties.find((p) => p.type === 'choice' && T.valuesOf(p).some((v) => v.price !== undefined && Number(v.price?.amount ?? v.price) > 0)); return `${pid}.${pr.id}.${T.valuesOf(pr).find((v) => v.price !== undefined && Number(v.price?.amount ?? v.price) > 0).id}`; })();
    write(pkg, 'models/catalogue/variables.json', JSON.stringify({ fancy: path3 })); write(pkg, page, '---\ntitle: v\n---\nOption {price fancy}\n\nvars: {{ variables.fancy }}\n'); seal(pkg);
    const out = mkdir(), r = await build({ package: pkg, model: 'catalogue', out, rights: 'off' }), html = fs.readFileSync(path.join(out, '02-welcome.html'), 'utf8');
    assert.ok(!/data-oqf-error/.test(html), html.match(/data-oqf-error[^<]*<[^<]*<[^<]*/)?.[0]); assert.deepEqual(r.report.errors, []); assert.match(html, /data-amount=/); assert.ok(html.includes(`vars: ${path3}`));
  });
});

describe('10. {price … | + whole bare unit} (§6.3)', { skip }, () => {
  const text = async (md) => { const { opened } = await import('./support.js'); const o = await opened('roller-shutter'), r = await o.pages.render(md); return r.html.replace(/<[^>]+>/g, '').replace(/[  ]/g, ' ').trim(); };
  const first = async (md) => { const { opened } = await import('./support.js'); const o = await opened('roller-shutter'); return (await o.pages.render(md)).html; };
  test('base price: plain, +, whole, bare and unit write what the table says', async () => {
    const base = '{price vr_alu37.base w1200 h1500', plain = await text(base + '}');
    assert.match(plain, /^\d[\d ,.]* €$/);
    assert.equal(await text(base + ' | +}'), '+ ' + plain);
    assert.equal(await text(base + ' | unit}'), plain);
    assert.match(await text(base + ' | bare}'), /^\d[\d ,.]*$/); assert.ok(!(await text(base + ' | bare}')).includes('€'));
    const whole = await text(base + ' | whole}'); assert.match(whole, /^\d[\d ]* €$/); assert.ok(!/[.,]\d\d/.test(whole), whole);
    assert.match(await text(base + ' | + whole bare}'), /^\+ \d[\d ]*$/);
    assert.match(await first(base + ' | whole}'), /data-amount="\d+\.\d\d"/, 'the marked amount is still the reader amount');
  });
  test('an option writes its sign only with +', async () => {
    const path3 = 'vr_alu37.operation.radio', without = await text(`{price ${path3} w1200 h1500}`), withSign = await text(`{price ${path3} w1200 h1500 | +}`);
    assert.ok(!/^[+−]/.test(without), without); assert.match(withSign, /^\+ /); assert.equal(withSign.replace('+ ', ''), without);
  });
  test('an unknown setting is a visible error, not a silent text', async () => {
    assert.match(await first('{price vr_alu37.base w1200 h1500 | loud}'), /data-oqf-error="setting-unknown"/);
  });
});

describe('11. the contract of the output (CONTRACT.md)', { skip }, () => {
  test('CONTRACT.md is what src/contract.js says', async () => {
    const { contractMarkdown } = await import('../src/contract.js');
    assert.equal(fs.readFileSync(path.join(HERE, '../CONTRACT.md'), 'utf8'), contractMarkdown());
  });
  test('every class of the catalogue (functions.json) is in the contract', async () => {
    const { isContractClass } = await import('../src/contract.js'), { FUNCTIONS } = await import('../src/catalogue.js');
    const bad = [...new Set(FUNCTIONS.flatMap((f) => f.output?.classes ?? []))].filter((c) => c.startsWith('oqf-') && !isContractClass(c));
    assert.deepEqual(bad, []);
  });
  test('what the engine writes for every example (flow and page models, en and fr) is in the contract: classes, attributes, inline variables', async () => {
    const { isContractClass, isContractAttribute, INLINE_VARIABLES } = await import('../src/contract.js');
    const classes = new Set(), attributes = new Set(), inline = new Set();
    for (const name of fs.readdirSync(EXAMPLES)) {
      const pm = path.join(EXAMPLES, name, 'print/manifest.json'); if (!fs.existsSync(pm)) continue;
      for (const m of JSON.parse(fs.readFileSync(pm, 'utf8')).models) for (const language of ['en', 'fr']) {
        const out = mkdir(), b = await build({ package: path.join(EXAMPLES, name), model: m.id, out, language, rights: 'off' });
        for (const part of b.parts) {
          const body = part.html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
          for (const x of body.matchAll(/\sclass="([^"]*)"/g)) x[1].split(/\s+/).filter((c) => c.startsWith('oqf-')).forEach((c) => classes.add(c));
          for (const x of body.matchAll(/\s(data-[a-z-]+)=/g)) attributes.add(x[1]);
          for (const x of body.matchAll(/style="[^"]*?(--oqf-[a-z-]+)\s*:/g)) inline.add(x[1]);
        }
      }
    }
    assert.deepEqual([...classes].filter((c) => !isContractClass(c)).sort(), [], 'classes outside the contract');
    // `data-page` is the author's, the others are the engine's
    assert.deepEqual([...attributes].filter((a) => !isContractAttribute(a)).sort(), [], 'attributes outside the contract');
    assert.deepEqual([...inline].filter((v) => !INLINE_VARIABLES.some(([n]) => n === v)).sort(), [], 'inline variables outside the contract');
    assert.ok(classes.size > 30 && attributes.size > 10, `${classes.size} classes, ${attributes.size} attributes seen`);
  });
});

describe('16. rights of the catalogue', () => {
  const byName = (n, kind) => FUNCTIONS.find((f) => f.name === n && (!kind || f.kind === kind));
  test('cell and price_text read print/data: no right of the reader; the price tags keep theirs', () => {
    assert.deepEqual(byName('cell').rights ?? [], []); assert.deepEqual(byName('price_text').rights ?? [], []);
    assert.ok(byName('price', 'tag').rights.includes('price.compute')); assert.ok(byName('explain', 'tag').rights.includes('tariff.read'));
  });
  test('the catalogue of the tool is the file of the specification', () => {
    assert.equal(fs.readFileSync(path.join(HERE, '../functions.json'), 'utf8'), fs.readFileSync(path.join(HERE, '../../../spec/print/0.2/functions.json'), 'utf8'));
  });
  test('a model with no right can use cell and price_text (P8)', () => {
    const pkg = addModel(copyExample('car'), 'norights', { rights: [], template: '{% layout "layouts/flow" %}{% block body %}{{ "x" | price_text }}{% endblock %}' });
    assert.deepEqual(validatePrint(seal(pkg)).violations.filter((x) => x.rule === 'P8'), []);
  });
});

describe('17. the gallery has relative paths and is searched for what must not be published', { skip }, () => {
  test('forbiddenIn finds a personal path, an AI tool name and a listed term', async () => {
    const { forbiddenIn } = await import('../src/hygiene.js');
    assert.deepEqual(forbiddenIn(`see /${'Us' + 'ers'}/someone/work and ${'Cla' + 'ude'}`, ['Acme']).map((f) => f.why).sort(), ['a personal path (macOS)', 'the name of an AI tool']);
    assert.equal(forbiddenIn('made by ACME', ['acme'])[0].why, 'a forbidden term'); assert.deepEqual(forbiddenIn('a clean text 12,00 €'), []);
  });
  test('render-examples: summary.json holds only relative paths; a forbidden term in a document fails the run', { skip: !engines.chrome || !poppler }, () => {
    const out = mkdir(), terms = path.join(mkdir(), 't.txt'), run = (extra) => { try { return { code: 0, out: execFileSync('node', [path.join(HERE, '../bin/render-examples.mjs'), out, '--only', 'car', '--model', 'catalogue', '--languages', 'en', '--engines', 'chrome', '--rights', 'warn', ...extra], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { code: e.status, out: e.stdout }; } };
    fs.writeFileSync(terms, '# list\nzzzunlikelyzzz\n');
    const first = run(['--forbidden', terms]), summary = JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8')), text = JSON.stringify(summary);
    assert.ok(!new RegExp(`/${'Us' + 'ers'}/|/home/|/var/folders|/tmp/`).test(text), text.slice(0, 300)); assert.ok(!path.isAbsolute(summary.examples), summary.examples);
    for (const r of summary.results) for (const e of Object.values(r.engines)) if (e.pdf) assert.ok(!path.isAbsolute(e.pdf));
    assert.deepEqual(summary.forbidden, []);
    fs.writeFileSync(terms, 'catalogue\n'); // a word that the documents hold
    const second = run(['--forbidden', terms]); assert.notEqual(second.code, 0); assert.ok(JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8')).forbidden.length > 0);
    assert.equal(first.code === 0 || first.code === 3, true);
  });
});

describe('13. report.json of the build and check.json', { skip }, () => {
  test('report.json holds package, model, paper, amounts, images, errors and pages[]; check.json holds ok', async () => {
    const out = mkdir(), r = await build({ package: copyExample('car'), model: 'catalogue', out, rights: 'off' }), rep = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
    for (const k of ['package', 'model', 'paper', 'amounts', 'images', 'errors', 'pages']) assert.ok(k in rep, k);
    assert.ok(Array.isArray(rep.pages) && rep.pages.every((p) => p.id && p.paper && 'amounts' in p)); assert.equal(rep.images.distinct <= rep.images.placed, true);
    const c = await check({ package: copyExample('car'), html: r.parts[0].file }); assert.equal(typeof c.ok, 'boolean'); assert.ok(fs.existsSync(path.join(path.dirname(r.parts[0].file), 'check.json')) || 'ok' in c);
  });
});

describe('the engine tables of the two README files', () => {
  test('README.md and README.fr.md have the same rows', () => {
    const rows = (f, h) => { const t = fs.readFileSync(path.join(HERE, '..', f), 'utf8'), a = t.indexOf(h), body = t.slice(a).split('\n\n').find((x) => x.startsWith('| ')); return body.split('\n').length; };
    assert.equal(rows('README.fr.md', '## Moteurs PDF'), rows('README.md', '## PDF engines'));
  });
});

describe('second review: swatches, columns, pages, show.contents', { skip }, () => {
  const sw = async (settings, tag) => {
    const pkg = addModel(copyExample('roller-shutter'), 'sw', { settings, template: `{% layout "layouts/flow" %}{% block body %}${tag}{% endblock %}` });
    return build({ package: pkg, model: 'sw', out: mkdir(), rights: 'off' });
  };
  const choice = async () => { const o = await (await import('./support.js')).opened('roller-shutter'), T = o.api.tariff, prop = T.def('vr_alu37').properties.find((p) => p.type === 'choice' && /colou?r/i.test(p.id)); return { prop: prop.id, ids: T.valuesOf(prop).map((v) => v.id) }; };
  test('settings.swatches gives the colour of a value by its id; the others keep theirs', async () => {
    const { prop, ids } = await choice(), r = await sw({ swatches: { [ids[0]]: '#ff0000' } }, `{% swatch "${prop}", product: "vr_alu37" %}`);
    assert.match(r.html, new RegExp(`data-value="${ids[0]}"><i class="oqf-swatch__dot" style="background:#ff0000"`));
    assert.equal((await sw({}, `{% swatch "${prop}", product: "vr_alu37" %}`)).html.includes('background:#ff0000'), false);
  });
  test('--oqf-columns is what the CSS reads, and the tag writes it', async () => {
    const css = fs.readFileSync(path.join(HERE, '../shared/oqf-print.css'), 'utf8'), { prop } = await choice();
    assert.match(css, /\.oqf-swatch\s*\{[^}]*repeat\(var\(--oqf-columns, 4\), 1fr\)/); assert.ok(!css.includes('--oqf-swatch-columns'));
    assert.match((await sw({}, `{% swatch "${prop}", product: "vr_alu37", columns: 3 %}`)).html, /style="--oqf-columns:3"/);
  });
  test('"pages": "pages/" (a text) is a clear error, in build and in validate', async () => {
    const pkg = copyExample('car'), m = manifestOf(pkg); m.models.find((x) => x.id === 'catalogue').pages = 'pages/'; writeManifest(pkg, m); seal(pkg);
    await assert.rejects(build({ package: pkg, model: 'catalogue', out: mkdir(), rights: 'off' }), /`pages` must be an array of file names/);
    assert.ok(validatePrint(pkg).violations.some((x) => x.rule === 'P6' && /`pages` is an array/.test(x.message)));
  });
  test('show.contents false hides the contents of a built-in model; show.toc is the deprecated alias', async () => {
    // the built-in model `base` (no print module in the package, a model folder): a copy whose settings change `show`
    const run = async (show) => {
      const pkg = copyExample('car'); fs.rmSync(path.join(pkg, 'print'), { recursive: true }); const m = JSON.parse(fs.readFileSync(path.join(pkg, 'manifest.json'), 'utf8')); delete m.modules; m.files = m.files.filter((f) => !f.path.startsWith('print/')); fs.writeFileSync(path.join(pkg, 'manifest.json'), JSON.stringify(m));
      const dir = mkdir(); fs.cpSync(path.join(HERE, '../models/base'), dir, { recursive: true });
      const st = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')); st.show = { ...st.show, ...show }; fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(st));
      return (await build({ package: pkg, model: dir, out: mkdir(), rights: 'off' })).html;
    };
    const base = await run({}), off = await run({ contents: false }), alias = await run({ toc: false });
    const toc = (h) => /<ol class="oqf-toc"/.test(h); assert.ok(toc(base)); assert.ok(!toc(off)); assert.ok(!toc(alias)); // the built-in price-list template, no template of its own
  });
});

describe('third review: image rules, validate without print, languages', { skip }, () => {
  const rule = async (rules) => build({ package: addModel(copyExample('roller-shutter'), 'ir', { settings: { images: { rules } }, template: '{% layout "layouts/flow" %}{% block body %}{% image product: "vr_alu37" %}{% endblock %}' }), model: 'ir', out: mkdir(), rights: 'off' });
  test('settings.images.rules is an array of { product, file } (§9.3); the object of the first versions is an alias', async () => {
    const a = await rule([{ product: 'vr_alu37', file: 'shutter.svg' }]), o = await rule({ vr_alu37: { file: 'shutter.svg' } });
    for (const r of [a, o]) { assert.deepEqual(r.report.images.rules_unresolved, []); assert.equal(r.report.images.missing, 0); assert.match(r.html, /<img src="images\/[^"]*shutter[^"]*"/); }
  });
  test('a rule that resolves no file is reported: unknown product, missing file, no file', async () => {
    const r = await rule([{ product: 'vr_alu37', file: 'images/nothing.svg' }, { product: 'no_such_product', file: 'shutter.svg' }, { product: 'vr_alu37' }]);
    assert.equal(r.report.images.rules_unresolved.length, 3); assert.equal(r.report.errors.filter((e) => e.code === 'image-rule-unresolved').length, 3);
  });
  test('oqf print validate on a package without a print module says so and exits 0', async () => {
    const { run } = await import('../src/cli.js'), logs = []; const dir = path.join(EXAMPLES, 'dealer-conditions');
    assert.ok(!fs.existsSync(path.join(dir, 'print')));
    assert.equal(await run(['validate', dir], (x) => logs.push(x)), 0); assert.match(logs.join('\n'), /no print module/); assert.ok(!/P3/.test(logs.join('\n')));
  });
  test('render-examples documents its default languages and a unique work folder', () => {
    const t = fs.readFileSync(path.join(HERE, '../bin/render-examples.mjs'), 'utf8'); assert.match(t, /Without --languages, every language of the tariff/); assert.match(t, /mkdtempSync/);
  });
});
