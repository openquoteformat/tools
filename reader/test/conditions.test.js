import test from 'node:test';
import assert from 'node:assert/strict';
import { applyConditions, evaluate, loadTariff } from '../src/index.js';
import { doc } from './helpers.js';

function tariff(extra) {
  return doc((d) => {
    d.discountCodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    d.tariff.defaultDiscountCode = 'a';
    d.products.p.properties = [{ id: 'dealer_opt', type: 'boolean', price: '30.00', discountCode: 'c', lineVisibility: 'dealer' }, { id: 'opt', type: 'boolean', price: '10.00', discountCode: 'b' }];
    d.products.p.lines = [{ id: 'base', kind: 'base', price: '100.00' }];
    extra?.(d);
  });
}
const conditions = (codes) => ({ oqf: '0.1', supplier: 's', codes });

test('13 purchase = round(a x prod(1 - d/100)), sale = round(purchase x coefficient), line by line', () => {
  const t = tariff();
  const result = evaluate(t, { product: 'p', values: { opt: true } });
  const c = applyConditions(t, result, conditions({
    a: { discounts: ['38.5', '5'], coefficient: '2.2' },
    '*': { discounts: [], coefficient: '2' },
  }));
  // a: 100 x 0.615 x 0.95 = 58.4325 -> 58.43 ; sale 58.43 x 2.2 = 128.546 -> 128.55
  assert.equal(c.lines[0].purchase, '58.43');
  assert.equal(c.lines[0].sale, '128.55');
  // b falls on '*': purchase 10.00, sale 20.00
  assert.equal(c.lines[1].purchase, '10.00');
  assert.equal(c.lines[1].sale, '20.00');
  // totals are sums of rounded lines
  assert.equal(c.purchaseUnitTotal, '68.43');
  assert.equal(c.saleUnitTotal, '148.55');
  // the original result is untouched
  assert.equal('purchase' in result.lines[0], false);
});

test('13 totals are sums of rounded lines (not the rounding of a sum)', () => {
  const t = tariff((d) => { d.products.p.lines = [{ id: 'base', kind: 'base', price: '0.10' }, { id: 'b2', kind: 'base', price: '0.10' }, { id: 'b3', kind: 'base', price: '0.10' }]; d.products.p.properties = []; });
  const r = evaluate(t, { product: 'p' });
  const c = applyConditions(t, r, conditions({ a: { discounts: ['50'], coefficient: '1' } }));
  // each line: 0.05 purchase, rounded 0.05 ; with coefficient 1.5 sale: 0.075 -> 0.08 each, total 0.24 (not 0.225 -> 0.23)
  const c2 = applyConditions(t, r, conditions({ a: { discounts: ['50'], coefficient: '1.5' } }));
  assert.deepEqual(c.lines.map((l) => l.purchase), ['0.05', '0.05', '0.05']);
  assert.equal(c.purchaseUnitTotal, '0.15');
  assert.deepEqual(c2.lines.map((l) => l.sale), ['0.08', '0.08', '0.08']);
  assert.equal(c2.saleUnitTotal, '0.24');
});

test('13 dealer lines have a purchase price and no sale price', () => {
  const t = tariff();
  const r = evaluate(t, { product: 'p', values: { dealer_opt: true } });
  const c = applyConditions(t, r, conditions({ '*': { discounts: ['10'], coefficient: '2' } }));
  const dealer = c.lines.find((l) => l.id === 'dealer_opt');
  assert.equal(dealer.purchase, '27.00');
  assert.equal('sale' in dealer, false);
  assert.equal(c.purchaseUnitTotal, '117.00'); // 90 + 27
  assert.equal(c.saleUnitTotal, '180.00'); // dealer line not in sale totals
});

test('13 unknown code with no * entry: no discount, coefficient 1; numbers may be JSON numbers', () => {
  const t = tariff();
  const r = evaluate(t, { product: 'p' });
  const c = applyConditions(t, r, conditions({ b: { discounts: [10], coefficient: 3 } }));
  assert.equal(c.lines[0].purchase, '100.00');
  assert.equal(c.lines[0].sale, '100.00');
  const c2 = applyConditions(t, evaluate(t, { product: 'p', values: { opt: true } }), conditions({ b: { discounts: [10], coefficient: 3 } }));
  assert.equal(c2.lines[1].purchase, '9.00');
  assert.equal(c2.lines[1].sale, '27.00');
  assert.throws(() => applyConditions(t, r, conditions({ a: { discounts: ['x'], coefficient: '1' } })), /number/);
  assert.throws(() => applyConditions(t, r, {}), /codes/);
});

test('13 quantity and component instances: totals follow section 9.3', () => {
  const t = doc((d) => {
    d.discountCodes = [{ id: 'a' }, { id: 'b' }];
    d.tariff.defaultDiscountCode = 'a';
    d.products.k = { label: 'K', discountCode: 'b', lines: [{ id: 'base', kind: 'base', price: '50.00' }] };
    d.products.p = { label: 'P', discountCode: 'a', components: [{ id: 'c', accepts: ['k'] }], lines: [{ id: 'base', kind: 'base', price: '100.00' }] };
  });
  const r = evaluate(t, { product: 'p', quantity: 2, components: { c: [{ product: 'k', quantity: 3 }] } });
  const c = applyConditions(t, r, conditions({ a: { discounts: ['10'], coefficient: '2' }, b: { discounts: ['20'], coefficient: '1.5' } }));
  const k = c.components[0].instances[0];
  assert.deepEqual([k.purchaseUnitTotal, k.purchaseTotal, k.saleUnitTotal, k.saleTotal], ['40.00', '120.00', '60.00', '180.00']);
  assert.deepEqual([c.purchaseUnitTotal, c.purchaseTotal, c.saleUnitTotal, c.saleTotal], ['210.00', '420.00', '360.00', '720.00']);
  // an unavailable item has null totals
  const t2 = loadTariff(doc((d) => { d.products.p.lines = [{ id: 'base', kind: 'base', price: 'null' }]; }));
  const un = applyConditions(t2, evaluate(t2, { product: 'p' }), conditions({ '*': { coefficient: '2' } }));
  assert.deepEqual([un.purchaseTotal, un.saleTotal], [null, null]);
});
