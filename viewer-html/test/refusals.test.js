// The viewer opens packages received from others: it refuses what the reference reader refuses (Part 0, section 8; Part 1, section 1.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { assemblePackage } from '../src/package.js';
import { readZip } from '../src/zip.js';
import { loadFromUrl } from '../src/url.js';
import { LIMITS } from '../../reader/src/limits.js';
import { folder, makeZip, SPEC } from './helpers.js';

const enc = (x) => new TextEncoder().encode(typeof x === 'string' ? x : JSON.stringify(x));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const doc = {
  oqf: '0.3', tariff: { id: 't', version: '1', currency: 'EUR', defaultLanguage: 'en', defaultDiscountCode: 'std' }, supplier: { id: 's', name: 'S' },
  discountCodes: [{ id: 'std' }], products: { p: { label: 'P', properties: [], lines: [{ id: 'base', kind: 'base', price: '1' }] } },
};

/** A package: `files` (path -> value), a manifest listing all but `unlisted`. */
function pkg(files = {}, { manifest = {}, unlisted = [] } = {}) {
  const out = new Map(Object.entries({ 'tariff.json': doc, ...files }).map(([p, x]) => [p, enc(x)]));
  const list = [...out].filter(([p]) => !unlisted.includes(p)).map(([path, b]) => ({ path, sha256: sha(b) }));
  out.set('manifest.json', enc({ oqf: '0.3', tariff: { id: 't', version: '1' }, files: list, ...manifest }));
  return out;
}

async function refused(files, re, options) {
  const p = await assemblePackage(files, options);
  assert.equal(p.tariff, null, `expected a refusal (${re})`);
  const said = [...p.loadErrors.map((e) => e.message), ...p.problems.filter((x) => x.blocking).map((x) => `${x.file} ${x.message}`)].join('\n');
  assert.match(said, re);
  assert.ok(p.problems.some((x) => x.blocking), 'the Problems tab says why');
}

const opens = async (files, options) => {
  const p = await assemblePackage(files, options);
  assert.ok(p.tariff, p.loadErrors.map((e) => e.message).join('\n'));
};

test('a correct 0.3 package opens, with the files the system adds by itself', async () => {
  await opens(pkg());
  await opens(new Map([...pkg(), ['.DS_Store', enc('x')], ['media/Thumbs.db', enc('x')]]));
});

test('0.3: a file that is not listed, at the root or outside the package folder', async () => {
  await refused(pkg({ 'note.txt': 'x' }, { unlisted: ['note.txt'] }), /note\.txt/);
  const wrapped = new Map([...pkg()].map(([p, b]) => [`my-tariff/${p}`, b]));
  await opens(wrapped);
  await opens(new Map([...wrapped, ['__MACOSX/my-tariff/._tariff.json', enc('x')]]));
  await refused(new Map([...wrapped, ['extra.js', enc('x')]]), /extra\.js/);
});

test('0.3: a hash that differs, a file missing, another tariff in the manifest', async () => {
  const f = pkg();
  f.set('tariff.json', enc({ ...doc, supplier: { id: 's', name: 'changed' } }));
  await refused(f, /sha256/);
  const g = pkg({ 'note.txt': 'x' });
  g.delete('note.txt');
  await refused(g, /note\.txt/);
  await refused(pkg({}, { manifest: { tariff: { id: 't', version: '2' } } }), /version '2'/);
});

