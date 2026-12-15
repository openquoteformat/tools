// Basket lines and rules (specification, Part 1, section 9.9): the items of a quote or of an order evaluated together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyConditions, checkOrder, compileTariff, evaluate, evaluateBasket, EvaluationError, loadTariff, runCases, validateTariff } from '../src/index.js';
import { doc, fmt } from './helpers.js';

/** Two products: `w` (a dimension, a colour, a measure) and `s`; the basket members are given by the test. */
function tariff(extra) {
  return doc((d) => {
    d.tariff.rounding = { step: '0.01', mode: 'half-up' };
    d.products.w = {
      label: 'W',
      properties: [{ id: 'width', type: 'number', default: 1000 }, { id: 'tone', type: 'choice', values: [{ id: 'a' }, { id: 'b' }], default: 'a' }, { id: 'secret', type: 'text', stage: 'order' }],
      measures: { area: { unit: 'MTK', value: 'width * width / 1000000' } },
      lines: [{ id: 'base', kind: 'base', price: 'width / 10' }],
    };
    d.products.s = { label: 'S', lines: [{ id: 'base', kind: 'base', price: '7.50' }] };
    extra?.(d);
  });
}
const ok = (t) => {
  const v = validateTariff(t);
  assert.deepEqual(v.errors, [], fmt(v.errors));
  return t;
};
const lines = (r) => r.lines.map((l) => [l.id, l.amount]);
const W = (values, more) => ({ product: 'w', values, ...more });

test('9.9 a basket evaluates its items as evaluate does, then adds its own lines', () => {
  const t = ok(tariff((d) => { d.basketLines = [{ id: 'fee', label: 'Fee', price: '12.00' }]; }));
  const r = evaluateBasket(t, { items: [W({ width: 2000 }), { product: 's', quantity: 2 }] });
  assert.deepEqual(r.items[0], evaluate(t, W({ width: 2000 }))); // the same result as an item alone, oqf and tariff included
  assert.equal(r.items[1].total, '15.00');
  assert.equal(r.itemsTotal, '215.00'); // 200 + 15
  assert.deepEqual(lines(r), [['fee', '12.00']]);
  assert.deepEqual(r.lines[0], { id: 'fee', kind: 'fee', label: 'Fee', amount: '12.00', discountCode: 'std', visibility: 'customer' });
  assert.equal(r.total, '227.00');
  assert.equal(r.status, 'ok');
  assert.deepEqual([r.oqf, r.tariff], ['0.1', { id: 't', version: '1' }]);
});

test('9.9 a tariff without basket lines gives the total of the items; an empty basket gives zero', () => {
  const t = ok(tariff());
  const r = evaluateBasket(t, { items: [W({}), { product: 's' }] });
  assert.equal(r.total, '107.50'); // 100 + 7.50
  assert.deepEqual(r.lines, []);
  const e = evaluateBasket(t, { items: [] });
  assert.deepEqual([e.status, e.itemsTotal, e.total, e.lines, e.messages], ['ok', '0.00', '0.00', [], []]);
});

test('9.9 aggregates over items: item.product, item.total, measure, quantity, count and present', () => {
  const t = ok(tariff((d) => {
    d.basketLines = [
      { id: 'n', price: 'count(items)' },
      { id: 'big', when: 'count_of(items, item.product == \'w\' and measure.area >= 4) > 0', price: '1' },
      { id: 'sum_total', price: 'sum_of(items, item.total)' },
      { id: 'pieces', price: 'sum_of(items, quantity)' },
      { id: 'max_w', price: 'max_of(items, if_null(width, 0))' },
      { id: 'min_w', price: 'min_of(items, if_null(width, 9999))' },
      { id: 'all_ok', when: 'all_of(items, item.total > 0) and present(items)', price: '2' },
      { id: 'tone_b', when: 'any_of(items, tone == \'b\')', price: '3' },
    ];
  }));
  const r = evaluateBasket(t, { items: [W({ width: 3000, tone: 'b' }), W({ width: 500 }, { quantity: 3 }), { product: 's' }] });
  assert.deepEqual(lines(r), [['n', '3.00'], ['big', '1.00'], ['sum_total', '457.50'], ['pieces', '5.00'], ['max_w', '3000.00'], ['min_w', '500.00'], ['all_ok', '2.00'], ['tone_b', '3.00']]);
  // 300 + 3 x 50 + 7.50
});

