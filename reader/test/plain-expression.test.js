import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression, expressionReferences, Decimal } from '../src/index.js';
import * as browser from '../src/browser.js';

// A plain scope is a JSON-like object: scalars are values, `parent` and `item` are nested scopes, other objects (or arrays) are components.
const scope = { width: 900, hand: 'left', fanlight: 'yes', flag: true, none: null, quantity: 2, market: 'FR', item: { product: 'door', line: 4 }, parent: { colour: 'white' }, glass: [{ code: 'D1' }, { code: 'D2' }] };

test('evaluateExpression: arithmetic gives a Decimal, comparison a boolean, text a string', () => {
  const v = evaluateExpression('width - 10', scope);
  assert.ok(v instanceof Decimal);
  assert.equal(v.toString(), '890');
  assert.equal(evaluateExpression("fanlight == 'yes'", scope), true);
  assert.equal(evaluateExpression("fanlight != 'none'", scope), true);
  assert.equal(evaluateExpression("hand == 'right'", scope), false);
  assert.equal(evaluateExpression("if flag then 'a' else 'b'", scope), 'a');
});

test('evaluateExpression: unknown names, null properties and bad paths give null (the language is total)', () => {
  assert.equal(evaluateExpression('nothing', scope), null);
  assert.equal(evaluateExpression('none', scope), null);
  assert.equal(evaluateExpression("none == 'x'", scope), false);
});

test('evaluateExpression: quantity, market, item.x, parent.x, c.x', () => {
  assert.equal(evaluateExpression('quantity', scope).toString(), '2');
  assert.equal(evaluateExpression("market == 'FR'", scope), true);
  assert.equal(evaluateExpression("item.product == 'door'", scope), true);
  assert.equal(evaluateExpression('item.line', scope).toString(), '4');
  assert.equal(evaluateExpression('parent.colour', scope), 'white');
  assert.equal(evaluateExpression('glass.code', scope), 'D1', 'a component path reads its first instance');
  assert.equal(evaluateExpression('item.mark', scope), null);
});

test('evaluateExpression: a syntax error throws ExprError', () => {
  assert.throws(() => evaluateExpression('width -', scope), { name: 'ExprError' });
});

test('expressionReferences lists the paths an expression reads, in order, without duplicates', () => {
  assert.deepEqual(expressionReferences("fanlight == 'yes' and width > 100 or fanlight == 'x'"), ['fanlight', 'width']);
  assert.deepEqual(expressionReferences('parent.colour == c.code'), ['parent.colour', 'c.code']);
  assert.deepEqual(expressionReferences('1 + 2'), []);
});

test('the browser entry exports them too, and the sync SHA-256', () => {
  assert.equal(browser.evaluateExpression('1 + 1', {}).toString(), '2');
  assert.deepEqual(browser.expressionReferences('a + b'), ['a', 'b']);
  assert.equal(browser.sha256HexSync(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
