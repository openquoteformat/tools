import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, listForMarket, loadTariff, validateTariff } from '../src/index.js';
import { doc, withProduct } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const MARKETS = join(here, '..', '..', '..', 'spec', 'conformance', '0.1', 'valid', 'market-restrictions', 'tariff.json');
const oqf = (...a) => spawnSync(process.execPath, [join(here, '..', 'bin', 'oqf.js'), ...a], { encoding: 'utf8' });
const issues = (d) => validateTariff(d).errors.map((e) => `${e.path}: ${e.message}`).join('\n');

test('2.7 market: input, else defaultMarket, else none; echoed in the result; `market` is readable in expressions', () => {
  const d = withProduct({ lines: [{ id: 'base', kind: 'base', price: '10' }, { id: 'be', kind: 'fee', when: "market == 'BE'", price: '1' }, { id: 'any', kind: 'fee', when: 'is_null(market)', price: '2' }] }, (x) => { x.tariff.markets = ['FR', 'BE']; x.tariff.defaultMarket = 'FR'; });
  const ids = (r) => r.lines.map((l) => l.id).join();
  assert.deepEqual([ids(evaluate(d, { product: 'p' })), evaluate(d, { product: 'p' }).market], ['base', 'FR']);
  assert.deepEqual([ids(evaluate(d, { product: 'p', market: 'BE' })), evaluate(d, { product: 'p', market: 'BE' }).market], ['base,be', 'BE']);
  const r = evaluate(d, { product: 'p', market: null }); // an explicit null: no market, whatever the default
  assert.deepEqual([ids(r), 'market' in r], ['base,any', false]);
});

test('2.7 market in an input: a country code, else the input is refused with the reason', () => {
  const d = withProduct({});
  for (const [m, re] of [['be', /upper case/], ['BEL', /alpha-3/], ['EU', /not a country/], ['UK', /GB/], ['419', /numeric/], [5, /text/]]) assert.throws(() => evaluate(d, { product: 'p', market: m }), re, String(m));
  assert.doesNotThrow(() => evaluate(d, { product: 'p', market: 'GB' }));
});

test('2.7 market is a reserved word and a constant: no property of that name, an unknown member is refused', () => {
  assert.match(issues(withProduct({ properties: [{ id: 'market', type: 'text' }] })), /reserved word/);
  assert.match(issues(withProduct({ computed: [{ id: 'c', expr: 'market.x' }] })), /'market' has no members/);
  assert.equal(issues(withProduct({ computed: [{ id: 'c', expr: "market == 'BE'" }] })), '');
  // read everywhere: a price, a performance, a certification
  const d = withProduct({ performances: { p1: { value: "if market == 'BE' then 1 else 2" } }, certifications: [{ id: 'c', scheme: 'CE', when: "market in ['FR', 'BE']" }] });
  assert.equal(issues(d), '');
});

test('2.7 a text compared with market that is not a country code is a warning', () => {
  const w = validateTariff(withProduct({ computed: [{ id: 'c', expr: "market == 'be' or market in ['FR', 'EU'] or match market { 'BEL' => 1; else => 0 } == 1" }] })).warnings.map((x) => x.message);
  assert.equal(w.filter((m) => /market is compared with a text that is not a country code/.test(m)).length, 3);
});

test('3 availability: hide, block and warn on a value, a line, a component and a product; null market ignores everything', () => {
  const t = loadTariff(MARKETS);
  const ev = (input) => evaluate(t, { product: 'awning', ...input });
  const codes = (r) => r.messages.map((m) => `${m.code}:${m.on ?? ''}`).sort().join();
  assert.equal(codes(ev({ market: 'BE', values: { color: 'red' } })), ''); // hidden: no message, rejected is machine-readable
  assert.deepEqual(ev({ market: 'BE', values: { color: 'red' } }).rejected, [{ property: 'color', value: 'red' }]);
  assert.equal(codes(ev({ market: 'BE', values: { color: 'gold' } })), 'market-warning:color');
  assert.equal(codes(ev({ market: 'CH', values: { color: 'silver' } })), 'market-warning:fee_warn,not-sold-in-market:color');
  assert.equal(ev({ market: 'CH', values: { color: 'silver' } }).status, 'blocked');
  assert.equal(codes(ev({ values: { color: 'silver' } })), ''); // no market: nothing is restricted
  assert.deepEqual(ev({}).properties.find((p) => p.id === 'color').allowed, ['white', 'red', 'gold', 'silver']);
  const hidden = evaluate(t, { product: 'awning_hidden', market: 'BE' });
  assert.deepEqual([hidden.status, hidden.hidden], ['blocked', true]);
  assert.equal(evaluate(t, { product: 'awning_fr', market: 'BE' }).hidden, undefined); // block: not hidden
});