test('9.9 a name that an item does not have reads null: it never counts', () => {
  const t = ok(tariff((d) => { d.basketLines = [{ id: 'f', price: 'count_of(items, tone == \'a\')' }]; }));
  const r = evaluateBasket(t, { items: [W({}), { product: 's' }] }); // the spare has no `tone`
  assert.equal(r.lines[0].amount, '1.00');
});

test('9.9 a dealer basket line may read an order-stage property of the items (rule 6 only protects customer lines)', () => {
  const t = ok(tariff((d) => { d.basketLines = [{ id: 'f', visibility: 'dealer', when: "count_of(items, secret == 'x') > 0", price: '5' }]; }));
  const r = evaluateBasket(t, { items: [W({ secret: 'x' }, { stage: 'order' })] });
  assert.deepEqual(r.lines.map((l) => [l.id, l.visibility]), [['f', 'dealer']]);
});

test('9.9 the price forms: rate, percent of previous / lower / listed lines, grid, minAmount, levels', () => {
  const t = ok(tariff((d) => {
    d.tables = { steps: { type: 'grid', axes: [{ id: 'n', values: [0, 1, 2, 3], lookup: 'floor' }], values: ['0.00', '20.00', '15.00', '10.00'] } };
    d.basketLines = [
      { id: 'a', price: { rate: '2.50', quantity: 'count(items)', unit: 'C62' } },
      { id: 'b', price: { grid: 'steps', at: ['count(items)'] } },
      { id: 'p_prev', price: { percent: 10, of: 'previous' } },
      { id: 'p_list', price: { percent: 50, of: ['a'] } },
      { id: 'p_low', price: { percent: 10, of: 'lower', level: 1 } },
      { id: 'floor', price: { amount: '1', minAmount: '4' } },
    ];
  }));
  const r = evaluateBasket(t, { items: [{ product: 's' }, { product: 's' }] });
  // a = 2 x 2.50 = 5.00 ; b = grid(2) = 15.00 ; p_prev = 10 % of (5 + 15) = 2.00 ; p_list = 50 % of 5.00 = 2.50 ;
  // p_low (level 1) = 10 % of the lines of level 0 (5 + 15 + 2 + 2.5 + floor 4) = 2.85 ; floor = max(1, 4) = 4.00
  assert.deepEqual(lines(r), [['a', '5.00'], ['b', '15.00'], ['p_prev', '2.00'], ['p_list', '2.50'], ['p_low', '2.85'], ['floor', '4.00']]);
  assert.equal(r.total, '46.35'); // 15 + 31.35
});

test('9.9 a negative amount is a line; zero is omitted unless showZero; net and taxCategory are copied; a code can be given', () => {
  const t = ok(tariff((d) => {
    d.discountCodes.push({ id: 'ship' });
    d.basketLines = [
      { id: 'credit', price: '-4.00', net: true, taxCategory: 'reduced', discountCode: 'ship' },
      { id: 'zero', price: '0' },
      { id: 'shown', price: '0', showZero: true },
    ];
  }));
  const r = evaluateBasket(t, { items: [{ product: 's' }] });
  assert.deepEqual(r.lines, [
    { id: 'credit', kind: 'fee', amount: '-4.00', discountCode: 'ship', visibility: 'customer', net: true, taxCategory: 'reduced' },
    { id: 'shown', kind: 'fee', amount: '0.00', discountCode: 'std', visibility: 'customer' },
  ]);
  assert.equal(r.total, '3.50');
});

