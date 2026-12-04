import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, EvaluationError } from '../src/index.js';
import { doc, withProduct, fmt } from './helpers.js';
import { validateTariff } from '../src/index.js';

/** Evaluate product `p` built from `members`. */
function run(members, input = {}, extra) {
  const d = withProduct(members, extra);
  const v = validateTariff(d);
  assert.deepEqual(v.errors, [], `test tariff must be valid:\n${fmt(v.errors)}`);
  return evaluate(d, { product: 'p', ...input });
}
const prop = (r, id) => r.properties.find((p) => p.id === id);
const line = (r, id) => r.lines.find((l) => l.id === id);
const msg = (r, code, on) => r.messages.filter((m) => m.code === code && (on === undefined || m.on === on));
const base = { id: 'base', kind: 'base', price: '100' };

// ---- 5.5 defaults and 11.3 origins
test('11.3 origins: input, default, none; number', () => {
  const members = { properties: [{ id: 'a', type: 'number', default: 5 }, { id: 'b', type: 'number' }, { id: 'c', type: 'number', default: 7 }], lines: [base] };
  const r = run(members, { values: { c: 9 } });
  assert.deepEqual([prop(r, 'a').value, prop(r, 'a').origin], [5, 'default']);
  assert.deepEqual([prop(r, 'b').value, prop(r, 'b').origin], [null, 'none']);
  assert.deepEqual([prop(r, 'c').value, prop(r, 'c').origin], [9, 'input']);
});

test('11.3 hidden property: value null, origin hidden, no message, no line', () => {
  const r = run({ properties: [{ id: 'show', type: 'boolean' }, { id: 'a', type: 'number', required: true, price: '5', default: 3, visibleWhen: 'show' }], lines: [base] }, { values: { a: 4 } });
  assert.deepEqual(prop(r, 'a'), { id: 'a', visible: false, value: null, origin: 'hidden' });
  assert.deepEqual(r.messages, []);
  assert.deepEqual(r.lines.map((l) => l.id), ['base']);
  const r2 = run({ properties: [{ id: 'show', type: 'boolean' }, { id: 'a', type: 'number', required: true, price: '5', visibleWhen: 'show' }], lines: [base] }, { values: { show: true, a: 4 } });
  assert.equal(prop(r2, 'a').value, 4);
  assert.deepEqual(r2.lines.map((l) => l.id), ['base', 'a']);
});

test('5.5 candidates: first applying candidate wins; none gives null; nothing is selected silently', () => {
  const choice = (def, extra = {}) => ({ properties: [{ id: 'w', type: 'number' }, { id: 'c', type: 'choice', default: def, values: [{ id: 'a', allowedWhen: 'w <= 10' }, { id: 'b' }, { id: 'c' }] }], lines: [base], ...extra });
  const val = (r) => [prop(r, 'c').value, prop(r, 'c').origin];
  assert.deepEqual(val(run(choice('b'), { values: { w: 5 } })), ['b', 'default']);
  assert.deepEqual(val(run(choice([{ when: 'w > 10', value: 'c' }, { first: true }]), { values: { w: 20 } })), ['c', 'default']);
  assert.deepEqual(val(run(choice([{ when: 'w > 10', value: 'c' }, { first: true }]), { values: { w: 5 } })), ['a', 'default']);
  // first = first ALLOWED value in declared order
  assert.deepEqual(val(run(choice({ first: true }), { values: { w: 20 } })), ['b', 'default']);
  // a candidate designating a value that is not allowed does not apply
  assert.deepEqual(val(run(choice(['a', 'c']), { values: { w: 20 } })), ['c', 'default']);
  assert.deepEqual(val(run(choice([{ value: 'a' }]), { values: { w: 20 } })), [null, 'none']);
  assert.deepEqual(val(run(choice({ expr: "if w > 10 then 'b' else 'c'" }), { values: { w: 20 } })), ['b', 'default']);
  assert.deepEqual(val(run(choice({ expr: "'zzz'" }), { values: { w: 20 } })), [null, 'none']);
  assert.deepEqual(val(run(choice([{ when: 'false', value: 'a' }]), { values: { w: 5 } })), [null, 'none']);
  assert.deepEqual(val(run(choice([{ when: 'null', value: 'a' }, 'b']), { values: { w: 5 } })), ['b', 'default']);
  // no default at all: stays unset
  assert.deepEqual(val(run(choice(undefined), { values: { w: 5 } })), [null, 'none']);
});

test('5.5 number/text/boolean candidates', () => {
  const r = run({ properties: [
    { id: 'n', type: 'number', default: [{ when: 'false', value: 1 }, { expr: '2 * 3' }] },
    { id: 't', type: 'text', default: 'hello' },
    { id: 'b', type: 'boolean', default: true },
    { id: 'b2', type: 'boolean' },
  ], lines: [base] });
  assert.equal(prop(r, 'n').value, 6);
  assert.equal(prop(r, 't').value, 'hello');
  assert.deepEqual([prop(r, 'b').value, prop(r, 'b').origin], [true, 'default']);
  assert.deepEqual([prop(r, 'b2').value, prop(r, 'b2').origin], [false, 'none']);
  const r2 = run({ properties: [{ id: 'b', type: 'boolean', default: true }], lines: [base] }, { values: { b: false } });
  assert.deepEqual([prop(r2, 'b').value, prop(r2, 'b').origin], [false, 'input']);
});