test('3 availability inside a product held by a restricted range: the ranges and the product are combined', () => {
  const d = doc((x) => {
    x.tariff.markets = ['FR', 'BE'];
    x.ranges = [{ id: 'fr', label: 'FR only', markets: { only: ['FR'], mode: 'hide' }, products: ['p'] }, { id: 'all', label: 'All', products: ['q'] }];
    x.products.q = { label: 'Q', lines: [{ id: 'base', kind: 'base', price: '1' }] };
  });
  assert.equal(issues(d), '');
  assert.equal(evaluate(d, { product: 'p', market: 'BE' }).hidden, true);
  assert.equal(evaluate(d, { product: 'p', market: 'FR' }).status, 'ok');
  // a product in two ranges is available when one of them lets it through
  const two = doc((x) => {
    x.tariff.markets = ['FR', 'BE'];
    x.ranges = [{ id: 'fr', label: 'FR', markets: { only: ['FR'] }, products: ['p'] }, { id: 'all', label: 'All', products: ['p'] }];
  });
  assert.equal(evaluate(two, { product: 'p', market: 'BE' }).status, 'ok');
});

test('3 listing: ranges and products for a market; hide removes, block and warn are flagged', () => {
  const t = loadTariff(MARKETS);
  const be = listForMarket(t, 'BE');
  assert.deepEqual(be.ranges[0].products.map((p) => [p.id, p.available, p.mode ?? null]), [['awning', true, null], ['awning_fr', false, 'block'], ['awning_sides', true, null], ['awning_sides_block', true, null]]); // awning_hidden is hidden
  assert.deepEqual(listForMarket(t, 'FR').ranges[0].products.map((p) => p.id), ['awning', 'awning_fr', 'awning_hidden', 'awning_sides', 'awning_sides_block']);
  assert.deepEqual(listForMarket(t, null).ranges[0].products.length, 5);
  const out = oqf('list', MARKETS, '--market', 'BE');
  assert.equal(out.status, 0);
  assert.match(out.stdout, /awning_fr  \(not orderable in this market\)/);
  assert.doesNotMatch(out.stdout, /awning_hidden/);
  assert.equal(oqf('list', MARKETS, '--market', 'EU').status, 2);
  assert.equal(JSON.parse(oqf('list', MARKETS, '--market', 'CH', '--json').stdout).market, 'CH');
});

test('3 validation: shape, codes, only xor except, membership in tariff.markets, widening, looser mode', () => {
  const mk = (m, extra = {}) => doc((x) => { x.tariff.markets = ['FR', 'BE']; Object.assign(x.tariff, extra); x.products.p.lines.push({ id: 'f', kind: 'fee', price: '1', markets: m }); });
  assert.equal(issues(mk({ only: ['FR'] })), '');
  assert.equal(issues(mk({ except: ['BE'], mode: 'warn', message: 'x' })), '');
  assert.match(issues(mk({})), /exactly one of 'only' and 'except'/);
  assert.match(issues(mk({ only: [] })), /non-empty array/);
  assert.match(issues(mk({ only: ['FR', 'FR'] })), /listed twice/);
  assert.match(issues(mk({ only: ['EU'] })), /only\[0\].*'EU': not a country/);
  assert.match(issues(mk({ only: ['CH'] })), /'CH' is not in tariff\.markets/);
  assert.match(issues(mk({ only: ['FR'], mode: 'x' })), /markets\.mode/);
  assert.match(issues(mk({ only: ['FR'] }, { marketMode: 'ignore' })), /marketMode/);
  assert.match(issues(mk({ only: ['FR'], extra: 1 })), /unknown member 'extra'/);
  assert.match(issues(mk({ only: ['FR'], message: { en: 'a', fr_BE: 'b' } })), /label language/);
});

