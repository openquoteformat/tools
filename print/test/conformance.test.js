// The rendering conformance suite of the print module (spec/conformance/0.2/print, which 0.3 keeps, and spec/conformance/0.3/print): rules of Part 3 §15.
// valid/<name>/ are packages that pass; invalid/rule-P<n>-<reason>/ are packages that break the rule named in their folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HERE } from './support.js';
import { validatePackage, validatePrint, inRange } from '../src/validate.js';
import { loadTariff } from '../../reader/src/index.js';

const SUITE = path.resolve(HERE, '../../../spec/conformance/0.2/print');
const skip = !fs.existsSync(SUITE) && 'the conformance suite is not next to tools/';
const dirs = (kind) => (fs.existsSync(path.join(SUITE, kind)) ? fs.readdirSync(path.join(SUITE, kind)).sort().map((n) => [n, path.join(SUITE, kind, n)]) : []);

for (const [name, dir] of dirs('valid')) test(`valid/${name}: no violation of P1 to P9`, { skip }, async () => {
  const r = await validatePackage(dir); assert.deepEqual(r.violations, []);
  loadTariff(dir); // the package is also a package for the reader
});
for (const [name, dir] of dirs('invalid')) {
  const rule = name.match(/^rule-(P\d)-/)?.[1];
  test(`invalid/${name}: refused, with the rule ${rule}`, { skip }, async () => {
    assert.ok(rule, 'the folder name carries the rule');
    const r = await validatePackage(dir); assert.deepEqual(r.rules, [rule], JSON.stringify(r.violations));
  });
}
const SUITE_03 = path.resolve(HERE, '../../../spec/conformance/0.3/print/invalid');
test('the suite of 0.3 is read', { skip }, () => assert.ok(fs.readdirSync(SUITE_03).includes('rule-P7-currency-not-eur')));
for (const name of fs.existsSync(SUITE_03) ? fs.readdirSync(SUITE_03).filter((n) => n.startsWith('rule-')).sort() : []) {
  const rule = name.match(/^rule-(P\d)-/)?.[1], dir = path.join(SUITE_03, name);
  test(`0.3 invalid/${name}: refused, with the rule ${rule}`, async () => {
    const r = await validatePackage(dir); assert.deepEqual(r.rules, [rule], JSON.stringify(r.violations));
  });
}
test('the suite holds a refused package for each of P1, P3, P5, P7, P8, P9', { skip }, () => {
  const have = new Set(dirs('invalid').map(([n]) => n.match(/^rule-(P\d)-/)?.[1])); for (const r of ['P1', 'P3', 'P5', 'P7', 'P8', 'P9']) assert.ok(have.has(r), r);
});
test('validatePrint on a folder without print/manifest.json reports P3', () => assert.deepEqual(validatePrint(HERE).rules, ['P3']));
test('version ranges of target.versions', () => {
  assert.equal(inRange('2026.1', '>=2026.1 <2027'), true); assert.equal(inRange('2026.10', '>=2026.9 <2027'), true); assert.equal(inRange('2027', '>=2026.1 <2027'), false); assert.equal(inRange('2026.1', '2026.1'), true);
});