test('11.3 choice: explicit input must be allowed, else rejected; later it applies again', () => {
  const members = { properties: [{ id: 'w', type: 'number' }, { id: 'c', type: 'choice', default: 'b', values: [{ id: 'a', allowedWhen: 'w <= 10' }, { id: 'b' }] }], lines: [base] };
  const r = run(members, { values: { w: 20, c: 'a' } });
  assert.deepEqual([prop(r, 'c').value, prop(r, 'c').origin, prop(r, 'c').allowed], ['b', 'default', ['b']]);
  assert.deepEqual(r.rejected, [{ property: 'c', value: 'a' }]);
  const r2 = run(members, { values: { w: 5, c: 'a' } });
  assert.deepEqual([prop(r2, 'c').value, prop(r2, 'c').origin], ['a', 'input']);
  assert.deepEqual(r2.rejected, []);
  // an unknown value id is not allowed either
  const r3 = run(members, { values: { w: 5, c: 'zzz' } });
  assert.equal(prop(r3, 'c').value, 'b');
  assert.deepEqual(r3.rejected, [{ property: 'c', value: 'zzz' }]);
});

test('11.1 ignored: unknown property or wrong JSON type, in input order', () => {
  const r = run({ properties: [{ id: 'n', type: 'number' }, { id: 't', type: 'text' }, { id: 'b', type: 'boolean' }, { id: 'c', type: 'choice', values: [{ id: 'a' }] }], lines: [base] },
    { values: { zzz: 1, n: 'abc', t: 5, b: 'yes', c: 3, n2: 1 } });
  assert.deepEqual(r.ignored, ['zzz', 'n', 't', 'b', 'c', 'n2']);
  for (const id of ['n', 't', 'c']) assert.equal(prop(r, id).value, null);
  assert.equal(prop(r, 'b').value, false);
  // numbers may come as decimal strings; an exponent is allowed (2.2)
  const r2 = run({ properties: [{ id: 'n', type: 'number' }], lines: [base] }, { values: { n: '12.50' } });
  assert.equal(prop(r2, 'n').value, 12.5);
  assert.deepEqual(r2.ignored, []);
  const r3 = run({ properties: [{ id: 'n', type: 'number' }], lines: [base] }, { values: { n: 1e30 } });
  assert.deepEqual(r3.ignored, []); // an exponent is allowed (2.2)
  assert.equal(prop(r3, 'n').value, '1000000000000000000000000000000'); // more than 15 digits: a decimal string (12)
  // an explicit null is "empty, on purpose" (11.1, 11.3): the default does not apply
  const r4 = run({ properties: [{ id: 'n', type: 'number', default: 4 }], lines: [base] }, { values: { n: null } });
  assert.deepEqual([r4.ignored, prop(r4, 'n').value, prop(r4, 'n').origin], [[], null, 'input']);
});

// ---- built-in messages (section 10)
test('10 required: visible + required + null; order-stage only at stage order', () => {
  const members = { properties: [{ id: 'a', type: 'number', required: true }, { id: 'o', type: 'number', required: true, stage: 'order' }, { id: 'e', type: 'number', required: 'a > 5' }], lines: [base] };
  const q = run(members, { values: { a: 10 } });
  assert.deepEqual(msg(q, 'required').map((m) => m.on), ['e']);
  const o = run(members, { stage: 'order', values: { a: 1 } });
  assert.deepEqual(msg(o, 'required').map((m) => m.on), ['o']);
  const none = run(members, {});
  assert.deepEqual(msg(none, 'required').map((m) => m.on), ['a']);
  assert.equal(none.status, 'blocked');
  assert.equal(msg(none, 'required')[0].severity, 'error');
  assert.equal(typeof msg(none, 'required')[0].text, 'string');
});

