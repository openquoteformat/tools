// The whole chain without PDF: build -> check on a fictitious package (roller-shutter), then the command line; and with Chrome when it is installed.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { build } from '../src/build.js';
import { check, readGrids, hasPoppler } from '../src/check.js';
import { availableEngines, renderPdf } from '../src/pdf.js';
import { HERE, pkgDir, hasSpec } from './support.js';

const BIN = path.join(HERE, '../bin/oqf-print.js'), PLAIN = path.join(HERE, '../models/plain');
const skip = !hasSpec && 'spec examples not found';
let out;
before(() => { out = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-chain-')); });
after(() => fs.rmSync(out, { recursive: true, force: true }));

describe('build -> check (roller-shutter, built-in model "plain")', { skip }, () => {
  test('build: HTML, no error, amounts marked, relative addresses', async () => {
    const r = await build({ package: pkgDir('roller-shutter'), model: PLAIN, out });
    assert.ok(r.report.amounts > 20); assert.deepEqual(r.report.errors, []);
    assert.doesNotMatch(r.html, /(?:src|href)="(?:\/|file:|https?:)/); assert.match(r.html, /@page \{ size: A4 landscape/);
  });
  test('check: every amount replayed by the reader, no gap', async () => {
    const r = await check({ package: pkgDir('roller-shutter'), html: path.join(out, 'price-list.html') });
    assert.equal(r.report.replay.mismatches.length, 0); assert.ok(r.report.replay.amounts > 20); assert.deepEqual(r.report.unmarked, []); assert.equal(r.ok, true);
  });
  test('a falsified amount in the HTML is detected by the replay', async () => {
    const f = path.join(out, 'price-list.html'), h = fs.readFileSync(f, 'utf8');
    fs.writeFileSync(f, h.replace(/data-amount="(\d+)\.(\d\d)"/, (m, a, b) => `data-amount="${Number(a) + 1}.${b}"`));
    const r = await check({ package: pkgDir('roller-shutter'), html: f }); fs.writeFileSync(f, h);
    assert.ok(r.report.replay.mismatches.length >= 1); assert.equal(r.ok, false);
  });
  test('an amount written by hand outside a mark is reported (rule P9) and fails the check', async () => {
    const f = path.join(out, 'price-list.html'), h = fs.readFileSync(f, 'utf8');
    fs.writeFileSync(f, h.replace('</body>', '<p>Special price 99,00 €</p></body>'));
    const r = await check({ package: pkgDir('roller-shutter'), html: f }); fs.writeFileSync(f, h);
    assert.deepEqual(r.report.unmarked, ['99,00 €']); assert.equal(r.ok, false);
  });
  test('readGrids reads the cells (amount, axes)', () => { const g = readGrids(fs.readFileSync(path.join(out, 'price-list.html'), 'utf8')); assert.ok(g.length > 0 && g[0].cells.length > 0 && g[0].axes.x); });
  test('French output: the same amounts, French labels and number style', async () => {
    const o2 = path.join(out, 'fr'); fs.mkdirSync(o2); const r = await build({ package: pkgDir('roller-shutter'), model: PLAIN, out: o2, language: 'fr' });
    assert.match(r.html, /€/); assert.match(r.html, /\d,\d\d €/); assert.equal(r.report.errors.length, 0);
  });
});

describe('amounts printed through filters', { skip }, () => {
  test('check replays them and counts them in filters.amounts; a hand-typed formatted number is reported', async () => {
    const { fresh } = await import('./support.js'), o = await fresh();
    const dir = path.join(out, 'filters'); fs.mkdirSync(dir);
    const html = await o.render('<p>{{ "vr_alu37" | amount: width: 1200, height: 1500 | euros }} {{ "vr_alu37" | minimum | euros }}</p>');
    fs.writeFileSync(path.join(dir, 'a.html'), `<body>${html}</body>`);
    const r = await check({ package: pkgDir('roller-shutter'), html: path.join(dir, 'a.html') });
    assert.equal(r.report.filters.amounts, 2); assert.equal(r.report.replay.mismatches.length, 0); assert.deepEqual(r.report.unmarked, []);
    fs.writeFileSync(path.join(dir, 'b.html'), `<body>${await o.render('{{ 160 | euros }}')}</body>`);
    assert.equal((await check({ package: pkgDir('roller-shutter'), html: path.join(dir, 'b.html') })).ok, false);
  });
});

describe('{pagination} in every header and footer text', { skip }, () => {
  test('left, centre and right of the foot and of the head: "page / pages" in the CSS content', async () => {
    const dir = path.join(out, 'model'); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ extends: path.join(HERE, '../models/base'), footer: { left: '{pagination}', center: 'p. {pagination}', right: 'Shutters' }, header: { right: 'Top {pagination}' } }));
    const o5 = path.join(out, 'pag'); fs.mkdirSync(o5);
    const r = await build({ package: pkgDir('roller-shutter'), model: dir, out: o5 });
    const css = (box) => r.html.match(new RegExp(`@${box}\\s*\\{\\s*content:\\s*([^;]*);`))[1];
    assert.equal(css('bottom-left'), '"" counter(page) " / " counter(pages) ""'); assert.equal(css('bottom-center'), '"p. " counter(page) " / " counter(pages) ""');
    assert.equal(css('bottom-right'), '"Shutters"'); assert.equal(css('top-right'), '"Top " counter(page) " / " counter(pages) ""');
  });
});

