// Section 6 (positions, position, index), 8.6 (aggregates over the instances of a component).
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/index.js';
import { doc, errorsOf, fmt } from './helpers.js';

const refused = (d, re) => { const e = fmt(errorsOf(d)); assert.match(e, re, e); };
const accepted = (d) => assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
const comp = (r, id) => r.components.find((c) => c.id === id);

/** child k (w, b), parent p with the given members */
function tariff(parent, child = {}) {
  return doc((d) => {
    d.products.k = { label: 'K', properties: [{ id: 'w', type: 'number', default: 10 }, { id: 'b', type: 'boolean' }], lines: [{ id: 'base', kind: 'base', price: '1' }], ...child };
    d.products.p = { label: 'P', lines: [{ id: 'base', kind: 'base', price: '10' }], ...parent };
  });
}
const three = (extra = {}) => tariff({ components: [{ id: 'c', accepts: ['k'], max: 3 }], ...extra });
const inst = (...ws) => ({ components: { c: ws.map((w) => ({ product: 'k', values: { w } })) } });
const vis = (expr, input) => { const d = three({ visual: { v: expr } }); accepted(d); return evaluate(d, { product: 'p', ...input }).visual.v; };

test('8.6 sum_of, min_of, max_of over the instances of a component', () => {
  assert.equal(vis('sum_of(c, w)', inst(5, 7, 9)), 21);
  assert.equal(vis('min_of(c, w)', inst(5, 7, 9)), 5);
  assert.equal(vis('max_of(c, w)', inst(5, 7, 9)), 9);
  assert.equal(vis('sum_of(c, w * 2 + 1)', inst(1, 2)), 8);
  // no instance
  assert.equal(vis('sum_of(c, w)', {}), 0);
  assert.equal(vis('min_of(c, w)', {}), null);
  assert.equal(vis('max_of(c, w)', {}), null);
});
test('8.6 an expression that is not a number for an instance gives null (sum, min, max)', () => {
  const d = three({ visual: { s: 'sum_of(c, n)', mn: 'min_of(c, n)', mx: 'max_of(c, n)' } }, {});
  d.products.k.properties.push({ id: 'n', type: 'number' });
  const r = evaluate(d, { product: 'p', components: { c: [{ product: 'k', values: { n: 4 } }, { product: 'k' }] } });
  assert.deepEqual(r.visual, { s: null, mn: null, mx: null });
  const ok = evaluate(d, { product: 'p', components: { c: [{ product: 'k', values: { n: 4 } }, { product: 'k', values: { n: 6 } }] } });
  assert.deepEqual(ok.visual, { s: 10, mn: 4, mx: 6 });
});
test('8.6 count_of, any_of, all_of: true is the only value that counts', () => {
  assert.equal(vis('count_of(c, w > 6)', inst(5, 7, 9)), 2);
  assert.equal(vis('any_of(c, w > 8)', inst(5, 7, 9)), true);
  assert.equal(vis('any_of(c, w > 9)', inst(5, 7, 9)), false);
  assert.equal(vis('all_of(c, w > 4)', inst(5, 7, 9)), true);
  assert.equal(vis('all_of(c, w > 5)', inst(5, 7, 9)), false);
  assert.deepEqual([vis('count_of(c, w > 1)', {}), vis('any_of(c, w > 1)', {}), vis('all_of(c, w > 1)', {})], [0, false, true]); // all_of is true without instance
  // a null condition is not true
  assert.equal(vis('count_of(c, null)', inst(5, 7)), 0);
  assert.equal(vis('all_of(c, null)', inst(5, 7)), false);
});
test('8.6 the expression is evaluated in the scope of each instance: its properties, computed values, constants, parent.x', () => {
  const d = tariff({ properties: [{ id: 'unit', type: 'number', default: 100 }], components: [{ id: 'c', accepts: ['k'], max: 3 }], visual: { s: 'sum_of(c, w * parent.unit + k_const + double)' } },
    { constants: { k_const: 1 }, computed: [{ id: 'double', expr: 'w * 2' }] });
  accepted(d);
  assert.equal(evaluate(d, { product: 'p', components: { c: [{ product: 'k', values: { w: 2 } }, { product: 'k', values: { w: 3 } }] } }).visual.s, 2 * 100 + 1 + 4 + 3 * 100 + 1 + 6);
});
test('6 aggregates are allowed where c.<name> is: rules, lines, orderCode, visual, computed values of the parent', () => {
  accepted(three({ computed: [{ id: 'total', expr: 'sum_of(c, w)' }], rules: [{ id: 'r', when: 'sum_of(c, w) > 20', effect: 'warn', message: 'big {total}' }], lines: [{ id: 'base', kind: 'base', price: '10' }, { id: 'extra', kind: 'fee', price: { rate: '2', quantity: 'sum_of(c, w)' } }], orderCode: 'X-{total}' }));
  const d = three({ computed: [{ id: 'total', expr: 'sum_of(c, w)' }], rules: [{ id: 'r', when: 'sum_of(c, w) > 20', effect: 'warn', message: 'big {total}' }], lines: [{ id: 'base', kind: 'base', price: '10' }, { id: 'extra', kind: 'fee', price: { rate: '2', quantity: 'sum_of(c, w)' } }], orderCode: 'X-{total}' });
  const r = evaluate(d, { product: 'p', ...inst(5, 7, 9) });
  assert.deepEqual([r.orderCode, r.messages.map((m) => m.text), r.lines.find((l) => l.id === 'extra').amount], ['X-21', ['big 21'], '42.00']);
});
test('6/15 rule 5: aggregates are refused in property definitions, presentWhen, visibleWhen, bind, directly or through computed values', () => {
  const re = /must not read a component value/;
  refused(three({ properties: [{ id: 'a', type: 'boolean', visibleWhen: 'any_of(c, b)' }] }), re);
  refused(three({ properties: [{ id: 'a', type: 'number', max: 'sum_of(c, w)' }] }), re);
  refused(three({ computed: [{ id: 'tot', expr: 'sum_of(c, w)' }], properties: [{ id: 'a', type: 'boolean', default: { expr: 'tot > 1' } }] }), re);
  refused(three({ components: [{ id: 'c', accepts: ['k'] }, { id: 'e', accepts: ['k'], presentWhen: 'all_of(c, b)' }] }), re);
  refused(three({ components: [{ id: 'c', accepts: ['k'] }, { id: 'e', accepts: ['k'], visibleWhen: 'count_of(c, b) > 0' }] }), re);
  refused(three({ components: [{ id: 'c', accepts: ['k'] }, { id: 'e', accepts: ['k'], bind: { w: { expr: 'sum_of(c, w)' } } }] }), re);
  // count and present stay allowed there
  accepted(three({ components: [{ id: 'c', accepts: ['k'] }, { id: 'e', accepts: ['k'], bind: { w: { expr: 'count(c)' } } }] }));
});
test('6 each name of the expression resolves in at least one product accepted by the component', () => {
  const d = tariff({ components: [{ id: 'c', accepts: ['k', 'k2'] }], rules: [{ id: 'r', when: 'any_of(c, only_in_k2 > 1) or sum_of(c, w) > 0', effect: 'info', message: 'm' }] });
  d.products.k2 = { label: 'K2', properties: [{ id: 'only_in_k2', type: 'number' }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  accepted(d);
  refused(three({ rules: [{ id: 'r', when: 'sum_of(c, nothing) > 1', effect: 'info', message: 'm' }] }), /'nothing' does not resolve in any product accepted by component 'c'/);
  refused(three({ rules: [{ id: 'r', when: 'sum_of(zzz, w) > 1', effect: 'info', message: 'm' }] }), /unknown component 'zzz'/);
  refused(three({ rules: [{ id: 'r', when: 'sum_of(c) > 1', effect: 'info', message: 'm' }] }), /takes 2 argument/);
});
test('6 an aggregate that reads an order-stage property of an instance is a read for rule 6', () => {
  const d = tariff({ components: [{ id: 'c', accepts: ['k'], max: 3 }], lines: [{ id: 'base', kind: 'base', price: 'if any_of(c, side == 1) then 5 else 6' }] }, { properties: [{ id: 'w', type: 'number' }, { id: 'side', type: 'number', stage: 'order' }] });
  refused(d, /customer-visible line reads order-stage property 'c\.side'/);
});

// -- positions
const sides = (extra = {}, member = {}) => tariff({ components: [{ id: 'store', accepts: ['k'], max: 2, positions: ['n', 's', 'e', 'w'], ...member }], ...extra });
test('6 positions: one component per position, `<id>_<position>`, in the declared order, with `of` and `position` in the result', () => {
  const d = sides();
  accepted(d);
  const r = evaluate(d, { product: 'p', components: { store_s: [{ product: 'k' }], store_e: [{ product: 'k' }, { product: 'k' }] } });
  assert.deepEqual(r.components.map((c) => [c.id, c.of, c.position, c.instances.length]), [['store_n', 'store', 'n', 0], ['store_s', 'store', 's', 1], ['store_e', 'store', 'e', 2], ['store_w', 'store', 'w', 0]]);
  // an ordinary component has neither
  const o = evaluate(tariff({ components: [{ id: 'c', accepts: ['k'] }] }), { product: 'p' });
  assert.deepEqual(Object.keys(o.components[0]), ['id', 'instances']);
  // members are the same: max applies to each position, min gives component-count per position
  const m = evaluate(sides({}, { min: 1 }), { product: 'p', components: { store_n: [{}], store_s: [{}], store_e: [{}], store_w: [{}, {}] } });
  assert.deepEqual(m.messages.map((x) => [x.code, x.on]), []);
  const few = evaluate(sides({}, { min: 1 }), { product: 'p', components: { store_n: [{}] } });
  assert.deepEqual(few.messages.map((x) => [x.code, x.on]), [['component-count', 'store_s'], ['component-count', 'store_e'], ['component-count', 'store_w']]);
});
test('6 count, present and aggregates accept the expanded id or the base id (all positions, in order)', () => {
  const d = sides({ visual: { all: 'count(store)', one: 'count(store_e)', p: 'present(store)', pn: 'present(store_n)', s: 'sum_of(store, w)', se: 'sum_of(store_e, w)', first: 'max_of(store, w)' } });
  accepted(d);
  const r = evaluate(d, { product: 'p', components: { store_s: [{ values: { w: 3 } }], store_e: [{ values: { w: 4 } }, { values: { w: 5 } }] } });
  assert.deepEqual(r.visual, { all: 3, one: 2, p: true, pn: false, s: 12, se: 9, first: 5 });
});
test('6 c.<name> only takes the expanded id: the base id is a validation error', () => {
  refused(sides({ rules: [{ id: 'r', when: 'store.w > 1', effect: 'info', message: 'm' }] }), /store\.w: 'store' is a component with positions: read one position \(store_n, store_s, store_e, store_w\)/);
  accepted(sides({ rules: [{ id: 'r', when: 'store_s.w > 1', effect: 'info', message: 'm' }] }));
  refused(sides({ rules: [{ id: 'r', when: 'store_x.w > 1', effect: 'info', message: 'm' }] }), /unknown name 'store_x'/);
});
test('6 positions: at least two distinct identifiers; expanded ids and the base id take part in the uniqueness of names', () => {
  refused(sides({}, { positions: ['a'] }), /at least two distinct identifiers/);
  refused(sides({}, { positions: [] }), /at least two distinct identifiers/);
  refused(sides({}, { positions: ['a', 'a'] }), /lists a position twice/);
  refused(sides({}, { positions: ['A', 'b'] }), /position 'A' is not an identifier/);
  refused(sides({}, { positions: ['if', 'b'] }), /reserved word/);
  refused(sides({ properties: [{ id: 'store_n', type: 'boolean' }] }), /component 'store_n' duplicates property/);
  refused(sides({ properties: [{ id: 'store', type: 'boolean' }] }), /component with positions 'store' duplicates property/);
  refused(tariff({ components: [{ id: 'store', accepts: ['k'], positions: ['a', 'b'] }, { id: 'store_a', accepts: ['k'] }] }), /duplicates/);
});
test('8.4 position and index in a bind: the text of the position of the component, the rank of the instance being bound (from 1)', () => {
  const d = sides({}, { bind: { w: { expr: "if position == 'n' then 100 + index else if position == 's' then 200 + index else 300 + index", locked: true } } });
  accepted(d);
  const r = evaluate(d, { product: 'p', components: { store_n: [{}, {}], store_s: [{}], store_e: [{}], store_w: [{}, {}] } });
  const w = (id) => comp(r, id).instances.map((i) => i.properties.find((p) => p.id === 'w').value);
  assert.deepEqual([w('store_n'), w('store_s'), w('store_e'), w('store_w')], [[101, 102], [201], [301], [301, 302]]);
  // for a component without positions, position is null and index is the rank
  const o = tariff({ components: [{ id: 'c', accepts: ['k'], max: 3, bind: { w: { expr: 'if_null(count(c) * 0, 0) + index * 10 + if position == null then 1 else 2', locked: true } } }] });
  assert.deepEqual(evaluate(o, { product: 'p', components: { c: [{}, {}, {}] } }).components[0].instances.map((i) => i.properties[0].value), [11, 21, 31]);
});
test('8.4 position and index in a child: the position of its component (null if none or alone), the rank (1 alone)', () => {
  const child = { properties: [{ id: 'w', type: 'number', default: 10 }, { id: 'b', type: 'boolean' }, { id: 'where', type: 'text', default: { expr: "if_null(position, 'none')" } }, { id: 'rank', type: 'number', default: { expr: 'index' } }] };
  const d = sides({}, {});
  d.products.k = { ...d.products.k, ...child };
  const r = evaluate(d, { product: 'p', components: { store_e: [{}, {}], store_w: [{}] } });
  const get = (id, i, name) => comp(r, id).instances[i].properties.find((p) => p.id === name).value;
  assert.deepEqual([get('store_e', 0, 'where'), get('store_e', 0, 'rank'), get('store_e', 1, 'rank'), get('store_w', 0, 'where')], ['e', 1, 2, 'w']);
  const plain = tariff({ components: [{ id: 'c', accepts: ['k'], max: 2 }] }, child);
  const q = evaluate(plain, { product: 'p', components: { c: [{}, {}] } });
  assert.deepEqual(q.components[0].instances.map((i) => [i.properties[2].value, i.properties[3].value]), [['none', 1], ['none', 2]]);
  const alone = evaluate(plain, { product: 'k' });
  assert.deepEqual([alone.properties[2].value, alone.properties[3].value], ['none', 1]);
  // a grandchild reads parent.position
  const g = doc((x) => {
    x.products.g = { label: 'G', properties: [{ id: 'pp', type: 'text', default: { expr: "if_null(parent.position, 'none')" } }], lines: [] };
    x.products.k = { label: 'K', components: [{ id: 'gc', accepts: ['g'], presentWhen: 'true' }], lines: [] };
    x.products.p = { label: 'P', components: [{ id: 'store', accepts: ['k'], positions: ['a', 'b'] }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  });
  const gr = evaluate(g, { product: 'p', components: { store_b: [{}] } });
  assert.equal(comp(comp(gr, 'store_b').instances[0], 'gc').instances[0].properties[0].value, 'b');
});
test('6 position in presentWhen and visibleWhen of a component', () => {
  const d = tariff({ properties: [{ id: 'pick', type: 'text', default: 'b' }], components: [{ id: 'store', accepts: ['k'], positions: ['a', 'b', 'c'], presentWhen: 'position == pick' }] });
  accepted(d);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.components.map((c) => c.instances.length), [0, 1, 0]);
  const v = tariff({ components: [{ id: 'store', accepts: ['k'], positions: ['a', 'b'], visibleWhen: "position != 'a'", min: 1 }] });
  const rv = evaluate(v, { product: 'p', components: { store_b: [{}] } });
  assert.deepEqual([rv.messages, rv.components.map((c) => c.instances.length)], [[], [0, 1]]);
});
test('2.1 position and index are reserved words; the input names the expanded ids; ignored uses them', () => {
  refused(tariff({ properties: [{ id: 'index', type: 'number' }] }), /property id 'index' is a reserved word/);
  refused(tariff({ properties: [{ id: 'position', type: 'number' }] }), /reserved word/);
  const d = sides({}, { presentWhen: 'true', max: 1 });
  const r = evaluate(d, { product: 'p', components: { store_n: [{ product: 'zzz' }, {}] } });
  assert.deepEqual(r.ignored, ['components.store_n[0]', 'components.store_n[1]']);
});