test('10 out-of-range: min, max, integer, step (from min, or from 0), text length', () => {
  const p = (extra) => ({ properties: [{ id: 'n', type: 'number', ...extra }], lines: [base] });
  const bad = (extra, v) => msg(run(p(extra), { values: { n: v } }), 'out-of-range', 'n').length === 1;
  assert.ok(bad({ min: 10 }, 9));
  assert.ok(!bad({ min: 10 }, 10));
  assert.ok(bad({ max: 10 }, 11));
  assert.ok(!bad({ max: 10 }, 10));
  assert.ok(bad({ integer: true }, 1.5));
  assert.ok(!bad({ integer: true }, 2));
  assert.ok(bad({ min: 10, step: 5 }, 12));
  assert.ok(!bad({ min: 10, step: 5 }, 20));
  assert.ok(bad({ step: 5 }, 12));
  assert.ok(!bad({ step: 0.1 }, 0.3));
  assert.ok(!bad({ min: 1, step: 0.5 }, 3.5));
  // the value is kept as entered: never clamped
  const r = run(p({ max: 10 }), { values: { n: 11 } });
  assert.equal(prop(r, 'n').value, 11);
  assert.equal(prop(r, 'n').origin, 'input');
  // bounds can be expressions
  const e = run({ properties: [{ id: 'a', type: 'number' }, { id: 'n', type: 'number', max: 'a * 2' }], lines: [base] }, { values: { a: 5, n: 11 } });
  assert.equal(msg(e, 'out-of-range', 'n').length, 1);
  // text
  const t = run({ properties: [{ id: 't', type: 'text', maxLength: 3 }], lines: [base] }, { values: { t: 'ab\u{1F600}d' } });
  assert.equal(msg(t, 'out-of-range', 't').length, 1);
  const t2 = run({ properties: [{ id: 't', type: 'text', maxLength: 3 }], lines: [base] }, { values: { t: 'ab\u{1F600}' } });
  assert.equal(msg(t2, 'out-of-range', 't').length, 0);
  const t3 = run({ properties: [{ id: 't', type: 'text' }], lines: [base] }, { values: { t: 'x'.repeat(256) } });
  assert.equal(msg(t3, 'out-of-range', 't').length, 1);
  // default values are checked too
  assert.equal(msg(run(p({ max: 10, default: 12 })), 'out-of-range').length, 1);
});

test('10 rules: forbid/warn/info severities, message text with placeholders, on, showOnQuote; order of messages', () => {
  const r = run({
    properties: [{ id: 'w', type: 'number', required: true, max: 10 }],
    constants: { limit: 10 },
    rules: [
      { id: 'r1', when: 'w > 5', effect: 'warn', on: 'w', message: { en: 'w is {w}, limit {limit}', fr: 'w vaut {w}' } },
      { id: 'r2', when: 'w > 5', effect: 'forbid', message: 'forbidden', showOnQuote: true },
      { id: 'r3', when: 'w > 100', effect: 'info', message: 'no' },
      { id: 'r4', when: 'w > 1', effect: 'info', message: 'ok {w}' },
    ],
    lines: [base],
  }, { values: { w: 12.5 } });
  assert.deepEqual(r.messages.map((m) => [m.code, m.rule ?? m.on, m.severity]), [
    ['out-of-range', 'w', 'error'], ['rule', 'r1', 'warning'], ['rule', 'r2', 'error'], ['rule', 'r4', 'info'] ]);
  assert.equal(r.messages[1].text, 'w is 12.5, limit 10');
  assert.equal(r.messages[1].on, 'w');
  assert.equal(r.messages[2].showOnQuote, true);
  assert.equal('showOnQuote' in r.messages[1], false);
  assert.equal('on' in r.messages[2], false);
  assert.equal(r.status, 'blocked');
  // language selection and fallbacks
  const fr = run({ properties: [{ id: 'w', type: 'number' }], rules: [{ id: 'r', when: 'true', effect: 'info', message: { en: 'EN {w}', fr: 'FR {w}' } }], lines: [base] }, { language: 'fr', values: { w: 1 } });
  assert.equal(fr.messages[0].text, 'FR 1');
  const de = run({ properties: [{ id: 'w', type: 'number' }], rules: [{ id: 'r', when: 'true', effect: 'info', message: { en: 'EN {w}', fr: 'FR {w}' } }], lines: [base] }, { language: 'de', values: { w: 1 } });
  assert.equal(de.messages[0].text, 'EN 1'); // default language
  const warnOnly = run({ properties: [], rules: [{ id: 'r', when: 'true', effect: 'warn', message: 'w' }], lines: [base] });
  assert.equal(warnOnly.status, 'ok'); // warnings and infos do not block
});

test('2.3 placeholders: number canonical text, null empty, boolean, text, paths', () => {
  const r = run({
    properties: [{ id: 'n', type: 'number' }, { id: 'u', type: 'number' }, { id: 'b', type: 'boolean' }, { id: 't', type: 'text' },
      { id: 'c', type: 'choice', default: 'x', values: [{ id: 'x', code: 'CX', label: 'Ex', data: { k: 2.50 } }] }],
    rules: [{ id: 'r', when: 'true', effect: 'info', message: 'n={n} u={u} b={b} t={t} c={c} code={c.code} lab={c.label} k={c.k} q={quantity} lit={{n}' }],
    lines: [base],
  }, { values: { n: 12.50, b: true, t: 'hi' }, quantity: 3 });
  assert.equal(r.messages[0].text, 'n=12.5 u= b=true t=hi c=x code=CX lab=Ex k=2.5 q=3 lit={12.5');
});

