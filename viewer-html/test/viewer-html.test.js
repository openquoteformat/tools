import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readZip } from '../src/zip.js';
import { assemblePackage, stripRoot, filesFromList, mediaUrls } from '../src/package.js';
import { summarize, evaluateView, freshInput, cleanInput, nodeAt, conditionsFrom, catalogueView, imageOf } from '../src/model.js';
import { controlOf, parseNumber } from '../src/controls.js';
import { runAllCases } from '../src/cases.js';
import { encodeState, decodeState } from '../src/state.js';
import { loadFromUrl, resolveUrl, UrlError } from '../src/url.js';
import { formatDecimal, formatMoney, decimalDiff, whatChanged, prettyUnit } from '../src/format.js';
import { buildSearchIndex, searchProducts } from '../src/search.js';
import { swatchOf, colourOf } from '../src/colour.js';
import { openPackage } from '../src/engine.js';
import { EN, FR } from '../src/i18n-dict.js';
import { SPEC, folder, makeZip } from './helpers.js';

const example = (name) => folder(join(SPEC, 'examples', name));
const enc = (o) => new TextEncoder().encode(JSON.stringify(o));

// ---- zip ----
test('zip: reads stored and deflate entries, with folders', async () => {
  const files = new Map([['a/b.txt', new TextEncoder().encode('hello hello hello hello')], ['c.json', enc({ x: 1 })], ['empty.txt', new Uint8Array()]]);
  for (const deflate of [true, false]) {
    const out = await readZip(makeZip(files, { deflate }));
    assert.deepEqual([...out.keys()].sort(), ['a/b.txt', 'c.json', 'empty.txt']);
    assert.equal(new TextDecoder().decode(out.get('a/b.txt')), 'hello hello hello hello');
    assert.equal(out.get('empty.txt').length, 0);
  }
});
test('zip: a file that is not a zip, and an unsupported method, say so', async () => {
  await assert.rejects(readZip(new TextEncoder().encode('not a zip at all, just text, long enough to hold a record')), /not a zip/);
  const z = makeZip(new Map([['a.txt', new Uint8Array([1, 2, 3])]]), { deflate: false });
  const dv = new DataView(z.buffer); // set the method of the central entry to 9
  for (let i = 0; i < z.length - 4; i++) if (dv.getUint32(i, true) === 0x02014b50) dv.setUint16(i + 10, 9, true);
  await assert.rejects(readZip(z), /method 9/);
});

