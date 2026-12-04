// Measures (Part 1, section 4.4), eco-contribution per scheme (section 9.7), tax category (section 9.8), visual (sections 4, 12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyConditions, diffVisual, evaluate, visualTree } from '../src/index.js';
import { doc, errorsOf, fmt } from './helpers.js';

const refused = (d, re) => {
  const e = errorsOf(d);
  assert.notEqual(e.length, 0, 'expected an error');
  assert.match(fmt(e), re);
};

/** A product `p` with a width and a glass child `g` that has its own weight. */
function tariff(parent = {}, child = {}) {
  return doc((d) => {
    d.discountCodes.push({ id: 'eco' });
    d.tables = { kgm2: { type: 'rows', columns: [{ id: 'glass', type: 'text' }, { id: 'kg', type: 'number' }], key: 'glass', rows: [['float', 10], ['double', 20]] } };
    d.products.g = {
      label: 'G',
      properties: [{ id: 'glass', type: 'choice', default: 'float', values: [{ id: 'float' }, { id: 'double' }] }, { id: 'area', type: 'number', default: 2 }],
      measures: { weight: { unit: 'KGM', value: 'area * lookup(kgm2, glass, kg)' } },
      lines: [{ id: 'base', kind: 'base', price: '50' }],
      ...child,
    };
    d.products.p = {
      label: 'P',
      properties: [{ id: 'width', type: 'number', default: 1000 }],
      components: [{ id: 'glazing', accepts: ['g'], min: 0, max: 4 }],
      measures: { weight: { unit: 'KGM', value: '12.5 + width / 1000' } },
      lines: [{ id: 'base', kind: 'base', price: '100' }],
      ...parent,
    };
  });
}
const inst2 = { glazing: [{ product: 'g' }, { product: 'g', quantity: 2, values: { glass: 'double', area: 1.5 } }] };

test('4.4 measures: own value + totals of the instances; total = value x quantity; JSON numbers', () => {
  const r = evaluate(tariff(), { product: 'p', quantity: 3, components: inst2 });
  // child 1: 2 x 10 = 20 kg; child 2: 1.5 x 20 = 30 kg, quantity 2 -> total 60; parent own 12.5 + 1 = 13.5
  const [m1, m2] = r.components[0].instances.map((i) => i.measures[0]);
  assert.deepEqual(m1, { id: 'weight', unit: 'KGM', value: 20, total: 20 });
  assert.deepEqual(m2, { id: 'weight', unit: 'KGM', value: 30, total: 60 });
  assert.deepEqual(r.measures, [{ id: 'weight', unit: 'KGM', value: 93.5, total: 280.5 }]); // 13.5 + 20 + 60 = 93.5 ; x 3
});

test('4.4 measures: absent when neither the item nor its instances define one; an instance-only measure gets value 0 + sum', () => {
  const none = evaluate(tariff({ measures: undefined }, { measures: undefined }), { product: 'p', components: inst2 });
  assert.equal('measures' in none, false);
  const only = evaluate(tariff({ measures: undefined }), { product: 'p', components: inst2 });
  assert.deepEqual(only.measures, [{ id: 'weight', unit: 'KGM', value: 80, total: 80 }]); // 20 + 2 x 30
  assert.equal('measures' in evaluate(tariff({ measures: undefined }), { product: 'p' }), false); // no instance, no measure
});

test('4.4 measures: a value that is not a number gives null for the value and the total, up the tree', () => {
  const t = tariff({}, { measures: { weight: { unit: 'KGM', value: "if area > 5 then 1 else 'x'" } } });
  const r = evaluate(t, { product: 'p', components: { glazing: [{ product: 'g' }] } });
  assert.deepEqual(r.components[0].instances[0].measures, [{ id: 'weight', unit: 'KGM', value: null, total: null }]);
  assert.deepEqual(r.measures, [{ id: 'weight', unit: 'KGM', value: null, total: null }]);
});