// ---- passes (11.2)
test('11.2 passes: order independence, settling, unstable', () => {
  // `a` reads `b` declared after it: still resolved (second pass)
  const r = run({ properties: [{ id: 'a', type: 'number', visibleWhen: 'b > 5' }, { id: 'b', type: 'number', default: 10 }], lines: [base] });
  assert.equal(prop(r, 'a').visible, true);
  // a chain declared in reverse order settles within 16 passes
  const rev = run({ properties: [
    { id: 'p1', type: 'number', default: { expr: 'p2 + 1' } },
    { id: 'p2', type: 'number', default: { expr: 'p3 + 1' } },
    { id: 'p3', type: 'number', default: { expr: 'p4 + 1' } },
    { id: 'p4', type: 'number', default: 1 },
  ], lines: [base] });
  assert.deepEqual(['p1', 'p2', 'p3', 'p4'].map((id) => prop(rev, id).value), [4, 3, 2, 1]);
  // oscillation never settles
  const osc = run({ properties: [{ id: 'a', type: 'boolean', default: { expr: 'not b' } }, { id: 'b', type: 'boolean', default: { expr: 'a' } }], lines: [base] });
  assert.equal(msg(osc, 'unstable').length, 1);
  assert.equal(msg(osc, 'unstable')[0].severity, 'error');
  assert.equal(osc.status, 'blocked');
  // visibility change when a choice becomes unallowed (value of previous pass is read)
  const dep = run({ properties: [
    { id: 'x', type: 'choice', default: 'one', values: [{ id: 'one', allowedWhen: 'y == 5' }, { id: 'two' }] },
    { id: 'y', type: 'number', default: 5 },
  ], lines: [base] });
  assert.equal(prop(dep, 'x').value, 'one');
});

// ---- 8.4 computed values, constants, quantity
test('8.4 computed values are macros; constants; quantity', () => {
  const r = run({ constants: { k: 3 }, properties: [{ id: 'w', type: 'number' }], computed: [{ id: 'twice', expr: 'w * 2' }, { id: 'both', expr: 'twice + k + quantity' }],
    lines: [{ id: 'base', kind: 'base', price: 'both' }] }, { values: { w: 10 }, quantity: 2 });
  assert.equal(line(r, 'base').amount, '25.00');
  assert.equal(r.unitTotal, '25.00');
  assert.equal(r.total, '50.00');
  assert.equal(r.quantity, 2);
});

// ---- 9 price forms
test('9.2 price forms: expression, amount, rate (step, min), percent (base, previous, list), grid, minAmount', () => {
  const tables = (d) => {
    d.tables = { g: { type: 'grid', axes: [{ id: 'a', values: [10, 20] }], values: ['1.50', '2.50'] } };
  };
  const price = (form, input = { w: 3 }, props = []) => run({ properties: [{ id: 'w', type: 'number' }, ...props], lines: [{ id: 'x', kind: 'base', price: form }] }, { values: input }, tables);
  const amt = (r) => line(r, 'x')?.amount;
  assert.equal(amt(price('12.345')), '12.35');
  assert.equal(amt(price({ amount: 'w * 2' })), '6.00');
  assert.equal(amt(price({ amount: 7 })), '7.00');
  // rate: r x q'
  assert.equal(amt(price({ rate: '2.5', quantity: 'w' })), '7.50');
  assert.equal(amt(price({ rate: '2.5', quantity: 'w', quantityStep: '0.5' })), '7.50');
  assert.equal(amt(price({ rate: '10', quantity: 'w', quantityStep: '2' })), '40.00'); // 3 -> 4
  assert.equal(amt(price({ rate: '10', quantity: '0.2', quantityStep: '0.5' })), '5.00'); // 0.2 -> 0.5
  assert.equal(amt(price({ rate: '10', quantity: 'w', minQuantity: '5' })), '50.00'); // raised to 5
  assert.equal(amt(price({ rate: '10', quantity: 'w', minQuantity: '1' })), '30.00'); // not lowered
  assert.equal(amt(price({ rate: '10', quantity: '1.2', quantityStep: '1', minQuantity: '1.5' })), '20.00'); // step first (2), then min (1.5 < 2)
  assert.equal(amt(price({ rate: '10', quantity: '0.2', quantityStep: '0.5', minQuantity: '1.5' })), '15.00');
  // grid form
  assert.equal(amt(price({ grid: 'g', at: ['w + 10'] })), '2.50');
  assert.equal(amt(price({ grid: 'g', at: ['w'] })), '1.50');
  assert.equal(line(price({ grid: 'g', at: ['w + 100'] }), 'x'), undefined);
  // minAmount
  assert.equal(amt(price({ amount: 'w', minAmount: '10' })), '10.00');
  assert.equal(amt(price({ amount: 'w * 10', minAmount: '10' })), '30.00');
  assert.equal(amt(price({ rate: '1', quantity: 'w', minAmount: '8.5' })), '8.50');
  // null amounts are unavailable
  const un = price('w', {});
  assert.equal(line(un, 'x'), undefined);
  assert.equal(msg(un, 'price-unavailable', 'x').length, 1);
  assert.equal(un.unitTotal, null);
  assert.equal(un.total, null);
  assert.equal(un.status, 'blocked');
  assert.equal(line(price("'text'"), 'x'), undefined); // not a number
  assert.equal(msg(price("'text'"), 'price-unavailable', 'x').length, 1);
});