// ---- package assembly ----
test('package: an example folder loads, validates and keeps its cases', async () => {
  const p = await assemblePackage(example('window'));
  assert.deepEqual(p.loadErrors, []);
  assert.equal(p.cases.length, 1);
  const s = summarize(p.tariff);
  assert.equal(s.valid, true);
  assert.deepEqual(s.languages, ['en', 'fr', 'fr-BE', 'nl-BE']);
  assert.equal(s.products.length, 3);
});
test('package: a dropped folder with a root name, and a zip of it, give the same tariff', async () => {
  const f = example('window');
  const rooted = new Map([...f].map(([k, v]) => [`my-tariff/${k}`, v]));
  assert.ok(stripRoot(rooted).has('tariff.json'));
  const fromZip = await readZip(makeZip(rooted));
  const a = await assemblePackage(fromZip), b = await assemblePackage(f);
  assert.deepEqual(a.tariff.document, b.tariff.document);
  assert.equal(a.tariff.translationFiles.length, 2);
});
test('package: no tariff.json, and invalid JSON, are reported', async () => {
  assert.match((await assemblePackage(new Map([['x.json', enc({})]]))).loadErrors[0].message, /no tariff\.json/);
  const bad = await assemblePackage(new Map([['tariff.json', new TextEncoder().encode('{nope')]]));
  assert.match(bad.loadErrors[0].message, /property name in double quotes.*line 1, column 2/);
  assert.equal(bad.problems[0].title, 'Invalid JSON');
});
test('package: an invalid tariff loads and lists its errors with their path', async () => {
  const p = await assemblePackage(new Map([['tariff.json', enc({ oqf: '0.1', tariff: { id: 'x', version: '1' }, products: { p: { label: 'P', properties: [{ id: 'a', type: 'nonsense' }] } } })]]));
  const s = summarize(p.tariff);
  assert.equal(s.valid, false);
  assert.ok(s.errors.length > 0 && s.errors.every((e) => typeof e.path === 'string' && e.message));
});
test('package: a manifest hash that differs refuses it; before 0.3 a file the manifest does not list is only reported', async () => {
  const f = new Map(example('window'));
  f.set('manifest.json', enc({ oqf: '0.1', tariff: { id: 'demo_windows', version: '2026.1' }, files: [{ path: 'tariff.json', sha256: '0'.repeat(64) }] }));
  const p = await assemblePackage(f);
  assert.equal(p.tariff, null);
  assert.ok(p.loadErrors.some((w) => w.path === 'tariff.json' && /sha256/.test(w.message)));
  f.set('manifest.json', enc({ oqf: '0.1', tariff: { id: 'demo_windows', version: '2026.1' }, files: [] }));
  assert.ok((await assemblePackage(f)).packageWarnings.some((w) => /not listed/.test(w.message)));
});
test('package: a lone JSON file with another name is the tariff; media get object URLs', async () => {
  const fake = { name: 'prices-2026.json', arrayBuffer: async () => enc({ a: 1 }).buffer };
  const f = await filesFromList([fake], readZip);
  assert.ok(f.has('tariff.json'));
  const urls = mediaUrls(new Map([['media/a.png', new Uint8Array([1])]]), (b, type) => `blob:${type}`);
  assert.equal(urls.get('media/a.png'), 'blob:image/png');
});

