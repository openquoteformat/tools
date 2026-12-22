// A file that is not listed, or added by a system, is never read; an archive cannot write one file twice (review of 0.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assemblePackage } from '../src/package.js';
import { agreementDocs, conditionLayers, conditionRowsOf } from '../src/agreements.js';
import { readZip } from '../src/zip.js';
import { makeZip } from './helpers.js';

const enc = (x) => new TextEncoder().encode(typeof x === 'string' ? x : JSON.stringify(x));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const tariff = (oqf) => ({
  oqf, tariff: { id: 't', version: '1', currency: 'EUR', defaultLanguage: 'en', defaultDiscountCode: 'std' }, supplier: { id: 's', name: 'S' },
  discountCodes: [{ id: 'std' }], products: { p: { label: 'P', properties: [], lines: [{ id: 'base', kind: 'base', price: '315' }] } },
});
const evil = { oqf: '0.3', supplier: 's', codes: { std: { discounts: ['99'] } } };
const agreement = { agreement: { id: 'x', supplier: 's' }, advantages: [] };

/** A package whose manifest lists tariff.json and `listed`; `extra` files are added without being listed. */
function pkg(oqf, extra = {}, { listed = {} } = {}) {
  const files = new Map(Object.entries({ 'tariff.json': tariff(oqf), ...listed }).map(([p, x]) => [p, enc(x)]));
  const list = [...files].map(([path, b]) => ({ path, sha256: sha(b) }));
  files.set('manifest.json', enc({ oqf, tariff: { id: 't', version: '1' }, files: list }));
  for (const [p, x] of Object.entries(extra)) files.set(p, enc(x));
  return files;
}
const extras = { 'conditions/.evil.json': evil, 'conditions/evil.json': evil, 'conditions.json': evil, '.x/a.json': agreement, 'agreements/a.json': agreement, 'cases.json': { cases: [] }, 'media/x.png': 'x' };
const nothingRead = (p) => {
  assert.deepEqual(conditionLayers(p.files), []);
  assert.deepEqual(agreementDocs(p.files), []);
  assert.equal(conditionRowsOf(p.files), null);
  assert.deepEqual(p.cases, []);
  assert.equal(p.media.size, 0);
};

test('a file added by a system is never read, in any version and also while editing', async () => {
  const system = { 'conditions/.evil.json': evil, '.x/a.json': agreement, 'media/.x.png': 'x' };
  for (const oqf of ['0.1', '0.2', '0.3']) {
    for (const checkHashes of [true, false]) {
      const p = await assemblePackage(pkg(oqf, system), { checkHashes });
      assert.ok(p.tariff, `${oqf}: ${p.loadErrors.map((e) => e.message)}`);
      nothingRead(p);
    }
  }
  const alone = await assemblePackage(new Map([['tariff.json', enc(tariff('0.3'))], ['conditions/.evil.json', enc(evil)]]));
  nothingRead(alone);
});

test('a file that is not listed is never read: it refuses 0.3 and is left out before it', async () => {
  for (const oqf of ['0.1', '0.2']) {
    for (const checkHashes of [true, false]) {
      const p = await assemblePackage(pkg(oqf, { ...extras, 'broken.json': '{' }), { checkHashes });
      assert.ok(p.tariff, `${oqf}: ${p.loadErrors.map((e) => e.message)}`);
      nothingRead(p);
      assert.deepEqual(p.problems.filter((x) => x.blocking), []);
      assert.ok(p.packageWarnings.some((w) => w.path === 'conditions/evil.json'));
    }
  }
  assert.equal((await assemblePackage(pkg('0.3', extras))).tariff, null);
  const editing = await assemblePackage(pkg('0.3', extras), { checkHashes: false });
  assert.ok(editing.tariff);
  nothingRead(editing);
  const listed = await assemblePackage(pkg('0.3', {}, { listed: { 'conditions/dealer.json': evil } }));
  assert.equal(conditionLayers(listed.files).length, 1, 'a listed file is still read');
});

test('a system folder is never taken as the folder of the package', async () => {
  const wrapped = new Map([...pkg('0.3')].map(([p, b]) => [`my-tariff/${p}`, b]));
  wrapped.set('.a/tariff.json', enc({ ...tariff('0.3'), supplier: { id: 's', name: 'other' } }));
  const p = await assemblePackage(wrapped);
  assert.equal(p.tariff?.document.supplier.name, 'S');
});

test('a hash that differs refuses a package of 0.1 and 0.2 too, except while editing', async () => {
  for (const oqf of ['0.1', '0.2']) {
    const files = pkg(oqf);
    files.set('tariff.json', enc({ ...tariff(oqf), supplier: { id: 's', name: 'changed' } }));
    const p = await assemblePackage(files);
    assert.equal(p.tariff, null);
    assert.match(p.loadErrors.map((e) => e.message).join(), /sha256/);
    assert.ok((await assemblePackage(files, { checkHashes: false })).tariff);
  }
});

const zipOf = (...names) => {
  const entries = names.map((n) => [n, enc('{}')]);
  return makeZip({ size: entries.length, [Symbol.iterator]: () => entries[Symbol.iterator]() }, { deflate: false });
};

test('zip: segments `.`, `..` and empty are refused', async () => {
  for (const name of ['./tariff.json', './/tariff.json', 'conditions/./x.json', 'a//b', 'a/../b', './']) {
    await assert.rejects(readZip(zipOf('tariff.json', name)), /invalid path|leaves the package/, name);
  }
});

test('zip: two names that a system writes to the same file', async () => {
  for (const [a, b] of [['tariff.json', 'Tariff.json'], ['caf\u00e9.json', 'cafe\u0301.json'], ['tariff.json', 'tariff.json.'], ['tariff.json', 'tariff.json '], ['media/a.png', 'Media./a.png']]) {
    await assert.rejects(readZip(zipOf(a, b)), /same file|same path/, `${a} | ${b}`);
  }
  await assert.rejects(readZip(zipOf('a/.../b')), /invalid path/);
});

test('zip: the local header and the central directory name the same file, and no entry is left out of the count', async () => {
  const zip = zipOf('tariff.json');
  zip.set(enc('evil__.json'), 30); // the name in the local header
  await assert.rejects(readZip(zip), /two different names/);
  const hidden = zipOf('a', 'b');
  const v = new DataView(hidden.buffer);
  v.setUint16(hidden.length - 22 + 10, 1, true);
  await assert.rejects(readZip(hidden), /corrupt zip/);
});
