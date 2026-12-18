// Number formats: never a float, half-up rounding on the digits, typographic spaces; English and French styles side by side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFormats, localeOf, OqfError, normalize } from '../src/text.js';

const fr = createFormats(localeOf('fr')), en = createFormats(localeOf('en'));
const NARROW = ' ', NB = ' ';

test('euros (fr): thousands, decimal comma, symbol after a no-break space', () => {
  assert.equal(fr.euros('1027.76'), `1${NARROW}027,76${NB}€`);
  assert.equal(fr.euros(98), `98,00${NB}€`);
  assert.equal(fr.euros('1234567.8'), `1${NARROW}234${NARROW}567,80${NB}€`);
  assert.equal(fr.euros('0'), `0,00${NB}€`);
});
test('euros (en): comma thousands, decimal point', () => {
  assert.equal(en.euros('1234567.8'), `1,234,567.80${NB}€`);
});
test('short euros: no ",00" only when the cents are nil', () => {
  assert.equal(fr.euros('790.00', true), `790${NB}€`);
  assert.equal(fr.euros('790.50', true), `790,50${NB}€`);
});
test('half-up rounding on the digits, never through a float', () => {
  assert.equal(fr.euros('0.005'), `0,01${NB}€`); // 0.005 as a float is 0.00499999...
  assert.equal(fr.euros('99.995'), `100,00${NB}€`);
  assert.equal(fr.euros('1.004'), `1,00${NB}€`);
  assert.equal(fr.euros('2.675'), `2,68${NB}€`);
});
test('negative: a real minus sign, no "-0,00"', () => {
  assert.equal(fr.euros('-12'), `−12,00${NB}€`);
  assert.equal(fr.euros('-0.001'), `0,00${NB}€`);
});
test('other units', () => {
  assert.equal(fr.per_m2('98'), `98,00${NB}€/m²`);
  assert.equal(fr.per_lm('12.5'), `12,50${NB}€/ml`);
  assert.equal(en.per_lm('12.5'), `12.50${NB}€/lm`);
  assert.equal(fr.mm(1200), `1${NARROW}200${NB}mm`);
  assert.equal(fr.percent(10), `10${NB}%`);
  assert.equal(fr.percent('7.5'), `7,5${NB}%`);
  assert.equal(fr.number('1234.5', { decimals: 1 }), `1${NARROW}234,5`);
});
test('metres from millimetres', () => {
  assert.equal(fr.m(1250), `1,25${NB}m`);
  assert.equal(fr.m(1000), `1${NB}m`);
  assert.equal(fr.m(500), `0,5${NB}m`);
  assert.equal(fr.m(-1500), `−1,5${NB}m`);
});
test('invalid number: a clear error', () => {
  assert.throws(() => fr.euros('abc'), (e) => e instanceof OqfError && e.code === 'number-invalid');
});
test('normalize: accents, separators, case', () => {
  assert.equal(normalize('44/2.16.4'), '44_2_16_4');
  assert.equal(normalize('Croisée 2 vantaux'), 'croisee_2_vantaux');
  assert.equal(normalize('  C2+F '), 'c2_f');
});
