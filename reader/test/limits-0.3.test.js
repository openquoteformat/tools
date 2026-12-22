// Part 0, section 8 (Security): duplicate JSON members and limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, mkdirSync, openSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LoadError, LIMITS, loadTariff, validateTariff, evaluate, evaluateExpression } from '../src/index.js';
import { parseJson } from '../src/definition.js';
import { clone, tariffDoc, writePackage } from './corrections-helpers.js';

const N = 100_000;
const refuses = (text, re) => assert.throws(() => parseJson(text, 'x.json'), (e) => e instanceof LoadError && re.test(e.message));

test('a duplicate member is refused and its path named', () => {
  refuses('{"a":1,"a":2}', /duplicate member "a"/);
  refuses('{"products":{"p":{"lines":[{}, {"price":"1", "price":"2"}]}}}', /duplicate member "price" in products\.p\.lines\[1\]/);
  refuses('{"a":1,"\\u0061":2}', /duplicate member "a"/);
  refuses('{"x":{"q\\"":1,"q\\u0022":2}}', /duplicate member "q\\"" in x/);
});

test('the same name in two objects, or as a value, is not a duplicate', () => {
  const text = '{"a":{"a":"a","b":["a","a"]},"b":[{"a":1},{"a":2}],"c":"{\\"a\\":1,\\"a\\":2}","d\\\\":"e\\\\", "f" : {} }';
  assert.deepEqual(parseJson(text, 'x'), JSON.parse(text));
});

test('every document of a package is read with the same rule', () => {
  const dup = (doc) => JSON.stringify(doc).replace('"oqf":', '"oqf":"0.3","oqf":');
  const dir = writePackage({ 'tariff.json': dup(tariffDoc('0.3')) });
  assert.throws(() => loadTariff(dir), /tariff\.json: duplicate member "oqf"/);
  const tr = clone(tariffDoc('0.3'));
  tr.tariff.translations = { fr: 'translations/fr.json' };
  const dir2 = writePackage({ 'tariff.json': tr, 'translations/fr.json': '{"a":"1","a":"2"}' });
  assert.match(validateTariff(loadTariff(dir2)).errors.map((e) => e.message).join('\n'), /duplicate member "a"/);
});

test('deep JSON is refused with the limit named', () => {
  assert.ok(LIMITS.depth >= 100 && LIMITS.files >= 10_000 && LIMITS.bytes >= 200_000_000);
  refuses('['.repeat(N) + ']'.repeat(N), new RegExp(`limit of ${LIMITS.depth} levels`));
  const ok = '['.repeat(LIMITS.depth) + ']'.repeat(LIMITS.depth);
  assert.doesNotThrow(() => parseJson(ok, 'x'));
});

test('a deep expression is refused with a clear error, never a stack overflow', () => {
  for (const text of ['('.repeat(N) + '1' + ')'.repeat(N), '1' + '+1'.repeat(N), 'not '.repeat(N) + 'true', '-'.repeat(N) + '1']) {
    assert.throws(() => evaluateExpression(text, {}), (e) => e.name === 'ExprError' && /limit of \d+ nested levels/.test(e.message));
  }
  assert.equal(String(evaluateExpression('('.repeat(100) + '1' + ')'.repeat(100), {})), '1');
  assert.equal(String(evaluateExpression('1' + '+1'.repeat(100), {})), '101');
});

const withPrice = (price) => { const d = tariffDoc('0.3'); d.products.awning.lines[0].price = price; return d; };
const firstError = (d) => validateTariff(d).errors[0]?.message ?? '';

test('a tariff given as an object is held to the same limits', () => {
  assert.match(firstError(withPrice('1' + '+1'.repeat(N))), /limit of \d+ nested levels/);
  let ast = 1;
  for (let i = 0; i < N; i++) ast = { op: '+', args: [ast, 1] };
  assert.match(firstError(withPrice(ast)), /limit of \d+ levels/);
  const d = tariffDoc('0.3');
  let nest = 1;
  for (let i = 0; i < N; i++) nest = [nest];
  d['x-deep'] = nest;
  assert.match(firstError(d), /limit of \d+ levels/);
});

test('a long chain of references is refused, without hanging', () => {
  const chain = (n) => {
    const d = tariffDoc('0.3');
    d.products.awning.computed = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, expr: i < n - 1 ? `c${i + 1} + 1` : '1' }));
    return d;
  };
  const started = Date.now();
  assert.match(firstError(chain(20_000)), new RegExp(`chain of computed values.*limit of ${LIMITS.depth}`));
  assert.ok(Date.now() - started < 5000);
  assert.equal(validateTariff(chain(120)).valid, true);
  const d = tariffDoc('0.3');
  d.blocks = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`b${i}`, i < 4999 ? { use: [`b${i + 1}`] } : {}]));
  d.products.awning.use = ['b0'];
  assert.match(firstError(d), /chain of 'use'.*limit of/);
});

test('chains and expressions that are each under the limit never overflow the stack', () => {
  const d = tariffDoc('0.3');
  const n = LIMITS.depth - 1;
  d.products.awning.computed = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, expr: i < n - 1 ? `c${i + 1}` + '+1'.repeat(n) : '1' }));
  d.products.awning.lines[0].price = 'c0';
  try {
    const r = validateTariff(d);
    if (r.valid) evaluate(d, { product: 'awning' });
    else assert.match(r.errors[0].message, /limit/);
  } catch (e) {
    assert.notEqual(e.name, 'RangeError');
    assert.match(e.message, /limit/);
  }
});

test('too many files, too large or too deeply nested: the package is refused and the limit named', () => {
  const many = writePackage({ 'tariff.json': tariffDoc('0.3') });
  mkdirSync(join(many, 'media'));
  for (let i = 0; i <= LIMITS.files; i++) closeSync(openSync(join(many, 'media', `${i}`), 'w'));
  assert.throws(() => loadTariff(many), new RegExp(`limit of ${LIMITS.files} files`));

  const big = writePackage({ 'tariff.json': tariffDoc('0.3') });
  writeFileSync(join(big, 'big.bin'), '');
  truncateSync(join(big, 'big.bin'), LIMITS.bytes + 1); // a sparse file
  assert.throws(() => loadTariff(big), /limit of \d+ bytes/);
  assert.throws(() => loadTariff(join(big, 'big.bin')), /limit of \d+ bytes/);

  const deep = writePackage({ 'tariff.json': tariffDoc('0.3') });
  mkdirSync(join(deep, ...Array(LIMITS.depth + 1).fill('d')), { recursive: true });
  assert.throws(() => loadTariff(deep), new RegExp(`limit of ${LIMITS.depth} nested folders`));
});
