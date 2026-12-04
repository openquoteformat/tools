// Section 5.1 and 11.3: the value of a choice is always a text (no implicit conversion between numbers and value ids);
// a locked binding that gives null means "no value" for every type; a locked binding of the wrong type is rejected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/index.js';
import { doc, errorsOf, fmt } from './helpers.js';

const prop = (r, id) => r.properties.find((p) => p.id === id);
const state = (r, id) => { const p = prop(r, id); return [p.value, p.origin]; };
const codes = (r) => r.messages.map((m) => `${m.code}:${m.on ?? ''}`);

/** A product `p` with one choice `c` (values "1" and "2") and the given member of the choice. */
function chooser(member, input = {}) {
  const d = doc((x) => {
    x.products.p = { label: 'P', properties: [{ id: 'c', type: 'choice', values: [{ id: '1', price: '3' }, { id: '2' }], ...member }], lines: [{ id: 'base', kind: 'base', price: '10' }] };
  });
  assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
  return evaluate(d, { product: 'p', ...input });
}

test('5.1 default: a number designates no value, text() converts explicitly', () => {
  assert.deepEqual(state(chooser({ default: 1 }), 'c'), [null, 'none']);
  assert.deepEqual(state(chooser({ default: { value: 1 } }), 'c'), [null, 'none']);
  assert.deepEqual(state(chooser({ default: { expr: '1' } }), 'c'), [null, 'none']);
  assert.deepEqual(state(chooser({ default: { expr: '1 + 0' } }), 'c'), [null, 'none']);
  assert.deepEqual(state(chooser({ default: { expr: 'text(1)' } }), 'c'), ['1', 'default']);
  assert.deepEqual(state(chooser({ default: '1' }), 'c'), ['1', 'default']);
  // candidates are tried in order: the number does not apply, the next one does
  assert.deepEqual(state(chooser({ default: [1, { expr: 'true' }, { value: null }, '2'] }), 'c'), ['2', 'default']);
  // a boolean and null designate no value either
  assert.deepEqual(state(chooser({ default: false }), 'c'), [null, 'none']);
});
test('5.1 input: a number is a wrong JSON type for a choice (ignored), the text is the value', () => {
  const r = chooser({}, { values: { c: 1 } });
  assert.deepEqual([state(r, 'c'), r.ignored], [[null, 'none'], ['c']]);
  const t = chooser({}, { values: { c: '1' } });
  assert.deepEqual([state(t, 'c'), t.ignored], [['1', 'input'], []]);
});
test('5.2 valuesFrom: the id cell is converted to text, a default is a text', () => {
  const d = doc((x) => {
    x.tables = { t: { type: 'rows', key: 'ref', columns: [{ id: 'ref', type: 'number' }, { id: 'n', type: 'text' }], rows: [[1, 'One'], [2.5, 'Two and a half']] } };
    x.products.p = { label: 'P', properties: [{ id: 'c', type: 'choice', default: '2.5', valuesFrom: { table: 't', id: 'ref', label: 'n' } }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  });
  assert.deepEqual(errorsOf(d), []);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual([state(r, 'c'), prop(r, 'c').allowed], [['2.5', 'default'], ['1', '2.5']]);
  const n = evaluate(d, { product: 'p', values: { c: 1 } });
  assert.deepEqual([state(n, 'c'), n.ignored], [['2.5', 'default'], ['c']]); // the number 1 is not a value id: ignored, the default applies
});
test('11.3 combination: the scalar of a tuple is compared with ==, so a number never matches a value id (and is refused by the validator)', () => {
  const d = doc((x) => {
    x.products.p = { label: 'P', properties: [{ id: 'c', type: 'choice', values: [{ id: '1' }] }, { id: 'n', type: 'number' }],
      rules: [{ id: 'r', effect: 'forbid', message: 'm', combination: { of: ['c', 'n'], forbidden: [[1, null]] } }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  });
  assert.match(fmt(errorsOf(d)), /choice property: its scalar is a text or null, not 1/);
});

/** The parent `p` binds the property `x` of its child `k` (locked) to the expression `expr`. */
function bound(propDef, expr, extra = {}) {
  const d = doc((x) => {
    x.products.k = { label: 'K', properties: [propDef], lines: [{ id: 'base', kind: 'base', price: '1' }] };
    x.products.p = { label: 'P', properties: [{ id: 'n', type: 'number', default: 2 }],
      components: [{ id: 'c', accepts: ['k'], presentWhen: 'true', bind: { x: { expr, locked: true, ...extra } } }], lines: [{ id: 'base', kind: 'base', price: '10' }] };
  });
  assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
  const r = evaluate(d, { product: 'p' });
  const k = r.components[0].instances[0];
  return { k, st: state(k, 'x'), codes: codes(k) };
}
const choice = { id: 'x', type: 'choice', values: [{ id: '1' }, { id: '2', price: '5' }, { id: '3', allowedWhen: 'false' }] };

test('11.3 locked binding giving null: no value for every type, origin bound, no message', () => {
  assert.deepEqual(bound(choice, 'null'), { k: bound(choice, 'null').k, st: [null, 'bound'], codes: [] });
  assert.deepEqual(bound({ id: 'x', type: 'boolean' }, 'null').st, [false, 'bound']);
  assert.deepEqual(bound({ id: 'x', type: 'number' }, 'null').st, [null, 'bound']);
  assert.deepEqual(bound({ id: 'x', type: 'text' }, 'null').st, [null, 'bound']);
  for (const def of [choice, { id: 'x', type: 'boolean' }, { id: 'x', type: 'number' }, { id: 'x', type: 'text' }]) assert.deepEqual(bound(def, 'null').codes, [], def.type);
  // an expression that gives null (an unset property of the parent) is the same
  assert.deepEqual(bound({ id: 'x', type: 'number' }, 'parent.nothing').st, [null, 'bound']);
});
test('11.3 locked binding giving null: required still applies', () => {
  assert.deepEqual(bound({ ...choice, required: true }, 'null').codes, ['required:x']);
  assert.deepEqual(bound({ id: 'x', type: 'number', required: true }, 'null').codes, ['required:x']);
  assert.deepEqual(bound({ id: 'x', type: 'text', required: true }, 'null').codes, ['required:x']);
  assert.deepEqual(bound({ id: 'x', type: 'boolean', required: true }, 'null').codes, []); // a boolean always has a value
});
test('11.3 locked binding of the wrong type: binding-rejected, value null (false), origin none', () => {
  assert.deepEqual([bound(choice, 'n').st, bound(choice, 'n').codes], [[null, 'none'], ['binding-rejected:x']]); // the number 2 is not the value id '2'
  assert.deepEqual([bound(choice, 'true').st, bound(choice, 'true').codes], [[null, 'none'], ['binding-rejected:x']]);
  assert.deepEqual([bound(choice, "'3'").st, bound(choice, "'3'").codes], [[null, 'none'], ['binding-rejected:x']]); // a value that is not allowed
  assert.deepEqual([bound(choice, "'zzz'").st, bound(choice, "'zzz'").codes], [[null, 'none'], ['binding-rejected:x']]);
  assert.deepEqual([bound({ id: 'x', type: 'number' }, "'abc'").st, bound({ id: 'x', type: 'number' }, "'abc'").codes], [[null, 'none'], ['binding-rejected:x']]);
  assert.deepEqual([bound({ id: 'x', type: 'number' }, 'true').st, bound({ id: 'x', type: 'number' }, 'true').codes], [[null, 'none'], ['binding-rejected:x']]);
  assert.deepEqual([bound({ id: 'x', type: 'text' }, 'n').st, bound({ id: 'x', type: 'text' }, 'n').codes], [[null, 'none'], ['binding-rejected:x']]);
  assert.deepEqual([bound({ id: 'x', type: 'boolean' }, '1').st, bound({ id: 'x', type: 'boolean' }, '1').codes], [[false, 'none'], ['binding-rejected:x']]);
  assert.deepEqual([bound({ id: 'x', type: 'boolean' }, "'true'").st, bound({ id: 'x', type: 'boolean' }, "'true'").codes], [[false, 'none'], ['binding-rejected:x']]);
});
test('11.3 locked binding of the right type: bound; out of bounds keeps the value with binding-rejected (not out-of-range)', () => {
  assert.deepEqual([bound(choice, "'2'").st, bound(choice, "'2'").codes], [['2', 'bound'], []]);
  assert.deepEqual([bound(choice, 'text(n)').st, bound(choice, 'text(n)').codes], [['2', 'bound'], []]); // text() converts explicitly
  assert.deepEqual([bound({ id: 'x', type: 'number', max: 5 }, '9').st, bound({ id: 'x', type: 'number', max: 5 }, '9').codes], [[9, 'bound'], ['binding-rejected:x']]);
  assert.deepEqual([bound({ id: 'x', type: 'number', max: 5 }, '4').st, bound({ id: 'x', type: 'number', max: 5 }, '4').codes], [[4, 'bound'], []]);
  assert.deepEqual([bound({ id: 'x', type: 'text', maxLength: 3 }, "'abcd'").st, bound({ id: 'x', type: 'text', maxLength: 3 }, "'abcd'").codes], [['abcd', 'bound'], ['binding-rejected:x']]);
  assert.deepEqual([bound({ id: 'x', type: 'boolean' }, 'true').st, bound({ id: 'x', type: 'boolean' }, 'true').codes], [[true, 'bound'], []]);
});
test('6 unlocked binding counts as the first default candidate: a number does not apply to a choice', () => {
  const d = doc((x) => {
    x.products.k = { label: 'K', properties: [{ ...choice, default: '2' }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
    x.products.p = { label: 'P', properties: [{ id: 'n', type: 'number', default: 1 }],
      components: [{ id: 'c', accepts: ['k'], presentWhen: 'true', bind: { x: { expr: 'n' } } }], lines: [{ id: 'base', kind: 'base', price: '10' }] };
  });
  const k = evaluate(d, { product: 'p' }).components[0].instances[0];
  assert.deepEqual(state(k, 'x'), ['2', 'default']); // the number 1 does not apply, the own default does
  assert.deepEqual(codes(k), []);
});
