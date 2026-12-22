// 0.3 corrections I1 (extra components), I3 (no dealer price in an order), I7 (contentSha256), M4 (taxCategory), M6 (currency).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyConditions, checkOrder, evaluate, evaluateBasket, loadTariff, tariffContentSha256, validateAgreement } from '../src/index.js';
import { clone, load, orderFor, sha, tariffDoc, writePackage } from './corrections-helpers.js';

const paths = (r) => r.issues.map((i) => i.path);
const CLI = fileURLToPath(new URL('../bin/oqf.js', import.meta.url));

test('I1 a component or an instance the tariff does not give is refused, at every level', () => {
  const t = load();
  const order = orderFor(t);
  assert.deepEqual(checkOrder(t, order).issues, []);
  const extra = clone(order);
  extra.items[0].result.components.push({ id: 'phantom', instances: [clone(order.items[0].result.components[0].instances[0])] });
  assert.deepEqual(paths(checkOrder(t, extra)), ['items[0].result.components.phantom']);
  const empty = clone(order);
  empty.items[0].result.components.push({ id: 'phantom', instances: [] });
  assert.equal(checkOrder(t, empty).ok, false);
  const nested = clone(order);
  nested.items[0].result.components[0].instances[0].components.push({ id: 'ghost', instances: [{}] });
  assert.deepEqual(paths(checkOrder(t, nested)), ['items[0].result.components.drive[0].components.ghost']);
  const twice = clone(order);
  twice.items[0].result.components.push(clone(order.items[0].result.components[0]));
  assert.equal(checkOrder(t, twice).ok, false);
});

test('I3 an order carries no member added by conditions, agreements or restrictions', () => {
  const t = load();
  const conditions = { oqf: '0.3', supplier: 's', codes: { std: { discounts: ['40'], coefficient: '2' } } };
  const order = orderFor(t);
  order.items[0].result = applyConditions(t, order.items[0].result, conditions);
  const issues = paths(checkOrder(t, order));
  for (const p of ['purchaseUnitTotal', 'purchaseTotal', 'saleUnitTotal', 'saleTotal', 'lines.base.purchase', 'lines.base.sale', 'components.drive[0].lines.base.purchase', 'components.drive[0].saleTotal']) {
    assert.ok(issues.includes(`items[0].result.${p}`), `${p} in ${issues.join(' ')}`);
  }
  const added = orderFor(t);
  const r = added.items[0].result;
  r.agreements = [];
  r.purchaseByLayer = [];
  r.lines[0].layers = [];
  r.lines[0].benefits = [];
  r.properties[0].restrictions = [];
  r.messages.push({ code: 'restricted', severity: 'warning', restriction: 'x' });
  const got = paths(checkOrder(t, added));
  for (const p of ['agreements', 'purchaseByLayer', 'lines.base.layers', 'lines.base.benefits', 'properties.color.restrictions', 'messages.restricted']) {
    assert.ok(got.includes(`items[0].result.${p}`), `${p} in ${got.join(' ')}`);
  }
  // purchaseTotal of the order itself stays permitted
  const own = orderFor(t);
  own.purchaseTotal = '1.00';
  assert.deepEqual(checkOrder(t, own).issues, []);
});

test('I3 the basket of an order carries no dealer price either', () => {
  const doc = tariffDoc();
  doc.basketLines = [{ id: 'carriage', kind: 'fee', price: '45' }];
  const t = loadTariff(doc);
  const order = orderFor(t);
  const b = evaluateBasket(t, { items: [order.items[0].input] });
  order.basket = { lines: b.lines, itemsTotal: b.itemsTotal, total: b.total };
  assert.deepEqual(checkOrder(t, order).issues, []);
  order.basket.lines[0].purchase = '1.00';
  order.basket.saleTotal = '1.00';
  assert.deepEqual(paths(checkOrder(t, order)).sort(), ['basket.lines.carriage.purchase', 'basket.saleTotal']);
});

test('M4 the taxCategory of a line of an item is compared', () => {
  const t = load();
  const order = orderFor(t);
  order.items[0].result.lines[0].taxCategory = 'reduced';
  assert.deepEqual(paths(checkOrder(t, order)), ['items[0].result.lines.base.taxCategory']);
});

