// The documents of a dealer (Part 5): products, names, signature, sale prices, what is said when something is not applied, and the check.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from '../src/build.js';
import { check } from '../src/check.js';
import { loadReader, open } from '../src/node.js';
import { brandColors, contrast } from '../src/colors.js';
import { optionProblems, optionValues } from '../src/options.js';
import { DEALER_LANGUAGES, DICTIONARIES } from '../src/strings.js';
import { hasSpec, pkgDir, amounts } from './support.js';
import { cleanup, copyExample, mkdir } from './pkg-helpers.js';

after(cleanup);
const skip = !hasSpec, reader = await loadReader(), DATE = '2026-12-22';
const conditions = [{ oqf: '0.4', layer: 'dealer', supplier: 'demo', codes: { '*': { discounts: ['40', '5'], coefficient: '2.1' } } }];
const company = { name: 'Northern Gates', address: '12 Workshop Street\nExampleton', phone: '+44 20 7946 0000', legal: [{ label: 'Company number', value: '00000000' }] };
const edition = (more = {}) => ({ oqf: '0.4', tariff: { id: 'demo_shutters' }, ...more });
const make = async (o = {}) => { const out = mkdir(), r = await build({ package: pkgDir('roller-shutter'), out, conditions, company, date: DATE, edition: edition(), ...o }); return { ...r, out, text: r.html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]*>/g, ' ') }; };
const SUPPLIER = JSON.parse(skip ? '{}' : fs.readFileSync(path.join(pkgDir('roller-shutter'), 'tariff.json'), 'utf8')).supplier?.name;

test('translations: every product is shown in the language of its catalogue (Part 1 §2.8), and no amount changes', { skip }, async () => {
  const pkg = reader.loadTariff(pkgDir('showcase')), T = pkg.document.tariff;
  for (const language of ['de', 'fr', 'fr-BE']) {
    const { api } = await open(pkgDir('showcase'), { language });
    for (const id of api.tariff.ids()) assert.equal(api.tariff.info(id).label, reader.labelText(pkg.document.products[id].label, language, T.defaultLanguage, 'simple', T.languages, { catalogues: pkg.catalogues, key: `products.${id}.label` }), `${id} in ${language}`);
  }
  const { api } = await open(pkgDir('showcase'), { language: 'de' }); assert.equal(api.tariff.info('win_basic').label, 'Fenster Essential, 1 Flügel');
});

test('sale prices: every cell is the list price with the discounts and the coefficient, line by line, to the cent', { skip }, async () => {
  const list = await make({ edition: edition({ print: { prices: 'list' } }) }), sale = await make();
  const cells = (h) => amounts(h).filter((a) => a['data-x']).map((a) => a['data-amount']), a = cells(list.html), b = cells(sale.html), half = (n, d) => (2n * n + d) / (2n * d);
  assert.ok(a.length > 40); assert.equal(a.length, b.length);
  a.forEach((x, i) => assert.equal(BigInt(b[i].replace('.', '')), half(half(BigInt(x.replace('.', '')) * 60n * 95n, 10000n) * 21n, 10n), `${x} -> ${b[i]}`));
  assert.match(sale.html, /<html data-oqf-prices="sale"/); assert.match(list.html, /<html data-oqf-prices="list"/);
  for (const f of fs.readdirSync(sale.out).filter((x) => /\.(html|json)$/.test(x))) assert.doesNotMatch(fs.readFileSync(path.join(sale.out, f), 'utf8'), /purchase|discount|coefficient|2\.1\b/i, `rule E2 in ${f}`);
  assert.doesNotMatch(sale.text, /38[.,]00/, 'the rate per m² of the insect screen is a list price: not printed'); assert.match(list.text, /38\.00/);
});

test('the check replays the sale prices with the conditions, and refuses to conclude without them', { skip }, async () => {
  const r = await make(), html = path.join(r.out, 'dealer.html'), good = await check({ package: pkgDir('roller-shutter'), html, edition: edition(), conditions, company, date: DATE });
  assert.equal(good.ok, true, JSON.stringify(good.report.replay.mismatches.slice(0, 2))); assert.ok(good.report.replay.amounts > 50);
  const other = await check({ package: pkgDir('roller-shutter'), html, edition: edition(), conditions: [{ ...conditions[0], codes: { '*': { discounts: ['41'], coefficient: '2' } } }], company, date: DATE }); assert.equal(other.ok, false); assert.ok(other.report.replay.mismatches.length > 50);
  const without = await check({ package: pkgDir('roller-shutter'), html }); assert.equal(without.ok, false); assert.ok(without.report.errors.includes('conditions-missing'));
});

test('without conditions, the list prices are printed and said to be list prices', { skip }, async () => {
  const r = await make({ conditions: undefined }); assert.equal(r.report.edition.prices, 'list'); assert.match(r.text, /List prices of the manufacturer/); assert.ok(r.report.edition.notes.some((n) => n.code === 'list-prices'));
});