test('9.9 an unavailable or on-request basket line: a message, no total, status blocked or on-request', () => {
  const t = ok(tariff((d) => {
    d.tables = { g: { type: 'grid', axes: [{ id: 'n', values: [1, 2] }], values: ['1.00', '2.00'] } };
    d.basketLines = [{ id: 'g', price: { grid: 'g', at: ['count(items)'], unavailable: 'No price for {market}' } }];
  }));
  const r = evaluateBasket(t, { items: [{ product: 's' }, { product: 's' }, { product: 's' }], market: null });
  assert.deepEqual(r.messages.map((m) => [m.code, m.severity, m.on]), [['price-unavailable', 'error', 'g']]);
  assert.equal(r.messages[0].text, 'No price for ');
  assert.deepEqual([r.status, r.total, r.itemsTotal], ['blocked', null, '22.50']);
  assert.deepEqual(r.lines, []);
  const q = ok(tariff((d) => { d.basketLines = [{ id: 'q', price: { onRequest: true } }]; }));
  const rq = evaluateBasket(q, { items: [{ product: 's' }] });
  assert.deepEqual([rq.status, rq.total, rq.messages[0].code, rq.messages[0].severity], ['on-request', null, 'price-on-request', 'request']);
});

test('9.9 rules of a basket: the four effects, `on`, showOnQuote, placeholders, the status', () => {
  const t = ok(tariff((d) => {
    d.basketLines = [{ id: 'fee', price: '1' }];
    d.basketRules = [
      { id: 'i', effect: 'info', when: 'true', message: 'Market {market}.', showOnQuote: true },
      { id: 'w', effect: 'warn', when: 'count(items) > 1', message: 'Many.', on: 'fee' },
      { id: 'q', effect: 'request', when: 'count(items) > 2', message: 'Ask.' },
      { id: 'f', effect: 'forbid', when: 'count(items) > 3', message: 'Too many.' },
    ];
  }));
  const run = (n) => evaluateBasket(t, { items: Array.from({ length: n }, () => ({ product: 's' })), market: 'FR' });
  const r1 = run(1);
  assert.deepEqual(r1.messages, [{ code: 'rule', rule: 'i', severity: 'info', text: 'Market FR.', showOnQuote: true }]);
  assert.equal(r1.status, 'ok');
  assert.deepEqual(run(2).messages.map((m) => [m.rule, m.severity, m.on]), [['i', 'info', undefined], ['w', 'warning', 'fee']]);
  assert.equal(run(3).status, 'on-request');
  assert.equal(run(4).status, 'blocked');
  assert.equal(r1.market, 'FR');
});

test('9.9 a blocked item blocks the basket; an item on request makes it on request; the lines are computed anyway', () => {
  const t = ok(tariff((d) => {
    d.products.s.rules = [{ id: 'r', effect: 'request', when: 'quantity > 5', message: 'Ask.' }];
    d.products.w.rules = [{ id: 'f', effect: 'forbid', when: 'width > 2000', message: 'No.' }];
    d.basketLines = [{ id: 'fee', price: '1' }];
  }));
  assert.equal(evaluateBasket(t, { items: [{ product: 's', quantity: 6 }] }).status, 'on-request');
  const b = evaluateBasket(t, { items: [{ product: 's', quantity: 6 }, W({ width: 2500 })] });
  assert.equal(b.status, 'blocked');
  assert.deepEqual(lines(b), [['fee', '1.00']]);
});

test('9.9 an item without a market has the default market; the market of the basket is its own (and is read as `market`)', () => {
  const t = ok(tariff((d) => {
    d.tariff.markets = ['FR', 'DE'];
    d.tariff.defaultMarket = 'DE';
    d.basketLines = [{ id: 'fr', when: "market == 'FR'", price: '9' }, { id: 'any', price: '1' }];
  }));
  const r = evaluateBasket(t, { items: [{ product: 's' }, { product: 's', market: 'FR' }] });
  assert.deepEqual([r.market, r.items[0].market, r.items[1].market], ['DE', 'DE', 'FR']);
  assert.deepEqual(lines(r), [['any', '1.00']]);
  assert.deepEqual(lines(evaluateBasket(t, { items: [{ product: 's' }], market: 'FR' })), [['fr', '9.00'], ['any', '1.00']]);
});

