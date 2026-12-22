import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, loadTariff, parseBenchTable, runBench } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const EXAMPLES = join(here, '..', '..', '..', 'spec', 'examples');
const PERGOLA = join(EXAMPLES, 'pergola', 'tariff.json');
const SHUTTER = join(EXAMPLES, 'roller-shutter', 'tariff.json');
const BIN = join(here, '..', 'bin', 'oqf.js');
const oqf = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const tmpFile = (name, text) => { const p = join(mkdtempSync(join(tmpdir(), 'oqf-bench-')), name); writeFileSync(p, text); return p; };

test('bench table: one row per price, sparse columns, decimal comma, component columns', () => {
  const t = loadTariff(PERGOLA);
  const { cases, errors } = parseBenchTable([
    '# a comment',
    'id;product;width;lighting;front_closure;left_screen;left_screen.fabric;height;expected;source',
    'defaults;bioclim_px;;;;;;;8310,00;price list p. 3',
    'with-screen;bioclim_px;4500;led;screen;screen_zip;s1_black;;13 595,00 €;',
    'screen-alone;screen_zip;3000;;;;;2500;1290;',
    '',
  ].join('\n'), t);
  assert.deepEqual(errors, []);
  assert.deepEqual(cases[0], { id: 'defaults', input: { product: 'bioclim_px' }, expect: { status: 'ok', unitTotal: '8310.00' }, 'x-source': 'price list p. 3' });
  assert.deepEqual(cases[1].input, {
    product: 'bioclim_px',
    values: { width: '4500', lighting: 'led', front_closure: 'screen' },
    components: { left_screen: [{ product: 'screen_zip', values: { fabric: 's1_black' } }] },
  });
  assert.equal(cases[1].expect.unitTotal, '13595.00');
  const r = runBench(t, cases);
  assert.equal(r.passed, 3);
  assert.equal(r.failed, 0);
  assert.equal(r.commonRatio, null);
});

test('bench table: a component column without product takes the first accepted product; booleans; expected status', () => {
  const t = loadTariff(PERGOLA);
  const { cases, errors } = parseBenchTable([
    'product,power_supply,left_screen.width,left_screen.operation,expected',
    'bioclim_px,no,,,blocked',
    'bioclim_px,,2000,crank,9640.00',
  ].join('\n'), t);
  assert.deepEqual(errors, []);
  assert.equal(cases[0].id, 'line-2');
  assert.deepEqual(cases[0].input.values, { power_supply: false });
  assert.deepEqual(cases[0].expect, { status: 'blocked' });
  assert.deepEqual(cases[1].input.components, { left_screen: [{ values: { width: '2000', operation: 'crank' } }] });
  // the first row has no screen: the power supply rule does not fire, so `blocked` is not obtained
  const r = runBench(t, cases);
  assert.equal(r.rows[1].ok, true);
  assert.equal(r.rows[0].ok, false);
  assert.match(r.rows[0].problems[0], /^status: expected "blocked", obtained "ok"$/);
});

test('bench table: what cannot be read is reported with its line, and the row is not run', () => {
  const t = loadTariff(SHUTTER);
  const { cases, errors } = parseBenchTable([
    'product;width;height;colour;expected',
    'vr_alu37;x;;;100',
    'vr_unknown;;;;5',
    'vr_alu37;;;blue;100',
    'vr_alu37;;;;soon',
    ';;;;10',
  ].join('\n'), t);
  assert.equal(cases.length, 0);
  assert.deepEqual(errors, [
    "line 2: 'x' is not a number (property 'width')",
    "line 3: unknown product 'vr_unknown'",
    "line 4: product 'vr_alu37' has no property or component 'colour'",
    "line 5: 'soon' is not a price, 'blocked' or 'on-request'",
    'line 6: no product',
  ]);
  assert.deepEqual(parseBenchTable('product;width\nvr_alu37;1000', t).errors, ["the first line has no column 'expected'"]);
  assert.deepEqual(parseBenchTable('\n', t).errors, ['the table is empty']);
});

test('bench: prices compare as numbers, within the tolerance; the gap and the ratio are given', () => {
  const t = loadTariff(SHUTTER);
  const c = (id, unitTotal) => ({ id, input: { product: 'vr_alu37' }, expect: { unitTotal } });
  const exact = runBench(t, [c('same', '199.00'), c('short', '199'), c('cent', '199.01'), c('far', '190.00')]);
  assert.deepEqual(exact.rows.map((r) => r.ok), [true, true, false, false]);
  assert.equal(exact.rows[2].gap, '-0.01');
  assert.equal(exact.rows[3].gap, '+9.00');
  assert.ok(Math.abs(exact.rows[3].ratio - 199 / 190) < 1e-12);
  assert.deepEqual(exact.rows[3].problems, ['unitTotal: expected 190.00, obtained 199.00']);
  const loose = runBench(t, [c('cent', '199.01'), c('far', '190.00')], { tolerance: '0.01' });
  assert.deepEqual(loose.rows.map((r) => r.ok), [true, false]);
});

