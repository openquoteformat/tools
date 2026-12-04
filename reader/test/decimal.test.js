import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from '../src/decimal.js';

const d = (s) => Decimal.parse(s);

test('canonical text (2.2)', () => {
  assert.equal(d('12.50').toString(), '12.5');
  assert.equal(d('-0').toString(), '0');
  assert.equal(d('0.000').toString(), '0');
  assert.equal(d('100').toString(), '100');
  assert.equal(d('-0.05').toString(), '-0.05');
  assert.equal(d('007.10').toString(), '7.1');
});

test('decimal string syntax', () => {
  assert.ok(Decimal.isDecimalString('12.50'));
  assert.ok(Decimal.isDecimalString('-3'));
  assert.ok(!Decimal.isDecimalString('01'));
  assert.ok(!Decimal.isDecimalString('1.'));
  assert.ok(!Decimal.isDecimalString('.5'));
  assert.ok(!Decimal.isDecimalString('1e3'));
});

test('JSON number goes through its shortest decimal form', () => {
  assert.equal(Decimal.fromNumber(0.1).toString(), '0.1');
  assert.equal(d('0.1').add(d('0.2')).toString(), '0.3');
  // an exponent is allowed: the value is the exact decimal the number denotes (2.2)
  assert.equal(Decimal.fromNumber(1e21).toString(), '1000000000000000000000');
  assert.equal(Decimal.fromNumber(1e-7).toString(), '0.0000001');
  assert.equal(Decimal.fromNumber(-2.5e-8).toString(), '-0.000000025');
  assert.equal(Decimal.fromNumber(1.5e22).toString(), '15000000000000000000000');
  assert.throws(() => Decimal.fromNumber(NaN), RangeError);
  assert.equal(Decimal.tryFrom('9.99').toString(), '9.99');
  assert.equal(Decimal.tryFrom('abc'), null);
  assert.equal(Decimal.tryFrom(1e21).toString(), '1000000000000000000000');
  assert.equal(Decimal.tryFrom(Infinity), null);
});

test('exact + - *', () => {
  assert.equal(d('0.1').mul(d('3')).toString(), '0.3');
  assert.equal(d('1.5').sub(d('2.25')).toString(), '-0.75');
  assert.equal(d('123456789012345678901234567890').mul(d('10')).toString(), '1234567890123456789012345678900');
});

test('division rounds half-up to 12 places, zero gives null', () => {
  assert.equal(d('1').div(d('3')).toString(), '0.333333333333');
  assert.equal(d('2').div(d('3')).toString(), '0.666666666667');
  assert.equal(d('-2').div(d('3')).toString(), '-0.666666666667');
  assert.equal(d('1').div(d('8')).toString(), '0.125');
  assert.equal(d('1').div(d('0')), null);
  assert.equal(d('1500').mul(d('1200')).div(d('1000000')).toString(), '1.8');
  // tie at the 13th decimal: 1 / 2^13 = 0.0001220703125 -> 0.000122070313
  assert.equal(d('1').div(d('8192')).toString(), '0.000122070313');
});

test('comparison', () => {
  assert.ok(d('1.0').eq(d('1')));
  assert.ok(d('1.5').gt(d('1.49')));
  assert.ok(d('-1').lt(d('0')));
});

test('round: four modes', () => {
  const r = (x, step, mode) => d(x).round(d(step), mode).toString();
  // half-up: nearest, ties away from zero
  assert.equal(r('2.5', '1', 'half-up'), '3');
  assert.equal(r('-2.5', '1', 'half-up'), '-3');
  assert.equal(r('0.375', '0.01', 'half-up'), '0.38');
  assert.equal(r('0.5225', '0.01', 'half-up'), '0.52');
  // half-even: ties to the even multiple
  assert.equal(r('2.5', '1', 'half-even'), '2');
  assert.equal(r('3.5', '1', 'half-even'), '4');
  assert.equal(r('-2.5', '1', 'half-even'), '-2');
  assert.equal(r('0.125', '0.01', 'half-even'), '0.12');
  assert.equal(r('0.135', '0.01', 'half-even'), '0.14');
  assert.equal(r('2.6', '1', 'half-even'), '3');
  // up: toward +infinity ; down: toward -infinity
  assert.equal(r('2.1', '1', 'up'), '3');
  assert.equal(r('-2.1', '1', 'up'), '-2');
  assert.equal(r('2.9', '1', 'down'), '2');
  assert.equal(r('-2.1', '1', 'down'), '-3');
  // multiples other than powers of ten
  assert.equal(r('12.3', '0.5', 'half-up'), '12.5');
  assert.equal(r('12.2', '0.5', 'half-up'), '12');
  assert.equal(r('7', '5', 'up'), '10');
  assert.equal(d('1').round(d('0'), 'up'), null);
});

test('toFixed and isMultipleOf', () => {
  assert.equal(d('2').toFixed(2), '2.00');
  assert.equal(d('0.125').toFixed(2), '0.13');
  assert.equal(d('-0.001').toFixed(2), '0.00');
  assert.equal(d('1234.5').toFixed(0), '1235');
  assert.ok(d('10').isMultipleOf(d('0.5')));
  assert.ok(!d('10.1').isMultipleOf(d('0.5')));
  assert.ok(d('1.5').isMultipleOf(d('0.1')));
});

test('toJSON: number up to 15 digits, else string', () => {
  assert.equal(d('4500').toJSON(), 4500);
  assert.equal(d('0.1').toJSON(), 0.1);
  assert.equal(d('1234567890123456').toJSON(), '1234567890123456');
});
