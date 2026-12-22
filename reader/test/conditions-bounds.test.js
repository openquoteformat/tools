// 0.3 corrections I4: a discount of conditions is from 0 to 100, a coefficient is above 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyConditions, evaluate, validateConditions } from '../src/index.js';
import { load } from './corrections-helpers.js';

const cond = (discounts, coefficient) => ({ oqf: '0.3', supplier: 's', codes: { std: { discounts, coefficient } } });

test('the bounds of conditions, in validation and in pricing', () => {
  const t = load();
  const result = evaluate(t, { product: 'awning' });
  for (const [d, c] of [[['150'], '2'], [['-1'], '2'], [[100.01], '2'], [['5'], '0'], [['5'], '-2']]) {
    assert.equal(validateConditions(cond(d, c)).valid, false, `${d} ${c}`);
    assert.throws(() => applyConditions(t, result, cond(d, c)), /discount|coefficient/);
  }
  // a code no line uses is checked too
  assert.throws(() => applyConditions(t, result, { oqf: '0.3', supplier: 's', codes: { other: { discounts: ['150'] } } }), /discount/);
  for (const [d, c] of [[['0'], '0.0001'], [['100'], '1'], [[], undefined]]) {
    assert.equal(validateConditions(cond(d, c)).valid, true, `${d} ${c}`);
    assert.doesNotThrow(() => applyConditions(t, result, cond(d, c)));
  }
});
