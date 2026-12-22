// A tariff that is not in euros is not printable in 0.3 (Part 3 §7.7, rule P7): the tags write `€`.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { build, BUILTIN_MODELS } from '../src/build.js';
import { preview } from '../src/preview.js';
import { check } from '../src/check.js';
import { run } from '../src/cli.js';
import { hasSpec, EXAMPLES } from './support.js';
import { mkdir, cleanup, copyExample } from './pkg-helpers.js';

after(cleanup);
/** A copy of the roller shutter in Swiss francs: with its print module, or without it; in the given version of the format. */
function francs({ print = true, oqf = '0.3' } = {}) {
  const pkg = copyExample('roller-shutter'), file = path.join(pkg, 'tariff.json'), t = JSON.parse(fs.readFileSync(file, 'utf8'));
  t.oqf = oqf; t.tariff.currency = 'CHF'; fs.writeFileSync(file, JSON.stringify(t, null, 2));
  const mf = path.join(pkg, 'manifest.json'), m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  if (!print) { fs.rmSync(path.join(pkg, 'print'), { recursive: true }); m.files = m.files.filter((f) => !f.path.startsWith('print/')); delete m.modules; }
  m.files.find((f) => f.path === 'tariff.json').sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(mf, JSON.stringify(m, null, 2));
  return pkg;
}
const p7 = (e) => e.rule === 'P7' && /CHF/.test(e.message);

describe('a tariff that is not in euros', { skip: !hasSpec && 'spec examples not found' }, () => {
  for (const [name, options] of Object.entries({ 'with print/': {}, 'without print/': { print: false }, 'of version 0.2': { oqf: '0.2' } })) {
    test(`${name}: validate reports P7 and no document is built`, async () => {
      const pkg = francs(options), lines = [];
      assert.equal(await run(['validate', pkg], (l) => lines.push(l)), 3, lines.join('\n'));
      assert.ok(lines.some((l) => /^P7 /.test(l)), lines.join('\n'));
      const out = mkdir();
      await assert.rejects(build({ package: pkg, out }), p7);
      assert.deepEqual(fs.readdirSync(out).filter((f) => f.endsWith('.html')), []);
      await assert.rejects(build({ package: pkg, model: path.join(BUILTIN_MODELS, 'plain'), out: mkdir() }), p7, 'a model that is not of the package');
    });
  }
  test('the preview is refused, and the check fails on a document made before', async () => {
    await assert.rejects(preview({ package: francs(), port: 0 }), p7);
    const r = await build({ package: path.join(EXAMPLES, 'roller-shutter'), out: mkdir() });
    const c = await check({ package: francs(), html: r.file });
    assert.equal(c.ok, false); assert.ok(c.report.errors.includes('currency-not-eur'));
  });
});