test('bench: the other members of expect are compared as in section 14, a price of null included', () => {
  const t = loadTariff(SHUTTER);
  const doc = JSON.parse(readFileSync(join(EXAMPLES, 'roller-shutter', 'cases.json'), 'utf8'));
  const r = runBench(t, doc.cases);
  assert.equal(r.failed, 0);
  assert.equal(r.passed, doc.cases.length);
  const bad = runBench(t, [{ id: 'x', input: { product: 'vr_alu37' }, expect: { unitTotal: '199.00', lines: [] } }]);
  assert.equal(bad.rows[0].ok, false);
  assert.match(bad.rows[0].problems[0], /^lines: /);
  const broken = runBench(t, [{ id: 'y', input: { product: 'nope' }, expect: { unitTotal: '1' } }]);
  assert.equal(broken.rows[0].ok, false);
  assert.equal(broken.rows[0].problems.length, 1);
});

test('bench: a general price change is recognised when every failing price has the same ratio', () => {
  const t = loadTariff(SHUTTER);
  const table = (rows) => parseBenchTable(['id,product,width,height,operation,remote,slat_color,insect_screen,expected', ...rows].join('\n'), t).cases;
  // 199.00, 461.00 and 867.28 divided by 1.032
  const raised = runBench(t, table(['a,vr_alu37,,,,,,,192.83', 'b,vr_alu37,2500,2100,crank,,,,446.71', 'c,vr_alu37,2300,2100,radio,five,grey,yes,840.39']));
  assert.equal(raised.failed, 3);
  assert.equal(raised.commonRatio, 1.032);
  // one unrelated mistake among them: no common ratio
  const mixed = runBench(t, table(['a,vr_alu37,,,,,,,192.83', 'b,vr_alu37,2500,2100,crank,,,,446.71', 'c,vr_alu37,2300,2100,radio,five,grey,yes,300.00']));
  assert.equal(mixed.commonRatio, null);
  // two failing prices are not enough to conclude
  assert.equal(runBench(t, table(['a,vr_alu37,,,,,,,192.83', 'b,vr_alu37,2500,2100,crank,,,,446.71'])).commonRatio, null);
});

test('oqf bench: one BENCH line, exit code 0 when every price is obtained', () => {
  const good = tmpFile('prices.csv', 'product;width;height;expected\nscreen_zip;3000;2500;1290,00\nbioclim_px;;;8310\n');
  const ok = oqf('bench', PERGOLA, good);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout.trimEnd().split('\n').at(-1), /^BENCH: PASS \(2 of 2\)$/);
  const bad = tmpFile('prices.csv', 'product;width;height;expected\nscreen_zip;3000;2500;1300\nscreen_zip;x;;1\n');
  const ko = oqf('bench', PERGOLA, bad, join(EXAMPLES, 'pergola', 'cases.json'));
  assert.equal(ko.status, 1);
  assert.match(ko.stdout, /FAIL {2}line-2 .*expected +1300 +obtained +1290\.00 +gap -10\.00 +ratio 0\.9923/);
  assert.match(ko.stdout, /ERROR .*line 3: 'x' is not a number/);
  assert.match(ko.stdout.trimEnd().split('\n').at(-1), /^BENCH: FAIL \(2 of 11\)$/);
  const json = JSON.parse(oqf('bench', PERGOLA, good, '--tolerance', '0.01', '--json').stdout);
  assert.equal(json.bench, 'pass');
  assert.equal(json.rows.length, 2);
  assert.equal(oqf('bench', PERGOLA).status, 2);
  assert.equal(oqf('bench', PERGOLA, good, '--tolerance', 'big').status, 2);
});

test('bench table: expected_line compares the amount of one line, not the total', () => {
  const t = loadTariff(SHUTTER);
  const product = Object.keys(t.document.products)[0];
  const whole = evaluate(t, { product });
  const line = whole.lines[0];
  const { cases, errors } = parseBenchTable([
    'id;product;expected;expected_line',
    `right;${product};${line.amount};${line.id}`,
    `wrong;${product};1.00;${line.id}`,
    `absent;${product};1.00;no_such_line`,
    `status;${product};blocked;${line.id}`,
  ].join('\n'), t);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /with 'expected_line'/);
  const r = runBench(t, cases);
  assert.deepEqual(r.rows.map((x) => x.ok), [true, false, false]);
  assert.equal(r.rows[0].obtained, line.amount);
  assert.match(r.rows[2].problems[0], /line no_such_line/);
});
