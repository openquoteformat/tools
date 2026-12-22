// Order checking (specification, Part 2, sections 3 and 4).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOrder, compareResults, evaluate, loadTariff } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '..', '..', '..', 'spec', 'examples', 'pergola');
const skip = !existsSync(join(dir, 'order.json'));
const clone = (x) => JSON.parse(JSON.stringify(x));
const load = () => ({ tariff: loadTariff(join(dir, 'tariff.json')), order: JSON.parse(readFileSync(join(dir, 'order.json'), 'utf8')) });

test('order: the official example order is accepted by the check', { skip }, () => {
  const { tariff, order } = load();
  const res = checkOrder(tariff, order);
  assert.deepEqual(res.issues, []);
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 1);
});

test('order: a changed amount is refused and located (Part 2, section 4, step 4)', { skip }, () => {
  const { tariff, order } = load();
  const bad = clone(order);
  bad.items[0].result.lines[0].amount = '9000.00';
  const res = checkOrder(tariff, bad);
  assert.equal(res.ok, false);
  assert.ok(res.issues.some((i) => i.path === 'items[0].result.lines.base.amount'));
});

test('order: a difference inside a contained product is located', { skip }, () => {
  const { tariff, order } = load();
  const bad = clone(order);
  const left = bad.items[0].result.components.find((c) => c.id === 'left_screen').instances[0];
  left.properties.find((p) => p.id === 'fabric').value = 's5_grey';
  const res = checkOrder(tariff, bad);
  assert.ok(res.issues.some((i) => i.path === 'items[0].result.components.left_screen[0].properties.fabric.value'));
});

test('order: quote stage, blocked item, wrong tariff version, duplicate line are refused (Part 2, section 3)', { skip }, () => {
  const { tariff, order } = load();

  const quote = clone(order);
  quote.items[0].input.stage = 'quote';
  assert.ok(checkOrder(tariff, quote).issues.some((i) => i.path === 'items[0].input.stage'));

  // without the drain side the configuration is blocked at the order stage
  const blocked = clone(order);
  delete blocked.items[0].input.values.drain_side;
  blocked.items[0].result = evaluate(tariff, blocked.items[0].input);
  assert.equal(blocked.items[0].result.status, 'blocked');
  assert.ok(checkOrder(tariff, blocked).issues.some((i) => i.path === 'items[0].result.status'));

  const version = clone(order);
  version.tariff.version = '2027.1';
  const rv = checkOrder(tariff, version);
  assert.ok(rv.issues.some((i) => i.path === 'tariff.version'));
  assert.ok(rv.issues.some((i) => i.path === 'items[0].result.tariff'));

  const twice = clone(order);
  twice.items.push(clone(twice.items[0]));
  assert.ok(checkOrder(tariff, twice).issues.some((i) => i.path === 'items[1].line'));
});

test('order: a hash that does not match the tariff bytes is refused', { skip }, () => {
  const { tariff, order } = load();
  const res = checkOrder(tariff, { ...order, tariff: { ...order.tariff, sha256: 'f'.repeat(64) } }, { sha256: '0'.repeat(64) });
  assert.ok(res.issues.some((i) => i.path === 'tariff.sha256'));
});

test('order: text, label and visual are not compared; numbers are compared numerically', { skip }, () => {
  const { tariff, order } = load();
  const computed = evaluate(tariff, order.items[0].input);
  const other = clone(computed);
  other.visual = { anything: true };
  other.lines[0].label = 'another wording';
  other.properties.find((p) => p.id === 'width').value = '4500.0';
  assert.deepEqual(compareResults(other, computed), []);
});
