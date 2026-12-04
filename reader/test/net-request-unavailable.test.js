// Net lines (9, 13), the status on-request (10, 11.2), the message of an unavailable price (9.2), negative amounts (9.2),
// a number property at zero and the warning for a lump sum (9.1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyConditions, checkOrder, evaluate, loadTariff, validateTariff } from '../src/index.js';
import { doc, errorsOf, fmt, withProduct } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const SUITE = join(here, '..', '..', '..', 'spec', 'conformance', '0.1', 'valid');
const json = (...p) => JSON.parse(readFileSync(join(SUITE, ...p), 'utf8'));
const refused = (d, re) => { const e = fmt(errorsOf(d)); assert.match(e, re, e); };
const accepted = (d) => assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));

test('13 net lines: the discounts do not touch them, the coefficient does; hand-computed amounts of the suite', () => {
  const tariff = loadTariff(join(SUITE, 'net-lines', 'tariff.json'));
  const conditions = json('net-lines', 'conditions.json');
  const expected = json('net-lines', 'conditions-expected.json').cases;
  for (const c of json('net-lines', 'cases.json').cases) {
    const out = applyConditions(tariff, evaluate(tariff, c.input), conditions);
    const exp = expected[c.id];
    assert.deepEqual(Object.fromEntries(out.lines.map((l) => [l.id, [l.purchase, l.sale]])), exp.lines, c.id);
    assert.deepEqual([out.purchaseUnitTotal, out.saleUnitTotal, out.purchaseTotal, out.saleTotal], [exp.purchaseUnitTotal, exp.saleUnitTotal, exp.purchaseTotal, exp.saleTotal], c.id);
    assert.deepEqual(out.lines.filter((l) => l.net).map((l) => l.id), c.id === 'n1-plain' ? ['finish', 'transport'] : ['transport']);
  }
});
test('13 a net dealer line: purchase = amount, no sale; net on a rounding case', () => {
  const d = withProduct({ properties: [{ id: 'd', type: 'boolean', default: true, lineVisibility: 'dealer', net: true, price: '10.01' }], lines: [{ id: 'base', kind: 'base', net: true, price: '0.03' }] });
  const r = applyConditions(d, evaluate(d, { product: 'p' }), { oqf: '0.1', supplier: 's', codes: { '*': { discounts: ['50'], coefficient: '1.5' } } });
  assert.deepEqual(r.lines.map((l) => [l.id, l.purchase, l.sale ?? null]), [['base', '0.03', '0.05'], ['d', '10.01', null]]); // sale = round(0.03 x 1.5 = 0.045) = 0.05
});
test('9 net is a boolean on a line, a property and a value; the value wins; absent when false', () => {
  accepted(withProduct({ properties: [{ id: 'c', type: 'choice', net: true, values: [{ id: 'a', net: false, price: '1' }] }], lines: [{ id: 'base', kind: 'base', net: false, price: '1' }] }));
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', net: 'yes', price: '1' }] }), /net is a boolean/);
  refused(withProduct({ properties: [{ id: 'c', type: 'boolean', net: 1 }] }), /net is a boolean/);
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', net: 'x' }] }] }), /net is a boolean/);
  const d = withProduct({ lines: [{ id: 'base', kind: 'base', net: false, price: '1' }, { id: 'n', kind: 'fee', net: true, price: '1' }] });
  assert.deepEqual(evaluate(d, { product: 'p' }).lines.map((l) => Object.hasOwn(l, 'net')), [false, true]);
});
test('Part 2 §4: net is compared between the ordered result and the computed one', () => {
  const d = withProduct({ lines: [{ id: 'base', kind: 'base', net: true, price: '5' }] });
  const t = loadTariff(d);
  const input = { product: 'p', stage: 'order' };
  const result = evaluate(t, input);
  const order = (res) => ({ supplier: { id: 's' }, tariff: { id: 't', version: '1' }, items: [{ line: 1, input, result: res }] });
  assert.equal(checkOrder(t, order(result)).ok, true);
  const tampered = structuredClone(result);
  delete tampered.lines[0].net;
  const res = checkOrder(t, order(tampered));
  assert.equal(res.ok, false);
  assert.ok(res.issues.some((i) => /lines\.base\.net/.test(i.path)));
});