test('9.9 texts: labels of basket lines and rules come from the catalogues; the language of the basket is the default of its items', () => {
  const t = ok(tariff((d) => {
    d.tariff.languages = ['en', 'fr'];
    d.basketLines = [{ id: 'fee', label: { en: 'Fee', fr: 'Frais' }, price: '1' }];
    d.basketRules = [{ id: 'r', effect: 'info', when: 'true', message: { en: 'Hello', fr: 'Bonjour' } }];
    d.products.w.label = { en: 'W', fr: 'F' };
  }));
  const fr = evaluateBasket(t, { items: [{ product: 's' }], language: 'fr' });
  assert.deepEqual([fr.lines[0].label, fr.messages[0].text], ['Frais', 'Bonjour']);
  assert.equal(fr.items[0].language, undefined);
  const withCatalogue = evaluateBasket(t, { items: [{ product: 's' }] }, { catalogues: [{ oqf: '0.1', language: 'en', messages: { 'basketLines.fee.label': 'Charge' } }] });
  assert.equal(withCatalogue.lines[0].label, 'Charge');
});

test('9.9 invalid input: no items array, an item without product, an unknown product (the item is named)', () => {
  const t = ok(tariff());
  assert.throws(() => evaluateBasket(t, {}), (e) => e instanceof EvaluationError && /'items' array/.test(e.message));
  assert.throws(() => evaluateBasket(t, { items: [{ product: 's' }, {}] }), /items\[1\]: an item needs a 'product'/);
  assert.throws(() => evaluateBasket(t, { items: [{ product: 'nope' }] }), /items\[0\]: unknown product 'nope'/);
  assert.throws(() => evaluateBasket(t, { items: [], market: 'EU' }), /market/);
  assert.throws(() => evaluateBasket(doc((d) => { d.basketLines = [{ id: 'x', price: 'nothing' }]; }), { items: [] }), /the tariff is invalid/);
});

test('9.9 a conformance case with `items` is a basket case: expect compares status, itemsTotal, total, lines, messages and items', () => {
  const t = ok(tariff((d) => { d.basketLines = [{ id: 'fee', price: '1' }]; }));
  const cases = { cases: [
    { id: 'good', input: { items: [{ product: 's' }] }, expect: { status: 'ok', itemsTotal: '7.50', total: '8.50', lines: [{ id: 'fee', amount: '1.00' }], messages: [], items: [{ unitTotal: '7.50' }] } },
    { id: 'bad', input: { items: [{ product: 's' }] }, expect: { itemsTotal: '7.5', total: '9.00', lines: [], items: [{ unitTotal: '1' }, {}] } },
  ] };
  const res = runCases(t, cases);
  assert.deepEqual(res.results.map((r) => r.ok), [true, false]);
  assert.deepEqual(res.results[1].differences.map((d) => d.path).sort(), ['items', 'itemsTotal', 'lines', 'total']);
});

test('13 dealer conditions apply to the basket lines like the lines of an item; the basket has purchaseTotal and saleTotal', () => {
  const t = ok(tariff((d) => {
    d.discountCodes.push({ id: 'cc' });
    d.basketLines = [{ id: 'fee', price: '20.00', discountCode: 'cc' }, { id: 'lacquer', price: '100.00', net: true }, { id: 'ship', price: '5.00', visibility: 'dealer' }];
  }));
  const r = evaluateBasket(t, { items: [{ product: 's' }] });
  const c = applyConditions(t, r, { oqf: '0.1', supplier: 's', codes: { cc: { discounts: ['50'], coefficient: '2' }, '*': { discounts: ['10'], coefficient: '1.5' } } });
  // fee: purchase 10.00, sale 20.00 ; lacquer (net): purchase 100.00, sale 150.00 ; ship (dealer): purchase 4.50 (code std, 10 %), no sale
  assert.deepEqual(c.lines.map((l) => [l.id, l.purchase, l.sale]), [['fee', '10.00', '20.00'], ['lacquer', '100.00', '150.00'], ['ship', '4.50', undefined]]);
  // the item: 7.50 code std: purchase 6.75, sale 10.13 (6.75 x 1.5 = 10.125, half-up)
  assert.deepEqual([c.items[0].purchaseTotal, c.items[0].saleTotal], ['6.75', '10.13']);
  assert.equal(c.purchaseTotal, '121.25'); // 6.75 + 10 + 100 + 4.50
  assert.equal(c.saleTotal, '180.13'); // 10.13 + 20 + 150
});