describe('command line', () => {
  test('without argument: the help, exit code 1', () => {
    let stdout = ''; try { execFileSync(process.execPath, [BIN], { encoding: 'utf8' }); } catch (e) { stdout = e.stdout; assert.equal(e.status, 1); }
    assert.match(stdout, /build|pdf|check|preview|fields/);
  });
  test('build without a package: a clear message', () => {
    try { execFileSync(process.execPath, [BIN, 'build'], { encoding: 'utf8', stdio: 'pipe' }); assert.fail('should have failed'); } catch (e) { assert.match(e.stderr, /build <package>/); }
  });
  test('check exits with 3 when a gap is found', { skip }, async () => {
    const o3 = path.join(out, 'cli'); fs.mkdirSync(o3); await build({ package: pkgDir('roller-shutter'), model: PLAIN, out: o3 });
    const f = path.join(o3, 'price-list.html'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/data-amount="(\d+)\.(\d\d)"/, (m, a, b) => `data-amount="${Number(a) + 1}.${b}"`));
    let status = 0; try { execFileSync(process.execPath, [BIN, 'check', pkgDir('roller-shutter'), o3], { stdio: 'pipe' }); } catch (e) { status = e.status; }
    assert.equal(status, 3);
  });
  test('`oqf print` of the reader command reaches the print command', { skip: !fs.existsSync(path.join(HERE, '../../reader/bin/oqf.js')) }, () => {
    let stdout = ''; try { execFileSync(process.execPath, [path.join(HERE, '../../reader/bin/oqf.js'), 'print'], { encoding: 'utf8', stdio: 'pipe' }); } catch (e) { stdout = e.stdout; }
    assert.match(stdout, /usage: oqf print/);
  });
});

describe('PDF with Chrome (skipped when it is not installed)', { skip: !hasSpec && 'spec examples not found' }, async () => {
  const engines = await availableEngines();
  test('pdf then check: the amounts are found in the text of the PDF', { skip: (!engines.chrome && 'Chrome not found') || (!hasPoppler() && 'poppler not installed') }, async () => {
    const o4 = path.join(out, 'pdf'); fs.mkdirSync(o4); await build({ package: pkgDir('roller-shutter'), model: PLAIN, out: o4 });
    const pdf = path.join(o4, 'price-list.pdf'); await renderPdf(path.join(o4, 'price-list.html'), pdf, { engine: 'chrome' });
    const r = await check({ package: pkgDir('roller-shutter'), html: path.join(o4, 'price-list.html'), pdfs: { 'price-list': pdf } });
    assert.deepEqual(r.report.pdf.missing, []); assert.ok(r.report.pages.count >= 1); assert.equal(r.ok, true);
  });
});