test('no price: no amount, and no element that would hold one', { skip }, async () => {
  const r = await make({ edition: edition({ print: { prices: 'none' } }) }); assert.doesNotMatch(r.html, /data-amount="|class="[^"]*oqf-(price|grid)\b|data-oqf-prices|\d €/); assert.match(r.text, /37 mm slats/);
});

test('who signs: blocked, declared, allowed by the supplier, neutral', { skip }, async () => {
  const sign = (signature, more = {}) => edition({ identity: { signature, ...more } }), declaration = { date: DATE, company: company.name };
  const both = await make({ edition: sign('dealer') }); assert.equal(both.report.edition.signature, 'both'); assert.ok(both.text.includes(SUPPLIER) && both.text.includes(company.name)); assert.ok(both.report.edition.notes.some((n) => n.code === 'signature'), 'it is said');
  const names = { en: { 'tariff.label': 'Comfort collection' } };
  const white = await make({ edition: { ...sign('dealer', { declaration }), names } }); assert.ok(!white.html.includes(SUPPLIER)); assert.ok(white.text.includes(company.name)); assert.deepEqual(white.report.errors, []);
  const byConditions = await make({ edition: { ...sign('dealer'), names }, conditions: [{ oqf: '0.4', supplier: 'demo', whiteLabel: 'allowed', codes: {} }, ...conditions] }); assert.equal(byConditions.report.edition.right, 'allowed'); assert.ok(!byConditions.html.includes(SUPPLIER));
  const neutral = await make({ edition: { ...sign('neutral', { declaration }), names } }); for (const x of [SUPPLIER, company.name, company.phone, 'Exampleton', '00000000']) assert.ok(!neutral.html.includes(x), x); assert.deepEqual(neutral.report.errors, []);
  const leak = await make({ edition: { ...sign('dealer', { declaration }), names, print: { options: { terms: `Made by ${SUPPLIER.toUpperCase()}` } } } }); assert.equal(leak.report.edition.names_left[0].text, SUPPLIER); assert.ok(leak.report.errors.some((e) => /E12/.test(e.message)));
  const checked = await check({ package: pkgDir('roller-shutter'), html: path.join(leak.out, 'dealer.html'), edition: leak.report && { ...sign('dealer', { declaration }), names }, conditions, company, date: DATE }); assert.equal(checked.ok, false); assert.equal(checked.report.names_left.length, 1);
});

test('the network comes first, the dealer under it', { skip }, async () => {
  const r = await make({ edition: edition({ identity: { network: { name: 'Horizon Network' } } }) }); assert.ok(r.text.indexOf('Horizon Network') < r.text.indexOf(company.name)); assert.ok(r.text.includes(SUPPLIER));
});

test('favourites, a range, a product and a value left out: what is printed, and what is said', { skip }, async () => {
  const heads = (r) => [...r.html.matchAll(/<article class="item" id="p-([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(heads(await make({ edition: edition({ marks: [{ target: { product: 'vr_alu46' }, uses: ['favorite'] }], print: { content: 'favorites' } }) })), ['vr_alu46']);
  assert.deepEqual(heads(await make({ edition: edition({ marks: [{ target: { range: 'renovation' }, uses: ['print'] }, { target: { product: 'vr_alu37' }, uses: ['omit'] }], print: { content: 'marked' } }) })), ['vr_alu46']);
  const r = await make({ edition: edition({ marks: [{ target: { property: 'operation', value: 'solar' }, uses: ['omit'] }, { target: { property: 'insect_screen' }, uses: ['omit'] }] }) });
  const body = r.text.slice(0, r.text.indexOf('Other options exist')), note = r.text.slice(r.text.indexOf('Other options exist')); assert.doesNotMatch(body, /Solar|insect screen/i); assert.match(note, /Solar/); assert.match(note, /insect screen/i); assert.deepEqual(r.report.errors, []);
  await assert.rejects(make({ edition: edition({ print: { content: 'favorites' } }) }), /nothing is left to print/);
});

test('a favourite and a name chosen in the viewer are those that print: one settings file for both', { skip }, async () => {
  const V = await import('../../viewer-html/src/edition.js'), tariff = reader.loadTariff(pkgDir('roller-shutter')); let e = V.toggleMark(V.editionFor(null, 'demo_shutters'), tariff, 'vr_alu46', 'favorite'); e = V.rename(e, 'en', V.keyOf.product('vr_alu46'), 'Comfort 46'); e = { ...V.seen(e, tariff), print: { content: 'favorites' } };
  const settings = { ...V.withEdition(null, 'demo_shutters', e), company, conditions: { demo: conditions } }, r = await make({ edition: undefined, conditions: undefined, company: undefined, settings });
  assert.deepEqual([...r.html.matchAll(/<article class="item" id="p-([^"]+)"/g)].map((m) => m[1]), ['vr_alu46']); assert.ok(r.text.includes('Comfort 46')); assert.equal(r.report.edition.prices, 'sale');
});

test('names: the ones of the dealer first, in any language, and never in an evaluation', { skip }, async () => {
  const names = { fr: { 'products.vr_alu37.label': 'Volet Confort 37', 'blocks.vr_common.properties.operation.values.radio.label': 'Télécommande Confort' } };
  const en = await make({ language: 'en', edition: edition({ names }) }), plain = await make({ language: 'en' });
  assert.ok(en.text.includes('Volet Confort 37') && en.text.includes('Télécommande Confort')); assert.ok(!en.text.includes('Alu 37 roller shutter')); assert.deepEqual(amounts(en.html).map((a) => a['data-amount']), amounts(plain.html).map((a) => a['data-amount']));
});

test('every page says where it comes from (rule E4); a text of the dealer is never code (rule E10)', { skip }, async () => {
  const ref = reader.tariffContentSha256(pkgDir('roller-shutter')).slice(0, 8), evil = '"} </style><script>alert(1)</script>\n{{ 1 | plus: 1 }}';
  const r = await make({ edition: edition({ print: { options: { title: evil, terms: evil, watermark: evil } } }) });
  assert.match(r.html.match(/@bottom-left \{ content: "([^"]*)"/)[1], new RegExp(`2026\\.1.*${ref}`)); assert.doesNotMatch(r.html, /<script/); assert.equal((r.html.match(/<\/style>/g) ?? []).length, 1); assert.match(r.text, /\{\{ 1 \| plus: 1 \}\}/);
});

test('a model of the supplier ignores a part of an edition: it is said, not hidden', { skip }, async () => {
  const r = await make({ model: 'price-list', edition: edition({ marks: [{ target: { product: 'vr_alu46' }, uses: ['favorite'] }], print: { content: 'favorites' } }) });
  const codes = r.report.edition.notes.map((n) => n.code); for (const c of ['source', 'brand', 'products']) assert.ok(codes.includes(c), c); assert.ok(r.report.errors.some((e) => /E4/.test(e.message)));
  const u = await make({ edition: edition({ print: { model: 'unknown-model', options: { nothing: true } } }) }); assert.ok(['model', 'options'].every((c) => u.report.edition.notes.some((n) => n.code === c)));
});

test('a package given with an edition: applied; refused when it is badly made; ignored on demand', { skip }, async () => {
  const pkg = copyExample('roller-shutter'), m = path.join(pkg, 'manifest.json'), write = (e, listed = true) => { fs.mkdirSync(path.join(pkg, 'edition'), { recursive: true }); const t = JSON.stringify(e); fs.writeFileSync(path.join(pkg, reader.EDITION_FILE), t); const j = JSON.parse(fs.readFileSync(m, 'utf8')); j.modules = [...new Set([...(j.modules ?? []), 'edition'])]; j.files = [...j.files.filter((f) => f.path !== reader.EDITION_FILE), ...(listed ? [{ path: reader.EDITION_FILE, sha256: reader.sha256HexSync(Buffer.from(t)) }] : [])]; fs.writeFileSync(m, JSON.stringify(j)); };
  write({ ...edition({ names: { en: { 'products.vr_alu37.label': 'Given name' } } }), company: { name: 'The sender' } });
  const o = { package: pkg, edition: undefined, company: undefined, conditions: undefined }, r = await make(o); assert.ok(r.text.includes('Given name') && r.text.includes('The sender'));
  assert.ok((await make({ ...o, company })).text.includes(company.name), 'the company of the user signs'); assert.equal((await make({ ...o, edition: false, model: 'price-list' })).report.edition, undefined);
  write(edition({ tariff: { id: 'other' } })); await assert.rejects(make(o), /rule E8/);
});

test('options of a model: a wrong declaration is refused; a useless option has its default; texts by language', () => {
  const o = (x) => ({ options: [{ id: 'a', type: 'boolean', label: 'A', default: true }, { id: 'b', type: 'text', label: 'B', visibleWhen: { a: [true] }, ...x }] });
  assert.deepEqual(optionProblems(o({})), []); for (const x of [{ type: 'script' }, { visibleWhen: { z: [1] } }, { visibleWhen: { b: [''] } }, { id: 'a' }, { group: 'g' }]) assert.ok(optionProblems(o(x)).length, JSON.stringify(x));
  const lookup = (t) => Object.values(t)[0];
  assert.deepEqual(optionValues(o({}), { options: { a: false, b: 'x', c: 1 } }), { values: { a: false, b: '' }, unused: ['c'] });
  const v = (language, print) => optionValues(o({}), print, (t) => t[language.slice(0, 2)] ?? lookup(t), language).values.b;
  assert.equal(v('fr-BE', { options: { b: 'en' }, texts: { fr: { b: 'fr' } } }), 'fr'); assert.equal(v('en', { options: { b: 'en' }, texts: { fr: { b: 'fr' } } }), 'en'); assert.equal(v('en', { texts: { fr: { b: 'fr' } } }), 'fr');
});

test('any two colours give readable texts (Part 5 §9.5)', () => {
  for (let i = 0; i < 400; i++) { const c = () => '#' + Math.floor(Math.abs(Math.sin(i * 7.3 + (i % 2 ? 1 : 5))) * 0xffffff).toString(16).padStart(6, '0'), primary = c(), v = brandColors({ primary, secondary: c() }).variables; for (const [a, b] of [[v['--oqf-title-color'], '#ffffff'], [v['--oqf-accent-color'], '#ffffff'], [v['--oqf-brand-on-primary'], primary], [v['--oqf-brand-on-soft'], v['--oqf-grid-head-bg']]]) assert.ok(contrast(a, b) >= 4.5, `${a} on ${b}`); }
});

test('the language of the tariff when the edition names none; no text left in another language, no example promised', { skip }, async () => {
  const pkg = pkgDir('showcase'), t = JSON.parse(fs.readFileSync(path.join(pkg, 'tariff.json'), 'utf8')), e = (print) => ({ oqf: '0.4', tariff: { id: t.tariff.id }, print: { prices: 'list', ...print } }), o = { package: pkg, conditions: undefined };
  assert.match((await make({ ...o, edition: e({}) })).html, new RegExp(`<html[^>]*lang="${t.tariff.defaultLanguage}"`));
  const de = await make({ ...o, edition: e({ language: 'de' }) }); assert.match(de.text, /Weitere Produkte/); assert.doesNotMatch(de.text, /Other products|Included|article from|Rechenbeispiel|not for every/);
});

test('the fixed texts exist in every language', () => { for (const D of [DICTIONARIES, DEALER_LANGUAGES]) for (const [l, d] of Object.entries(D)) { assert.deepEqual(Object.keys(d).sort(), Object.keys(D.en).sort(), l); for (const k of Object.keys(d)) assert.deepEqual((d[k].match(/\{\w+\}/g) ?? []).sort(), (D.en[k].match(/\{\w+\}/g) ?? []).sort(), `${l}.${k}`); } });

// the example of 0.4 is in the sibling `spec` once its draft is merged, else in its working copy
const SPEC4 = ['spec', 'spec-0.4'].map((d) => path.resolve(pkgDir('showcase'), '../../..', d, 'examples')).find((d) => fs.existsSync(path.join(d, 'dealer-edition'))) ?? '', SHOWCASE = path.join(SPEC4, 'showcase'), EXAMPLE = path.join(SPEC4, 'dealer-edition'), example = (f) => JSON.parse(fs.readFileSync(path.join(EXAMPLE, `${f}.json`), 'utf8'));
test('the three documents of the example: products, names, logos, prices, and the check of each', { skip: !SPEC4 }, async () => {
  for (const [f, language, products, logos] of [['supplier', 'en', 4, 1], ['both', 'fr', 4, 2], ['white-label', 'de', 3, 1]]) {
    const settings = example(f), out = mkdir(), r = await build({ package: SHOWCASE, out, settings, language, date: DATE }), text = r.html.replace(/<style[\s\S]*?<\/style>/g, ' ');
    assert.equal([...r.html.matchAll(/<article class="item"/g)].length, products, f); assert.equal([...text.split('cover__title')[0].matchAll(/<img /g)].length, logos, `${f}: logos on the cover`);
    assert.equal(/Example Openings/.test(text), f !== 'white-label'); assert.equal(text.includes('205.88') || text.includes('205,88'), f !== 'supplier', 'the amount written by hand in the README');
    const c = await check({ package: SHOWCASE, html: path.join(out, 'dealer.html'), settings, language, date: DATE }); assert.equal(c.ok, true, `${f}: ${JSON.stringify(c.report.errors)}`);
  }
});

test('a charge of the supplier to its dealer is never "included" for the customer', { skip: !SPEC4 }, async () => {
  const settings = example('both'), of = (prices) => { const s = structuredClone(settings); s.editions.showcase.print.prices = prices; return build({ package: SHOWCASE, out: mkdir(), settings: s, date: DATE }); };
  for (const p of ['sale', 'none']) { const r = await of(p); assert.doesNotMatch(r.html, /Reinforced pallet|Extension brackets/, p); assert.match(r.report.edition.notes.find((n) => n.code === 'dealer-charges').message, /Reinforced pallet, Extension brackets/); }
  assert.match((await of('list')).html, /Extension brackets/);
});
