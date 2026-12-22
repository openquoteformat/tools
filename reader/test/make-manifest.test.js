// The script that writes the manifest of a fixture package: specification version of the tariff, modules of the folders present.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/make-manifest.js', import.meta.url));
const make = (tariff, folders = [], args = []) => {
  const dir = mkdtempSync(join(tmpdir(), 'oqf-manifest-'));
  writeFileSync(join(dir, 'tariff.json'), JSON.stringify(tariff));
  for (const f of folders) { mkdirSync(join(dir, f)); writeFileSync(join(dir, f, 'manifest.json'), '{}'); }
  execFileSync(process.execPath, [SCRIPT, dir, ...args]);
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  rmSync(dir, { recursive: true, force: true });
  return m;
};

test('the version and the identity come from the tariff, the modules from the folders', () => {
  const m = make({ oqf: '0.3', tariff: { id: 'demo', version: '2026.1' } }, ['print', 'factory']);
  assert.equal(m.oqf, '0.3');
  assert.deepEqual(m.tariff, { id: 'demo', version: '2026.1' });
  assert.deepEqual(m.modules, ['print', 'factory']);
  assert.ok(m.files.some((f) => f.path === 'print/manifest.json'));
});
test('a module raises the version it needs; a 0.1 package without module stays 0.1', () => {
  assert.equal(make({ oqf: '0.1', tariff: { id: 'demo', version: '1' } }, ['print']).oqf, '0.2');
  const m = make({ oqf: '0.1', tariff: { id: 'demo', version: '1' } });
  assert.equal(m.oqf, '0.1');
  assert.equal(m.modules, undefined);
});
test('the tariff id and version may still be given', () => {
  assert.deepEqual(make({ oqf: '0.2', tariff: { id: 'demo', version: '1' } }, [], ['other', '2']).tariff, { id: 'other', version: '2' });
});