test('9.2 percent: of base, previous, listed lines; rounded amounts; unavailable gives null', () => {
  const lines = (pct, input, props) => run({
    properties: [{ id: 'w', type: 'number' }, ...(props ?? [])],
    lines: [
      { id: 'b1', kind: 'base', price: '100.10' },
      { id: 'b2', kind: 'base', price: 'w' },
      { id: 'f1', kind: 'fee', price: '10.05' },
      { id: 'pct', kind: 'fee', price: pct },
      { id: 'e1', kind: 'eco', scheme: 'FR-DEEE', price: '1' },
    ],
  }, { values: input });
  // base lines: 100.10 + 3 = 103.10 ; 10 % = 10.31
  assert.equal(line(lines({ percent: 10, of: 'base' }, { w: 3 }), 'pct').amount, '10.31');
  // previous: b1, b2, f1 = 113.15 ; 10 % = 11.315 -> 11.32 (half-up)
  assert.equal(line(lines({ percent: 10, of: 'previous' }, { w: 3 }), 'pct').amount, '11.32');
  // listed lines
  assert.equal(line(lines({ percent: 50, of: ['f1', 'b1'] }, { w: 3 }), 'pct').amount, '55.08'); // 110.15 / 2 = 55.075
  // percent expression
  assert.equal(line(lines({ percent: 'w', of: ['b1'] }, { w: 3 }), 'pct').amount, '3.00');
  // a rounded amount is used, not the raw one: 0.333 -> 0.33
  const rr = run({ lines: [{ id: 'a', kind: 'base', price: '0.333' }, { id: 'p', price: { percent: 100, of: ['a'] } }] });
  assert.equal(line(rr, 'p').amount, '0.33');
  // minAmount on a percentage
  assert.equal(line(lines({ percent: 1, of: 'base', minAmount: '5' }, { w: 3 }), 'pct').amount, '5.00');
  // a referred line is unavailable (9.2): the percent line is unavailable too
  const un = lines({ percent: 10, of: 'base' }, {});
  assert.equal(line(un, 'b2'), undefined);
  assert.equal(line(un, 'pct'), undefined);
  assert.deepEqual(msg(un, 'price-unavailable').map((m) => m.on), ['b2', 'pct']);
  // a referred line that does not exist (when false) counts as nothing
  const gone = run({ lines: [{ id: 'a', kind: 'base', when: 'false', price: '50' }, { id: 'b', kind: 'base', price: '10' }, { id: 'p', price: { percent: 10, of: ['a', 'b'] } }] });
  assert.equal(line(gone, 'p').amount, '1.00');
  // a referred line that was omitted because it is zero counts 0
  const zero = run({ lines: [{ id: 'a', kind: 'base', price: '0' }, { id: 'b', kind: 'base', price: '20' }, { id: 'p', price: { percent: 10, of: 'previous' } }] });
  assert.equal(line(zero, 'p').amount, '2.00');
});

test('9.3 order of lines: base, properties, fee, eco; zero omitted unless showZero; labels; option lines', () => {
  const r = run({
    properties: [
      { id: 'o1', type: 'boolean', label: 'Opt one', price: '5' },
      { id: 'c1', type: 'choice', label: 'Colour', default: 'red', values: [{ id: 'red', label: 'Red', price: '0' }, { id: 'blue', label: 'Blue', price: '9' }, { id: 'plain' }] },
      { id: 'o2', type: 'boolean', label: 'Opt two', price: '7' },
    ],
    lines: [
      { id: 'eco', kind: 'eco', scheme: 'FR-DEEE', label: 'Eco', price: '1' },
      { id: 'fee_default_kind', label: 'Fee', price: '2' },
      { id: 'zero_fee', kind: 'fee', price: '0' },
      { id: 'zero_shown', kind: 'fee', showZero: true, label: 'Free', price: '0' },
      base,
      { id: 'base2', kind: 'base', price: '50' },
    ],
  }, { values: { o2: true, o1: true } });
  assert.deepEqual(r.lines.map((l) => [l.id, l.kind, l.amount]), [
    ['base', 'base', '100.00'], ['base2', 'base', '50.00'], ['o1', 'option', '5.00'], ['o2', 'option', '7.00'],
    ['fee_default_kind', 'fee', '2.00'], ['zero_shown', 'fee', '0.00'], ['eco', 'eco', '1.00'] ]);
  assert.equal(r.unitTotal, '164.00'); // the eco line (1.00) is outside the totals (9.7)
  assert.equal(line(r, 'o1').label, 'Opt one');
  assert.equal(line(r, 'zero_shown').label, 'Free');
  const blue = run({ properties: [{ id: 'c1', type: 'choice', label: 'Colour', values: [{ id: 'blue', label: 'Blue', price: '9' }] }], lines: [base] }, { values: { c1: 'blue' } });
  assert.equal(line(blue, 'c1').kind, 'option');
  assert.equal(line(blue, 'c1').label, 'Colour: Blue');
});