test('M6 the result of a 0.3 tariff says its currency, not that of 0.1 or 0.2', () => {
  assert.equal(evaluate(load(), { product: 'awning' }).currency, 'EUR');
  assert.equal(evaluateBasket(load(), { items: [{ product: 'awning' }] }).currency, 'EUR');
  for (const v of ['0.1', '0.2']) assert.equal('currency' in evaluate(load(tariffDoc(v)), { product: 'awning' }), false);
});

test('M6 an order or an agreement in another currency is refused', () => {
  const t = load();
  const order = orderFor(t, {}, { currency: 'EUR' });
  assert.deepEqual(checkOrder(t, order).issues, []);
  order.tariff.currency = 'CHF';
  assert.deepEqual(paths(checkOrder(t, order)), ['tariff.currency']);
  const bad = orderFor(t);
  bad.items[0].result.currency = 'CHF';
  assert.deepEqual(paths(checkOrder(t, bad)), ['items[0].result.currency']);
  // a 0.1 tariff: the currency written is still that of the tariff
  const old = load(tariffDoc('0.1'));
  const o = orderFor(old, {}, { currency: 'EUR' });
  o.items[0].result.currency = 'EUR';
  assert.deepEqual(checkOrder(old, o).issues, []);
  const a = { oqf: '0.3', currency: 'CHF', agreement: { id: 'a', version: '1' }, supplier: 's', tariff: { id: 't' }, advantages: [{ id: 'x', target: { all: true }, effect: { amountOff: '5' } }] };
  assert.ok(validateAgreement(a, t).errors.some((e) => e.path === 'currency'));
  assert.throws(() => applyConditions(t, evaluate(t, { product: 'awning' }), null, { agreements: [a] }), /currency|CHF/);
  assert.ok(validateAgreement({ ...a, currency: 'EUR' }, t).valid);
  assert.ok(validateAgreement({ ...a, currency: 'euro' }).errors.some((e) => e.path === 'currency'));
});

function splitPackage() {
  const doc = tariffDoc();
  const { motor, ...rest } = doc.products;
  return writePackage({ 'tariff.json': { ...doc, include: ['tariff/b.json'], products: rest }, 'tariff/b.json': { products: { motor } }, 'media/a.txt': 'x' });
}

test('I7 tariffContentSha256 is the hash of the lines "<sha256>  <path>" of tariff.json and its includes', () => {
  const dir = splitPackage();
  const line = (p) => `${sha(readFileSync(join(dir, p)))}  ${p}\n`;
  assert.equal(tariffContentSha256(dir), sha(line('tariff.json') + line('tariff/b.json')));
  const file = join(dir, 'single.json');
  writeFileSync(file, JSON.stringify(tariffDoc()));
  assert.equal(tariffContentSha256(file), sha(readFileSync(file)));
});

test('I7 contentSha256 decides when the order carries it; another sha256 is then only a note', () => {
  const t = load();
  const a = 'a'.repeat(64);
  const b = 'b'.repeat(64);
  const order = orderFor(t, {}, { sha256: a, contentSha256: a });
  const same = checkOrder(t, order, { sha256: a, contentSha256: a.toUpperCase() });
  assert.deepEqual([same.ok, same.notes], [true, []]);
  const moved = checkOrder(t, order, { sha256: b, contentSha256: a });
  assert.equal(moved.ok, true);
  assert.deepEqual(moved.notes.map((n) => n.path), ['tariff.sha256']);
  assert.deepEqual(paths(checkOrder(t, order, { sha256: a, contentSha256: b })), ['tariff.contentSha256']);
  // without contentSha256 in the order, sha256 is compared as before
  const old = orderFor(t, {}, { sha256: a });
  assert.deepEqual(paths(checkOrder(t, old, { sha256: b, contentSha256: a })), ['tariff.sha256']);
});

test('I7 oqf order computes both hashes and prints the notes', () => {
  const dir = splitPackage();
  const t = loadTariff(dir);
  const order = orderFor(t, {}, { sha256: '0'.repeat(64), contentSha256: tariffContentSha256(dir) });
  const file = join(writePackage({ 'order.json': order }), 'order.json');
  const run = () => spawnSync(process.execPath, [CLI, 'order', dir, file], { encoding: 'utf8' });
  const ok = run();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /note: tariff\.sha256/);
  order.tariff.contentSha256 = '0'.repeat(64);
  writeFileSync(file, JSON.stringify(order));
  const no = run();
  assert.equal(no.status, 1);
  assert.match(no.stdout, /tariff\.contentSha256/);
});
