// Behaviour of the functions on the fictitious packages of spec/examples: every amount is compared with a DIRECT call of the reader.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { opened, fresh, amounts, attrs, hasSpec } from './support.js';
import { createPages, shortArguments, paperFormat, templateData, configureFormat, euros, OqfError } from '../src/index.js';

const markdownit = createRequire(import.meta.url)('markdown-it');
const skip = !hasSpec && 'spec examples not found';
const direct = (o, product, values) => String(o.reader.evaluate(o.pkg, { product, values }).unitTotal);

describe('find: product, article, codes', { skip }, () => {
  let o; before(async () => { o = await fresh(); });
  test('product by id, article code and label', async () => {
    for (const q of ['vr_alu37', 'VR37', 'Roller shutter for an existing window, 37 mm slats']) assert.equal(await o.render(`{{ "${q}" | product }}`), 'Roller shutter for an existing window, 37 mm slats', q);
    assert.equal(await o.render('{% assign p = "VR37" | product %}{{ p.id }}|{{ p.code }}'), 'vr_alu37|VR37');
  });
  test('article: an order code with its dimensions', async () => {
    assert.equal(await o.render('{% assign a = "VR37-1200x1500" | article %}{{ a.product.id }}|{{ a.width }}|{{ a.height }}'), 'vr_alu37|1200|1500');
  });
  test('an unknown code: a visible error with the close codes', async () => {
    const h = await o.render('{{ "VR99" | article }}');
    assert.match(h, /class="oqf-error oqf-error--inline"/); assert.match(h, /data-oqf-error="article-unknown"/); assert.match(h, /Close codes: [^<]*VR37/);
    assert.equal(o.api.errors.at(-1).code, 'article-unknown');
  });
  test('exists', async () => assert.equal(await o.render('{% if "VR37" | exists %}y{% else %}n{% endif %}{% if "VR99" | exists %}y{% else %}n{% endif %}'), 'yn'));
});

describe('price: equal to the reader', { skip }, () => {
  let o; before(async () => { o = await fresh(); });
  test('the tag, the named filter and the positional filter give the amount of the reader', async () => {
    const want = direct(o, 'vr_alu37', { width: 1200, height: 1500, operation: 'radio' });
    const h = await o.render('{% price product: "vr_alu37", width: 1200, height: 1500, operation: "radio" %}');
    assert.equal(attrs(h.match(/<span[^>]*>/)[0])['data-amount'], want);
    assert.equal(await o.render('{{ "vr_alu37" | amount: width: 1200, height: 1500, operation: "radio" }}'), want);
    assert.equal(await o.render('{{ "vr_alu37" | amount: 1200, 1500, "operation=radio" }}'), want);
  });
  test('an article code with its dimensions', async () => {
    assert.equal(amounts(await o.render('{% price article: "VR37-1200x1500" %}'))[0]['data-amount'], direct(o, 'vr_alu37', { width: 1200, height: 1500 }));
  });
  test('a dimension between two values: the cell the tariff reads is the higher one', async () => {
    assert.equal(await o.render('{{ "vr_alu37" | amount: 1100, 1400 }}'), direct(o, 'vr_alu37', { width: 1200, height: 1500 }));
  });
  test('beyond the table or not feasible: a clear error, never an invented price', async () => {
    assert.match(await o.render('{% price product: "vr_alu37", width: 9999, height: 1500 %}'), /data-oqf-error="price-unavailable"[^>]*>.*beyond the table/);
  });
  test('unknown value, unknown property, unknown product', async () => {
    assert.match(await o.render('{% price product: "vr_alu37", width: 1200, height: 1500, operation: "zzz" %}'), /data-oqf-error="value-unknown"[\s\S]*strap/);
    assert.match(await o.render('{% price product: "vr_alu37", width: 1200, height: 1500, zzz: "a" %}'), /data-oqf-error="property-unknown"/);
    assert.match(await o.render('{% price product: "vr_none", width: 1200, height: 1500 %}'), /data-oqf-error="article-unknown"/);
  });
  test('format number: the short number', async () => assert.match(await o.render('{% price product: "vr_alu37", width: 1200, height: 1500, format: "number" %}'), />199<\/span>$/));
});