test('9.1 property lines: only when visible and value is neither null nor false; choice own price', () => {
  const m = { properties: [{ id: 'b', type: 'boolean', price: '5' }, { id: 'n', type: 'number', price: '3' }, { id: 't', type: 'text', price: '2' }, { id: 'c', type: 'choice', price: '1', values: [{ id: 'x' }] }], lines: [base] };
  assert.deepEqual(run(m).lines.map((l) => l.id), ['base']);
  assert.deepEqual(run(m, { values: { b: false, n: 0, t: '', c: 'x' } }).lines.map((l) => l.id), ['base', 't', 'c']); // '' is a value; the number 0 gives no line (9.1)
  assert.deepEqual(run(m, { values: { n: 2 } }).lines.map((l) => l.id), ['base', 'n'])
  assert.deepEqual(run(m, { values: { b: true } }).lines.map((l) => l.id), ['base', 'b']);
});

test('9.4/9.5 discount code chain and visibility', () => {
  const r = run({
    discountCode: 'other',
    properties: [
      { id: 'p1', type: 'boolean', price: '1' },
      { id: 'p2', type: 'boolean', price: '1', discountCode: 'std', lineVisibility: 'dealer' },
      { id: 'p3', type: 'choice', discountCode: 'std', values: [{ id: 'v', price: '1', discountCode: 'other' }, { id: 'w', price: '1' }] },
    ],
    lines: [{ id: 'l1', kind: 'base', price: '1' }, { id: 'l2', kind: 'base', price: '1', discountCode: 'std', visibility: 'dealer' }],
  }, { values: { p1: true, p2: true, p3: 'v' } });
  const get = (id) => [line(r, id).discountCode, line(r, id).visibility];
  assert.deepEqual(get('l1'), ['other', 'customer']);
  assert.deepEqual(get('l2'), ['std', 'dealer']);
  assert.deepEqual(get('p1'), ['other', 'customer']);
  assert.deepEqual(get('p2'), ['std', 'dealer']);
  assert.deepEqual(get('p3'), ['other', 'customer']);
  const r2 = run({ discountCode: 'other', properties: [{ id: 'p3', type: 'choice', discountCode: 'std', values: [{ id: 'w', price: '1' }] }] }, { values: { p3: 'w' } });
  assert.equal(line(r2, 'p3').discountCode, 'std');
  // tariff default when nothing else
  const r3 = evaluate(doc((d) => { delete d.products.p.discountCode; }), { product: 'p' });
  assert.equal(r3.lines[0].discountCode, 'std');
});

test('2.2/9.3 rounding of the tariff: step, modes, decimals of amounts', () => {
  const mk = (rounding, price) => {
    const d = withProduct({ lines: [{ id: 'base', kind: 'base', price }] }, (x) => { x.tariff.rounding = rounding; });
    return evaluate(d, { product: 'p' }).lines[0]?.amount;
  };
  assert.equal(mk(undefined, '2.675'), '2.68');
  assert.equal(mk({ step: '0.01', mode: 'half-even' }, '2.675'), '2.68');
  assert.equal(mk({ step: '0.01', mode: 'half-even' }, '2.665'), '2.66');
  assert.equal(mk({ step: '0.01', mode: 'up' }, '2.671'), '2.68');
  assert.equal(mk({ step: '0.01', mode: 'down' }, '2.679'), '2.67');
  assert.equal(mk({ step: '0.05', mode: 'half-up' }, '2.675'), '2.70');
  assert.equal(mk({ step: '0.05', mode: 'half-up' }, '2.62'), '2.60');
  assert.equal(mk({ step: '1', mode: 'half-up' }, '2.5'), '3');
  assert.equal(mk({ step: '0.001', mode: 'half-up' }, '2.5'), '2.500');
});

test('9.3 total = unitTotal x quantity, rounded with the tariff rule', () => {
  const r = run({ lines: [{ id: 'base', kind: 'base', price: '10.05' }] }, { quantity: 3 });
  assert.deepEqual([r.unitTotal, r.total], ['10.05', '30.15']);
  const q = run({ lines: [{ id: 'base', kind: 'base', price: '10.05' }] }, { quantity: 0.5 });
  assert.deepEqual([q.unitTotal, q.total], ['10.05', '5.03']); // 5.025 half-up
  assert.throws(() => run({ lines: [base] }, { quantity: 0 }), EvaluationError);
  assert.throws(() => run({ lines: [base] }, { quantity: 'many' }), EvaluationError);
});

