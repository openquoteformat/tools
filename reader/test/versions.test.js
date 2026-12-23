// 0.3 corrections B2: a reader reads 0.1 to 0.4 for every document, and refuses an unknown version.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCatalogue, checkOrder, loadTariff, validateAgreement, validateConditions, validateTariff, OQF_VERSIONS } from '../src/index.js';
import { orderFor, load, tariffDoc, writePackage } from './corrections-helpers.js';

const agreement = (oqf) => ({ oqf, agreement: { id: 'a', version: '1' }, supplier: 's', tariff: { id: 't' }, advantages: [{ id: 'x', target: { all: true }, effect: { discount: ['5'] } }] });
const versionError = (errors) => errors.some((e) => /oqf/.test(e.path));

test('the versions read are one list', () => assert.deepEqual(OQF_VERSIONS, ['0.1', '0.2', '0.3', '0.4']));

for (const v of ['0.1', '0.2', '0.3', '0.4']) {
  test(`conditions, agreement, catalogue, tariff, manifest and order of ${v} are read`, () => {
    assert.deepEqual(validateConditions({ oqf: v, supplier: 's', codes: {} }).errors, []);
    assert.deepEqual(validateAgreement(agreement(v)).errors, []);
    assert.deepEqual(checkCatalogue({ oqf: v, language: 'fr', messages: {} }, load().index(), 'c').errors, []);
    assert.deepEqual(validateTariff(tariffDoc(v)).errors, []);
    assert.ok(loadTariff(writePackage({ 'tariff.json': tariffDoc(v) }, { oqf: v })));
    const order = orderFor(load());
    order.oqf = v;
    assert.deepEqual(checkOrder(load(), order).issues, []);
  });
}

test('an unknown version is refused everywhere', () => {
  for (const v of ['0.5', '9.9']) {
    assert.ok(versionError(validateConditions({ oqf: v, supplier: 's', codes: {} }).errors));
    assert.ok(versionError(validateAgreement(agreement(v)).errors));
    assert.ok(versionError(checkCatalogue({ oqf: v, language: 'fr', messages: {} }, load().index(), 'c').errors));
    assert.ok(versionError(validateTariff(tariffDoc(v)).errors));
    assert.throws(() => loadTariff(writePackage({ 'tariff.json': tariffDoc() }, { oqf: v })), (e) => /version/.test(e.errors[0].message));
    const order = orderFor(load());
    order.oqf = v;
    assert.ok(checkOrder(load(), order).issues.some((i) => i.path === 'oqf'));
  }
});