test('4.4 measure.<id> in lines (eco per kg), rules and messages; read in the item that defines it', () => {
  const t = tariff({
    lines: [
      { id: 'base', kind: 'base', price: '100' },
      { id: 'eco_glass', kind: 'eco', scheme: 'FR-REP-PMCB', price: { rate: '0.04', quantity: 'measure.weight' }, discountCode: 'eco' },
    ],
    rules: [{ id: 'heavy', when: 'measure.weight > 50', effect: 'warn', message: 'Weight {measure.weight} kg' }],
  });
  const r = evaluate(t, { product: 'p', components: inst2 });
  assert.equal(r.lines.find((l) => l.id === 'eco_glass').amount, '3.74'); // 93.5 x 0.04
  assert.deepEqual(r.messages.map((m) => m.text), ['Weight 93.5 kg']);
  // a rule of the child reads the measure of the child, not the parent's
  const r2 = evaluate(tariff({}, { rules: [{ id: 'light', when: 'measure.weight < 25', effect: 'info', message: 'light' }] }), { product: 'p', components: inst2 });
  assert.deepEqual(r2.components[0].instances.map((i) => i.messages.length), [1, 0]);
});

test('4.4 measures: validation (unit, one unit per id, reads, reserved word, unknown measure)', () => {
  refused(tariff({ measures: { weight: { unit: 'kg', value: '1' } } }), /unit/);
  refused(tariff({ measures: { weight: { unit: 'KGM' } } }), /value/);
  refused(tariff({ measures: { weight: { unit: 'GRM', value: '1' } } }), /measure 'weight' has unit KGM here and GRM/);
  refused(tariff({ measures: { w2: { unit: 'KGM', value: 'measure.weight' } } }), /unknown measure 'weight'/);
  refused(tariff({ measures: { weight: { unit: 'KGM', value: 'measure.weight + 1' } } }), /reads a measure/);
  refused(tariff({ computed: [{ id: 'kg', expr: 'measure.weight' }], measures: { weight: { unit: 'KGM', value: 'kg' } } }), /reads a measure/);
  refused(tariff({ properties: [{ id: 'width', type: 'number', visibleWhen: 'measure.weight > 1' }] }), /must not read a measure \(measure\.weight\)/);
  refused(tariff({ components: [{ id: 'glazing', accepts: ['g'], presentWhen: 'measure.weight > 1' }] }), /must not read a measure/);
  refused(tariff({ lines: [{ id: 'base', kind: 'base', price: 'measure.nothing' }] }), /unknown measure 'nothing'/);
  refused(tariff({ lines: [{ id: 'base', kind: 'base', price: 'measure' }] }), /exactly one measure id/);
  refused(tariff({ properties: [{ id: 'measure', type: 'boolean' }] }), /reserved word/);
  refused(tariff({ properties: [{ id: 'order_side', type: 'boolean', stage: 'order' }], measures: { weight: { unit: 'KGM', value: 'if order_side then 1 else 2' } } }), /measure 'weight' reads order-stage/);
  // c.measure.weight reads the first instance's measure (a read of the instances, like c.<name>)
  assert.deepEqual(errorsOf(tariff({ lines: [{ id: 'base', kind: 'base', price: '100 + glazing.measure.weight' }] })), []);
  refused(tariff({ properties: [{ id: 'width', type: 'number', visibleWhen: 'glazing.measure.weight > 1' }] }), /must not read a component value/);
  // the same id with the same unit in a block and a product is fine
  const withBlock = tariff();
  withBlock.blocks = { b: { measures: { weight: { unit: 'KGM', value: '1' } } } };
  withBlock.products.p.use = ['b'];
  assert.deepEqual(errorsOf(withBlock), []);
  withBlock.blocks.b.measures.weight.unit = 'GRM';
  refused(withBlock, /one unit in the whole tariff/);
});

