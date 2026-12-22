// Findings of the independent review of the 0.3 corrections.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate, orderItem, OrderError, EvaluationError, tariffContentSha256 } from '../src/index.js';
import { isSystemFile } from '../src/package-rules.js';
import { clone, load, sha, tariffDoc, writePackage } from './corrections-helpers.js';

test('a segment `.` or `..` is not a hidden name', () => {
  for (const path of ['conditions/./x.json', './tariff.json', 'a/../b']) assert.equal(isSystemFile(path), false, path);
  for (const path of ['.DS_Store', 'a/.git/x', 'conditions/.evil.json', 'media/Thumbs.db']) assert.equal(isSystemFile(path), true, path);
});

test('contentSha256 of a single document covers the files of its include, as for a package', () => {
  const doc = tariffDoc();
  const { motor } = doc.products;
  delete doc.products.motor;
  doc.include = ['parts/motor.json'];
  const part = JSON.stringify({ products: { motor } });
  const dir = writePackage({ 'tariff.json': doc, 'parts/motor.json': part });
  const single = join(dir, 'tariff.json');
  assert.equal(tariffContentSha256(single), tariffContentSha256(dir));
  const before = tariffContentSha256(single);
  writeFileSync(join(dir, 'parts/motor.json'), part.replace('"80"', '"999"'));
  writeFileSync(join(dir, 'other.json'), JSON.stringify(doc));
  assert.notEqual(tariffContentSha256(join(dir, 'other.json')), before);
  // without include, the hash of the document itself
  const plain = writePackage({ 'tariff.json': tariffDoc() });
  assert.equal(tariffContentSha256(join(plain, 'tariff.json')), sha(JSON.stringify(tariffDoc())));
});

test('orderItem: a hidden property that the tariff requires says the item cannot be ordered, without asking for a hidden value', () => {
  const doc = tariffDoc();
  doc.products.awning.properties[0].required = true;
  const conditions = { oqf: '0.3', supplier: 's', codes: { std: { discounts: ['40'] } }, restrictions: [{ id: 'r', target: { property: 'color' }, mode: 'hide' }] };
  assert.throws(() => orderItem(load(doc), { product: 'awning' }, { conditions }), (e) => {
    assert.ok(e instanceof OrderError);
    assert.match(e.message, /cannot be ordered with this restriction/);
    assert.match(e.message, /'color'/);
    assert.doesNotMatch(e.message, /choose|'white'/);
    return true;
  });
});

test('a very deep input is a limit error, never a stack overflow', () => {
  let input = { product: 'awning' };
  for (let i = 0; i < 20_000; i++) input = { product: 'awning', components: { drive: [input] } };
  for (const f of [() => orderItem(load(), input), () => evaluate(load(), clone({ product: 'awning', values: {} })) && evaluate(load(), input)]) {
    assert.throws(f, (e) => e instanceof EvaluationError && /limit of \d+ levels/.test(e.message));
  }
});
