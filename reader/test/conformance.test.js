import test from 'node:test';
import assert from 'node:assert/strict';
import { compareExpect, runCases } from '../src/index.js';
import { doc } from './helpers.js';

const result = () => ({
  status: 'ok', unitTotal: '9630.00', total: '9630.00', orderCode: 'PX-1',
  properties: [{ id: 'width', visible: true, value: 4500, origin: 'input' }, { id: 'lighting', visible: true, value: 'led', origin: 'input', allowed: ['none', 'led'] }],
  lines: [{ id: 'base', kind: 'base', amount: '9140.00', discountCode: 'pergola' }, { id: 'led', kind: 'option', amount: '490.00', discountCode: 'acc' }],
  messages: [{ code: 'rule', rule: 'max_area', severity: 'error', on: 'width', text: 't' }, { code: 'required', severity: 'error', on: 'height' }],
  components: [{ id: 'left', instances: [{ status: 'ok', unitTotal: '1620.00', properties: [{ id: 'w', value: 3000, visible: true, origin: 'bound' }], lines: [], messages: [], components: [] }] }, { id: 'right', instances: [] }],
  visual: { w: 4500, nested: { a: [1, 2.5] }, s: 'x' },
});
const paths = (d) => d.map((x) => x.path);

test('14 status, unitTotal, total, orderCode: equal; absent members are not checked', () => {
  assert.deepEqual(compareExpect({}, result()), []);
  assert.deepEqual(compareExpect({ status: 'ok', unitTotal: '9630.00', total: '9630.00', orderCode: 'PX-1' }, result()), []);
  assert.deepEqual(paths(compareExpect({ status: 'blocked', unitTotal: '9630.0', total: '1', orderCode: 'x' }, result())), ['status', 'unitTotal', 'total', 'orderCode']);
  const d = compareExpect({ unitTotal: '9630' }, result());
  assert.deepEqual([d[0].expected, d[0].actual], ['9630', '9630.00']); // no tolerance: amounts to the last digit
  assert.deepEqual(compareExpect({ unitTotal: null }, { ...result(), unitTotal: null }), []);
});

test('14 properties: each listed member equal, numbers numerically', () => {
  assert.deepEqual(compareExpect({ properties: { width: { value: 4500, visible: true, origin: 'input' }, lighting: { value: 'led', allowed: ['none', 'led'] } } }, result()), []);
  assert.deepEqual(compareExpect({ properties: { width: { value: 4500.0 } } }, result()), []);
  assert.deepEqual(paths(compareExpect({ properties: { width: { value: 4501, origin: 'default', visible: false } } }, result())), ['properties.width.value', 'properties.width.visible', 'properties.width.origin']);
  assert.deepEqual(paths(compareExpect({ properties: { lighting: { allowed: ['led', 'none'] } } }, result())), ['properties.lighting.allowed']); // order matters
  assert.deepEqual(paths(compareExpect({ properties: { nothing: { value: 1 } } }, result())), ['properties.nothing']);
  assert.deepEqual(paths(compareExpect({ properties: { lighting: { value: 1 } } }, result())), ['properties.lighting.value']); // a number is not a text
});

test('14 lines: exactly these, in this order, listed members equal', () => {
  assert.deepEqual(compareExpect({ lines: [{ id: 'base', amount: '9140.00' }, { id: 'led', discountCode: 'acc', kind: 'option' }] }, result()), []);
  assert.deepEqual(paths(compareExpect({ lines: [{ id: 'base' }] }, result())), ['lines']); // one missing
  assert.deepEqual(paths(compareExpect({ lines: [{ id: 'led' }, { id: 'base' }] }, result())), ['lines[0](base).id', 'lines[1](led).id']); // order
  assert.deepEqual(paths(compareExpect({ lines: [{ id: 'base', amount: '9140.0' }, { id: 'led' }] }, result())), ['lines[0](base).amount']);
  assert.deepEqual(compareExpect({ lines: [] }, { ...result(), lines: [] }), []);
});