test('an unknown version and modules are refused, also while editing', async () => {
  for (const options of [{}, { checkHashes: false }]) {
    await refused(pkg({}, { manifest: { oqf: '0.9' } }), /unknown specification version '0\.9'/, options);
    await refused(pkg({ 'factory/note.txt': 'x' }), /folder factory\//, options);
    await refused(pkg({}, { manifest: { modules: ['print'] } }), /print\/manifest\.json/, options);
  }
  await opens(pkg({ 'note.txt': 'x' }, { unlisted: ['note.txt'] }), { checkHashes: false }); // a folder being written
});

test('paths that leave the package are refused', async () => {
  for (const path of ['../out.txt', 'a/../../out.txt', '/etc/x', 'C:/x', 'a\\b.txt']) {
    await refused(new Map([...pkg(), [path, enc('x')]]), /path/, { checkHashes: false });
  }
  await refused(pkg({}, { manifest: { files: [{ path: '../x', sha256: '0' }] } }), /leaves the package/);
});

/** A zip with the given [name, bytes] entries, the same name twice included. */
const zipOf = (entries) => makeZip({ size: entries.length, [Symbol.iterator]: () => entries[Symbol.iterator]() });
const central = (zip) => { const v = new DataView(zip.buffer); for (let i = 0; i < zip.length - 4; i++) if (v.getUint32(i, true) === 0x02014b50) return [v, i]; return null; };

test('zip: two entries of the same path, a symbolic link, a path that leaves the archive', async () => {
  await assert.rejects(readZip(zipOf([['tariff.json', enc('{}')], ['tariff.json', enc('[]')]])), /two entries.*tariff\.json/);
  await assert.rejects(readZip(zipOf([['../x', enc('1')]])), /leaves the package/);
  await assert.rejects(readZip(zipOf([['a\\b', enc('1')]])), /invalid path/);
  const link = zipOf([['link', enc('/etc/passwd')]]);
  const [v, at] = central(link);
  v.setUint8(at + 5, 3); // made by unix
  v.setUint32(at + 38, (0o120777 << 16) >>> 0, true);
  await assert.rejects(readZip(link), /symbolic link/);
});

test('zip: the limits are named, also when the sizes written in the archive are false', async () => {
  const many = Array.from({ length: LIMITS.files + 1 }, (_, i) => [`m/${i}`, new Uint8Array(0)]);
  await assert.rejects(readZip(zipOf(many)), new RegExp(`limit of ${LIMITS.files} files`));
  const declared = zipOf([['big', enc('x')]]);
  const [v, at] = central(declared);
  v.setUint32(at + 24, LIMITS.bytes + 1, true);
  await assert.rejects(readZip(declared), /limit of \d+ bytes/);
  // a bomb: the archive declares 1 byte and inflates past the limit
  const zeros = Buffer.alloc(LIMITS.bytes + 1);
  const comp = deflateRawSync(zeros);
  const bomb = zipOf([['bomb', new Uint8Array(0)]]);
  const [bv, b] = central(bomb);
  const cd = bomb.subarray(b, bomb.length - 22);
  const local = Buffer.from(bomb.subarray(0, 30 + 4));
  local.writeUInt32LE(comp.length, 18);
  bv.setUint32(b + 20, comp.length, true);
  bv.setUint32(b + 24, 1, true);
  const end = Buffer.from(bomb.subarray(bomb.length - 22));
  end.writeUInt32LE(local.length + comp.length, 16);
  await assert.rejects(readZip(new Uint8Array(Buffer.concat([local, comp, cd, end]))), /limit of \d+ bytes/);
});

test('too many files or folders too deep in a dropped folder', async () => {
  const many = pkg();
  for (let i = 0; i <= LIMITS.files; i++) many.set(`media/${i}`, new Uint8Array(0));
  await refused(many, new RegExp(`limit of ${LIMITS.files} files`), { checkHashes: false });
  await refused(new Map([...pkg(), [`${'d/'.repeat(LIMITS.depth + 1)}x`, enc('x')]]), /nested folders/, { checkHashes: false });
});

test('a duplicate member, a too deep document and a byte order mark are refused', async () => {
  const dup = JSON.stringify(doc).replace('"price":"1"', '"price":"1","price":"0"');
  await refused(new Map([['tariff.json', enc(dup)]]), /duplicate member "price"/);
  await refused(pkg({ 'tariff.json': dup }), /duplicate member "price"/, { checkHashes: false });
  await refused(new Map([['tariff.json', enc('['.repeat(100_000) + ']'.repeat(100_000))]]), /Nested too deeply/);
  await refused(new Map([['tariff.json', enc(`﻿${JSON.stringify(doc)}`)]]), /byte order mark/);
});

test('an address: a file named by the tariff that leaves its folder is not fetched', async () => {
  const asked = [];
  const tariff = { ...doc, include: ['a/../../secret.json', '..\\x.json'] };
  await loadFromUrl('https://h.test/t/tariff.json', async (url) => { asked.push(String(url)); return new Response(String(url).endsWith('tariff.json') ? JSON.stringify(tariff) : '', { status: String(url).endsWith('tariff.json') ? 200 : 404 }); });
  assert.ok(asked.every((u) => u.startsWith('https://h.test/t/')), asked.join(' '));
});

test('every refused package of the 0.3 conformance suite is refused', async () => {
  const root = join(SPEC, 'conformance', '0.3', 'packages', 'refused');
  const hasLink = (d) => readdirSync(d).some((e) => { const s = lstatSync(join(d, e)); return s.isSymbolicLink() || (s.isDirectory() && hasLink(join(d, e))); });
  let n = 0;
  for (const name of readdirSync(root)) {
    const dir = join(root, name, 'package');
    if (!existsSync(dir) || hasLink(dir)) continue; // a browser does not see that a file of a folder is a link
    if (name === 'unknown-catalogue-version') continue; // its version, 0.4, was unknown to a reader of 0.3; this one reads it (spec/conformance/0.4/README.md)
    const p = await assemblePackage(folder(dir));
    const errors = p.tariff ? validate(p.tariff).errors : [{}];
    assert.ok(errors.length > 0, `${name} is accepted`);
    n++;
  }
  assert.ok(n >= 5);
});

test('every example of the specification still opens', async () => {
  const root = join(SPEC, 'examples');
  for (const name of readdirSync(root)) {
    if (!existsSync(join(root, name, 'tariff.json'))) continue;
    const p = await assemblePackage(folder(join(root, name)));
    assert.ok(p.tariff, `${name}: ${p.loadErrors.map((e) => e.message).join('; ')}`);
    assert.deepEqual(p.problems.filter((x) => x.blocking).map((x) => x.message), [], name);
    assert.deepEqual(validate(p.tariff).errors, [], name);
  }
});

import { validateTariff as validate } from '../../reader/src/browser.js';