test('9.7 eco: a scheme per eco line; outside unitTotal and total; per scheme in order of first appearance, instances added', () => {
  const t = tariff({
    lines: [
      { id: 'base', kind: 'base', price: '100' },
      { id: 'eco_a', kind: 'eco', scheme: 'FR-REP-PMCB', taxCategory: 'standard', price: '1.234', discountCode: 'eco' },
      { id: 'eco_b', kind: 'eco', scheme: 'FR-DEEE', price: '0.50', discountCode: 'eco' },
      { id: 'eco_c', kind: 'eco', scheme: 'FR-REP-PMCB', price: '0.10', discountCode: 'eco' },
    ],
  }, {
    lines: [{ id: 'base', kind: 'base', price: '50' }, { id: 'eco_k', kind: 'eco', scheme: 'FR-DEA', price: '0.333', discountCode: 'eco' }, { id: 'eco_p', kind: 'eco', scheme: 'FR-REP-PMCB', taxCategory: 'standard', price: '0.40', discountCode: 'eco' }],
  });
  const r = evaluate(t, { product: 'p', quantity: 2, components: inst2 });
  // own: base 100 + children 50 + 2 x 50 = 250 ; eco lines are not in it
  assert.deepEqual([r.unitTotal, r.total], ['250.00', '500.00']);
  assert.deepEqual(r.lines.map((l) => [l.id, l.kind, l.scheme ?? null]), [['base', 'base', null], ['eco_a', 'eco', 'FR-REP-PMCB'], ['eco_b', 'eco', 'FR-DEEE'], ['eco_c', 'eco', 'FR-REP-PMCB']]);
  // children: eco_k 0.33 (rounded), eco_p 0.40 -> totals child 1: PMCB 0.40 / ECOMOBILIER 0.33 ; child 2 (x2): PMCB 0.80 / ECOMOBILIER 0.66
  // parent unitAmount: PMCB 1.23 + 0.10 + 0.40 + 0.80 = 2.53 ; DEEE 0.50 ; ECOMOBILIER 0.33 + 0.66 = 0.99 ; total = x 2
  assert.deepEqual(r.eco, [
    { scheme: 'FR-REP-PMCB', taxCategory: 'standard', unitAmount: '2.53', total: '5.06' },
    { scheme: 'FR-DEEE', unitAmount: '0.50', total: '1.00' },
    { scheme: 'FR-DEA', unitAmount: '0.99', total: '1.98' },
  ]);
  assert.deepEqual(r.components[0].instances[1].eco.map((e) => [e.scheme, e.unitAmount, e.total]), [['FR-DEA', '0.33', '0.66'], ['FR-REP-PMCB', '0.40', '0.80']]);
});

test('9.7 eco: no eco line, no member; a zero eco line gives no entry; an unavailable one gives null amounts and the item is blocked', () => {
  const plain = evaluate(tariff(), { product: 'p' });
  assert.equal('eco' in plain, false);
  const zero = evaluate(tariff({ lines: [{ id: 'base', kind: 'base', price: '100' }, { id: 'e', kind: 'eco', scheme: 'X1', price: '0', discountCode: 'eco' }] }), { product: 'p' });
  assert.equal('eco' in zero, false);
  const bad = evaluate(tariff({ lines: [{ id: 'base', kind: 'base', price: '100' }, { id: 'e', kind: 'eco', scheme: 'X1', price: 'measure.nothing_here_but_null', discountCode: 'eco' }].slice(0, 1).concat([{ id: 'e', kind: 'eco', scheme: 'X1', price: 'width / 0', discountCode: 'eco' }]) }), { product: 'p' });
  assert.deepEqual(bad.eco, [{ scheme: 'X1', unitAmount: null, total: null }]);
  assert.equal(bad.status, 'blocked');
  assert.equal(bad.unitTotal, '100.00'); // the base line is fine: eco does not make the total unavailable
});

test('9.2 eco lines are never part of a percent base (previous, lower, listed)', () => {
  const t = tariff({
    lines: [
      { id: 'base', kind: 'base', price: '100' },
      { id: 'eco_a', kind: 'eco', scheme: 'FR-DEEE', price: '10', discountCode: 'eco' },
      { id: 'eco_pct', kind: 'eco', scheme: 'FR-DEEE', price: { percent: '50', of: 'previous' }, discountCode: 'eco' },
    ],
  });
  const r = evaluate(t, { product: 'p' });
  assert.equal(r.lines.find((l) => l.id === 'eco_pct').amount, '50.00'); // 50 % of the non-eco lines before it (100), not of 110
  refused(tariff({ lines: [{ id: 'base', kind: 'base', price: '100' }, { id: 'eco_a', kind: 'eco', scheme: 'FR-DEEE', price: '10', discountCode: 'eco' }, { id: 'eco_pct', kind: 'eco', scheme: 'FR-DEEE', price: { percent: '50', of: ['eco_a'] }, discountCode: 'eco' }] }), /never part of a percent base/);
});