// ---- model, controls ----
test('model: evaluate a product and describe its form with a swatch and visual', async () => {
  const p = await assemblePackage(example('entrance-door'));
  const s = summarize(p.tariff);
  const v = evaluateView(p.tariff, freshInput(s.products[0].id, {}, s));
  assert.equal(v.error, undefined);
  assert.equal(v.form.visual.type, 'door/entrance');
  assert.ok(v.form.properties.some((x) => x.type === 'choice' && x.values.some((c) => c.swatch)), 'RAL labels give swatches');
  assert.match(v.result.unitTotal, /^\d+\.\d\d$/);
});
test('model: a choice value carries the image of its media (an array, section 2.4), for the option tiles', async () => {
  const files = example('car');
  const doc = JSON.parse(new TextDecoder().decode(files.get('tariff.json')));
  const trim = doc.products.sedan.properties.find((x) => x.id === 'trim');
  trim.values[2].media = [{ path: 'media/doc.pdf', role: 'document' }, { path: 'media/trim-premium.svg', role: 'icon' }];
  delete trim.values[0].media; // essential: no picture
  files.set('tariff.json', enc(doc));
  files.delete('manifest.json'); // the files are changed: no longer the published package
  files.set('media/trim-premium.svg', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'));
  const p = await assemblePackage(files);
  const v = evaluateView(p.tariff, freshInput('sedan', { trim: 'premium' }, summarize(p.tariff)));
  const values = v.form.properties.find((x) => x.id === 'trim').values;
  assert.equal(values.find((x) => x.id === 'premium').image, 'media/trim-premium.svg', 'the first image of the array, not the document');
  assert.equal(values.find((x) => x.id === 'essential').image, null);
});
test('model: a bad input comes back as an error text, not an exception', async () => {
  const p = await assemblePackage(example('window'));
  assert.ok(evaluateView(p.tariff, { product: 'does_not_exist' }).error);
});
test('model: input helpers (nodeAt, cleanInput, conditions)', () => {
  const root = { product: 'p', quantity: 1, values: {}, components: {} };
  nodeAt(root, ['left', 0], true).values = { width: 900 };
  assert.deepEqual(cleanInput(root), { product: 'p', components: { left: [{ values: { width: 900 } }] } });
  assert.equal(conditionsFrom('s', { a: { discount: '', coefficient: '' } }), null);
  assert.deepEqual(conditionsFrom('s', { a: { discount: '10', coefficient: '1,5' } }).codes, { a: { discounts: ['10'], coefficient: '1.5' } });
});
test('controls: the control for each property type', async () => {
  const p = await assemblePackage(example('window'));
  const s = summarize(p.tariff);
  const form = evaluateView(p.tariff, freshInput('pvc_1', {}, s)).form;
  const by = (id) => form.properties.find((x) => x.id === id);
  assert.equal(controlOf(by('width')).kind, 'number');
  assert.equal(controlOf(by('width')).min, 500);
  const opening = controlOf(by('opening'));
  assert.ok(['segmented', 'tiles', 'select'].includes(opening.kind));
  assert.equal(opening.options.filter((o) => o.selected).length, 1);
  assert.equal(parseNumber('12,5'), 12.5);
  assert.equal(parseNumber('1e3'), undefined);
  assert.equal(parseNumber('0.10'), '0.10', 'a decimal that does not read back the same stays a string');
});
test('model: catalogue for a market hides what the market hides', async () => {
  const p = await assemblePackage(example('window'));
  const s = summarize(p.tariff);
  const c = catalogueView(p.tariff, { language: 'en', market: 'BE' });
  assert.ok(c.products.length > 0);
  assert.equal(imageOf([{ path: 'media/a.jpg' }, { path: 'x.pdf' }]), 'media/a.jpg');
  assert.equal(imageOf([{ path: 'x.pdf' }]), null);
  assert.ok(s.markets.includes('BE'));
});

// ---- cases ----
test('cases: every case of every example passes through the wrapper', async () => {
  for (const name of ['window', 'pergola', 'roller-shutter', 'entrance-door', 'bicycle']) {
    const p = await assemblePackage(example(name));
    const r = runAllCases(p.tariff, p.cases);
    assert.ok(r.total > 0, name);
    assert.equal(r.failed, 0, `${name}: ${JSON.stringify(r.files.flatMap((f) => f.cases.filter((c) => !c.ok)))}`);
  }
});
test('cases: a wrong expectation is reported with the differing path', async () => {
  const p = await assemblePackage(example('roller-shutter'));
  const doc = structuredClone(p.cases[0].doc);
  doc.cases[0].expect.unitTotal = '1.00';
  const r = runAllCases(p.tariff, [{ file: 'x.json', doc }]);
  assert.equal(r.failed, 1);
  const c = r.files[0].cases[0];
  assert.equal(c.ok, false);
  assert.equal(c.differences[0].path, 'unitTotal');
  assert.equal(c.differences[0].expected, '1.00');
});

// ---- state, url, format, search, colour ----
test('state: the hash round-trips product, values, components and view', () => {
  const input = { product: 'pergola', stage: 'order', quantity: 2, language: 'fr-BE', market: 'BE', values: { width: 4000, led: 'perimeter', power: true }, components: { left: [{ product: 'screen', values: { fabric: 's1' } }] } };
  const h = encodeState({ example: 'pergola', input, variant: 'simple', view: 'cases' });
  const back = decodeState(`#${h}`);
  assert.equal(back.example, 'pergola');
  assert.equal(back.variant, 'simple');
  assert.equal(back.view, 'cases');
  assert.deepEqual(back.input, input);
});
test('state: nothing in the hash gives an empty state', () => assert.deepEqual(decodeState(''), {}));
test('url: only https; a tariff.json is fetched with the files it names; a zip is read; failures are explained', async () => {
  assert.throws(() => resolveUrl('http://x.org/t.json', 'https://a.org/'), UrlError);
  assert.equal(resolveUrl('ex/t.json', 'https://a.org/viewer/').href, 'https://a.org/viewer/ex/t.json');
  const files = example('window');
  const served = new Map([...files].map(([k, v]) => [`https://h.org/p/${k}`, v]));
  const calls = [];
  const fetchImpl = async (u) => { calls.push(u); const b = served.get(u); return b ? { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) } : { ok: false, status: 404, statusText: 'Not Found' }; };
  const got = await loadFromUrl('https://h.org/p/tariff.json', fetchImpl);
  assert.equal(got.base, 'https://h.org/p/');
  assert.ok(got.files.has('translations/fr-BE.json') && got.files.has('cases.json'));
  assert.equal((await assemblePackage(got.files)).loadErrors.length, 0);
  const zip = makeZip(files);
  const z = await loadFromUrl('https://h.org/p.zip', async () => ({ ok: true, status: 200, arrayBuffer: async () => zip.buffer }));
  assert.ok(z.files.has('tariff.json'));
  await assert.rejects(loadFromUrl('https://h.org/none.json', fetchImpl), /404/);
  await assert.rejects(loadFromUrl('https://h.org/x.json', async () => { throw new TypeError('Failed to fetch'); }), /CORS/);
});
test('format: exact decimals, money, differences, units', () => {
  assert.equal(formatDecimal('1234567.5', 'en'), '1,234,567.5');
  assert.equal(formatDecimal('-12.05', 'en'), '−12.05');
  assert.equal(formatDecimal(null), '—');
  assert.match(formatMoney('412.00', 'EUR', 'en'), /^412\.00\s€$/);
  assert.equal(decimalDiff('412.00', '445.50'), '33.50');
  assert.equal(decimalDiff('10', '9.5'), '-0.5');
  assert.equal(decimalDiff('0.1', '0.3'), '0.2');
  assert.equal(prettyUnit('MMT'), 'mm');
  assert.equal(prettyUnit('XYZ'), 'XYZ');
});
test('format: whatChanged finds the lines and properties a rule moved', () => {
  const a = { product: 'p', unitTotal: '10.00', lines: [{ id: 'base', amount: '10.00' }], properties: [{ id: 'w', value: 1, visible: true }, { id: 'h', value: 2, visible: true }], components: [] };
  const b = { ...a, unitTotal: '12.50', lines: [{ id: 'base', amount: '10.00' }, { id: 'opt', amount: '2.50' }], properties: [{ id: 'w', value: 5, visible: true }, { id: 'h', value: 3, visible: true }] };
  const c = whatChanged(a, b, '/w');
  assert.equal(c.unitDelta, '2.50');
  assert.deepEqual([...c.changed], ['/opt']);
  assert.deepEqual([...c.props], ['/h'], 'the property the user edited is excluded');
  assert.equal(whatChanged(a, { ...b, product: 'q' }).unitDelta, null);
});
test('search: finds products by label and by option, labels first', async () => {
  const p = await assemblePackage(example('window'));
  const idx = buildSearchIndex(p.tariff, 'en');
  assert.ok(searchProducts(idx, 'roller')[0].id.length > 0);
  const viaOption = searchProducts(idx, 'frosted');
  assert.ok(viaOption.length > 0 && viaOption[0].via);
  assert.deepEqual(searchProducts(idx, 'zzzz nothing'), []);
  assert.equal(searchProducts(idx, 'ROLLER')[0].id, searchProducts(idx, 'roller')[0].id, 'case and accents do not matter');
});
test('colour: hex, RAL data and RAL in a label give swatches; plain labels none', () => {
  assert.equal(swatchOf({ hex: '#383e42' }, { id: 'x', label: 'X' }), '#383e42');
  assert.equal(swatchOf({ data: { ral: 7016 } }, { id: 'x', label: 'X' }), '#383e42');
  assert.equal(swatchOf({}, { id: 'a', label: 'Anthracite grey RAL 7016' }), '#383e42');
  assert.equal(swatchOf({}, { id: 'a', label: 'Oak' }), null);
  assert.equal(colourOf({ ral: '9016' }), '#f6f6f6');
  assert.equal(colourOf('ral9016'), '#f6f6f6');
  assert.equal(colourOf('javascript:alert(1)'), null);
});

