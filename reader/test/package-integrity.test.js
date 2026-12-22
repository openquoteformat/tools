// 0.3 corrections I5 (integrity of a package) and I6 (modules in 0.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTariff, validateTariff, LoadError } from '../src/index.js';
import { tariffDoc, writePackage } from './corrections-helpers.js';

const refused = (dir, re) => assert.throws(() => loadTariff(dir), (e) => e instanceof LoadError && re.test(`${e.message} ${e.errors.map((x) => `${x.path} ${x.message}`).join(' ')}`));
const t = (v = '0.3') => ({ 'tariff.json': tariffDoc(v) });

test('I5 in 0.3 a file that is not listed refuses the package', () => {
  refused(writePackage({ ...t(), 'notes.txt': 'x' }, { unlisted: ['notes.txt'] }), /notes\.txt.*not listed/);
});

test('I5 the files the operating system adds are accepted and never read', () => {
  const os = ['.DS_Store', 'media/._a', 'Thumbs.db', 'media/desktop.ini', 'conformance/._cases.json'];
  const loaded = loadTariff(writePackage({ ...t(), ...Object.fromEntries(os.map((p) => [p, 'junk'])) }, { unlisted: os }));
  assert.deepEqual(loaded.conformanceFiles, []);
  const doc = { ...tariffDoc(), include: ['tariff/.x.json'] };
  refused(writePackage({ 'tariff.json': doc, 'tariff/.x.json': {} }, { unlisted: ['tariff/.x.json'] }), /not listed/);
});

for (const v of ['0.1', '0.2']) {
  test(`I5 in ${v} an unlisted file is a warning, and it is never read`, () => {
    const warned = loadTariff(writePackage({ ...t(v), 'notes.txt': 'x', 'conformance/c.json': { cases: [] } }, { oqf: v, unlisted: ['notes.txt', 'conformance/c.json'] }));
    assert.deepEqual(warned.warnings.map((w) => w.path).sort(), ['conformance/c.json', 'notes.txt']);
    assert.deepEqual(warned.conformanceFiles, []);
    const inc = { ...tariffDoc(v), include: ['tariff/b.json'] };
    refused(writePackage({ 'tariff.json': inc, 'tariff/b.json': {} }, { oqf: v, unlisted: ['tariff/b.json'] }), /not listed/);
    const tr = tariffDoc(v);
    tr.tariff.translations = { fr: 'translations/fr.json' };
    const pkg = loadTariff(writePackage({ 'tariff.json': tr, 'translations/fr.json': { oqf: v, language: 'fr', messages: {} } }, { oqf: v, unlisted: ['translations/fr.json'] }));
    assert.ok(validateTariff(pkg).errors.some((e) => /not listed/.test(e.message)));
    refused(writePackage(t(v), { oqf: v, unlisted: ['tariff.json'] }), /not listed/);
  });
}

test('I5 a symbolic link is refused in every version, even one that is not listed or hidden', () => {
  const outside = join(tmpdir(), `oqf-outside-${process.pid}`);
  writeFileSync(outside, '{}');
  for (const v of ['0.1', '0.2', '0.3']) {
    for (const name of ['extra.json', '.hidden']) {
      const dir = writePackage(t(v), { oqf: v });
      symlinkSync(outside, join(dir, name));
      refused(dir, /symbolic link/);
    }
  }
});

test('I5 paths with a backslash, a drive letter or ".." are refused', () => {
  for (const path of ['a\\b.json', 'C:/b.json', 'C:b.json', '/b.json', 'tariff/../tariff.json']) {
    refused(writePackage({ 'tariff.json': { ...tariffDoc(), include: [path] } }), /path/);
    refused(writePackage(t(), { manifest: { files: [{ path, sha256: '0' }] } }), /path/);
  }
});

test('I6 modules are checked in 0.2 and 0.3 for print, in 0.3 for factory', () => {
  for (const [v, m] of [['0.2', 'print'], ['0.3', 'print'], ['0.3', 'factory']]) {
    const files = { ...t(v), [`${m}/manifest.json`]: {} };
    refused(writePackage(files, { oqf: v }), new RegExp(`does not list "${m}"`));
    refused(writePackage(t(v), { oqf: v, modules: [m] }), new RegExp(`has no ${m}/manifest\\.json`));
    assert.ok(loadTariff(writePackage(files, { oqf: v, modules: [m] })));
  }
  refused(writePackage({ ...t('0.2'), 'print/manifest.json': {} }, { oqf: '0.2', modules: ['print'], unlisted: ['print/manifest.json'] }), /must be listed/);
  assert.ok(loadTariff(writePackage({ ...t('0.2'), 'factory/manifest.json': {} }, { oqf: '0.2' })), 'factory is not a module of 0.2');
});

test('I5 a media path with a backslash or a drive letter is refused in a 0.3 tariff', () => {
  for (const path of ['media\\a.png', 'C:/a.png']) {
    for (const [v, valid] of [['0.3', false], ['0.2', true]]) {
      const doc = tariffDoc(v);
      doc.supplier.media = [{ path }, { path: 'm.glb', role: 'model', fallback: path }];
      assert.equal(validateTariff(doc).errors.filter((e) => /media path/.test(e.message)).length === 0, valid, `${v} ${path}`);
    }
  }
});