test('9.7 eco validation: scheme required on eco lines, forbidden on others, form; one tax category per scheme', () => {
  const line = (l) => tariff({ lines: [{ id: 'x', kind: 'eco', price: '1', discountCode: 'eco', ...l }] });
  refused(line({}), /needs a 'scheme'/);
  refused(line({ scheme: 'fr-deee' }), /capital letters/);
  refused(line({ scheme: 'A B' }), /capital letters/);
  refused(line({ scheme: 'X'.repeat(65) }), /capital letters/);
  refused(tariff({ lines: [{ id: 'x', kind: 'fee', scheme: 'FR-DEEE', price: '1', discountCode: 'eco' }] }), /only a line of kind 'eco'/);
  refused(line({ scheme: 'FR-DEEE', taxCategory: 'Reduced' }), /tax category/);
  assert.deepEqual(errorsOf(line({ scheme: 'FR-REP-PMCB', taxCategory: 'reduced' })), []);
  refused(tariff({ lines: [{ id: 'a', kind: 'eco', scheme: 'FR-DEEE', taxCategory: 'standard', price: '1', discountCode: 'eco' }, { id: 'b', kind: 'eco', scheme: 'FR-DEEE', taxCategory: 'reduced', price: '1', discountCode: 'eco' }] }), /a scheme has one tax category/);
});

test('9.8 taxCategory on any line is copied into the result line and changes no amount', () => {
  const t = tariff({
    measures: undefined,
    properties: [{ id: 'opt', type: 'boolean', default: true, price: '10', taxCategory: 'reduced' }, { id: 'col', type: 'choice', default: 'a', taxCategory: 'standard', values: [{ id: 'a', price: '5', taxCategory: 'exempt' }, { id: 'b', price: '6' }] }],
    lines: [{ id: 'base', kind: 'base', price: '100', taxCategory: 'standard' }, { id: 'fee', price: '1' }],
  });
  const r = evaluate(t, { product: 'p' });
  assert.deepEqual(r.lines.map((l) => [l.id, l.taxCategory ?? null, l.amount]), [['base', 'standard', '100.00'], ['opt', 'reduced', '10.00'], ['col', 'exempt', '5.00'], ['fee', null, '1.00']]);
  assert.equal(r.unitTotal, '116.00');
});

test('13 dealer conditions: an eco line is net, and outside the purchase and sale totals', () => {
  const t = tariff({ lines: [{ id: 'base', kind: 'base', price: '100' }, { id: 'e', kind: 'eco', scheme: 'FR-DEEE', price: '10', discountCode: 'eco' }] });
  const r = evaluate(t, { product: 'p' });
  const c = applyConditions(t, r, { oqf: '0.1', supplier: 's', codes: { std: { discounts: ['10'], coefficient: '2' }, eco: { discounts: ['50'], coefficient: '3' } } });
  const e = c.lines.find((l) => l.id === 'e');
  assert.deepEqual([e.purchase, e.sale], ['10.00', '10.00']); // neither the discount nor the coefficient of the code applies: the eco is passed on at the same amount
  assert.deepEqual([c.purchaseUnitTotal, c.saleUnitTotal], ['90.00', '180.00']);
});

// ---- visual
const visualDoc = (visual, extra) => tariff({ visual, ...extra });

test('12.1 visual: type, supplier and model are literal texts; other members are expressions; blocks add members', () => {
  const t = visualDoc({ type: 'pergola/bioclimatic', supplier: 'acme', model: 'px-1', w: 'width', frame: { colour: "'white'", slats: [1, 'width / 100'] } });
  assert.deepEqual(errorsOf(t), []);
  const r = evaluate(t, { product: 'p', components: { glazing: [{ product: 'g' }] } });
  assert.deepEqual(r.visual, { type: 'pergola/bioclimatic', supplier: 'acme', model: 'px-1', w: 1000, frame: { colour: 'white', slats: [1, 10] } });
  // a block's visual is merged member by member into the product's; the product wins
  const b = visualDoc({ type: 'window/casement/2-leaf', w: 'width' });
  b.blocks = { look: { visual: { type: 'window/fixed', model: 'm1', depth: '40' } } };
  b.products.p.use = ['look'];
  assert.deepEqual(errorsOf(b), []);
  assert.deepEqual(evaluate(b, { product: 'p' }).visual, { type: 'window/casement/2-leaf', model: 'm1', depth: 40, w: 1000 });
  // the child has its own visual
  const c = tariff({}, { visual: { type: 'glazing/double', area: 'area' } });
  assert.deepEqual(evaluate(c, { product: 'p', components: { glazing: [{ product: 'g' }] } }).components[0].instances[0].visual, { type: 'glazing/double', area: 2 });
});