// ---- result shape (12)
test('12 result shape', () => {
  const d = withProduct({ properties: [{ id: 'a', type: 'number' }, { id: 'c', type: 'choice', values: [{ id: 'x' }] }], lines: [base] });
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(Object.keys(r), ['oqf', 'tariff', 'product', 'stage', 'quantity', 'status', 'properties', 'components', 'messages', 'lines', 'unitTotal', 'total', 'ignored', 'rejected']);
  assert.deepEqual(r.tariff, { id: 't', version: '1' });
  assert.equal('orderCode' in r, false); // present only when the product defines them
  assert.equal('visual' in r, false);
  assert.deepEqual(r.properties[1], { id: 'c', visible: true, value: null, origin: 'none', allowed: ['x'] });
  assert.equal('allowed' in r.properties[0], false);
  assert.deepEqual(r.lines[0], { id: 'base', kind: 'base', amount: '100.00', discountCode: 'std', visibility: 'customer' });
  assert.equal(r.stage, 'quote');
  assert.equal(r.quantity, 1);
  assert.equal(r.status, 'ok');
  const o = evaluate(withProduct({ orderCode: 'X-{a}', visual: { v: 'a', s: "'t'", n: 3, arr: ['a', 1, null], deep: { b: 'a > 1' } }, properties: [{ id: 'a', type: 'number' }], lines: [base] }), { product: 'p', values: { a: 2 } });
  assert.equal(o.orderCode, 'X-2');
  assert.deepEqual(o.visual, { v: 2, s: 't', n: 3, arr: [2, 1, null], deep: { b: true } });
});

test('12 numbers: JSON number up to 15 significant digits, else decimal string', () => {
  const m = { properties: [{ id: 'n', type: 'number' }], lines: [base] };
  assert.equal(prop(run(m, { values: { n: 123456789012345 } }), 'n').value, 123456789012345);
  assert.equal(prop(run(m, { values: { n: '1234567890123456' } }), 'n').value, '1234567890123456');
  assert.equal(prop(run(m, { values: { n: 0.1 } }), 'n').value, 0.1);
});

test('evaluate refuses an invalid tariff and bad input', () => {
  assert.throws(() => evaluate(doc((d) => { d.oqf = 'x'; }), { product: 'p' }), EvaluationError);
  assert.throws(() => evaluate(doc(), { product: 'nope' }), EvaluationError);
  assert.throws(() => evaluate(doc(), {}), EvaluationError);
  assert.throws(() => evaluate(doc(), { product: 'p', stage: 'later' }), EvaluationError);
});

test('evaluation is pure: same input, same result; input is not modified', () => {
  const d = withProduct({ properties: [{ id: 'a', type: 'number', default: 1 }], lines: [base] });
  const input = { product: 'p', values: { a: 2 } };
  const copy = structuredClone(input);
  assert.deepEqual(evaluate(d, input), evaluate(d, input));
  assert.deepEqual(input, copy);
});

test('valuesFrom: rows give values in table order, where, price with row.col, data entries, id as text()', () => {
  const tables = (d) => {
    d.tables = { t: { type: 'rows', columns: [{ id: 'ref', type: 'text' }, { id: 'name', type: 'text' }, { id: 'sur', type: 'number' }, { id: 'grp', type: 'text' }, { id: 'num', type: 'number' }],
      key: 'ref', rows: [['a', 'Alpha', 0, 'x', 1], ['b', 'Beta', 5, 'y', 2.50], ['c', null, 7, 'x', 3]] } };
  };
  const m = { properties: [{ id: 'g', type: 'text', default: 'x' },
    { id: 'c', type: 'choice', default: { first: true }, valuesFrom: { table: 't', id: 'ref', label: 'name', code: 'ref', where: 'row.grp == g', price: 'row.sur' } },
    { id: 'n', type: 'choice', valuesFrom: { table: 't', id: 'num' } }], computed: [{ id: 'sur', expr: 'c.sur' }, { id: 'nm', expr: 'c.name' }], lines: [base] };
  const r = run(m, {}, tables);
  assert.deepEqual(prop(r, 'c').allowed, ['a', 'c']);
  assert.deepEqual(prop(r, 'n').allowed, ['1', '2.5', '3']); // id cell converted as text()
  assert.equal(prop(r, 'c').value, 'a');
  const r2 = run(m, { values: { c: 'c' } }, tables);
  assert.equal(line(r2, 'c').amount, '7.00');
  assert.equal(line(r2, 'c').label, 'c: c'); // property label absent -> id; value label absent -> id
  const r3 = run(m, { values: { g: 'y' } }, tables);
  assert.deepEqual(prop(r3, 'c').allowed, ['b']);
  assert.equal(line(r3, 'c').amount, '5.00');
});

test('5.1 value without label shows its id; p.label reads the technical label in the default language', () => {
  const r = run({ properties: [{ id: 'c', type: 'choice', default: 'x', values: [{ id: 'x', price: '1', label: { en: { simple: 'Simple', technical: 'Technical' }, fr: 'Fr' } }, { id: 'y', price: '1' }] }],
    rules: [{ id: 'r', when: "c.label == 'Technical'", effect: 'info', message: 'ok' }], lines: [base] });
  assert.equal(msg(r, 'rule').length, 1);
  assert.equal(line(r, 'c').label, 'c: Technical');
  const r2 = run({ properties: [{ id: 'c', type: 'choice', default: 'y', values: [{ id: 'x' }, { id: 'y', price: '1' }] }], lines: [base] });
  assert.equal(line(r2, 'c').label, 'c: y');
});

