// Section 5.6, rule 6: dependencies go one way, from the order stage to the quote stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/index.js';
import { doc, errorsOf, fmt, withProduct } from './helpers.js';

/** product p with an order-stage choice `o` and the extra properties / members. */
const withOrder = (props, extra = {}) =>
  withProduct({
    properties: [{ id: 'n', type: 'number', default: 5 }, { id: 'o', type: 'choice', stage: 'order', values: [{ id: 'l' }, { id: 'r' }] }, ...props],
    lines: [{ id: 'base', kind: 'base', price: '10' }],
    ...extra,
  });
const refused = (d, re) => { const e = fmt(errorsOf(d)); assert.match(e, re, e); assert.ok(errorsOf(d).length >= 1); };
const accepted = (d) => assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));

test('5.6 (a) no definition of a quote-stage property reads an order-stage property', () => {
  const re = /quote-stage property 'q' reads order-stage property 'o' \(rule 6\)/;
  refused(withOrder([{ id: 'q', type: 'boolean', visibleWhen: "o == 'l'" }]), re);
  refused(withOrder([{ id: 'q', type: 'boolean', required: "o == 'l'" }]), re);
  refused(withOrder([{ id: 'q', type: 'boolean', default: { expr: "o == 'l'" } }]), re);
  refused(withOrder([{ id: 'q', type: 'boolean', default: { value: true, when: "o == 'l'" } }]), re);
  refused(withOrder([{ id: 'q', type: 'number', min: "if o == 'l' then 1 else 2" }]), re);
  refused(withOrder([{ id: 'q', type: 'number', max: "if o == 'l' then 1 else 2" }]), re);
  refused(withOrder([{ id: 'q', type: 'choice', values: [{ id: 'a', allowedWhen: "o == 'l'" }] }]), re);
  refused(withOrder([{ id: 'q', type: 'boolean', price: "if o == 'l' then 10 else 0" }]), re);
  refused(withOrder([{ id: 'q', type: 'boolean', price: { rate: '1', quantity: "if o == 'l' then 10 else 0" } }]), re);
  refused(withOrder([{ id: 'q', type: 'choice', values: [{ id: 'a', price: "if o == 'l' then 10 else 0" }] }]), re);
  refused(withOrder([{ id: 'q', type: 'boolean', lineVisibility: 'dealer', price: "if o == 'l' then 10 else 0" }]), re); // a dealer line still counts in the total
  // through computed values
  refused(withOrder([{ id: 'q', type: 'boolean', default: { expr: 'flag' } }], { computed: [{ id: 'flag', expr: "o == 'l'" }] }), re);
  refused(withOrder([{ id: 'q', type: 'boolean', price: 'cost' }], { computed: [{ id: 'cost', expr: "if o == 'l' then 1 else 2" }] }), re);
  refused(withOrder([{ id: 'q', type: 'boolean', price: 'cost' }], { computed: [{ id: 'cost', expr: 'deeper' }, { id: 'deeper', expr: "if o == 'l' then 1 else 2" }] }), re);
  // the stage `quote` is the default: the same with an explicit stage
  refused(withOrder([{ id: 'q', type: 'boolean', stage: 'quote', default: { expr: "o == 'l'" } }]), re);
});
test('5.6 (a) through a value of a valuesFrom: where and price', () => {
  const mk = (vf) => doc((d) => {
    d.tables = { t: { type: 'rows', key: 'ref', columns: [{ id: 'ref', type: 'text' }, { id: 'x', type: 'number' }], rows: [['a', 1]] } };
    d.products.p = { label: 'P', properties: [{ id: 'o', type: 'choice', stage: 'order', values: [{ id: 'l' }] }, { id: 'q', type: 'choice', valuesFrom: { table: 't', id: 'ref', ...vf } }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  });
  refused(mk({ where: "o == 'l'" }), /quote-stage property 'q' reads order-stage property 'o'/);
  refused(mk({ price: "if o == 'l' then row.x else 0" }), /quote-stage property 'q' reads order-stage property 'o'/);
  accepted(mk({ where: 'row.x > 0', price: 'row.x' }));
});
test('5.6 (a) through c.<name>: the price of a quote-stage property does not read an order-stage property of an instance', () => {
  const d = doc((x) => {
    x.products.k = { label: 'K', properties: [{ id: 'side', type: 'choice', stage: 'order', values: [{ id: 'l' }] }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
    x.products.p = { label: 'P', properties: [{ id: 'q', type: 'boolean', price: "if c.side == 'l' then 5 else 0" }],
      components: [{ id: 'c', accepts: ['k'] }], lines: [{ id: 'base', kind: 'base', price: '10' }] };
  });
  refused(d, /quote-stage property 'q' reads order-stage property 'c\.side'/);
});
test('5.6 (b) no customer-visible line reads an order-stage property, directly, through computed values or through c.<name>', () => {
  refused(withOrder([], { lines: [{ id: 'base', kind: 'base', price: '10' }, { id: 'x', kind: 'fee', when: "o == 'l'", price: '5' }] }), /customer-visible line reads order-stage property 'o'/);
  refused(withOrder([], { lines: [{ id: 'base', kind: 'base', price: "if o == 'l' then 10 else 12" }] }), /customer-visible line reads order-stage property 'o'/);
  refused(withOrder([], { computed: [{ id: 'f', expr: "o == 'l'" }], lines: [{ id: 'base', kind: 'base', when: 'f', price: '10' }] }), /customer-visible line reads order-stage property 'o'/);
  accepted(withOrder([], { lines: [{ id: 'base', kind: 'base', price: '10' }, { id: 'x', kind: 'fee', visibility: 'dealer', when: "o == 'l'", price: '5' }] }));
  // an order-stage property that produces lines has lineVisibility dealer
  refused(withOrder([{ id: 'pal', type: 'boolean', stage: 'order', price: '5' }]), /order-stage property 'pal' produces a customer-visible price line/);
  accepted(withOrder([{ id: 'pal', type: 'boolean', stage: 'order', lineVisibility: 'dealer', price: '5' }]));
});
test('5.6 (c) an order-stage property may read quote-stage properties, and order-stage ones', () => {
  accepted(withOrder([
    { id: 'o2', type: 'choice', stage: 'order', visibleWhen: 'n > 3', required: 'n > 4', default: { expr: "if n > 4 then 'a' else 'b'" }, values: [{ id: 'a', allowedWhen: 'n > 1' }, { id: 'b' }] },
    { id: 'o3', type: 'number', stage: 'order', min: 'n', max: 'n * 2', visibleWhen: "o == 'l'" },
    { id: 'o4', type: 'boolean', stage: 'order', lineVisibility: 'dealer', price: "if o == 'l' then n else 0" },
  ]));
});
test('5.6 the quote does not depend on the order stage: the same input gives the same quote lines at both stages', () => {
  const d = withOrder([{ id: 'q', type: 'boolean', default: { expr: 'n > 3' }, price: '10' }]);
  accepted(d);
  const quote = evaluate(d, { product: 'p', stage: 'quote', values: { n: 5 } });
  const order = evaluate(d, { product: 'p', stage: 'order', values: { n: 5, o: 'l' } });
  assert.deepEqual(quote.lines, order.lines);
  assert.equal(quote.unitTotal, order.unitTotal);
});

// -- components and parent. (the two gaps of rule 6)
const withChild = (parent) => doc((d) => {
  d.products.k = { label: 'K', properties: [{ id: 'w', type: 'number' }, { id: 'ow', type: 'number', stage: 'order' }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  d.products.p = { label: 'P', properties: [{ id: 'n', type: 'number', default: 5 }, { id: 'o', type: 'choice', stage: 'order', values: [{ id: 'l' }, { id: 'r' }] }, { id: 'ob', type: 'boolean', stage: 'order' }],
    lines: [{ id: 'base', kind: 'base', price: '10' }], ...parent };
});
test('5.6/6 presentWhen and visibleWhen of a component do not read an order-stage property', () => {
  const re = /the (presentWhen|visibleWhen) of a component reads order-stage property/;
  refused(withChild({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'ob' }] }), re);
  refused(withChild({ components: [{ id: 'c', accepts: ['k'], visibleWhen: "o == 'l'" }] }), re);
  refused(withChild({ computed: [{ id: 'f', expr: "o == 'l'" }], components: [{ id: 'c', accepts: ['k'], presentWhen: 'f' }] }), re);
  accepted(withChild({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'n > 3', visibleWhen: 'n > 1' }] }));
});
test('5.6/6 a binding to a quote-stage property of the child does not read an order-stage property of the parent; to an order-stage property it may', () => {
  refused(withChild({ components: [{ id: 'c', accepts: ['k'], bind: { w: { expr: "if o == 'l' then 1 else 2" } } }] }), /binding of quote-stage property 'w' reads order-stage property 'o'/);
  refused(withChild({ computed: [{ id: 'f', expr: "if o == 'l' then 1 else 2" }], components: [{ id: 'c', accepts: ['k'], bind: { w: { expr: 'f', locked: true } } }] }), /binding of quote-stage property 'w'/);
  accepted(withChild({ components: [{ id: 'c', accepts: ['k'], bind: { ow: { expr: "if o == 'l' then 1 else 2" }, w: { expr: 'n' } } }] }));
});
test('8.4 parent.<name> of an order-stage property of the parent is null at the quote stage, and has its value at the order stage', () => {
  const d = doc((x) => {
    x.products.k = { label: 'K', properties: [
      { id: 'a', type: 'text', default: { expr: "if_null(parent.o, 'none')" } },
      { id: 'b', type: 'text', default: { expr: "if_null(parent.o.code, 'none')" } },
      { id: 'c', type: 'number', default: { expr: 'parent.cost' } },
      { id: 'd', type: 'number', default: { expr: 'parent.n' } },
      { id: 'e', type: 'text', stage: 'order', default: { expr: "if_null(parent.o, 'none')" } }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
    x.products.p = { label: 'P', properties: [{ id: 'n', type: 'number', default: 5 }, { id: 'o', type: 'choice', stage: 'order', default: 'l', values: [{ id: 'l', code: 'L1' }] }],
      computed: [{ id: 'cost', expr: "if o == 'l' then 7 else 8" }],
      components: [{ id: 'c', accepts: ['k'], presentWhen: 'true' }], lines: [{ id: 'base', kind: 'base', price: '10' }] };
  });
  accepted(d);
  const val = (r, id) => r.components[0].instances[0].properties.find((p) => p.id === id).value;
  const q = evaluate(d, { product: 'p', stage: 'quote' });
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((id) => val(q, id)), ['none', 'none', 8, 5, 'none']); // a computed value of the parent reads o through the child: null, so 8
  const o = evaluate(d, { product: 'p', stage: 'order' });
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((id) => val(o, id)), ['l', 'L1', 7, 5, 'l']);
  // the parent itself still reads its own order-stage property at the quote stage
  assert.equal(q.properties.find((p) => p.id === 'o').value, 'l');
  assert.equal(q.unitTotal, o.unitTotal);
});