// ---- engine adapter ----
test('engine: opens in phases and evaluates like the interpreter', async () => {
  const seen = [];
  const r = await openPackage(example('pergola'), { onProgress: (phase) => { if (!seen.includes(phase)) seen.push(phase); } });
  assert.deepEqual(seen, ['reading', 'validating', 'compiling', 'indexing', 'ready'].filter((x) => seen.includes(x)));
  assert.ok(seen.includes('reading') && seen.includes('ready'));
  assert.equal(r.summary.valid, true);
  const res = r.engine.evaluate(r.engine.tariff, freshInput('bioclim_px', {}, r.summary));
  assert.equal(res.unitTotal, '8310.00');
  const report = runAllCases(r.engine.tariff, r.pkg.cases);
  assert.equal(report.failed, 0);
});
test('engine: an invalid tariff opens without an engine evaluation and lists its errors', async () => {
  const r = await openPackage(new Map([['tariff.json', enc({ oqf: '0.1', tariff: { id: 'x', version: '1' }, products: { p: { properties: [{ id: 'a', type: 'bogus' }] } } })]]));
  assert.equal(r.summary.valid, false);
  assert.ok(r.summary.errors.length > 0);
});

// ---- second design pass ----
import { shapeOf, shapePictogram } from '../src/pictogram.js';
test('controls: up to 12 values are tiles, more are a picker', () => {
  const mk = (n) => ({ id: 'p', type: 'choice', visible: true, origin: 'default', value: 'v0', allowed: null, values: Array.from({ length: n }, (_, i) => ({ id: `v${i}`, label: `V${i}` })) });
  assert.equal(controlOf(mk(2)).kind, 'tiles');
  assert.equal(controlOf(mk(12)).kind, 'tiles');
  assert.equal(controlOf(mk(13)).kind, 'select');
});
test('pictogram: box shapes are recognised and drawn', () => {
  assert.equal(shapeOf('half_round', 'Half-round'), 'half-round');
  assert.equal(shapeOf('chamfered', ''), 'chamfered');
  assert.equal(shapeOf('round', 'Round'), 'round');
  assert.equal(shapeOf('sq', 'Square'), 'square');
  assert.equal(shapeOf('white', 'White'), null);
  assert.match(shapePictogram('chamfered', { hex: '#ccc' }), /^<svg/);
});
test('model: the "from" evaluation and a price delta work on the showcase packages', async () => {
  const { openPackage } = await import('../src/engine.js');
  const r = await openPackage(folder(join(SPEC, 'examples', 'showcase')));
  assert.equal(r.summary.valid, true);
  const base = freshInput('rs_comfort', {}, r.summary);
  const a = r.engine.evaluate(r.engine.tariff, base);
  const b = r.engine.evaluate(r.engine.tariff, { ...base, values: { colour: 'jet_black' } });
  assert.match(decimalDiff(a.unitTotal, b.unitTotal) ?? '', /^-?\d+(\.\d+)?$/);
  assert.equal(runAllCases(r.engine.tariff, r.pkg.cases).failed, 0);
});