describe('option and options: the surcharge of the reader', { skip }, () => {
  let o; before(async () => { o = await fresh(); });
  test('the line of the property (a fixed amount, a percentage)', async () => {
    for (const [path, id, value] of [['vr_alu37.operation.radio', 'operation', 'radio'], ['vr_alu37.slat_color.grey', 'slat_color', 'grey']]) {
      const r = o.reader.evaluate(o.pkg, { product: 'vr_alu37', values: { width: 1200, height: 1500, [id]: value } });
      const h = await o.render(`{% option "${path}", width: 1200, height: 1500 %}`);
      assert.equal(amounts(h)[0]['data-amount'], String(r.lines.find((l) => l.id === id).amount));
      assert.equal(amounts(h)[0]['data-line'], id);
    }
  });
  test('without dimensions the option still replays (default input written in data-input)', async () => assert.equal(amounts(await o.render('{% option "vr_alu37.operation.radio" %}'))[0]['data-amount'], '189.00'));
  test('an unknown path: an error', async () => assert.match(await o.render('{% option "vr_alu37.operation.nothing" %}'), /data-oqf-error="value-unknown"/));
  test('options: one row per value, the included one without a price', async () => {
    const h = await o.render('{% options product: "vr_alu37", property: "remote", width: 1200, height: 1500, operation: "radio" %}');
    assert.match(h, /oqf-option__included/); assert.equal(amounts(h).length, 1);
  });
  test('options without a property: the surcharges of the product, amounts replayable', async () => {
    const h = await o.render('{% options product: "vr_alu37", width: 1200, height: 1500, exclude: "cable_side" %}');
    assert.ok(amounts(h).length >= 3); for (const a of amounts(h)) assert.ok(a['data-product'] && a['data-input']);
  });
});

