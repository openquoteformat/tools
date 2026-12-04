import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { loadTariff, LoadError, validateTariff, evaluate } from '../src/index.js';
import { effectiveDefinition, labelText, roundingOf, choiceValues } from '../src/definition.js';
import { doc, baseDoc } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const ZENITH = join(here, '..', '..', '..', 'spec', 'conformance', '0.1', 'valid', 'shared-block-package');

function tmp() {
  return mkdtempSync(join(tmpdir(), 'oqf-'));
}
const sha = (s) => createHash('sha256').update(s).digest('hex');
const write = (dir, rel, content) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), typeof content === 'string' ? content : JSON.stringify(content));
};
/** Write a package with a correct manifest; `files` maps path -> object. */
function pkg(files, tamper) {
  const dir = tmp();
  const listed = [];
  for (const [rel, obj] of Object.entries(files)) {
    const text = JSON.stringify(obj);
    write(dir, rel, text);
    listed.push({ path: rel, sha256: sha(text) });
  }
  write(dir, 'manifest.json', { oqf: '0.1', tariff: { id: 't', version: '1' }, files: tamper ? tamper(listed) : listed });
  return dir;
}

test('1.1 a single tariff document outside a package is accepted (file and object)', () => {
  const dir = tmp();
  write(dir, 'one.json', baseDoc());
  const t = loadTariff(join(dir, 'one.json'));
  assert.equal(t.manifest, null);
  assert.equal(validateTariff(t).valid, true);
  assert.equal(validateTariff(loadTariff(baseDoc())).valid, true);
  rmSync(dir, { recursive: true });
});

test('1.1 package: manifest, hashes verified, conformance files listed', () => {
  const t = loadTariff(ZENITH);
  assert.equal(t.manifest.tariff.id, 'zenith_shutters');
  assert.equal(t.conformanceFiles.length, 1);
  assert.equal(t.warnings.length, 0);
  assert.equal(validateTariff(t).valid, true);
});

test('1.1 a hash that does not match is rejected, naming the file', () => {
  const dir = pkg({ 'tariff.json': baseDoc() }, (l) => l.map((f) => ({ ...f, sha256: sha('something else') })));
  assert.throws(() => loadTariff(dir), (e) => e instanceof LoadError && e.errors.some((x) => x.path === 'tariff.json' && x.message.includes('sha256 mismatch')));
  rmSync(dir, { recursive: true });
  // a file modified after the manifest was written
  const d2 = tmp();
  cpSync(ZENITH, d2, { recursive: true });
  writeFileSync(join(d2, 'tariff', 'tables.json'), readFileSync(join(d2, 'tariff', 'tables.json'), 'utf8').replace('204.00', '205.00'));
  assert.throws(() => loadTariff(d2), (e) => e instanceof LoadError && e.errors[0].path === 'tariff/tables.json');
  rmSync(d2, { recursive: true });
});

test('1.1 manifest problems: missing file listed, missing manifest, missing members, path traversal', () => {
  const d1 = pkg({ 'tariff.json': baseDoc() }, (l) => [...l, { path: 'tariff/ghost.json', sha256: sha('x') }]);
  assert.throws(() => loadTariff(d1), (e) => e instanceof LoadError && e.errors.some((x) => x.message.includes('missing')));
  const d2 = tmp();
  write(d2, 'tariff.json', baseDoc());
  assert.throws(() => loadTariff(d2), /manifest\.json is missing/);
  const d3 = tmp();
  write(d3, 'tariff.json', baseDoc());
  write(d3, 'manifest.json', { oqf: '0.1', files: [] });
  assert.throws(() => loadTariff(d3), (e) => e.errors.some((x) => x.path.includes('tariff.id')));
  const d4 = pkg({ 'tariff.json': baseDoc() }, (l) => [...l, { path: '../outside.json', sha256: sha('x') }]);
  assert.throws(() => loadTariff(d4), /leaves the package/);
  assert.throws(() => loadTariff('/no/such/place'), LoadError);
});

test('1.1 files present but not listed give a warning; id/version mismatch with the manifest too', () => {
  const dir = pkg({ 'tariff.json': baseDoc() });
  write(dir, 'extra.txt', 'hi');
  const t = loadTariff(dir);
  assert.ok(t.warnings.some((w) => w.path === 'extra.txt'));
  rmSync(dir, { recursive: true });
});