// ---- assembly (spec section 6, 12.4): the instances are shown under their parent with the word of their assembly ----
test('model: the form of a window carries the assembly of its shutter, and the words exist in both interface languages', async () => {
  const p = await assemblePackage(example('window'));
  const v = evaluateView(p.tariff, { product: 'pvc_2', values: { width: 1800, height: 1400 }, components: { shutter: [{ product: 'rs_box', values: { motor: 'radio' }, quantity: 2 }] } });
  assert.equal(v.error, undefined);
  const shutter = v.form.components.find((c) => c.id === 'shutter');
  assert.equal(shutter.assembly, 'integrated');
  assert.equal(shutter.instances[0].quantity, 2); // per unit of the parent
  // the unit total of the window is its own lines plus the total of the shutter: one article
  const own = v.result.lines.filter((l) => l.kind !== 'eco').reduce((s, l) => s + Number(l.amount), 0);
  assert.equal(v.result.unitTotal, (own + Number(v.result.components[0].instances[0].total)).toFixed(2));
  for (const a of ['integrated', 'supplied']) {
    for (const key of [`sum.assembly.${a}`, `sum.assemblyTitle.${a}`]) assert.ok(EN[key] && FR[key], key);
  }
  assert.equal(FR['sum.assembly.integrated'], 'intégré');
});
