// Section 9.2, 9.3: "level" of a price form and percent ... of: "lower".
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/index.js';
import { errorsOf, fmt, withProduct } from './helpers.js';

const refused = (d, re) => { const e = fmt(errorsOf(d)); assert.match(e, re, e); };
const accepted = (d) => assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
const amounts = (r) => r.lines.map((l) => [l.id, l.amount]);

/** B (10 % of lower, level 1) is declared BEFORE A (20, level 0); C is 5 % of lower at level 2. */
const tariff = () => withProduct({
  properties: [
    { id: 'b', type: 'boolean', default: true, price: { percent: '10', of: 'lower', level: 1 } },
    { id: 'a', type: 'boolean', default: true, price: { amount: '20.00', level: 0 } },
    { id: 'c', type: 'boolean', default: true, price: { percent: '5', of: 'lower', level: 2 } },
  ],
  lines: [{ id: 'base', kind: 'base', price: { amount: '100.00' } }],
});
test('9.2 percent of lower: the lines of a strictly lower level, whatever the order of the properties', () => {
  const d = tariff();
  accepted(d);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(amounts(r), [['base', '100.00'], ['b', '12.00'], ['a', '20.00'], ['c', '6.60']]); // result order is unchanged by the levels
  assert.equal(r.unitTotal, '138.60');
  const noA = evaluate(d, { product: 'p', values: { a: false } });
  assert.deepEqual(amounts(noA), [['base', '100.00'], ['b', '10.00'], ['c', '5.50']]);
  const none = evaluate(d, { product: 'p', values: { a: false, b: false } });
  assert.deepEqual(amounts(none), [['base', '100.00'], ['c', '5.00']]);
});
test('9.2 lower: dealer lines count, a line omitted for zero counts as zero, an unavailable line makes the amount unavailable', () => {
  const d = withProduct({
    properties: [{ id: 'dl', type: 'boolean', default: true, lineVisibility: 'dealer', price: { amount: '10.00' } }, { id: 'z', type: 'boolean', default: true, price: { amount: '0' } }],
    lines: [{ id: 'base', kind: 'base', price: { amount: '100.00' } }, { id: 'pct', kind: 'fee', price: { percent: '10', of: 'lower', level: 1 } }],
  });
  assert.deepEqual(amounts(evaluate(d, { product: 'p' })), [['base', '100.00'], ['dl', '10.00'], ['pct', '11.00']]);
  const u = withProduct({
    properties: [{ id: 'n', type: 'number' }],
    lines: [{ id: 'base', kind: 'base', price: { amount: 'n' } }, { id: 'pct', kind: 'fee', price: { percent: '10', of: 'lower', level: 1 } }],
  });
  const r = evaluate(u, { product: 'p' });
  assert.deepEqual([r.status, r.unitTotal, r.messages.map((m) => m.on)], ['blocked', null, ['base', 'pct']]);
});
test('9.2 level: lines are computed by increasing level; a level on a value price and on a rate, grid and amount form', () => {
  const d = withProduct({
    properties: [{ id: 'c', type: 'choice', default: 'x', values: [{ id: 'x', price: { percent: '10', of: 'lower', level: 1 } }] }],
    lines: [{ id: 'base', kind: 'base', price: { rate: '5', quantity: '4', level: 0 } }],
  });
  accepted(d);
  assert.deepEqual(amounts(evaluate(d, { product: 'p' })), [['base', '20.00'], ['c', '2.00']]);
});
test('9.2 base, previous and listed ids keep their meaning; a line they need that has a higher level is not yet known: unavailable', () => {
  const ok = withProduct({ lines: [{ id: 'base', kind: 'base', price: { amount: '100.00' } }, { id: 'a', kind: 'fee', price: { amount: '10.00' } }, { id: 'p1', kind: 'fee', price: { percent: '10', of: 'previous' } }, { id: 'p2', kind: 'fee', price: { percent: '10', of: 'base' } }, { id: 'p3', kind: 'fee', price: { percent: '10', of: ['a'] } }] });
  assert.deepEqual(amounts(evaluate(ok, { product: 'p' })), [['base', '100.00'], ['a', '10.00'], ['p1', '11.00'], ['p2', '10.00'], ['p3', '1.00']]);
  const high = withProduct({ lines: [{ id: 'base', kind: 'base', price: { amount: '100.00' } }, { id: 'hi', kind: 'fee', price: { amount: '10.00', level: 1 } }, { id: 'p1', kind: 'fee', price: { percent: '10', of: 'previous' } }] });
  const r = evaluate(high, { product: 'p' });
  assert.deepEqual([r.unitTotal, r.messages.map((m) => m.on)], [null, ['p1']]);
  const fixed = withProduct({ lines: [{ id: 'base', kind: 'base', price: { amount: '100.00' } }, { id: 'hi', kind: 'fee', price: { amount: '10.00', level: 1 } }, { id: 'p1', kind: 'fee', price: { percent: '10', of: 'previous', level: 1 } }] });
  assert.deepEqual(amounts(evaluate(fixed, { product: 'p' })), [['base', '100.00'], ['hi', '10.00'], ['p1', '11.00']]);
});
test('rule 11: level is an integer from 0 to 9; of lower needs a level of at least 1; a listed line has no higher level', () => {
  for (const level of [-1, 10, 1.5, '1', true]) refused(withProduct({ lines: [{ id: 'l', kind: 'base', price: { amount: '1', level } }] }), /'level' is an integer from 0 to 9/);
  for (const level of [0, 9]) accepted(withProduct({ lines: [{ id: 'l', kind: 'base', price: { amount: '1', level } }] }));
  refused(withProduct({ lines: [{ id: 'l', kind: 'fee', price: { percent: '1', of: 'lower' } }] }), /needs a 'level' of at least 1/);
  refused(withProduct({ lines: [{ id: 'l', kind: 'fee', price: { percent: '1', of: 'lower', level: 0 } }] }), /needs a 'level' of at least 1/);
  refused(withProduct({ lines: [{ id: 'a', kind: 'fee', price: { amount: '1', level: 2 } }, { id: 'b', kind: 'fee', price: { percent: '1', of: ['a'], level: 1 } }] }), /higher level than this line/);
  accepted(withProduct({ lines: [{ id: 'a', kind: 'fee', price: { amount: '1', level: 1 } }, { id: 'b', kind: 'fee', price: { percent: '1', of: ['a'], level: 1 } }] }));
});