test('12.1 visual validation: the type is a path of lower-case tokens; type, supplier and model are not expressions', () => {
  for (const type of ['Pergola', 'pergola//x', '/pergola', 'pergola/', 'pergola bio', 'a_b', '', 5, 'width + 1']) refused(visualDoc({ type }), /type|visual/);
  for (const type of ['pergola', 'window/casement/2-leaf', 'a/b/c/d']) assert.deepEqual(errorsOf(visualDoc({ type })), [], type);
  refused(visualDoc({ supplier: 5 }), /supplier/);
  refused(visualDoc({ model: '' }), /model/);
  // not evaluated: a "type" that would not parse as an expression is fine, and a nested "type" is a free parameter
  assert.deepEqual(errorsOf(visualDoc({ frame: { type: 'width' } })), []);
  // the other members are expressions and their names are checked
  refused(visualDoc({ w: 'unknown_name' }), /unknown name/);
});

test('12.2 diffVisual: add, remove and replace operations on /visual/... and /components/<id>/<index>/visual/...', () => {
  const t = tariff({ visual: { type: 'door/sliding', w: 'width', glazed: 'count(glazing)' } }, { visual: { type: 'glazing/double', area: 'area', tint: "'clear'" } });
  const ev = (width, glass) => evaluate(t, { product: 'p', values: { width }, components: { glazing: glass } });
  const a = ev(1000, [{ product: 'g' }]);
  assert.deepEqual(diffVisual(a, a), []);
  // the width changes and the glazing one: only the changed members
  const b = ev(1200, [{ product: 'g', values: { area: 3 } }]);
  assert.deepEqual(diffVisual(a, b), [
    { op: 'replace', path: '/visual/w', value: 1200 },
    { op: 'replace', path: '/components/glazing/0/visual/area', value: 3 },
  ]);
  // an instance appears, then disappears
  const c = ev(1000, [{ product: 'g' }, { product: 'g' }]);
  assert.deepEqual(diffVisual(a, c), [
    { op: 'replace', path: '/visual/glazed', value: 2 },
    { op: 'add', path: '/components/glazing/1', value: { visual: { type: 'glazing/double', area: 2, tint: 'clear' } } },
  ]);
  assert.deepEqual(diffVisual(c, a), [
    { op: 'replace', path: '/visual/glazed', value: 1 },
    { op: 'remove', path: '/components/glazing/1' },
  ]);
  // the patch applied to the tree of the previous result gives the tree of the next one
  const apply = (tree, ops) => {
    const doc2 = structuredClone(tree);
    for (const o of ops) {
      const keys = o.path.split('/').slice(1).map((k) => k.replaceAll('~1', '/').replaceAll('~0', '~'));
      const last = keys.pop();
      const parent = keys.reduce((n, k) => n[k], doc2);
      if (o.op === 'remove') (Array.isArray(parent) ? parent.splice(Number(last), 1) : delete parent[last]);
      else if (Array.isArray(parent) && o.op === 'add') parent.splice(Number(last), 0, o.value);
      else parent[last] = o.value;
    }
    return doc2;
  };
  for (const [x, y] of [[a, b], [a, c], [c, a], [b, c]]) assert.deepEqual(apply(visualTree(x), diffVisual(x, y)), visualTree(y));
  // a visual that appears or disappears; member names with / and ~ are escaped (RFC 6901)
  assert.deepEqual(diffVisual({ components: [] }, { visual: { 'a/b': 1, 'c~d': 2 }, components: [] }), [{ op: 'add', path: '/visual', value: { 'a/b': 1, 'c~d': 2 } }]);
  assert.deepEqual(diffVisual({ visual: { 'a/b': 1, 'c~d': 2 } }, { visual: { 'a/b': 3 } }), [{ op: 'remove', path: '/visual/c~0d' }, { op: 'replace', path: '/visual/a~1b', value: 3 }]);
});
