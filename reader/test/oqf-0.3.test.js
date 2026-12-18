import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTariff, evaluate, loadTariff } from '../src/index.js';
import { doc } from './helpers.js';

test('a tariff of version 0.3 is accepted and evaluated: 0.3 does not change the tariff document', () => {
  const d = doc((x) => { x.oqf = '0.3'; });
  assert.deepEqual(validateTariff(d).errors, []);
  assert.equal(evaluate(loadTariff(d), { product: 'p' }).status, 'ok');
});

test('a 0.3 tariff carries nothing for printing (P4) nor for the workshop (F3)', () => {
  const printed = validateTariff(doc((x) => { x.oqf = '0.3'; x['x-print'] = {}; }));
  assert.ok(printed.errors.some((e) => /P4/.test(e.message)));
  const factory = validateTariff(doc((x) => { x.oqf = '0.3'; x['x-factory'] = {}; }));
  assert.ok(factory.errors.some((e) => /F3/.test(e.message)));
  assert.ok(validateTariff(doc((x) => { x.oqf = '0.3'; x.factory = {}; })).errors.length > 0);
  assert.deepEqual(validateTariff(doc((x) => { x.oqf = '0.1'; x['x-factory'] = {}; })).errors, [], 'a 0.1 tariff keeps its free extensions');
  assert.ok(validateTariff(doc((x) => { x.oqf = '0.4'; })).errors.length > 0);
});