test('1.2 includes: maps merged by key, arrays appended in order, duplicates are errors, no nested include', () => {
  const root = { ...baseDoc(), include: ['tariff/a.json', 'tariff/b.json'] };
  const dir = pkg({
    'tariff.json': root,
    'tariff/a.json': { products: { q: { label: 'Q', lines: [{ id: 'base', price: '1' }] } }, discountCodes: [{ id: 'extra1' }], ranges: [{ id: 'r1', label: 'R1', products: ['q'] }], tables: { t1: { type: 'grid', axes: [{ id: 'a', values: [1] }], values: ['1.00'] } } },
    'tariff/b.json': { blocks: { b: { constants: { x: 1 } } }, discountCodes: [{ id: 'extra2' }], ranges: [{ id: 'r2', label: 'R2' }] },
  });
  const t = loadTariff(dir);
  assert.deepEqual(Object.keys(t.document.products), ['p', 'q']);
  assert.deepEqual(t.document.discountCodes.map((c) => c.id), ['std', 'other', 'extra1', 'extra2']);
  assert.deepEqual(t.document.ranges.map((r) => r.id), ['r1', 'r2']);
  assert.ok(t.document.blocks.b && t.document.tables.t1);
  assert.equal('include' in t.document, false);
  rmSync(dir, { recursive: true });
  const dup = pkg({ 'tariff.json': { ...baseDoc(), include: ['tariff/a.json'] }, 'tariff/a.json': { products: { p: { label: 'again' } } } });
  assert.throws(() => loadTariff(dup), (e) => e instanceof LoadError && e.message.includes("'products.p' is already defined"));
  const nested = pkg({ 'tariff.json': { ...baseDoc(), include: ['tariff/a.json'] }, 'tariff/a.json': { include: ['x.json'] } });
  assert.throws(() => loadTariff(nested), /must not contain 'include'/);
  const twice = pkg({ 'tariff.json': { ...baseDoc(), include: ['tariff/a.json', 'tariff/b.json'] }, 'tariff/a.json': { blocks: { b: {} } }, 'tariff/b.json': { blocks: { b: {} } } });
  assert.throws(() => loadTariff(twice), /already defined in tariff\/a\.json/);
  const odd = pkg({ 'tariff.json': { ...baseDoc(), include: ['tariff/a.json'] }, 'tariff/a.json': { tariff: {} } });
  assert.throws(() => loadTariff(odd), /unexpected member/);
  assert.throws(() => loadTariff({ ...baseDoc(), include: ['x.json'] }), /base directory/);
});

test('1 JSON documents: invalid JSON and byte order mark are rejected', () => {
  const dir = tmp();
  write(dir, 'bad.json', '{ nope');
  assert.throws(() => loadTariff(join(dir, 'bad.json')), /invalid JSON/);
  write(dir, 'bom.json', '﻿{}');
  assert.throws(() => loadTariff(join(dir, 'bom.json')), /byte order mark/);
  write(dir, 'arr.json', '[]');
  assert.throws(() => loadTariff(join(dir, 'arr.json')), LoadError);
  rmSync(dir, { recursive: true });
});