// ---- 10.1 combination rules, 7.1 grids with more than two axes
test('10.1 a combination rule fires on a forbidden tuple, or when no allowed tuple matches', () => {
  const props = [
    { id: 'motor', type: 'choice', default: 'radio', values: [{ id: 'strap' }, { id: 'radio' }, { id: 'solar' }] },
    { id: 'box', type: 'choice', default: 'm', values: [{ id: 's' }, { id: 'm' }, { id: 'l' }] },
    { id: 'lit', type: 'boolean' },
    { id: 'kit', type: 'choice', visibleWhen: 'lit', default: 'k1', values: [{ id: 'k1' }, { id: 'k2' }] },
  ];
  const forbidden = { id: 'no_solar_small', effect: 'forbid', on: 'motor', message: 'no',
    combination: { of: ['motor', 'box'], forbidden: [['solar', 's'], ['strap', null]] } };
  const run1 = (values) => run({ properties: props, rules: [forbidden], lines: [base] }, { values });
  assert.equal(msg(run1({})).length ?? 0, 0);
  assert.equal(run1({}).status, 'ok');                                   // radio, m
  assert.equal(run1({ motor: 'solar', box: 's' }).status, 'blocked');    // forbidden tuple
  assert.deepEqual(msg(run1({ motor: 'solar', box: 's' }), 'rule', 'motor').map((m) => m.rule), ['no_solar_small']);
  assert.equal(run1({ motor: 'solar', box: 'l' }).status, 'ok');
  assert.equal(run1({ motor: 'strap', box: 'l' }).status, 'blocked');    // null stands for any value

  const allowed = { id: 'only_these', effect: 'warn', message: 'careful',
    combination: { of: ['motor', 'box'], allowed: [['radio', 'm'], ['solar', 'l']] } };
  const run2 = (values) => run({ properties: props, rules: [allowed], lines: [base] }, { values });
  assert.equal(msg(run2({}), 'rule').length, 0);
  assert.equal(msg(run2({ motor: 'solar', box: 'l' }), 'rule').length, 0);
  assert.equal(msg(run2({ motor: 'solar', box: 'm' }), 'rule').length, 1);  // not among the allowed
  assert.equal(run2({ motor: 'solar', box: 'm' }).status, 'ok');           // a warning does not block

  // a property without value (here: not visible) keeps the rule silent, even with `allowed`
  const withHidden = { id: 'kit_rule', effect: 'forbid', message: 'no', combination: { of: ['motor', 'kit'], allowed: [['radio', 'k2']] } };
  const run3 = (values) => run({ properties: props, rules: [withHidden], lines: [base] }, { values });
  assert.equal(run3({}).status, 'ok');                       // kit is hidden: null
  assert.equal(run3({ lit: true }).status, 'blocked');       // radio, k1: not allowed
  assert.equal(run3({ lit: true, kit: 'k2' }).status, 'ok');

  // numbers and booleans compare with the rule of ==
  const typed = { id: 'typed', effect: 'forbid', message: 'no', combination: { of: ['lit', 'n'], forbidden: [[true, 2]] } };
  const run4 = (values) => run({ properties: [...props, { id: 'n', type: 'number', default: 1 }], rules: [typed], lines: [base] }, { values });
  assert.equal(run4({ lit: true }).status, 'ok');
  assert.equal(run4({ lit: true, n: '2.0' }).status, 'blocked');
});

test('7.1 a price by a grid with three axes, one of them a text axis', () => {
  const members = {
    properties: [
      { id: 'motor', type: 'choice', default: 'strap', values: [{ id: 'strap' }, { id: 'radio' }] },
      { id: 'h', type: 'number', default: 1500 }, { id: 'w', type: 'number', default: 900 },
    ],
    lines: [{ id: 'base', kind: 'base', price: { grid: 'g', at: ['motor', 'h', 'w'] } }, { id: 'again', price: 'grid(g, motor, h, w) / 2' }],
  };
  const tables = (d) => { d.tables = { g: { type: 'grid',
    axes: [{ id: 'op', type: 'text', values: ['strap', 'radio'] }, { id: 'h', values: [1000, 2000] }, { id: 'w', values: [800, 1200] }],
    values: [[['100.00', '110.00'], ['130.00', '140.00']], [['200.00', '210.00'], ['230.00', null]]] } }; };
  let r = run(members, {}, tables);
  assert.equal(line(r, 'base').amount, '140.00');
  assert.equal(line(r, 'again').amount, '70.00');
  r = run(members, { values: { motor: 'radio', h: 900, w: 700 } }, tables);
  assert.equal(line(r, 'base').amount, '200.00');
  r = run(members, { values: { motor: 'radio', h: 2000, w: 1200 } }, tables);   // empty cell
  assert.equal(r.unitTotal, null);
  assert.equal(msg(r, 'price-unavailable', 'base').length, 1);
});
