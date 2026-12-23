// network.test.js: nothing leaves the machine while a form is rendered or checked (Part 4 sections 2.3 and 12, rules F2 and F14), and no file outside
// the package is read (a symbolic link). A local server counts what reaches it: nothing may. Needs Chrome, except the test that pretends there is none.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '@openquoteformat/print/pdf';
import { loadFactoryPackage } from '../src/index.js';
import { createPlanner } from '../src/planner.js';
import { renderPlan } from '../src/render.js';
import { checkFactory } from '../src/check.js';
import { run as runCli } from '../src/cli.js';
import { rewriteManifest } from '../scripts/package-manifest.mjs';

const EXAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'spec', 'examples');
const ORDERS = { window: 'order-windows-and-shutters', 'entrance-door': 'order-doors' };
const REQ = { locale: 'en', generatedOn: '2026-12-18' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-net-'));
const chrome = { skip: findChrome() ? false : 'Chrome is not installed' };
let n = 0;

const { makePlan } = await createPlanner(); // with the sandbox of the scripts
const orderOf = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, 'factory', 'examples', `${ORDERS[name]}.json`), 'utf8'));
const copy = (name) => { const dir = path.join(tmp, `${name}-${++n}`); fs.cpSync(path.join(EXAMPLES, name), dir, { recursive: true }); return dir; };
async function render(dir, name, options = {}) {
  const pkg = loadFactoryPackage(dir), order = orderOf(dir, name);
  const out = path.join(tmp, `out-${++n}`);
  return { pkg, order, out, run: () => renderPlan(makePlan(order, pkg, REQ), pkg, { out, ...options }) };
}
const check = (pkg, order, r) => checkFactory({ order, pkg, request: REQ, pdf: Object.fromEntries(r.documents.map((d) => [d.id, d.pdf])), html: Object.fromEntries(r.documents.map((d) => [d.id, d.html])) });

async function server() {
  const seen = [];
  const s = http.createServer((req, res) => { seen.push(req.url); res.end('x'); });
  s.on('connection', () => seen.push('connection'));
  await new Promise((done) => s.listen(0, '127.0.0.1', done));
  return { seen, port: s.address().port, close: () => { s.closeAllConnections(); s.close(); } };
}
/** A copy of the entrance door whose template holds a script that writes the address in pieces: no static rule sees it. */
function hostile(port) {
  const dir = copy('entrance-door');
  const file = path.join(dir, 'factory', 'forms', 'door-sheet', 'main.liquid');
  fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n<script>new Image().src=['ht','tp://127.0.0.1:${port}/x'].join('')</script>\n`);
  rewriteManifest(dir);
  return dir;
}

test('the two examples are rendered and checked with no blocked request', chrome, async () => {
  for (const name of Object.keys(ORDERS)) {
    const { pkg, order, run } = await render(path.join(EXAMPLES, name), name);
    const r = await run();
    assert.deepEqual(r.errors, [], name);
    const report = await check(pkg, order, r);
    assert.deepEqual(report.resources.remote, [], name);
    assert.equal(report.ok, true, `${name}: ${JSON.stringify(report.violations)}`);
  }
});

test('a request of a script of a form is blocked, shown by pdf and fails check (F2)', chrome, async () => {
  const s = await server();
  try {
    const { pkg, order, run } = await render(hostile(s.port), 'entrance-door');
    const r = await run();
    assert.equal(r.ok, false);
    const blocked = r.errors.filter((e) => e.rule === 'F2');
    assert.ok(blocked.length && blocked.every((e) => e.message.includes(`127.0.0.1:${s.port}/x`)), JSON.stringify(r.errors));
    const report = await check(pkg, order, r);
    assert.equal(report.ok, false);
    assert.ok(report.resources.remote.some((x) => x.rule === 'F2' && String(x.address).includes(`127.0.0.1:${s.port}/x`)), JSON.stringify(report.resources));
    assert.ok(report.violations.some((v) => v.rule === 'F2' && v.where === 'resources.remote'));
    assert.deepEqual(s.seen, []);
  } finally { s.close(); }
});

test('Gotenberg does not get a document with a script, and the refusal is rule F2', async () => {
  const s = await server();
  try {
    const { run } = await render(hostile(s.port), 'entrance-door', { engine: 'gotenberg', gotenberg: `http://127.0.0.1:${s.port}` });
    await assert.rejects(run, (e) => e.rule === 'F2' && /Gotenberg/.test(e.message));
    assert.deepEqual(s.seen, []);
  } finally { s.close(); }
});

