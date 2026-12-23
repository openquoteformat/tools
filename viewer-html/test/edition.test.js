// The dealer's choices in the viewer (Part 5): favourites, names, settings file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTariff, markedBy, validateDealerSettings, validateEdition } from '../../reader/src/browser.js';
import { openPackage } from '../src/engine.js';
import { catalogueView, evaluateView, freshInput } from '../src/model.js';
import { buildSearchIndex, searchProducts } from '../src/search.js';
import { changesSince, editionFor, emptySettings, keyOf, kindOfDocument, nameLayers, readSettings, rename, seen, toggleMark, withEdition } from '../src/edition.js';
import { SPEC, folder } from './helpers.js';

const doc = JSON.parse(readFileSync(join(SPEC, 'examples/roller-shutter/tariff.json'), 'utf8')), tariff = loadTariff(doc), id = 'demo_shutters', blank = () => editionFor(null, id);
const favourites = (e) => [...markedBy(e, tariff).favorites];

test('a favourite: on, off, and out of a range that was marked as a whole', () => {
  let e = toggleMark(blank(), tariff, 'vr_alu46', 'favorite'); assert.deepEqual(favourites(e), ['vr_alu46']); assert.equal(validateEdition(e, tariff).valid, true);
  e = toggleMark(e, tariff, 'vr_alu46', 'favorite'); assert.deepEqual(e.marks, undefined);
  const omit = { target: { property: 'operation', value: 'solar' }, uses: ['omit'] };
  e = toggleMark({ ...blank(), marks: [{ target: { range: 'renovation' }, uses: ['favorite', 'print'] }, omit, { target: { product: 'gone' }, uses: ['favorite'] }] }, tariff, 'vr_alu37', 'favorite');
  assert.deepEqual(favourites(e), ['vr_alu46']); assert.deepEqual([...markedBy(e, tariff).marked].sort(), ['vr_alu37', 'vr_alu46'], 'the other use stays');
  assert.ok(e.marks.some((m) => JSON.stringify(m) === JSON.stringify(omit))); assert.ok(e.marks.some((m) => [m.target.product].flat().includes('gone')), 'a product that may come back is kept');
});

test('a name shows in the listing, the configurator, the search and the result; no amount changes', async () => {
  const r = await openPackage(folder(join(SPEC, 'examples/roller-shutter'))), base = r.engine.tariff;
  let e = rename(blank(), 'fr', keyOf.product('vr_alu37'), 'Volet Confort 37'); e = rename(e, 'fr', keyOf.range('renovation'), 'Ma rénovation'); assert.equal(validateEdition(e, base).valid, true);
  const layers = nameLayers(e, r.summary.languages, r.summary.defaultLanguage), shown = base.withCatalogues(layers);
  for (const language of ['fr', 'en']) for (const audience of ['technical', 'simple']) { // no English name: the French one still wins over the supplier's
    const c = catalogueView(shown, { language, market: null, audience }); assert.equal(c.ranges[0].label, 'Ma rénovation'); assert.equal(c.ranges[0].products[0].label, 'Volet Confort 37', `${language} ${audience}`);
    const input = { ...freshInput('vr_alu37', {}, r.summary), language }, a = evaluateView(base, input, { audience, evaluate: r.engine.evaluate }), b = evaluateView(shown, input, { audience, evaluate: (t, i) => r.engine.evaluate(t, i, { catalogues: layers }) });
    assert.equal(b.form.label, 'Volet Confort 37'); assert.equal(b.result.total, a.result.total);
  }
  assert.deepEqual(searchProducts(buildSearchIndex(shown, 'en'), 'confort').map((x) => x.id), ['vr_alu37']);
  assert.equal(rename(rename(e, 'fr', keyOf.product('vr_alu37'), ''), 'fr', keyOf.range('renovation'), ' ').names, undefined);
});

test('a price line with the label of its product takes its name; another line keeps its own', async () => {
  const base = (await openPackage(folder(join(SPEC, 'examples/showcase')))), t = base.engine.tariff, e = rename(editionFor(null, 'showcase'), 'fr', keyOf.product('door_light'), 'Fenêtre Confort'), layers = nameLayers(e, base.summary.languages, base.summary.defaultLanguage, t);
  const r = base.engine.evaluate(t, { ...freshInput('door_light', {}, base.summary), language: 'fr' }, { catalogues: layers }); assert.equal(r.lines.find((l) => l.kind === 'base').label, 'Fenêtre Confort');
  assert.ok(Object.keys(layers[0].messages).every((k) => /^products\.door_light\./.test(k)));
});

test('the settings file: read, joined, written in the official form; the rest of it is kept', () => {
  const full = { oqf: '0.4', company: { name: 'Northern Gates' }, conditions: { demo: [{ oqf: '0.4', layer: 'dealer', supplier: 'demo', codes: { '*': { discounts: ['40'] } } }] }, 'x-other': 1, editions: { other: { oqf: '0.4', tariff: { id: 'other' } } } };
  const r = readSettings(JSON.stringify(full)); assert.deepEqual(r.settings, full);
  const s = withEdition(r.settings, id, { ...seen(toggleMark(blank(), tariff, 'vr_alu37', 'favorite'), tariff), company: { name: 'The sender' } });
  assert.equal(validateDealerSettings(s).valid, true); assert.equal(s['x-other'], 1); assert.equal(s.company.name, 'Northern Gates'); assert.equal(s.editions[id].company, undefined); assert.ok(s.editions.other); assert.deepEqual(s.editions[id].tariff.products, ['vr_alu37', 'vr_alu46']);
  assert.ok(readSettings(JSON.stringify({ ...full, oqf: '0.5' })).error); assert.ok(readSettings(JSON.stringify({ ...full, editions: { a: { oqf: '0.4', tariff: { id: 'a' }, conditions: [] } } })).error);
  assert.equal(readSettings(JSON.stringify(doc)), null, 'a tariff is not a settings file'); assert.equal(readSettings('not json'), null); assert.equal(kindOfDocument({ oqf: '0.1', supplier: 'demo', codes: {} }), null);
  assert.deepEqual(Object.keys(readSettings(JSON.stringify({ oqf: '0.4', tariff: { id }, marks: [] }), emptySettings()).settings.editions), [id]);
});

test('the edition inside a package serves when the dealer has none; a new version of the tariff is told', () => {
  const inside = { oqf: '0.4', tariff: { id }, names: { en: { 'tariff.label': 'Given' } } }; assert.equal(editionFor(emptySettings(), id, inside), inside); assert.notEqual(editionFor(withEdition(null, id, blank()), id, inside), inside);
  assert.equal(changesSince(blank(), tariff), null);
  assert.deepEqual(changesSince({ ...blank(), tariff: { id, version: '2025.1', products: ['vr_alu37', 'gone'] }, marks: [{ target: { product: ['gone', 'vr_alu37'] }, uses: ['favorite'] }] }, tariff), { from: '2025.1', to: '2026.1', added: ['vr_alu46'], gone: ['gone'] });
});