test('10 the effect request gives a message with the severity request; the status is blocked, else on-request, else ok', () => {
  const d = withProduct({ properties: [{ id: 'a', type: 'boolean' }, { id: 'b', type: 'boolean' }],
    rules: [{ id: 'ask', when: 'a', effect: 'request', message: 'ask' }, { id: 'no', when: 'b', effect: 'forbid', message: 'no' }, { id: 'w', when: 'false', effect: 'warn', message: 'w' }] });
  accepted(d);
  const st = (values) => { const r = evaluate(d, { product: 'p', values }); return [r.status, r.messages.map((m) => `${m.rule}:${m.severity}`)]; };
  assert.deepEqual(st({}), ['ok', []]);
  assert.deepEqual(st({ a: true }), ['on-request', ['ask:request']]);
  assert.deepEqual(st({ b: true }), ['blocked', ['no:error']]);
  assert.deepEqual(st({ a: true, b: true }), ['blocked', ['ask:request', 'no:error']]);
  refused(withProduct({ rules: [{ id: 'r', when: 'true', effect: 'ask', message: 'm' }] }), /effect is 'forbid', 'warn', 'info' or 'request'/);
});
test('11.2 step 8: an instance below that is on request makes the item on-request, an error below makes it blocked', () => {
  const d = doc((x) => {
    x.products.k = { label: 'K', properties: [{ id: 'a', type: 'boolean' }, { id: 'b', type: 'boolean' }], rules: [{ id: 'ask', when: 'a', effect: 'request', message: 'ask' }, { id: 'no', when: 'b', effect: 'forbid', message: 'no' }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
    x.products.p = { label: 'P', components: [{ id: 'c', accepts: ['k'], max: 3 }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  });
  const run = (...vals) => evaluate(d, { product: 'p', components: { c: vals.map((values) => ({ product: 'k', values })) } }).status;
  assert.deepEqual([run(), run({}), run({ a: true }), run({}, { a: true }), run({ a: true }, { b: true }), run({ b: true })], ['ok', 'ok', 'on-request', 'on-request', 'blocked', 'blocked']);
});
test('10.2 price-on-request has the severity request; the totals are null; Part 2 §3: an order needs the status ok', () => {
  const d = withProduct({ properties: [{ id: 'f', type: 'choice', default: 'x', values: [{ id: 'x', price: { onRequest: true } }] }], lines: [{ id: 'base', kind: 'base', price: '1' }] });
  const r = evaluate(d, { product: 'p', stage: 'order' });
  assert.deepEqual([r.status, r.unitTotal, r.total, r.messages.map((m) => [m.code, m.severity])], ['on-request', null, null, [['price-on-request', 'request']]]);
  const t = loadTariff(d);
  const res = checkOrder(t, { supplier: { id: 's' }, tariff: { id: 't', version: '1' }, items: [{ line: 1, input: { product: 'p', stage: 'order' }, result: r }] });
  assert.equal(res.ok, false);
  assert.ok(res.issues.some((i) => /cannot be ordered/.test(i.message)));
});

test('9.2 unavailable: the text of the price-unavailable message, placeholders allowed; the code does not change', () => {
  const d = withProduct({ properties: [{ id: 'w', type: 'number' }],
    lines: [{ id: 'base', kind: 'base', price: { amount: 'w * 2', unavailable: { en: 'Size {w} is not made', fr: 'Size not available' } } }, { id: 'fee', kind: 'fee', price: { rate: '1', quantity: 'w', unavailable: 'No fee' } }, { id: 'plain', kind: 'fee', price: 'w' }] });
  accepted(d);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.messages.map((m) => [m.code, m.on, m.text]), [['price-unavailable', 'base', 'Size  is not made'], ['price-unavailable', 'fee', 'No fee'], ['price-unavailable', 'plain', "The price of line 'plain' is unavailable."]]);
  const fr = evaluate(d, { product: 'p', language: 'fr', values: { w: 'x' } });
  assert.equal(fr.messages[0].text, 'Size not available');
  // available: no message
  assert.deepEqual(evaluate(d, { product: 'p', values: { w: 2 } }).messages, []);
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', price: { amount: '1', unavailable: 'x {nothing}' } }] }), /placeholder \{nothing\}/);
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', price: { amount: '1', unavailable: 5 } }] }), /label/);
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', price: { onRequest: true, unavailable: 'x' } }] }), /unknown member 'unavailable'/);
  // a percentage of an unavailable line is unavailable, with its own text
  const p = withProduct({ properties: [{ id: 'w', type: 'number' }], lines: [{ id: 'base', kind: 'base', price: { amount: 'w', unavailable: 'A' } }, { id: 'pct', kind: 'fee', price: { percent: '10', of: 'base', unavailable: 'B' } }] });
  assert.deepEqual(evaluate(p, { product: 'p' }).messages.map((m) => m.text), ['A', 'B']);
});
test('9.2 an amount may be negative (a reduction): rounded and added like the others; minAmount raises, it does not forbid a reduction', () => {
  const d = withProduct({ properties: [{ id: 'n', type: 'number', default: 3 }],
    lines: [{ id: 'base', kind: 'base', price: '100.00' }, { id: 'rebate', kind: 'fee', price: '-0.005' }, { id: 'less', kind: 'fee', price: { amount: '-12.345' } }, { id: 'pct', kind: 'fee', price: { percent: '-10', of: 'base' } }] });
  accepted(d);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.lines.map((l) => [l.id, l.amount]), [['base', '100.00'], ['rebate', '-0.01'], ['less', '-12.35'], ['pct', '-10.00']]); // ties away from zero
  assert.equal(r.unitTotal, '77.64');
  // minAmount raises a lower amount: -5 becomes 1; it is not a floor on reductions that are above it
  const m = withProduct({ lines: [{ id: 'a', kind: 'base', price: { amount: '-5', minAmount: '1' } }, { id: 'b', kind: 'fee', price: { amount: '-5', minAmount: '-8' } }] });
  assert.deepEqual(evaluate(m, { product: 'p' }).lines.map((l) => [l.id, l.amount]), [['a', '1.00'], ['b', '-5.00']]);
});

test('9.1 a number property at zero gives no line; any other number does (a text, a choice and a boolean keep their rule)', () => {
  const d = withProduct({ properties: [{ id: 'posts', type: 'number', default: 3, price: 'posts * 749' }] });
  const ids = (values) => evaluate(d, { product: 'p', values }).lines.filter((l) => l.id === 'posts').map((l) => l.amount);
  assert.deepEqual(ids({}), ['2247.00']);
  assert.deepEqual(ids({ posts: 0 }), []);
  assert.deepEqual(ids({ posts: '0.0' }), []);
  assert.deepEqual(ids({ posts: -1 }), ['-749.00']);
});
test('9.1 warning: the price of a number property that does not read the property is a lump sum, most likely a forgotten multiplication', () => {
  const warns = (members) => validateTariff(withProduct(members)).warnings.filter((w) => /does not read/.test(w.message));
  assert.equal(warns({ properties: [{ id: 'posts', type: 'number', price: '749' }] }).length, 1);
  assert.match(warns({ properties: [{ id: 'posts', type: 'number', price: { amount: '749' } }] })[0].message, /price of number property 'posts' does not read 'posts'/);
  assert.equal(warns({ properties: [{ id: 'posts', type: 'number', price: 'posts * 749' }] }).length, 0);
  assert.equal(warns({ properties: [{ id: 'posts', type: 'number', price: { rate: '749', quantity: 'posts' } }] }).length, 0);
  assert.equal(warns({ properties: [{ id: 'posts', type: 'number', price: 'cost' }], computed: [{ id: 'cost', expr: 'posts * 2' }] }).length, 0);
  assert.equal(warns({ properties: [{ id: 'posts', type: 'number', price: { grid: 'g', at: ['posts'] } }] }).length, 0);
  // the other types are not concerned
  assert.equal(warns({ properties: [{ id: 'b', type: 'boolean', price: '5' }, { id: 't', type: 'text', price: '5' }] }).length, 0);
});