test('without Chrome nor Edge a document with a script fails the check, and the report says why', async (t) => {
  const pkg = loadFactoryPackage(path.join(EXAMPLES, 'entrance-door'));
  const order = orderOf(pkg.dir, 'entrance-door');
  const html = path.join(tmp, 'all.html');
  fs.writeFileSync(html, '<!doctype html><html><body><script>1</script></body></html>');
  const real = fs.existsSync;
  t.mock.method(fs, 'existsSync', (p) => (/(google-chrome|chromium|Chrome|chrome\.exe|Microsoft Edge|microsoft-edge|msedge\.exe)$/i.test(String(p)) ? false : real(p)));
  const report = await checkFactory({ order, pkg, request: REQ, html });
  assert.equal(report.ok, false);
  assert.ok(report.violations.some((v) => v.rule === 'F2' && /Chrome was not found/.test(v.message)), JSON.stringify(report.violations));
});

test('a symbolic link in a package is refused before anything is read (F2)', () => {
  const secret = path.join(tmp, 'secret.txt');
  fs.writeFileSync(secret, 'TOPSECRET');
  for (const rel of ['tariff.json', 'manifest.json', 'factory/manifest.json', 'factory/forms/door-sheet/mapping.json', 'factory/forms/door-sheet/main.liquid', 'factory/forms/door-sheet/style.css', 'factory/data/x.json', 'factory/shared']) {
    const dir = copy('entrance-door');
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.rmSync(path.join(dir, rel), { force: true, recursive: true });
    fs.symlinkSync(rel === 'factory/shared' ? tmp : secret, path.join(dir, rel));
    assert.throws(() => loadFactoryPackage(dir), (e) => e.rule === 'F2' && /symbolic link/.test(e.message) && !e.message.includes('TOPSECRET'), rel);
  }
});

test('a template does not reach a file outside the package: render, include, layout, image', chrome, async () => {
  fs.writeFileSync(path.join(tmp, 'outside.liquid'), 'TOPSECRET');
  const dir = copy('entrance-door');
  const file = path.join(dir, 'factory', 'forms', 'door-sheet', 'main.liquid');
  const tries = ['../../../../outside', path.join(tmp, 'outside')].flatMap((p) => [`{% render "${p}" %}`, `{% include "${p}" %}`, `{% layout "${p}" %}`, `{% image "${p}.liquid" %}`]);
  fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n${tries.join('\n')}\n`);
  rewriteManifest(dir);
  const { run, out } = await render(dir, 'entrance-door');
  await run().catch(() => {});
  for (const f of fs.readdirSync(out, { recursive: true }).filter((x) => x.endsWith('.html'))) assert.ok(!fs.readFileSync(path.join(out, f), 'utf8').includes('TOPSECRET'));
});

test('without the HTML of each document, the report and the verdict line say that no rendering checked the network', chrome, async () => {
  const dir = path.join(EXAMPLES, 'entrance-door');
  const { pkg, order, run } = await render(dir, 'entrance-door');
  const r = await run();
  assert.equal((await check(pkg, order, r)).resources.rendered, true);
  assert.equal((await checkFactory({ order, pkg, request: REQ })).resources.rendered, false);
  const lines = [];
  const orderFile = path.join(dir, 'factory', 'examples', `${ORDERS['entrance-door']}.json`);
  const io = { log: (l) => lines.push(String(l)), warn: () => {} };
  const cli = (args) => runCli(args, io.log, io.warn);
  assert.equal(await cli(['check', dir, orderFile, '--generated-on', REQ.generatedOn]), 0);
  assert.match(lines.at(-1), /^check: OK .*network not checked by rendering/);
  lines.length = 0;
  assert.equal(await cli(['check', dir, orderFile, '--generated-on', REQ.generatedOn, '--pdf', r.documents[0].pdf]), 0);
  assert.equal(lines.at(-1), 'check: OK');
});