test('3 the mode of the tariff is the default: marketMode hide makes a restriction hide', () => {
  const d = doc((x) => {
    x.tariff.markets = ['FR', 'BE'];
    x.tariff.marketMode = 'hide';
    x.products.p.markets = { only: ['FR'] };
  });
  assert.equal(evaluate(d, { product: 'p', market: 'BE' }).hidden, true);
});

test('Part 2: the market of an ordered item is in its input and its result, and the check compares it', async () => {
  const { checkOrder } = await import('../src/index.js');
  const d = doc((x) => { x.tariff.markets = ['FR', 'BE']; x.products.p.lines.push({ id: 'e', kind: 'fee', when: "market == 'BE'", price: '1' }); });
  const t = loadTariff(d);
  const input = { product: 'p', stage: 'order', market: 'BE' };
  const result = evaluate(t, input);
  const order = { oqf: '0.1', order: { id: 'o1', date: '2026-12-01' }, supplier: { id: 's' }, dealer: { id: 'd', name: 'D' }, tariff: { id: 't', version: '1' }, items: [{ line: 1, input, result }] };
  assert.equal(checkOrder(t, order).ok, true);
  const tampered = structuredClone(order);
  tampered.items[0].result.market = 'FR';
  assert.equal(checkOrder(t, tampered).ok, false);
});

// a restricted component has ONE message, whatever the number of its instances and positions (section 3.1)
const sides = (mode, extra = {}) => doc((x) => {
  x.tariff.markets = ['FR', 'BE'];
  x.products.s = { label: 's', lines: [{ id: 'base', kind: 'base', price: '1' }] };
  x.products.p.components = [{ id: 'side', label: 'Side screen', accepts: ['s'], positions: ['left', 'right', 'front'], min: 0, max: 1, markets: { only: ['FR'], mode, ...extra } }];
});
const allSides = { left: [{ product: 's' }], right: [{ product: 's' }], front: [{ product: 's' }] };
const inputSides = { product: 'p', market: 'BE', components: { side_left: allSides.left, side_right: allSides.right, side_front: allSides.front } };

test('3.1 a component with 3 positions: one market-warning (warn) naming the 3 instances; default text and {positions}', () => {
  const r = evaluate(sides('warn'), inputSides);
  assert.deepEqual(r.messages.map((m) => [m.code, m.on, m.instances, m.text]), [['market-warning', 'side', ['side_left', 'side_right', 'side_front'], 'Side screen (left, right, front): requires a derogation in BE']]);
  const m = evaluate(sides('warn', { message: 'Screens at {positions}.' }), inputSides).messages;
  assert.deepEqual(m.map((x) => [x.instances.length, x.text]), [[3, 'Screens at left, right, front.']]);
});

test('3.1 a component with 3 positions: one not-sold-in-market (block), blocked; only the positions with an instance are named', () => {
  const r = evaluate(sides('block'), inputSides);
  assert.deepEqual(r.messages.map((m) => [m.code, m.on, m.instances, m.text]), [['not-sold-in-market', 'side', ['side_left', 'side_right', 'side_front'], 'Side screen (left, right, front): not sold in BE']]);
  assert.equal(r.status, 'blocked');
  const two = evaluate(sides('block'), { ...inputSides, components: { side_left: allSides.left, side_front: allSides.front } });
  assert.deepEqual([two.messages.length, two.messages[0].instances, two.messages[0].text], [1, ['side_left', 'side_front'], 'Side screen (left, front): not sold in BE']);
  assert.deepEqual(evaluate(sides('block'), { product: 'p', market: 'BE' }).messages, []); // no instance, no message
});

test('3.1 a component without positions: one message, the instances are named by their rank', () => {
  const d = doc((x) => {
    x.tariff.markets = ['FR', 'BE'];
    x.products.s = { label: 's', lines: [{ id: 'base', kind: 'base', price: '1' }] };
    x.products.p.components = [{ id: 'win', label: 'Window', accepts: ['s'], min: 0, max: 3, markets: { only: ['FR'], mode: 'warn' } }];
  });
  const r = evaluate(d, { product: 'p', market: 'BE', components: { win: [{ product: 's' }, { product: 's' }, { product: 's' }] } });
  assert.deepEqual(r.messages.map((m) => [m.code, m.on, m.instances, m.text]), [['market-warning', 'win', [1, 2, 3], 'Window: requires a derogation in BE']]);
});