test('14 messages: exactly these, in any order, matching on the listed members', () => {
  assert.deepEqual(compareExpect({ messages: [{ code: 'required' }, { code: 'rule', rule: 'max_area' }] }, result()), []);
  assert.deepEqual(compareExpect({ messages: [{ code: 'rule', severity: 'error', on: 'width' }, { on: 'height' }] }, result()), []);
  assert.equal(compareExpect({ messages: [{ code: 'required' }] }, result()).length, 1); // one too few
  assert.equal(compareExpect({ messages: [{ code: 'required' }, { code: 'required' }] }, result()).length, 1); // one message cannot match twice
  assert.equal(compareExpect({ messages: [{ code: 'rule', rule: 'other' }, { code: 'required' }] }, result()).length, 1);
  assert.equal(compareExpect({ messages: [{ severity: 'warning' }, { code: 'required' }] }, result()).length, 1);
  assert.deepEqual(compareExpect({ messages: [] }, { ...result(), messages: [] }), []);
  // matching needs a real assignment: {code:'rule'} and {severity:'error'} against 2 messages
  assert.deepEqual(compareExpect({ messages: [{ severity: 'error' }, { code: 'rule' }] }, result()), []);
  assert.equal(compareExpect({ messages: [{ text: 'is a compared member' }] }, result()).length, 1); // `text` is compared like the other members
});

test('14 components: instances exactly as many, each compared recursively', () => {
  assert.deepEqual(compareExpect({ components: { left: [{ status: 'ok', unitTotal: '1620.00', properties: { w: { value: 3000, origin: 'bound' } }, lines: [], messages: [] }], right: [] } }, result()), []);
  assert.deepEqual(paths(compareExpect({ components: { left: [{ unitTotal: '1.00' }] } }, result())), ['components.left[0].unitTotal']);
  assert.deepEqual(paths(compareExpect({ components: { left: [] } }, result())), ['components.left']);
  assert.deepEqual(paths(compareExpect({ components: { right: [{ status: 'ok' }] } }, result())), ['components.right']);
  assert.deepEqual(paths(compareExpect({ components: { nothing: [] } }, result())), ['components.nothing']);
  assert.deepEqual(paths(compareExpect({ components: { left: [{ properties: { w: { value: 1 } } }] } }, result())), ['components.left[0].properties.w.value']);
});

test('14 visual: equal as JSON, numbers compared numerically', () => {
  assert.deepEqual(compareExpect({ visual: { w: 4500, nested: { a: [1, 2.5] }, s: 'x' } }, result()), []);
  assert.deepEqual(compareExpect({ visual: { w: 4500.0, nested: { a: [1.0, 2.50] }, s: 'x' } }, result()), []);
  assert.deepEqual(paths(compareExpect({ visual: { w: 4500, s: 'x' } }, result())), ['visual']); // missing member
  assert.deepEqual(paths(compareExpect({ visual: { w: 4500, nested: { a: [1, 2.5] }, s: 'x', extra: 1 } }, result())), ['visual']);
  assert.deepEqual(paths(compareExpect({ visual: { w: 4500, nested: { a: [2.5, 1] }, s: 'x' } }, result())), ['visual']);
});

test('14 ignored: equal, in order', () => {
  const r = { ...result(), ignored: ['zzz', 'components.c[1]'] };
  assert.deepEqual(compareExpect({ ignored: ['zzz', 'components.c[1]'] }, r), []);
  assert.deepEqual(paths(compareExpect({ ignored: ['components.c[1]', 'zzz'] }, r)), ['ignored']);
  assert.deepEqual(paths(compareExpect({ ignored: [] }, r)), ['ignored']);
  assert.deepEqual(compareExpect({ ignored: [] }, { ...result(), ignored: [] }), []);
  assert.deepEqual(compareExpect({}, r), []); // absent: not checked
});

test('14 runCases: results per case, errors reported, counts', () => {
  const d = doc();
  const out = runCases(d, { oqf: '0.1', cases: [
    { id: 'good', input: { product: 'p' }, expect: { status: 'ok', unitTotal: '10.00' } },
    { id: 'bad', input: { product: 'p' }, expect: { unitTotal: '11.00', lines: [] } },
    { id: 'boom', input: { product: 'nope' }, expect: {} },
    { input: { product: 'p' }, expect: {} },
  ] });
  assert.deepEqual([out.passed, out.failed], [2, 2]);
  assert.deepEqual(out.results.map((r) => [r.id, r.ok]), [['good', true], ['bad', false], ['boom', false], ['#3', true]]);
  assert.deepEqual(out.results[1].differences.map((x) => x.path), ['unitTotal', 'lines']);
  assert.match(out.results[2].error, /unknown product/);
  assert.deepEqual(runCases(d, {}), { passed: 0, failed: 0, results: [] });
});