describe('from: the minimum of what the reader computes', { skip }, () => {
  test('equal to the minimum of every cell (brute force, independent)', async () => {
    const o = await fresh(); let min = Infinity; const g = o.api.tariff.model('vr_alu37').grid;
    for (const h of g.axes.find((a) => a.prop === 'height').values) for (const w of g.axes.find((a) => a.prop === 'width').values) { const r = o.reader.evaluate(o.pkg, { product: 'vr_alu37', values: { width: w, height: h } }); if (r.status === 'ok' && r.unitTotal != null) min = Math.min(min, Number(r.unitTotal)); }
    assert.equal(Number(amounts(await o.render('{% from product: "vr_alu37" %}'))[0]['data-amount']), min);
    assert.equal(await o.render('{{ "vr_alu37" | minimum }}'), min.toFixed(2));
  });
  test('a fixed property restricts the search; text and detail', async () => {
    const o = await fresh(); const h = await o.render('{% from product: "vr_alu37", operation: "radio", text: "starting at", detail: true %}');
    assert.match(h, /^<span class="oqf-from" data-oqf="from">starting at /); assert.match(h, /\(\d/);
    assert.ok(Number(amounts(h)[0]['data-amount']) >= 150 + 189);
  });
});

describe('grid: slices, dividers, highlight', { skip }, () => {
  let o; const cells = (h) => [...h.matchAll(/<td class="([^"]*)"([^>]*)>/g)].map((m) => ({ cls: m[1], ...attrs(m[2]) }));
  before(async () => { o = await fresh(); });
  test('every cell is the price of the reader; an impossible cell stays empty', async () => {
    const c = cells(await o.render('{% grid product: "vr_alu37" %}')); assert.ok(c.length >= 20);
    for (const x of c) {
      // the base price; a cell that the defaults cannot make (strap above 4 m²) is priced with a choice that can
      const r = o.reader.evaluate(o.pkg, { product: 'vr_alu37', values: { width: Number(x['data-x']), height: Number(x['data-y']), operation: 'crank' } }), ok = r.status === 'ok' && r.unitTotal != null;
      assert.equal(x['data-amount'] ?? null, ok ? r.lines.find((l) => l.id === 'base').amount : null); assert.equal(/oqf-grid__cell--empty/.test(x.cls), !ok);
    }
  });
  test('a slice of widths (range) and heights (list)', async () => {
    const c = cells(await o.render('{% grid product: "vr_alu37", widths: "800-1600", heights: "1000,2000" %}'));
    assert.deepEqual([...new Set(c.map((x) => x['data-x']))], ['800', '1200', '1600']); assert.deepEqual([...new Set(c.map((x) => x['data-y']))], ['1000', '2000']);
  });
  test('a slice that keeps nothing: an error', async () => assert.match(await o.render('{% grid product: "vr_alu37", widths: "10-20" %}'), /data-oqf-error="grid-empty"/));
  test('dividers: a thick line AFTER the given values, none after the last column', async () => {
    const h = await o.render('{% grid product: "vr_alu37", dividers: "1200,2000" %}');
    const sep = cells(h).filter((x) => /oqf-grid__sep-r/.test(x.cls)).map((x) => x['data-x']); assert.deepEqual([...new Set(sep)], ['1200', '2000']);
    assert.match(await o.render('{% grid product: "vr_alu37", dividers: "h1500" %}'), /oqf-grid__sep-b/);
    assert.doesNotMatch(await o.render('{% grid product: "vr_alu37", dividers: "w1500" %}'), /oqf-grid__sep-b/); // "w" aims at widths only
  });
  test('highlight: the cell the tariff reads (higher value)', async () => {
    const hl = cells(await o.render('{% grid product: "vr_alu37", highlight: "1100x1400" %}')).filter((x) => /oqf-grid__cell--hl/.test(x.cls));
    assert.equal(hl.length, 1); assert.equal(hl[0]['data-x'], '1200'); assert.equal(hl[0]['data-y'], '1500');
  });
  test('a CSS class, dense, legend and title', async () => {
    const h = await o.render('{% grid product: "vr_alu37", class: "house", dense: true, legend: true, title: "My title" %}');
    assert.match(h, /^<figure class="oqf-grid-figure oqf-grid-figure--dense house"/); assert.match(h, /<caption>My title<\/caption>/); assert.match(h, /oqf-grid-figure__legend|oqf-grid__legend/);
  });
  test('a product with no grid (price by formula): a clear error', async () => {
    const e = await opened('bathroom-vanity'); assert.match(await e.render('{% grid product: "mirror" %}'), /data-oqf-error="no-grid"/);
  });
});

describe('matrix and grid: selection of rows and columns', { skip }, () => {
  let o; before(async () => { o = await fresh(); });
  test('the matrix tag example of the catalogue keeps only the selected rows and columns', async () => {
    const h = await o.render('{{ s | matrix }}', { s: { groups: [{ product: 'vr_alu37', table: 'alu37_base', rows: '1000-1500', columns: '800,1200' }] } });
    const heads = [...h.matchAll(/<th class="oqf-grid__head"[^>]*>([^<]*)</g)].map((m) => m[1]); const rowsKept = [...h.matchAll(/<th class="oqf-grid__row"[^>]*>([^<]*)</g)].length;
    assert.deepEqual(heads.map((x) => x.replace(/\D/g, '')), ['800', '1200']); assert.equal(rowsKept, 2);
    for (const a of amounts(h)) assert.equal(a['data-amount'], direct(o, 'vr_alu37', JSON.parse(a['data-input'])));
  });
  test('a selection on the whole matrix (rows at the top level) and a list of values', async () => {
    const h = await o.render('{{ s | matrix }}', { s: { rows: '1500,2000', groups: [{ product: 'vr_alu37', table: 'alu37_base' }] } });
    assert.equal([...h.matchAll(/<th class="oqf-grid__row"/g)].length, 2);
  });
  test('grid: widths and heights are the same selection on the cells of the grid', async () => {
    const g = await o.render('{% grid product: "vr_alu37", widths: "800,1200", heights: "1000-1500" %}'), m = await o.render('{{ s | matrix }}', { s: { groups: [{ product: 'vr_alu37', table: 'alu37_base', rows: '1000-1500', columns: '800,1200' }] } });
    assert.deepEqual(amounts(g).map((a) => a['data-amount']).sort(), amounts(m).map((a) => a['data-amount']).sort());
  });
  test('a selection that keeps no row: an error', async () => assert.match(await o.render('{{ s | matrix }}', { s: { groups: [{ product: 'vr_alu37', table: 'alu37_base', rows: '1-2' }] } }), /data-oqf-error=/));
});

describe('example and explain', { skip }, () => {
  let o; before(async () => { o = await fresh(); });
  test('example: the lines and the total of the reader, the exact sum', async () => {
    const input = { width: 2300, height: 2100, operation: 'radio', remote: 'five', slat_color: 'grey', insect_screen: true };
    const h = await o.render('{% example product: "vr_alu37", width: 2300, height: 2100, operation: "radio", remote: "five", slat_color: "grey", insect_screen: true %}');
    const r = o.reader.evaluate(o.pkg, { product: 'vr_alu37', values: input }), lines = [...h.matchAll(/data-amount="([^"]*)"[^>]*data-line="([^"]*)"/g)].map((m) => [m[2], m[1]]);
    assert.deepEqual(lines, r.lines.filter((l) => l.amount !== undefined && l.amount !== null && !l.eco).map((l) => [l.id, String(l.amount)]).filter(([id]) => lines.some((x) => x[0] === id)));
    assert.match(h, new RegExp(`class="oqf-example__total"><td>[^<]*</td><td class="oqf-price" data-amount="${r.unitTotal}"`));
  });
  test('explain: a product read in a table, an option in %, an option per m2, no invented number', async () => {
    assert.match(await o.render('{{ "vr_alu37" | explain }}'), /read in a table by height and width/);
    assert.match(await o.render('{{ "vr_alu37.insect_screen" | explain }}'), /per m²/);
    assert.match(await o.render('{% explain "vr_alu37" %}'), /^<div class="oqf-explain" data-oqf="explain"><p>/);
  });
  test('French: the same sentences in French', async () => {
    const f = await fresh('roller-shutter', { language: 'fr' });
    assert.match(await f.render('{{ "vr_alu37.insect_screen" | explication }}'), /le m²/);
  });
});

describe('errors: visible, counted, stopping before the PDF', { skip }, () => {
  test('mode show: red boxes; verify() throws afterwards', async () => {
    const o = await fresh(); const h = await o.render('before {% price product: "vr_none" %} after {% grid product: "zz" %}');
    assert.match(h, /^before <span class="oqf-error oqf-error--inline" role="alert"/); assert.match(h, /<div class="oqf-error" role="alert"/);
    assert.equal(o.api.errors.length, 2); assert.throws(() => o.api.verify(), (e) => e instanceof OqfError && e.code === 'render-failed' && /2 OQF error/.test(e.message));
  });
  test('mode stop: the first error interrupts the rendering', async () => {
    const o = await fresh('roller-shutter', { mode: 'stop' });
    await assert.rejects(o.render('{% price product: "vr_none" %}'), (e) => /\[price\] .*unknown/.test(e.message));
  });
  test('no error: verify() passes', async () => { const o = await fresh(); await o.render('{% price product: "vr_alu37", width: 1200, height: 1500 %}'); assert.doesNotThrow(() => o.api.verify()); });
});

describe('style: classes of the supplier', { skip }, () => {
  test('a class per parameter and a default class per installation', async () => {
    const o = await fresh('roller-shutter', { classes: { price: 'bold', from: 'star' } });
    assert.match(await o.render('{% price product: "vr_alu37", width: 1200, height: 1500, class: "red" %}'), /class="oqf-price bold red"/);
    assert.match(await o.render('{% from product: "vr_alu37" %}'), /class="oqf-from star"/);
  });
});

describe('markers, image, QR code, field, swatch', { skip }, () => {
  let o; before(async () => { o = await fresh(); });
  test('inline markers', async () => {
    const h = await o.render('{% banner "NOTE", color: "turquoise" %}{% dot "pink" %}{% new %}{% noteref 1 %}{% star 2 %}{% arrow %}{% manual "160 € excl. VAT" %}{% legend %}');
    for (const c of ['oqf-banner--turquoise', 'oqf-dot--pink', 'oqf-new', 'oqf-noteref', 'oqf-star', 'oqf-arrow', 'oqf-manual', 'oqf-legend-cells']) assert.match(h, new RegExp(c));
  });
  test('a missing image: a visible stand-in, counted', async () => {
    const h = await o.render('{% image "nothing.png" %}'); assert.match(h, /oqf-image--missing/); assert.equal(o.api.imageReport.missing.length >= 1, true);
  });
  test('an image through the media index: found by category and words', async () => {
    const index = [{ id: 'a', file: 'p/a.png', category: 'product-photo', range: 'main', product: 'vr_alu37', caption: 'A', words: 'shutter' }];
    const m = await fresh('roller-shutter', { media: { images: index, give: (e) => 'images/' + e.id + '.png' } });
    assert.match(await m.render('{% image product: "vr_alu37", category: "product-photo" %}'), /images\/a\.png/);
  });
  test('qrcode: a vector SVG, tag and filter', async () => {
    const h = await o.render('{% qrcode "https://example.org", size: 20 %}{{ "x" | qrcode: 15 }}');
    assert.equal((h.match(/<svg class="oqf-qr"/g) ?? []).length, 2); assert.match(h, /width="20mm"/);
  });
  test('field: an input and an anchor oqf-field:name; an unknown type is a visible error', async () => {
    const h = await o.render('{% field name: "client", type: "text", w: 60 %}{% field name: "x", type: "zzz" %}');
    assert.match(h, /href="oqf-field:client"/); assert.match(h, /data-oqf-error="field-type"/);
  });
  test('swatch: one cell per value', async () => assert.equal(((await o.render('{% swatch "slat_color", product: "vr_alu37" %}')).match(/oqf-swatch__cell/g) ?? []).length, 3));
});

describe('Markdown pages and the short syntax', { skip }, () => {
  let o, pages; before(async () => { o = await fresh(); pages = createPages(o.api, { markdownit }); });
  test('shortArguments', () => assert.deepEqual(shortArguments('vr_alu37 1200 dividers=1000,1500 title="My title"'), { pos: ['vr_alu37', '1200'], kv: { dividers: '1000,1500', title: 'My title' } }));
  test('[grid], {price}, ::: boxes and ==marks== become HTML, prices equal to the reader', async () => {
    const r = await pages.render('---\ntitle: T\n---\n# Title\n\nFrom {price vr_alu37.base min}.\n\n[grid vr_alu37 dividers=1200]\n\n::: note Careful\nA ==word==.\n:::\n');
    assert.match(r.html, /<h1>Title<\/h1>/); assert.match(r.html, /oqf-callout--note/); assert.match(r.html, /<mark>word<\/mark>/); assert.match(r.html, /oqf-grid__sep-r/);
    assert.equal(o.api.errors.length, 0, JSON.stringify(o.api.errors)); for (const a of amounts(r.html).filter((x) => x['data-input'])) assert.equal(a['data-amount'], direct(o, a['data-product'], JSON.parse(a['data-input']))); // the cells of a grid are replayed by the check from the table
  });
  test('a typo in a block: a red box that proposes the right name; an ordinary bracket stays', async () => {
    const r = await pages.render('[gridd vr_alu37] and [xyz]'); assert.match(r.html, /did you mean \[grid\]/); assert.match(r.html, /\[xyz\]/);
  });
  test('a French block name is accepted', async () => assert.match((await pages.render('[grille vr_alu37 largeurs=800-1200]')).html, /oqf-grid/));
});

describe('paper, format settings, template data', { skip }, () => {
  test('paperFormat', () => { assert.equal(paperFormat('A3 landscape').w, 420); assert.equal(paperFormat('A4').h, 297); assert.equal(paperFormat('A4-portrait').token, 'A4'); assert.equal(paperFormat('A3 landscape').token, 'A3-landscape'); assert.throws(() => paperFormat('A9')); });
  test('configureFormat: no thousands separator as on some papers, then back to the default', () => {
    configureFormat({ thousands: '', euro_space: ' ' }); assert.equal(euros('1242.5'), '1242,50 €'); configureFormat({}); assert.match(euros('1242.5'), /^1 242,50 €$/);
  });
  test('templateData: ranges, products, tables, common options', async () => {
    const o = await fresh(); const t = templateData(o.api);
    assert.equal(t.id, 'demo_shutters'); assert.equal(t.products.length, 2); assert.ok(t.ranges.length >= 1); assert.equal(t.products[0].tables.length >= 1, true);
  });
});

describe('filters that give amounts are marked (rule P9)', { skip }, () => {
  test('amount, minimum and surcharge, once formatted, are elements with data-amount that the reader replays', async () => {
    const o = await fresh();
    const h = await o.render('{{ "vr_alu37" | amount: width: 1200, height: 1500 | euros }}|{{ "vr_alu37" | minimum | euros }}|{{ "vr_alu37.operation.radio" | surcharge: width: 1200, height: 1500 | euros }}');
    const a = amounts(h); assert.equal(a.length, 3);
    for (const x of a) { assert.equal(x['data-via'], 'filter'); assert.equal(x['data-amount'], x['data-line'] === 'operation' ? '189.00' : direct(o, 'vr_alu37', JSON.parse(x['data-input']))); }
  });
  test('without a format filter the raw text is still a plain decimal (comparisons, sums)', async () => {
    const o = await fresh(); assert.equal(await o.render('{{ "vr_alu37" | amount: 1200, 1500 }}'), '199.00');
    assert.equal(await o.render('{% assign a = "vr_alu37" | amount: 1200, 1500 %}{% if a > 100 %}gt{% endif %}{{ a | plus: 1 }}'), 'gt200');
  });
  test('a number typed by hand and formatted is NOT marked (check reports it)', async () => assert.deepEqual(amounts(await (await fresh()).render('{{ 160 | euros }}')), []));
});
