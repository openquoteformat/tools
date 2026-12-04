import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeVerdict } from '../src/index.js';
import { doc } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const SUITE = join(here, '..', '..', '..', 'spec', 'conformance', '0.1');
const PACKAGE = join(SUITE, 'valid', 'shared-block-package');
const BIN = join(here, '..', 'bin', 'oqf.js');
const oqf = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });

const tmp = () => mkdtempSync(join(tmpdir(), 'oqf-verdict-'));
const write = (dir, name, data) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(data)); return p; };
// the base document prices product p at 10.00 (one base line)
const goodCase = { oqf: '0.1', cases: [{ id: 'c1', input: { product: 'p', values: { width: 100 } }, expect: { status: 'ok', unitTotal: '10.00' } }] };
const wrongCase = { oqf: '0.1', cases: [{ id: 'c1', input: { product: 'p', values: { width: 100 } }, expect: { status: 'ok', unitTotal: '11.00' } }] };

test('verdict: a valid package whose cases pass is a success', () => {
  const r = computeVerdict(PACKAGE);
  assert.equal(r.verdict, 'success');
  assert.equal(r.valid, true);
  assert.equal(r.cases.passed, 8);
  assert.equal(r.cases.failed, 0);
  assert.deepEqual(r.reasons, []);
});

test('cli verdict: success exits 0 and ends with one VERDICT line', () => {
  const r = oqf('verdict', PACKAGE);
  assert.equal(r.status, 0);
  const lines = r.stdout.trim().split('\n');
  assert.match(lines.at(-1), /^VERDICT: SUCCESS/);
  assert.equal(lines.filter((l) => l.startsWith('VERDICT:')).length, 1);
});

test('cli verdict: a tariff without any case is failed, with the reason', () => {
  const dir = tmp();
  const t = write(dir, 'tariff.json', doc());
  const r = oqf('verdict', t);
  assert.equal(r.status, 1);
  assert.match(r.stdout.trim().split('\n').at(-1), /^VERDICT: FAILED - no conformance case: nothing proves the prices/);
  const j = JSON.parse(oqf('verdict', t, '--json').stdout);
  assert.equal(j.verdict, 'failed');
  assert.equal(j.valid, true);
  assert.deepEqual(j.cases, { files: 0, passed: 0, failed: 0 });
  assert.deepEqual(j.reasons, ['no conformance case: nothing proves the prices']);
});

test('cli verdict: a package copied with its cases stays a success; a wrong case makes it failed', () => {
  const dir = tmp();
  const t = write(dir, 'tariff.json', doc());
  const good = write(dir, 'good.json', goodCase);
  const bad = write(dir, 'bad.json', wrongCase);
  assert.equal(oqf('verdict', t, good).status, 0);
  const r = oqf('verdict', t, good, bad, '--json');
  assert.equal(r.status, 1);
  const j = JSON.parse(r.stdout);
  assert.equal(j.verdict, 'failed');
  assert.deepEqual(j.cases, { files: 2, passed: 1, failed: 1 });
  assert.match(j.reasons[0], /case c1 fails/);
  const text = oqf('verdict', t, bad);
  assert.match(text.stdout, /expected: "11\.00"/);
  assert.match(text.stdout.trim().split('\n').at(-1), /^VERDICT: FAILED - case c1 fails/);
});

test('cli verdict: an invalid tariff is failed and does not run its cases', () => {
  const dir = tmp();
  const d = doc((x) => { x.products.p.lines[0].price = 'nonsense name +'; });
  const t = write(dir, 'tariff.json', d);
  const good = write(dir, 'good.json', goodCase);
  const j = JSON.parse(oqf('verdict', t, good, '--json').stdout);
  assert.equal(j.verdict, 'failed');
  assert.equal(j.valid, false);
  assert.ok(j.errors >= 1);
  assert.deepEqual(j.cases, { files: 1, passed: 0, failed: 0 });
});

test('cli verdict: an unreadable tariff or case file is failed (1), wrong usage is 2', () => {
  const dir = tmp();
  const missing = oqf('verdict', join(dir, 'nothing.json'));
  assert.equal(missing.status, 1);
  assert.match(missing.stdout.trim().split('\n').at(-1), /^VERDICT: FAILED/);
  const t = write(dir, 'tariff.json', doc());
  const noCases = oqf('verdict', t, join(dir, 'nothing.json'));
  assert.equal(noCases.status, 1);
  assert.equal(oqf('verdict').status, 2);
  assert.equal(oqf('verdict', t, '--bogus').status, 2);
});
