// The scenarios of spec/examples/supplier-agreements: supplier agreements applied to the results of the package (Part 1 section 13.1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyConditions, evaluate, evaluateBasket, loadTariff, validateAgreement } from '../src/index.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'spec', 'examples', 'supplier-agreements');
const json = (f) => JSON.parse(readFileSync(join(DIR, f), 'utf8'));
const tariff = loadTariff(join(DIR, 'tariff.json'));
const conditions = json('conditions.json');
const scenarios = json('scenarios.json');

/** [purchase, sale] of each line of a priced item or basket (a dealer line has no sale). */
const amounts = (lines) => Object.fromEntries(lines.map((l) => [l.id, [l.purchase, l.sale]]));
const benefitsOf = (l) => (l.benefits ?? []).map((b) => `${b.advantage} ${b.status}${b.reason ? ` ${b.reason}` : ''}`);

test('the agreements of the package are valid against its tariff', () => {
  for (const f of ['be-autumn-2026', 'loyalty-2026', 'client-d0042', 'salon-2026', 'gold-2026']) {
    const v = validateAgreement(json(`agreements/${f}.json`), tariff);
    assert.deepEqual(v.errors, [], f);
    assert.deepEqual(v.warnings, [], f);
  }
});

for (const s of scenarios.scenarios) {
  test(`scenario ${s.id}`, () => {
    const result = Array.isArray(s.input.items) ? evaluateBasket(tariff, s.input) : evaluate(tariff, s.input);
    const priced = applyConditions(tariff, result, s.conditions === false ? null : conditions, { ...s.context, agreements: s.agreements.map((n) => json(`agreements/${n}.json`)) });
    const e = s.expect;
    const own = Array.isArray(s.input.items) ? priced.lines : priced.lines;
    for (const [id, [p, sale]] of Object.entries(e.lines)) {
      const got = amounts(own)[id];
      assert.deepEqual(got, [p, sale], `line ${id}`);
    }
    (e.items ?? []).forEach((it, i) => {
      for (const [id, [p, sale]] of Object.entries(it.lines)) assert.deepEqual(amounts(priced.items[i].lines)[id], [p, sale], `item ${i} line ${id}`);
    });
    assert.equal(priced.purchaseTotal, e.purchaseTotal, 'purchaseTotal');
    assert.equal(priced.saleTotal, e.saleTotal, 'saleTotal');
    for (const [id, list] of Object.entries(e.benefits ?? {})) assert.deepEqual(benefitsOf(own.find((l) => l.id === id)), list, `benefits of ${id}`);
    for (const [id, vis] of Object.entries(e.visible ?? {})) assert.deepEqual((own.find((l) => l.id === id).benefits ?? []).filter((b) => b.visibility === 'customer').map((b) => b.advantage), vis, `visible benefits of ${id}`);
    for (const [id, want] of Object.entries(e.agreements ?? {})) {
      const { id: _i, version: _v, appliedOn: _a, ...got } = priced.agreements.find((a) => a.id === id);
      assert.deepEqual(got, want, `agreement ${id}`);
    }
  });
}
