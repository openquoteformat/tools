// Restrictions of the dealer conditions (Part 1 section 13.3) and dated conditions (section 13): evaluation, listing, basket,
// compiled mode, refusals and rule 13. The conformance cases are in spec/conformance/0.1/valid/dealer-restrictions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyConditions, compileTariff, evaluate, evaluateBasket, listForMarket, loadTariff, validateConditions, EvaluationError } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const CONF = join(here, '..', '..', '..', 'spec', 'conformance', '0.1');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const tariff = loadTariff(join(CONF, 'valid', 'dealer-restrictions', 'tariff.json'));
const cases = json(join(CONF, 'valid', 'dealer-restrictions', 'cases.json')).cases;
const conditions = cases[0].conditions; // the conditions shared by the cases
const date = '2026-06-15';

const restrictedOf = (r) => r.messages.filter((m) => m.code === 'restricted').map((m) => `${m.restriction} ${m.severity}`);

test('13.3 the conditions of the conformance cases are valid against their tariff', () => {
  const v = validateConditions(conditions, tariff);
  assert.deepEqual(v.errors, []);
});

test('13.3 without conditions nothing is restricted (the result is that of section 12)', () => {
  const r = evaluate(tariff, { product: 'awning', values: { operation: 'radio', color: 'wood', led: true } });
  assert.equal(r.status, 'ok');
  assert.equal(r.unitTotal, '1820.00'); // 1000 + 450 + 120 + 250
  assert.equal(r.properties.some((p) => p.restrictions), false);
});

test('13.3 conditions with no restriction change nothing in the evaluation', () => {
  const plain = { oqf: '0.1', supplier: 'veltra', codes: { std: { discounts: ['40'], coefficient: '2' } } };
  const input = { product: 'awning', values: { operation: 'radio' } };
  assert.deepEqual(evaluate(tariff, input, { conditions: plain }), evaluate(tariff, input));
});

test('13.3 the listing: hidden product left out, blocked range listed unavailable with its restriction', () => {
  const fr = listForMarket(tariff, 'FR', { conditions, date });
  assert.deepEqual(fr.ranges.map((r) => [r.id, r.available, r.products.map((p) => p.id)]), [['awnings', true, ['awning']], ['screens', true, ['zip_screen']]]);
  const be = listForMarket(tariff, 'BE', { conditions, date, language: 'fr' });
  const screens = be.ranges.find((r) => r.id === 'screens');
  assert.equal(screens.available, false);
  assert.equal(screens.restriction.restriction, 'screens-be');
  assert.equal(screens.restriction.text, 'Les screens ne sont pas vendus en Belgique par ce revendeur.');
  assert.equal(screens.products[0].available, false);
  assert.equal(screens.products[0].restriction.mode, 'block');
  // without conditions, the listing is that of the markets alone
  assert.deepEqual(listForMarket(tariff, 'BE').ranges.map((r) => r.products.length), [2, 1]);
});

test('13.3 several documents: their restrictions add up, the strictest mode wins', () => {
  const dealer = { oqf: '0.1', supplier: 'veltra', codes: {}, restrictions: [{ id: 'own-anthracite', target: { property: 'color', value: 'anthracite' }, mode: 'hide', by: 'dealer' }] };
  const r = evaluate(tariff, { product: 'awning' }, { conditions: [conditions, dealer], date });
  const color = r.properties.find((p) => p.id === 'color');
  assert.deepEqual(color.allowed, ['white']); // the warning of the program is overruled by the dealer's own hide
  assert.deepEqual(color.restrictions.map((x) => `${x.value} ${x.restriction} ${x.mode}`), ['anthracite own-anthracite hide', 'wood no-wood hide']);
});