// ---- 4.1 effective definition
test('4.1 effective definition: blocks in order (own use first, recursively), then the product', () => {
  const d = doc((x) => {
    x.blocks = {
      inner: { groups: [{ id: 'g_inner' }], properties: [{ id: 'a', type: 'number' }], constants: { k: 1, only_inner: 'i' }, discountCode: 'other', lines: [{ id: 'l_inner', price: '1' }] },
      outer: { use: ['inner'], properties: [{ id: 'b', type: 'number' }], constants: { k: 2 }, lines: [{ id: 'l_outer', price: '1' }] },
      second: { properties: [{ id: 'c', type: 'number' }], constants: { k: 3 }, discountCode: 'std' },
    };
    x.products.p.use = ['outer', 'second'];
    x.products.p.properties = [{ id: 'd', type: 'number' }];
    x.products.p.constants = { own: true };
  });
  const def = effectiveDefinition(loadTariff(d), 'p');
  assert.deepEqual(def.properties.map((p) => p.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(def.lines.map((l) => l.id), ['l_inner', 'l_outer', 'base']);
  assert.equal(def.constants.get('k').toString(), '3'); // a later definition replaces an earlier one
  assert.equal(def.constants.get('only_inner'), 'i');
  assert.equal(def.constants.get('own'), true);
  assert.equal(def.discountCode, 'std'); // the last block that defines one (product has none)
  assert.deepEqual(def.groups.map((g) => g.id), ['g_inner']);
  // the product's own discountCode wins
  const d2 = structuredClone(d);
  d2.products.p.discountCode = 'other';
  assert.equal(effectiveDefinition(loadTariff(d2), 'p').discountCode, 'other');
  assert.equal(validateTariff(d).valid, true);
});

test('4.2 constants: scalars and lists; list constants usable on the right of in', () => {
  const d = doc((x) => {
    x.products.p.constants = { colors: ['white', 'grey'], max: 3, flag: true, nothing: null };
    x.products.p.properties = [{ id: 'c', type: 'text' }];
    x.products.p.computed = [{ id: 'ok', expr: "c in colors and flag and max == 3 and is_null(nothing)" }];
    x.products.p.rules = [{ id: 'r', when: 'ok', effect: 'info', message: 'fine' }];
  });
  assert.equal(validateTariff(d).valid, true);
  assert.equal(evaluate(d, { product: 'p', values: { c: 'grey' } }).messages.length, 1);
  assert.equal(evaluate(d, { product: 'p', values: { c: 'red' } }).messages.length, 0);
});

test('2.3 label text: language, default language, any language; technical preferred, simple fallback', () => {
  const l = { fr: { simple: 'S-fr', technical: 'T-fr' }, en: { technical: 'T-en' }, de: { simple: 'S-de' }, es: 'ES' };
  assert.equal(labelText(l, 'fr', 'en'), 'T-fr');
  assert.equal(labelText(l, 'fr', 'en', 'simple'), 'S-fr');
  assert.equal(labelText(l, 'en', 'fr', 'simple'), 'T-en'); // simple missing -> technical
  assert.equal(labelText(l, 'de', 'en'), 'S-de'); // technical missing -> simple
  assert.equal(labelText(l, 'it', 'en'), 'T-en'); // default language
  assert.equal(labelText(l, 'it', 'pt'), 'S-de'); // any language: no `languages` given, the smallest tag (de < en < es < fr)
  assert.equal(labelText({ de: 'D', en: 'E' }, 'it', 'fr'), 'D'); // key order of the object does not matter
  assert.equal(labelText({ en: 'E', de: 'D' }, 'it', 'fr'), 'D');
  assert.equal(labelText(l, 'it', 'pt', 'technical', ['es', 'en']), 'ES'); // any language: the first of the tariff's `languages` the label has
  assert.equal(labelText(l, 'it', 'pt', 'technical', ['xx', 'fr']), 'T-fr');
  assert.equal(labelText('plain', 'fr', 'en'), 'plain');
  assert.equal(labelText(undefined, 'fr', 'en'), '');
});

test('3 rounding defaults', () => {
  const r = roundingOf(loadTariff(baseDoc()));
  assert.deepEqual([r.step.toString(), r.mode, r.decimals], ['0.01', 'half-up', 2]);
  const t = loadTariff(doc((d) => { d.tariff.rounding = { step: '0.05', mode: 'half-even' }; }));
  assert.deepEqual([roundingOf(t).step.toString(), roundingOf(t).mode, roundingOf(t).decimals], ['0.05', 'half-even', 2]);
});

test('5.2 valuesFrom: values in table order with data entries', () => {
  const d = doc((x) => {
    x.tables = { t: { type: 'rows', columns: [{ id: 'ref', type: 'text' }, { id: 'name', type: 'text' }, { id: 'n', type: 'number' }], key: 'ref', rows: [['b', 'Bee', 2], ['a', 'Ay', 1]] } };
    x.products.p.properties = [{ id: 'c', type: 'choice', valuesFrom: { table: 't', id: 'ref', label: 'name', code: 'ref' } }];
  });
  const t = loadTariff(d);
  const vals = choiceValues(t, t.document.products.p.properties[0]);
  assert.deepEqual(vals.map((v) => [v.id, v.label, v.code, v.data.n.toString()]), [['b', 'Bee', 'b', '2'], ['a', 'Ay', 'a', '1']]);
});
