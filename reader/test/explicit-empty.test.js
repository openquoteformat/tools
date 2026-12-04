// An explicit null in `values` means "empty, on purpose" (11.1, 11.3); a text axis may hold null (7.1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/index.js';
import { doc, errorsOf, fmt, withProduct } from './helpers.js';

const prop = (r, id) => r.properties.find((p) => p.id === id);
const st = (r, id) => [prop(r, id).value, prop(r, id).origin];

test('11.3 null on a choice with a default: empty, origin input, no price line, defaults do not apply', () => {
  const d = withProduct({ properties: [{ id: 'c', type: 'choice', default: 'a', values: [{ id: 'a', price: '5' }, { id: 'b' }] }], lines: [{ id: 'base', kind: 'base', price: '10' }] });
  const def = evaluate(d, { product: 'p' });
  assert.deepEqual([st(def, 'c'), def.unitTotal], [['a', 'default'], '15.00']);
  const empty = evaluate(d, { product: 'p', values: { c: null } });
  assert.deepEqual([st(empty, 'c'), empty.unitTotal, empty.lines.map((l) => l.id), empty.ignored, empty.rejected], [[null, 'input'], '10.00', ['base'], [], []]);
  assert.deepEqual(prop(empty, 'c').allowed, ['a', 'b']);
});
test('11.3 null: an unlocked binding does not apply either', () => {
  const d = doc((x) => {
    x.products.k = { label: 'K', properties: [{ id: 'n', type: 'number', default: 1 }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
    x.products.p = { label: 'P', components: [{ id: 'c', accepts: ['k'], presentWhen: 'true', bind: { n: { expr: '7' } } }], lines: [{ id: 'base', kind: 'base', price: '10' }] };
  });
  const k = (r) => r.components[0].instances[0];
  assert.deepEqual(st(k(evaluate(d, { product: 'p' })), 'n'), [7, 'default']);
  assert.deepEqual(st(k(evaluate(d, { product: 'p', components: { c: [{ values: { n: null } }] } })), 'n'), [null, 'input']);
});
test('11.3 null on a locked binding: the binding wins, the input is rejected', () => {
  const d = doc((x) => {
    x.products.k = { label: 'K', properties: [{ id: 'n', type: 'number' }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
    x.products.p = { label: 'P', components: [{ id: 'c', accepts: ['k'], presentWhen: 'true', bind: { n: { expr: '7', locked: true } } }], lines: [{ id: 'base', kind: 'base', price: '10' }] };
  });
  const k = evaluate(d, { product: 'p', components: { c: [{ values: { n: null } }] } }).components[0].instances[0];
  assert.deepEqual([st(k, 'n'), k.rejected], [[7, 'bound'], [{ property: 'n', value: null }]]);
});
test('11.3 null on a required property: required applies', () => {
  const d = withProduct({ properties: [{ id: 'n', type: 'number', required: true, default: 3 }, { id: 't', type: 'text', required: true, default: 'x' }, { id: 'c', type: 'choice', required: true, default: 'a', values: [{ id: 'a' }] }] });
  assert.equal(evaluate(d, { product: 'p' }).status, 'ok');
  const r = evaluate(d, { product: 'p', values: { n: null, t: null, c: null } });
  assert.deepEqual([r.status, r.messages.map((m) => `${m.code}:${m.on}`)], ['blocked', ['required:n', 'required:t', 'required:c']]);
});
test('11.1 null on a boolean is ignored and listed: false exists', () => {
  const d = withProduct({ properties: [{ id: 'b', type: 'boolean', default: true }] });
  const r = evaluate(d, { product: 'p', values: { b: null } });
  assert.deepEqual([st(r, 'b'), r.ignored], [[true, 'default'], ['b']]);
});
test('11.1 null on a property that is not visible is kept silently; an unknown name is ignored', () => {
  const d = withProduct({ properties: [{ id: 'n', type: 'number', visibleWhen: 'false' }] });
  assert.deepEqual(evaluate(d, { product: 'p', values: { n: null, zzz: null } }).ignored, ['zzz']);
});

test('7.1 a text axis may hold null once: the place of a null argument', () => {
  const grid = (values) => doc((x) => {
    x.tables = { g: { type: 'grid', axes: [{ id: 'op', type: 'text', values }, { id: 'w', values: [1000, 2000] }], values: values.map((_, i) => [`${i + 1}0.00`, `${i + 1}5.00`]) } };
    x.products.p = { label: 'P', properties: [{ id: 'op', type: 'choice', values: [{ id: 'strap' }, { id: 'radio' }] }, { id: 'w', type: 'number', default: 1500 }],
      lines: [{ id: 'base', kind: 'base', price: { grid: 'g', at: ['op', 'w'] } }] };
  });
  const withNull = grid(['strap', null, 'radio']);
  assert.deepEqual(errorsOf(withNull), [], fmt(errorsOf(withNull)));
  assert.equal(evaluate(withNull, { product: 'p' }).unitTotal, '25.00'); // op unset: the null row, width 1500 -> 2000
  assert.equal(evaluate(withNull, { product: 'p', values: { op: 'radio' } }).unitTotal, '35.00');
  const without = grid(['strap', 'radio']);
  const r = evaluate(without, { product: 'p' });
  assert.deepEqual([r.status, r.unitTotal], ['blocked', null]); // without null in the axis a null argument gives null
  assert.match(fmt(errorsOf(grid(['strap', null, null]))), /distinct/);
  assert.match(fmt(errorsOf(grid([null, null]))), /distinct/);
  // a number axis never holds null
  assert.match(fmt(errorsOf(doc((x) => { x.tables = { g: { type: 'grid', axes: [{ id: 'a', values: [1, null] }], values: ['1', '2'] } }; }))), /JSON numbers/);
});