test('13.3 a restriction of a product also reaches its instances in a component', () => {
  const d = JSON.parse(JSON.stringify(tariff.document));
  d.products.awning.components = [{ id: 'side', label: 'Side screen', accepts: ['zip_screen'], min: 0, max: 1 }];
  const t2 = loadTariff(d);
  const r = evaluate(t2, { product: 'awning', market: 'BE', values: { color: 'white' }, components: { side: [{ product: 'zip_screen' }] } }, { conditions, date });
  assert.equal(r.components[0].instances[0].status, 'blocked');
  assert.deepEqual(restrictedOf(r.components[0].instances[0]), ['screens-be error']);
  assert.equal(r.status, 'blocked'); // a blocked instance blocks its parent (section 11.2)
});

test('13.3 a basket applies the restrictions to each item', () => {
  const b = evaluateBasket(tariff, { items: [{ product: 'awning', values: { color: 'white' } }, { product: 'awning_xl' }] }, { conditions, date });
  assert.equal(b.items[0].status, 'ok');
  assert.equal(b.items[1].status, 'blocked');
  assert.equal(b.items[1].hidden, true);
});

test('13.3 the compiled mode gives the same results', async () => {
  const ct = await compileTariff(tariff);
  for (const c of cases) {
    const options = { conditions: c.conditions, date: c.context?.date };
    assert.deepEqual(ct.evaluate(c.input, options), evaluate(tariff, c.input, options), c.id);
  }
});

test('13.3 refusals: another supplier, invalid conditions, a period without a date', () => {
  const other = { ...conditions, supplier: 'other' };
  assert.throws(() => evaluate(tariff, { product: 'awning' }, { conditions: other, date }), (e) => e instanceof EvaluationError && /supplier 'other'/.test(e.message));
  const bad = { ...conditions, restrictions: [{ id: 'x', target: {}, mode: 'block' }] };
  assert.throws(() => evaluate(tariff, { product: 'awning' }, { conditions: bad, date }), /invalid conditions: restrictions\[0\]\.target/);
  assert.throws(() => evaluate(tariff, { product: 'awning' }, { conditions }), /'screens-winter' has a period: the program must give the date/);
  assert.throws(() => listForMarket(tariff, 'FR', { conditions }), /must give the date/);
});

test('13.3 a restriction that names another tariff does not apply; one that names this tariff must name what exists', () => {
  const elsewhere = { oqf: '0.1', supplier: 'veltra', codes: {}, restrictions: [{ id: 'x', tariff: 'veltra_pergolas', target: { product: 'awning' }, mode: 'hide' }] };
  assert.equal(evaluate(tariff, { product: 'awning' }, { conditions: elsewhere }).status, 'ok');
  // without `tariff`, a name that this tariff does not have is not an error: the document may serve several tariffs of the supplier
  const shared = { oqf: '0.1', supplier: 'veltra', codes: {}, restrictions: [{ id: 'x', target: { product: 'pergola' }, mode: 'hide' }] };
  assert.equal(evaluate(tariff, { product: 'awning' }, { conditions: shared }).status, 'ok');
  assert.equal(validateConditions({ ...shared, restrictions: [{ ...shared.restrictions[0], tariff: 'veltra_shades' }] }, tariff).valid, false);
});

test('13 dated conditions: a date outside validFrom-validTo is refused, never applied quietly', () => {
  const r = evaluate(tariff, { product: 'zip_screen' });
  const c = { oqf: '0.1', supplier: 'veltra', validFrom: '2026-01-01', validTo: '2026-12-31', codes: { std: { discounts: ['40'], coefficient: '2' } } };
  assert.equal(applyConditions(tariff, r, c, { date: '2026-12-31' }).purchaseTotal, '480.00'); // both ends included
  assert.throws(() => applyConditions(tariff, r, c, { date: '2027-01-01' }), /not in force on 2027-01-01/);
  assert.equal(applyConditions(tariff, r, c).purchaseTotal, '480.00'); // without a date, the program has chosen them
});

test('rule 13: every wrong conditions document of the conformance suite is refused', () => {
  const dir = join(CONF, 'invalid-conditions');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 10);
  for (const f of files) {
    const v = validateConditions(json(join(dir, f)), tariff);
    assert.equal(v.valid, false, f);
  }
});
