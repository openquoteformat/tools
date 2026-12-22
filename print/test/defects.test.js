// Defects found while the printing guide was written: a supplement that is not one of the configuration shown, broken text in the output,
// identifiers inside an address, and links of the PDF that show the folders of the machine.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from '../src/build.js';
import { check, brokenText, rawIdentifiers } from '../src/check.js';
import { renderPdf, findChrome } from '../src/pdf.js';
import { formInWords } from '../src/explain.js';
import { strings } from '../src/strings.js';
import { createFormats, localeOf } from '../src/text.js';
import { loadPdf, PDFName, PDFDict, PDFArray } from '../src/pdfdoc.js';
import { open } from '../src/node.js';
import { templateData } from '../src/short.js';
import { hasSpec, EXAMPLES as examples } from './support.js';
import { mkdir, cleanup, copyExample, seal } from './pkg-helpers.js';

after(cleanup);

describe('a supplement that the configuration shown does not offer', { skip: !hasSpec && 'spec examples not found' }, () => {
  /** The price list of the roller shutter with `body` at the top of its block: the built document. */
  const built = async (body) => {
    const pkg = copyExample('roller-shutter'), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace('{% block body %}', `{% block body %}<section id="t">${body}</section>`));
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off' });
    return { pkg, ...b, part: b.html.match(/<section id="t">([\s\S]*?)<\/section>/)[1] };
  };
  const rows = (part) => Object.fromEntries([...part.matchAll(/<tr><td class="oqf-option__label">([^<]*)<\/td><td class="([^"]*)"[^>]*>([^<]*)<\/td><\/tr>/g)].map((m) => [m[1], { cls: m[2], text: m[3] }]));

  test('options: the remote control of a motor that is not chosen is never "Included"', async () => {
    const r = rows((await built('{% options product: "vr_alu37", property: "remote" %}')).part);
    for (const label of ['1 channel', '5 channels']) assert.ok(!/included/i.test(r[label].text), `${label}: ${r[label].text}`);
    assert.match(r['5 channels'].text, /39\.00.*depends/);
    assert.match(r['1 channel'].text, /depends/);
  });
  test('options: with the motor chosen, the supplement and "Included" come back, and check replays both', async () => {
    const b = await built('{% options product: "vr_alu37", property: "remote", options: "operation=radio" %}');
    const r = rows(b.part);
    assert.equal(r['1 channel'].text, 'Included'); assert.match(r['5 channels'].text, /\+ 39\.00/);
    const c = await check({ package: b.pkg, html: b.file });
    assert.deepEqual(c.report.replay.mismatches, []);
  });
  test('option and every supplement of a product: the same rule', async () => {
    const b = await built('{% option "vr_alu37.remote.five" %}{% options product: "vr_alu37" %}');
    assert.ok(!/5 channels<\/(?:span|td)>\s*<(?:span|td) class="oqf-option__included"/.test(b.part));
    assert.match(b.part, /39\.00\s€, depends/);
  });
  test('a value not allowed at these dimensions does not take the price of the value chosen in its place', async () => {
    const r = rows((await built('{% options product: "vr_alu37", property: "operation", width: 2000, height: 2500 %}')).part);
    assert.ok(!/\d/.test(r['Strap to pull'].text), r['Strap to pull'].text);
  });
  test('surcharge: refused, with its reason', async () => {
    const b = await built('{{ "vr_alu37.remote.five" | surcharge | euros }}');
    assert.equal(b.report.errors[0]?.code, 'option-unavailable');
  });
  test('check refuses an "Included" that the reader does not confirm', async () => {
    const b = await built('{% options product: "vr_alu37", property: "remote", options: "operation=radio" %}');
    const forged = b.html.replace(/(class="oqf-option__included"[^>]*data-input=')[^']*(')/, (m, a, z) => `${a}{"width":800,"height":1000,"remote":"five"}${z}`);
    assert.notEqual(forged, b.html);
    fs.writeFileSync(b.file, forged);
    const c = await check({ package: b.pkg, html: b.file });
    assert.equal(c.ok, false); assert.equal(c.report.replay.mismatches[0].where, 'included');
  });
});

describe('broken text', () => {
  test('a price at a rate without a unit is written per unit', () => {
    const t = formInWords({ rate: '45.00' }, { F: createFormats(localeOf('en')), S: strings('en') }).text;
    assert.match(t, /per unit$/); assert.ok(!/undefined|per_/.test(t), t);
    assert.match(formInWords({ rate: "2.00", unit: "XYZ" }, { F: createFormats(localeOf("en")), S: strings("en") }).text, /per XYZ$/);
    assert.match(formInWords({ rate: "0.42", unit: "MMT" }, { F: createFormats(localeOf("en")), S: strings("en") }).text, /per mm$/);
  });
  test('undefined, NaN and [object Object] are found in the visible text only', () => {
    assert.equal(brokenText('<p>+ 45.00 € per_undefined</p><p>NaN mm</p><p>[object Object]</p>').length, 3);
    assert.deepEqual(brokenText('<script>var a = undefined + NaN</script><code>[object Object]</code><p data-x="undefined">Nantes, undefinedness</p>'), []);
  });
  test('check fails on it', { skip: !hasSpec && 'spec examples not found' }, async () => {
    const f = path.join(mkdir(), 'a.html'); fs.writeFileSync(f, '<!doctype html><p>+ 45.00 per_undefined</p>');
    const c = await check({ package: copyExample('roller-shutter'), html: f });
    assert.equal(c.ok, false); assert.equal(c.report.broken_text.length, 1);
  });
});

test('an identifier inside an address is not a raw identifier; alone it is', () => {
  const T = { ids: () => ['city_bike'], info: () => ({ label: 'City bike' }), def: () => ({ properties: [] }), lib: (x) => x };
  for (const s of ['example.org/bicycle/city_bike', 'https://example.org/?p=city_bike', 'mailto:a@example.org?subject=city_bike']) assert.deepEqual(rawIdentifiers(`<p>Configure ${s} online</p>`, T), [], s);
  assert.deepEqual(rawIdentifiers('<p>the city_bike / see example.org</p>', T), ['city_bike']);
});

describe('links of the PDF', { skip: !findChrome() && 'Chrome not found' }, () => {
  const uris = async (pdf) => {
    const out = [];
    for (const p of (await loadPdf(fs.readFileSync(pdf))).getPages()) {
      const a = p.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      for (let k = 0; a && k < a.size(); k++) { const u = a.lookup(k, PDFDict).lookupMaybe(PDFName.of('A'), PDFDict)?.get(PDFName.of('URI')); if (u) out.push(u.decodeText()); }
    }
    return out;
  };
  test('relative, file:, ftp:, launch: and unknown schemes never leave in a PDF; the others stay', async () => {
    const dir = mkdir(), html = path.join(dir, 'a.html'), pdf = path.join(dir, 'a.pdf');
    fs.writeFileSync(html, '<!doctype html><a href="rel.html">a</a> <a href="../up/secretfolder.pdf#x">b</a> <a href="file:///etc/hosts">c</a> <a href="ftp://x.test/y">d</a> <a href="launch:x">e</a> <a href="smb://h/s">f</a> <a href="https://example.org/">g</a> <a href="mailto:a@example.org">h</a> <a href="tel:+33100000000">i</a> <a href="#t">j</a><p id="t">t</p>');
    const r = await renderPdf(html, pdf);
    assert.deepEqual((await uris(pdf)).sort(), ['https://example.org/', 'mailto:a@example.org', 'tel:+33100000000']);
    assert.equal(r.removedLinks.length, 6);
    const raw = fs.readFileSync(pdf, 'latin1');
    assert.ok(!raw.includes('file://') && !raw.includes(path.basename(dir)) && !raw.includes('secretfolder'), 'no folder of this machine is left in the file');
  });
});

describe('a grid prints base prices, and greys only what cannot be made', { skip: !hasSpec && 'spec examples not found' }, () => {
  const built = async (body) => {
    const pkg = copyExample('roller-shutter'), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace('{% block body %}', `{% block body %}<section id="t">${body}</section>`));
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off' });
    const part = b.html.match(/<section id="t">([\s\S]*?)<\/section>/)[1];
    const widths = [...part.matchAll(/<th class="oqf-grid__head[^"]*">([^<]*)</g)].map((m) => m[1].replace(/\D/g, ''));
    const cells = {};
    for (const row of part.matchAll(/<tr><th class="oqf-grid__row[^"]*">([^<]*)<\/th>(.*?)<\/tr>/g)) [...row[2].matchAll(/<td[^>]*>([^<]*)<\/td>/g)].forEach((m, i) => { cells[`${row[1].replace(/\D/g, '')}x${widths[i]}`] = m[1]; });
    return { pkg, ...b, part, cells };
  };
  test('above 6 m² the motor fitted by default is not in the price; from 4 to 6 m² the shutter is not greyed', async () => {
    const b = await built('{% grid product: "vr_alu37", widths: "800-3100", heights: "1000-3300" %}');
    assert.equal(b.cells['2000x3100'], '424'); // not 613
    for (const k of ['1500x3100', '2000x2500', '2500x2000', '3300x1600']) assert.match(b.cells[k], /\d/, k);
    assert.match(b.part, /class="oqf-grid-figure__scope">Base prices\. Not included[^<]*How to open the shutter/);
    const c = await check({ package: b.pkg, html: b.file });
    assert.deepEqual(c.report.replay.mismatches, []);
  });
  test('the unit total only when it is asked, and the document says what it holds', async () => {
    const b = await built('{% grid product: "vr_alu37", widths: "3100", heights: "2000", price: "total" %}');
    assert.equal(b.cells['2000x3100'], '613');
    assert.match(b.part, /Prices with the default choices, including: [^<]*How to open the shutter/);
    assert.deepEqual((await check({ package: b.pkg, html: b.file })).report.replay.mismatches, []);
  });
  test('a choice given by the author is in the price, and said', async () => {
    const b = await built('{% grid product: "vr_alu37", widths: "1200", heights: "1500", options: "operation=crank" %}');
    assert.equal(b.cells['1500x1200'], '244'); // 199 + 45
    assert.match(b.part, /Prices including: /);
    assert.deepEqual((await check({ package: b.pkg, html: b.file })).report.replay.mismatches, []);
  });
  test('check refuses a cell that holds an option it does not say, and an empty cell of an article that can be made', async () => {
    const b = await built('{% grid product: "vr_alu37", widths: "3100", heights: "2000" %}');
    fs.writeFileSync(b.file, b.html.replace(/(<section id="t">[\s\S]*?data-amount=")424\.00("[^>]*>)424</, '$1613.00$2613<'));
    let c = await check({ package: b.pkg, html: b.file });
    assert.ok(c.report.replay.mismatches[0]?.unsaid, JSON.stringify(c.report.replay.mismatches));
    fs.writeFileSync(b.file, b.html.replace(/(<section id="t">[\s\S]*?<td class="oqf-price oqf-grid__cell)"[^>]*>424</, '$1 oqf-grid__cell--empty" data-x="3100" data-y="2000"><'));
    c = await check({ package: b.pkg, html: b.file });
    assert.equal(c.report.replay.mismatches[0]?.where, 'grid-empty');
  });
  test('a value limited or fitted by default says so next to "Included" or its price', async () => {
    const b = await built('{% options product: "vr_alu37", property: "operation", width: 800, height: 1000 %}');
    assert.match(b.part, /class="oqf-option__included"[^>]*>Included<small class="oqf-option__limit"> \(not for every size or choice\)/);
    assert.match(b.part, /189\.00\s€<small class="oqf-option__limit"> \(fitted by default/);
  });
});

describe('supplements and prices count from the base price', { skip: !hasSpec && 'spec examples not found' }, () => {
  const vanity = async (body, patch) => {
    const pkg = copyExample('bathroom-vanity'), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, `{% layout "layouts/flow" %}{% block body %}<section id="t">${body}</section>{% endblock %}`);
    patch?.(pkg);
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off' });
    return { pkg, ...b, part: b.html.match(/<section id="t">([\s\S]*?)<\/section>/)?.[1] ?? b.html };
  };
  test('free values are "Included" when the default value is a paid one: no negative amount', async () => {
    const b = await vanity('{% options product: "vanity_unit", property: "finish" %}{% options product: "vanity_unit", property: "drawers" %}');
    assert.doesNotMatch(b.part, /data-amount="-|−/);
    assert.match(b.part, /Gloss white<\/td><td class="oqf-option__included"/);
    assert.deepEqual((await check({ package: b.pkg, html: b.file })).report.replay.mismatches, []);
  });
  test('from and minimum print the smallest price of an article, not that of the default configuration', async () => {
    const b = await vanity('{% from product: "vanity_unit" %} {{ "vanity_unit" | minimum | euros }}');
    assert.deepEqual([...b.part.matchAll(/data-amount="([^"]*)"/g)].map((m) => m[1]), ['448.00', '448.00']);
    assert.deepEqual((await check({ package: b.pkg, html: b.file })).report.replay.mismatches, []);
  });
  test('the smallest price tries the numbers where a choice becomes allowed, not only the default and the minimum', async () => {
    // three bays are allowed from 1350 mm: 1350 x 0.165 = 222.75 for the carcass, and three hanging bays charged 450 mm at least: 3 x 36.00.
    // Hinged doors: the wardrobe proposes two leaves per bay, two in all can be asked and cost less: 198.00 + 2 x 40.00 + 124.00 + 2 x 18.00
    const pkg = copyExample('fitted-wardrobe'), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, '{% layout "layouts/flow" %}{% block body %}{% from product: "wardrobe", options: "bays=b3" %}{% from product: "wardrobe", options: "bays=b4" %}{% from product: "wardrobe", options: "doors=hinged" %}{% endblock %}');
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off' });
    assert.deepEqual([...b.html.matchAll(/data-amount="([^"]*)"/g)].map((m) => m[1]), ['330.75', '441.00', '438.00']);
    assert.deepEqual((await check({ package: pkg, html: b.file })).report.replay.mismatches, []);
  });
  test('the smallest price of a choice charged by the area is that of the smallest dimensions, not of the first column of the table', async () => {
    const pkg = copyExample('window'), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, '{% layout "layouts/flow" %}{% block body %}{% from product: "pvc_1", options: "glazing_type=acoustic" %}{% endblock %}');
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off' });
    // 500 x 600 mm: 182.00 - 25.00 (fixed) + 55.00 x 0.3 m² = 173.50
    assert.deepEqual([...b.html.matchAll(/data-amount="([^"]*)"/g)].map((m) => m[1]), ['173.50']);
  });
  test('price: "base" prints the base price of a product without a grid, and says what it leaves out', async () => {
    const b = await vanity('{% price product: "vanity_unit", price: "base" %}');
    assert.match(b.part, /data-part="base"|data-amount="299\.00"/);
    assert.match(b.part, /data-amount="299\.00"/);
    assert.match(b.part, /class="oqf-price__scope"/);
    assert.deepEqual((await check({ package: b.pkg, html: b.file })).report.replay.mismatches, []);
  });
  test('a sentence that gives no price is reported by check', async () => {
    const b = await vanity('<p>variable supplement (see the dimensions)</p>');
    assert.ok((await check({ package: b.pkg, html: b.file })).report.warnings?.length);
  });
  test('the logo of the settings is copied with the images', async () => {
    const b = await vanity('<img src="{{ logo }}" alt="">', (pkg) => {
      const dir = path.join(pkg, 'print/models/price-list'), sf = path.join(dir, 'settings.json');
      fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(fs.readFileSync(sf, 'utf8')), logo: 'brand.svg' }));
      fs.writeFileSync(path.join(dir, 'brand.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    });
    assert.match(b.part, /<img src="images\/brand\.svg"/);
    assert.ok(fs.existsSync(path.join(path.dirname(b.file), 'images/brand.svg')));
  });
});

describe('without dimensions', { skip: !hasSpec && 'spec examples not found' }, () => {
  test('a value that changes the price table: the cheapest one is the reference, another one is never "Included"', async () => {
    const pkg = copyExample('showcase'), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, '{% layout "layouts/flow" %}{% block body %}{% options product: "is_comfort", property: "kind" %}{% endblock %}');
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off' });
    assert.match(b.html, /class="oqf-option__included"[^>]*data-input='[^']*"fixed"/);
    assert.doesNotMatch(b.html, /class="oqf-option__included"[^>]*data-input='[^']*"(roller|pleated)"/);
    assert.deepEqual((await check({ package: pkg, html: b.file })).report.replay.mismatches, []);
  });
});

describe('ranges inside ranges', { skip: !hasSpec && 'spec examples not found' }, () => {
  test('templateData lists a product under its own range, at any depth', async () => {
    const { api } = await open(path.join(examples, 'showcase'), { language: 'en' });
    const t = templateData(api), of = Object.fromEntries(t.products.map((p) => [p.id, p.range]));
    assert.equal(of.win_basic, 'windows');
    assert.equal(of.door_basic, 'doors');
    assert.equal(of.rs_basic, 'roller');
    assert.deepEqual(t.ranges.at(-1).products.map((p) => p.id), ['door_light', 'gt_pedestrian']); // in no range of the tariff
    for (const r of t.ranges) for (const p of r.products) assert.equal(p.range, r.id);
  });
});

describe('the time limit', { skip: !hasSpec && 'spec examples not found' }, () => {
  test('the error names the function and the product that took the time, and says what to do', async () => {
    const pkg = copyExample('roller-shutter'), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, '{% layout "layouts/flow" %}{% block body %}{% from product: "vr_alu37" %}{% for i in (1..100000) %}x{% endfor %}{% endblock %}');
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off', liquid: { renderLimit: 20 } });
    assert.match(b.html, /data-oqf-error="limit-exceeded"/);
    assert.match(b.html, /Longest: \{% from %\} of vr_alu37 [\d.]+ s/);
    assert.match(b.html, /--product/);
  });
});

describe('no sentence in the place of a price', { skip: !hasSpec && 'spec examples not found' }, () => {
  const render = async (example, template) => {
    const pkg = copyExample(example), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, `{% layout "layouts/flow" %}{% block body %}${template}{% endblock %}`);
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off' });
    const c = await check({ package: pkg, html: b.file });
    assert.deepEqual(c.report.replay.mismatches, []);
    assert.deepEqual(c.report.warnings, []);
    return b.html;
  };
  test('a choice that changes the base price of a formula gives the smallest price of an article with each value', async () => {
    const h = await render('bicycle', '{% options product: "city_bike", property: "frame_size" %}');
    assert.equal((h.match(/article from/g) ?? []).length, 3);
  });
  test('a formula is priced for the configuration the tag states, else by the smallest price of an article', async () => {
    const stated = await render('car', '{% options product: "sedan", property: "paint", options: "trim=medium,engine=hybrid" %}');
    assert.match(stated, /\+ 690\.00/);
    assert.match(await render('car', '{% options product: "sedan", property: "paint" %}'), /article from/);
  });
});

describe('a reduction sold as an article, and long searches', { skip: !hasSpec && 'spec examples not found' }, () => {
  const render = async (values, template) => {
    const pkg = copyExample('bicycle'), tf = path.join(pkg, 'tariff.json'), t = JSON.parse(fs.readFileSync(tf, 'utf8'));
    Object.assign(t.products.pannier.properties[0], { default: values[0].id, values });
    delete t.products.city_bike.components[2]; t.products.city_bike.components.length = 2;
    t.products.city_bike.lines = t.products.city_bike.lines.filter((l) => l.id !== 'rack'); delete t.products.city_bike.visual;
    fs.writeFileSync(tf, JSON.stringify(t));
    fs.writeFileSync(path.join(pkg, 'print/models/price-list/main.liquid'), `{% layout "layouts/flow" %}{% block body %}<div id="t">${template}</div>{% endblock %}`);
    seal(pkg);
    const b = await build({ package: pkg, model: 'price-list', out: mkdir(), language: 'en', rights: 'off' });
    assert.deepEqual((await check({ package: pkg, html: b.file })).report.replay.mismatches, []);
    return b.html.slice(b.html.indexOf('<div id="t">')).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  };
  const one = [{ id: 'none', label: { en: 'No backup' }, price: '0 - 23.94' }];
  test('a negative amount is written alone, without "from"', async () => {
    const h = await render(one, '{% from product: "pannier" %} {% options product: "pannier", property: "volume" %}');
    assert.equal((h.match(/23\.94/g) ?? []).length, 2, h);
    assert.doesNotMatch(h, /from/);
  });
  test('a positive amount keeps "from"', async () => {
    assert.match(await render([{ ...one[0], price: '23.94' }], '{% from product: "pannier" %}'), /from 23\.94/);
  });
  test('the values that differ only by a column no formula reads are searched once, with the same prices', async () => {
    const { createAccess } = await import('../src/access.js');
    const L = await import('../../reader/src/index.js');
    let n = 0;
    const pkg = L.loadTariff(copyExample('showcase')), T = createAccess(pkg, { ...L, evaluate: (...a) => { n++; return L.evaluate(...a); } }, {});
    const price = (id) => T.smallest('win_comfort', { interior: id })?.amount ?? null;
    assert.deepEqual(['ral7016', 'ral9005', 'ral7035', 'ral1015', 'ral6005', 'other'].map(price), ['231.00', '246.00', '246.00', '246.00', '253.50', null]);
    assert.ok(n < 60000, `${n} evaluations`);
  });
});
