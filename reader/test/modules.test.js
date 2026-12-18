// Modules and the print/ folder of a package (Part 0 / 0.2 §1.1). A 0.1 package is read as before.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { loadTariff } from '../src/index.js';

const tariff = { oqf: '0.2', tariff: { id: 't', version: '1' }, products: {} };
/** A sealed package folder: `extra` are more files, `manifest` overrides members of the manifest, `unlisted` are files present but not listed. */
function pkg({ oqf = '0.2', manifest = {}, extra = {}, unlisted = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-modules-'));
  const files = { 'tariff.json': JSON.stringify({ ...tariff, oqf }), ...extra };
  for (const [p, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), c); }
  const listed = Object.entries(files).filter(([p]) => p !== 'tariff.json' && !unlisted.includes(p)).concat([['tariff.json', files['tariff.json']]]);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ oqf, tariff: { id: 't', version: '1' }, files: listed.map(([p, c]) => ({ path: p, sha256: createHash('sha256').update(c).digest('hex') })), ...manifest }));
  return dir;
}
const PRINT = { 'print/manifest.json': '{}' };
const messages = (dir) => { try { loadTariff(dir); return []; } catch (e) { return (e.errors ?? []).map((x) => x.message); } };

describe('0.2: modules and print/', () => {
  test('a package with print/ that lists print is read', () => assert.deepEqual(messages(pkg({ manifest: { modules: ['print'] }, extra: PRINT })), []));
  test('a package without print/ and without modules is read', () => assert.deepEqual(messages(pkg()), []));
  test('print/ without "print" in modules is rejected', () => assert.match(messages(pkg({ extra: PRINT })).join(), /does not list "print"/));
  test('"print" in modules without print/manifest.json is rejected', () => assert.match(messages(pkg({ manifest: { modules: ['print'] } })).join(), /no print\/manifest\.json/));
  test('a module listed twice is rejected', () => assert.match(messages(pkg({ manifest: { modules: ['print', 'print'] }, extra: PRINT })).join(), /more than once/));
  test('a file of print/ missing from files is rejected', () => assert.match(messages(pkg({ manifest: { modules: ['print'] }, extra: { ...PRINT, 'print/x.css': 'a{}' }, unlisted: ['print/x.css'] })).join(), /must be listed/));
  test('a module the reader does not know is not a reason to refuse', () => assert.deepEqual(messages(pkg({ manifest: { modules: ['factory'] } })), []));
});
describe('0.1 is unchanged', () => {
  test('print/ without modules, and an unlisted file of print/, are only warnings', () => {
    const dir = pkg({ oqf: '0.1', extra: { ...PRINT, 'print/x.css': 'a{}' }, unlisted: ['print/x.css'] });
    assert.deepEqual(messages(dir), []); assert.ok(loadTariff(dir).warnings.some((w) => w.path === 'print/x.css'));
  });
});
