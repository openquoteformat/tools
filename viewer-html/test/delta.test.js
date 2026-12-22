import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPackage } from '../src/engine.js';
import { choiceEffect } from '../src/delta.js';
import { buildSearchIndex, searchProducts } from '../src/search.js';
import { folder, SPEC } from './helpers.js';

const { engine } = await openPackage(folder(`${SPEC}examples/showcase`), {});
const window = (values) => engine.evaluate(engine.tariff, { product: 'win_comfort', values });
const blockedRc2 = { security: 'rc2', glazing_type: 'double' }; // RC2 needs laminated glazing: the rule rc2_glass forbids it

test('from a valid article, a choice that blocks it is said "blocked", another one shows its price difference', () => {
  const now = window({ security: 'rc2', glazing_type: 'acoustic' });
  assert.equal(now.status, 'ok');
  assert.equal(choiceEffect(now, window(blockedRc2)), 'blocked');
  assert.match(choiceEffect(now, window({ security: 'rc2', glazing_type: 'acoustic', colour: 'ral7035' })), /^\d+\.\d\d$/);
});

test('on an article already blocked, a choice that is not the cause shows its price difference', () => {
  const now = window(blockedRc2);
  assert.equal(now.status, 'blocked');
  const next = window({ ...blockedRc2, colour: 'ral7035' });
  assert.equal(next.status, 'blocked');
  assert.match(choiceEffect(now, next), /^\d+\.\d\d$/);
  // the same reason, with another value of the same rule: still no new reason
  assert.notEqual(choiceEffect(now, window({ security: 'rc2', glazing_type: 'triple' })), 'blocked');
});

test('on an article already blocked, a choice that adds another reason is still said "blocked"', () => {
  const now = window(blockedRc2);
  assert.equal(choiceEffect(now, window({ ...blockedRc2, width: 2800, height: 2400 })), 'blocked');
});

test('a reason of a component counts as a reason of the article; a price that cannot be computed gives nothing', () => {
  const error = { code: 'rule', rule: 'r', severity: 'error', text: 'no' };
  const item = (status, messages = [], components = [], unitTotal = '10.00') => ({ status, messages, components, unitTotal });
  const inChild = (messages) => [{ id: 'shutter', instances: [item('blocked', messages)] }];
  const now = item('blocked', [error]);
  assert.equal(choiceEffect(now, item('blocked', [error], inChild([error]))), 'blocked');
  assert.equal(choiceEffect(item('blocked', [], inChild([error])), item('blocked', [], inChild([error]), '12.00')), '2.00');
  assert.equal(choiceEffect(now, item('blocked', [error], [], null)), null);
});

test('the search reads the translation catalogues: a French colour name finds the products that offer it', () => {
  const hits = searchProducts(buildSearchIndex(engine.tariff, 'fr'), 'bleu saphir');
  assert.ok(hits.some((h) => h.id === 'win_comfort'));
});
