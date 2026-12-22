// cli.test.js: `oqf factory plan|pdf|check|validate`, through `run` and through the `oqf` binary of the reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.js';
import { loadFactoryPackage, canonicalJson } from '../src/index.js';
import { buildOrder, win, door } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.join(here, 'fixtures', 'render-pkg');
const OQF = path.join(here, '..', '..', 'reader', 'bin', 'oqf.js');
const pkg = loadFactoryPackage(PKG);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-cli-'));
const orderFile = path.join(tmp, 'order.json');
fs.writeFileSync(orderFile, JSON.stringify(buildOrder([win(1, 'Living room'), win(2, 'Office', { colour: 'special' }), door(3, 'Entrance')], { tariff: { id: 'demo_factory', version: '2026.1', sha256: pkg.tariffSha256 } })));
const go = async (args) => { const out = [], err = []; const code = await run(args, (l) => out.push(l), (l) => err.push(l)); return { code, out: out.join('\n'), err: err.join('\n') }; };

test('validate: a good package is OK; a broken one lists its rule and exits 3', async () => {
  const ok = await go(['validate', PKG]);
  assert.equal(ok.code, 0);
  assert.match(ok.out, /validate: OK/);
  const bad = path.join(tmp, 'bad');
  fs.cpSync(PKG, bad, { recursive: true });
  fs.appendFileSync(path.join(bad, 'factory/tables/glass_code.json'), ' ');
  const r = await go(['validate', bad]);
  assert.equal(r.code, 3);
  assert.match(r.out, /^F1 /m);
});

test('plan: canonical JSON on stdout or in a file, signals on stderr, the same bytes twice', async () => {
  const a = await go(['plan', PKG, orderFile, '--generated-on', '2026-12-18']);
  assert.equal(a.code, 0);
  const plan = JSON.parse(a.out);
  assert.equal(a.out, canonicalJson(plan));
  assert.match(a.err, /cell\(s\) to complete/);
  const file = path.join(tmp, 'plan.json');
  const b = await go(['plan', PKG, orderFile, '--generated-on', '2026-12-18', '--out', file]);
  assert.equal(b.code, 0);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), a.out);
});

test('pdf then check: the PDF and its HTML are written, the check replays the plan and reads the PDF', async () => {
  const out = path.join(tmp, 'out');
  const p = await go(['pdf', PKG, orderFile, '--out', out, '--generated-on', '2026-12-18']);
  assert.equal(p.code, 0, p.err);
  assert.ok(fs.existsSync(path.join(out, 'all.pdf')) && fs.existsSync(path.join(out, 'all.html')) && fs.existsSync(path.join(out, 'plan.json')));
  const c = await go(['check', PKG, orderFile, '--generated-on', '2026-12-18', '--pdf', path.join(out, 'all.pdf'), '--plan', path.join(out, 'plan.json')]);
  assert.equal(c.code, 0, c.out.slice(-600));
  assert.match(c.out, /check: OK$/);
  assert.equal(JSON.parse(c.out.slice(0, c.out.lastIndexOf('}') + 1)).ok, true);
  // a plan that was edited by hand fails
  const edited = path.join(tmp, 'plan-edited.json');
  fs.writeFileSync(edited, fs.readFileSync(path.join(out, 'plan.json'), 'utf8').replace('Living room', 'Living roon'));
  const f = await go(['check', PKG, orderFile, '--generated-on', '2026-12-18', '--plan', edited]);
  assert.equal(f.code, 3);
  assert.match(f.out, /^F9 /m);
  assert.match(f.out, /check: FAILED \(network not checked by rendering[^\n]*\)$/);
});

test('pdf --no-plan leaves the plan out of the PDF; a usage error is exit 1', async () => {
  const out = path.join(tmp, 'out-noplan');
  assert.equal((await go(['pdf', PKG, orderFile, '--out', out, '--no-plan', '--generated-on', '2026-12-18'])).code, 0);
  assert.ok(fs.statSync(path.join(out, 'all.pdf')).size < fs.statSync(path.join(tmp, 'out', 'all.pdf')).size);
  assert.equal((await go(['plan'])).code, 1);
  assert.equal((await go(['pdf', PKG, orderFile])).code, 1);
  assert.equal((await go([])).code, 1);
  assert.equal((await go(['help'])).code, 0);
});

test('`oqf factory ...` of the reader loads the factory commands on demand', () => {
  const r = spawnSync('node', [OQF, 'factory', 'validate', PKG], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /validate: OK/);
  assert.match(execFileSync('node', [path.join(here, '..', 'bin', 'oqf-factory.js'), 'validate', PKG], { encoding: 'utf8' }), /validate: OK/);
});