test('Part 2 an order for a tariff with basket lines carries `basket`; the check refuses a missing or a wrong one', () => {
  const t = ok(tariff((d) => {
    d.basketLines = [{ id: 'fee', price: '12.00' }];
    d.basketRules = [{ id: 'm', effect: 'forbid', when: 'count(items) > 2', message: 'No.' }];
  }));
  const input = (p) => ({ product: p, stage: 'order', values: p === 'w' ? { secret: 's' } : {} });
  const item = (line, p) => ({ line, input: input(p), result: evaluate(t, input(p)) });
  const order = { oqf: '0.1', order: { id: 'O', date: '2026-11-12' }, supplier: { id: 's' }, dealer: { id: 'd', name: 'D' }, tariff: { id: 't', version: '1' },
    items: [item(1, 'w'), item(2, 's')], basket: { lines: [{ id: 'fee', kind: 'fee', amount: '12.00', discountCode: 'std', visibility: 'customer' }], itemsTotal: '107.50', total: '119.50' } };
  assert.deepEqual(checkOrder(t, order).issues, []);
  const missing = { ...order, basket: undefined };
  assert.deepEqual(checkOrder(t, missing).issues.map((i) => i.path), ['basket']);
  const wrong = structuredClone(order);
  wrong.basket.lines[0].amount = '10.00';
  wrong.basket.total = '117.50';
  assert.deepEqual(checkOrder(t, wrong).issues.map((i) => i.path), ['basket.total', 'basket.lines.fee.amount']);
  const none = structuredClone(order);
  none.basket.lines = [];
  assert.ok(checkOrder(t, none).issues.some((i) => i.path === 'basket.lines.length'));
  // three items: the basket rule forbids, the order is refused
  const three = structuredClone(order);
  three.items.push(item(3, 's'));
  assert.ok(checkOrder(t, three).issues.some((i) => i.path === 'basket' && /blocked/.test(i.message)));
  // a tariff with no basket definition: no `basket` needed, and one that is given is checked all the same
  const plain = ok(tariff());
  const o2 = { ...order, basket: undefined };
  assert.deepEqual(checkOrder(plain, o2).issues, []);
});

test('compiled mode opens a tariff that has basket lines (items are evaluated as before)', async () => {
  const t = ok(tariff((d) => { d.basketLines = [{ id: 'fee', when: "sum_of(items, item.total) > 1", price: '1' }]; }));
  const compiled = await compileTariff(t);
  assert.deepEqual(compiled.evaluate({ product: 's' }), evaluate(t, { product: 's' }));
});

test('loadTariff from the conformance fixture: the basket result is stable', () => {
  const t = loadTariff(new URL('../../../spec/conformance/0.1/valid/basket-lines/tariff.json', import.meta.url).pathname);
  const r = evaluateBasket(t, { items: [{ product: 'spare' }] });
  assert.equal(r.total, '240.00');
});

test('CLI: oqf basket evaluates the items of a file with the basket lines', async () => {
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/oqf-basket-`);
  writeFileSync(`${dir}/basket.json`, JSON.stringify({ items: [{ product: 'spare' }, { product: 'spare' }] }));
  const bin = new URL('../bin/oqf.js', import.meta.url).pathname;
  const fixture = new URL('../../../spec/conformance/0.1/valid/basket-lines/tariff.json', import.meta.url).pathname;
  const out = JSON.parse(execFileSync('node', [bin, 'basket', fixture, `${dir}/basket.json`], { encoding: 'utf8' }));
  assert.equal(out.itemsTotal, '70.00');
  assert.deepEqual(out.lines.map((l) => l.id), ['spare_parts_fee', 'carriage']);
  assert.equal(out.total, '275.00');
});
