// One test for each rule of Part 4 that the corrections of the 0.3 draft state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sha256HexSync } from '@openquoteformat/reader/browser';
import { tariffContentSha256 } from '@openquoteformat/reader';
import { loadFactoryPackage, makePlan, createPlanner, buildUnits, comparablePlan, applyOps } from '../src/index.js';
import { identityKey } from '../src/entries.js';
import { validateFactory } from '../src/rules.js';
import { checkFactory } from '../src/check.js';
import { renderPlan } from '../src/render.js';
import { PKG_DIR, pkg, pkgWith, sampleOrder, buildOrder, win, door } from './helpers.js';

const REQ = { locale: 'en', generatedOn: '2026-12-18' };
const sha = (file) => sha256HexSync(new Uint8Array(fs.readFileSync(file)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-corr-'));
let n = 0;

/** A copy of the fixture package on disk, changed by `change`, its manifest written again. */
function copyPkg(change) {
  const dir = path.join(tmp, `pkg-${++n}`);
  fs.cpSync(PKG_DIR, dir, { recursive: true });
  change(dir);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name)).split(path.sep).join('/')]));
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  m.files = walk(dir).filter((f) => f !== 'manifest.json').sort().map((f) => ({ path: f, sha256: sha(path.join(dir, f)) }));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  return dir;
}
const editJson = (dir, rel, fn) => { const f = path.join(dir, rel); const j = JSON.parse(fs.readFileSync(f, 'utf8')); fn(j); fs.writeFileSync(f, JSON.stringify(j, null, 2)); };
const ruleOf = (fn) => { try { fn(); } catch (e) { return e.rule ?? e.message; } return null; };

test('target.sha256 is the hash of tariff.json, never of manifest.json', () => {
  const target = (hash) => (d) => editJson(d, 'factory/manifest.json', (m) => { m.target.sha256 = hash; });
  const good = loadFactoryPackage(copyPkg(target(sha(path.join(PKG_DIR, 'tariff.json')))));
  assert.doesNotThrow(() => makePlan(buildOrder([win(1, 'A')], { tariff: { id: 'demo_factory', version: '2026.1' } }), good, REQ));
  const bad = loadFactoryPackage(copyPkg(target(pkg.tariffSha256)));
  assert.equal(ruleOf(() => makePlan(buildOrder([win(1, 'A')], { tariff: { id: 'demo_factory', version: '2026.1' } }), bad, REQ)), 'F4');
});

test('two cells to complete wait for the same thing by reason and origin; the hint counts for a script only', () => {
  const mapping = { slots: { a: { scope: 'entry', type: 'text', from: { todo: 'x' } } } };
  const key = (hint, origin) => identityKey({ cells: { a: { state: 'todo', value: null, reason: 'source-todo', hint, origin } } }, mapping);
  assert.equal(key('one', { kind: 'none' }), key('two', { kind: 'none' }));
  assert.notEqual(key('one', { kind: 'script', script: 's', op: 0, why: 'w' }), key('two', { kind: 'script', script: 's', op: 1, why: 'w' }));
  assert.equal(key('one', { kind: 'script', script: 's', op: 0, why: 'w' }), key('one', { kind: 'script', script: 's', op: 1, why: 'w' }));
});

test('the check compares the comparable form: texts for a person and details of diagnosis are not compared', async () => {
  const order = sampleOrder();
  const p = pkgWith((f) => { f.forms['window-reno'].mapping.slots.width_fab = { scope: 'entry', type: 'number', from: { expr: 'width - 10' }, unused: true }; });
  const other = (await createPlanner()).makePlan(order, p, REQ);
  const entry = () => other.forms[0].sheets[0].entries;
  other.forms[0].selected = {};
  other.forms[0].slots.qty.label = 'Another label';
  entry()[1].cells.glass.hint = 'said in other words';
  other.todo[0].hint = 'said in other words';
  delete entry()[0].cells.width_fab.origin.inputs;
  const r = await checkFactory({ order, pkg: p, request: REQ, plan: JSON.stringify(other, null, 1), validate: false });
  assert.deepEqual(r.violations, []);
  assert.equal(r.ok, true);
  assert.deepEqual(comparablePlan(other), comparablePlan(makePlan(order, p, REQ)));
  // everything else is compared, the origin of a cell among it
  entry()[0].cells.glass.origin.unit = '2';
  const bad = await checkFactory({ order, pkg: p, request: REQ, plan: other, validate: false });
  assert.ok(bad.plan.differences.length > 0 && bad.origins.mismatches.length > 0);
  // a member named `hint` in the key of a table origin is compared
  const keyed = (v) => ({ forms: [{ common: { a: { origin: { kind: 'table', key: { hint: v } } } }, slots: {}, sheets: [] }], todo: [], scripts: [] });
  assert.notDeepEqual(comparablePlan(keyed('x')), comparablePlan(keyed('y')));
});

test('a calc origin is replayed in the scope of the unit, not on its inputs', async () => {
  const order = sampleOrder();
  const p = pkgWith((f) => { f.forms['window-reno'].mapping.slots.width_fab = { scope: 'entry', type: 'number', from: { expr: 'width - 10' }, unused: true }; });
  const plan = makePlan(order, p, REQ);
  const cell = plan.forms[0].sheets[0].entries[0].cells.width_fab;
  cell.value = '990';
  cell.origin.inputs = { width: 1000 }; // consistent with the value, and not what the unit holds
  const r = await checkFactory({ order, pkg: p, request: REQ, plan, validate: false });
  assert.ok(r.origins.mismatches.some((m) => /scope of the unit/.test(m.reason ?? '')));
});

test('an order source reads only a path of the closed list (F10)', async () => {
  const dir = copyPkg((d) => editJson(d, 'factory/forms/window-reno/mapping.json', (m) => { m.slots.customer.from = { order: 'basket.total' }; }));
  const r = await validateFactory(dir, { overflow: false });
  assert.deepEqual(r.violations.map((v) => v.rule), ['F10']);
  assert.equal(ruleOf(() => loadFactoryPackage(dir, { schemas: false })), 'F10');
  const p = pkgWith((f) => { f.forms['window-reno'].mapping.slots.customer.from = { order: 'items' }; });
  assert.equal(ruleOf(() => makePlan(sampleOrder(), p, REQ)), 'F10');
  const ext = pkgWith((f) => { f.forms['window-reno'].mapping.slots.customer.from = { order: 'dealer.x-zone' }; });
  const order = sampleOrder();
  order.dealer['x-zone'] = 'North';
  assert.equal(makePlan(order, ext, REQ).forms[0].common.customer.value, 'North');
});

/** An order of one window that carries every amount an order can carry. */
function priced() {
  const order = buildOrder([win(1, 'A')]);
  order.purchaseTotal = '1.00';
  order.agreements = [];
  return order;
}

test('a script reads the order without its amounts', () => {
  const p = pkgWith((f) => { f.manifest.scripts = [{ id: 'd', role: 'dispatcher', path: 's.js', rights: ['plan.route', 'order.read'] }]; f.scripts = { d: { source: '' } }; });
  let seen;
  makePlan(priced(), p, REQ, { runScript: (s, input) => { seen = input.order; return { ops: [] }; }, applyOps });
  assert.equal(seen.dealer.name, 'Northern Shutters');
  for (const k of ['basket', 'purchaseTotal', 'agreements']) assert.equal(seen[k], undefined, k);
  for (const k of ['lines', 'unitTotal', 'total', 'eco', 'steps']) assert.equal(seen.items[0].result[k], undefined, k);
  assert.ok(seen.items[0].result.properties.length > 0);
});

test('a template with order.read reads the order without its amounts', async () => {
  const dir = copyPkg((d) => {
    editJson(d, 'factory/manifest.json', (m) => { m.rights = [...(m.rights ?? []), 'order.read']; m.forms.find((f) => f.id === 'door-fanlight').rights.push('order.read'); });
    fs.appendFileSync(path.join(d, 'factory/forms/door-fanlight/main.liquid'), '<p>[{{ order.purchaseTotal }}|{{ order.items[0].result.total }}|{{ order.items[0].result.status }}]</p>\n');
  });
  const p = loadFactoryPackage(dir);
  const order = buildOrder([door(1, 'D')], { tariff: { id: 'demo_factory', version: '2026.1' }, purchaseTotal: '1.00' });
  const r = await renderPlan(makePlan(order, p, REQ), p, { out: path.join(tmp, `out-${++n}`), order });
  assert.match(fs.readFileSync(r.documents[0].html, 'utf8'), /<p>\[\|\|ok\]<\/p>/);
});

test('a slot of type check has a check source, a slot of type choice a value source (F4)', async () => {
  for (const [slot, from] of [['has_fanlight', { value: 'fanlight' }], ['hand', { const: 'left' }]]) {
    const p = pkgWith((f) => { f.forms['door-sheet'].mapping.slots[slot].from = from; });
    const r = await validateFactory(p, { overflow: false });
    assert.deepEqual(r.violations.map((v) => v.rule), ['F4'], slot);
    assert.equal(ruleOf(() => makePlan(sampleOrder(), p, REQ)), 'F4', slot);
  }
});

test('contentSha256 of the order decides; a different sha256 is then only a note (F11)', async () => {
  const loaded = loadFactoryPackage(PKG_DIR);
  assert.equal(loaded.contentSha256, tariffContentSha256(PKG_DIR));
  const order = sampleOrder();
  Object.assign(order.tariff, { sha256: 'a'.repeat(64), contentSha256: loaded.contentSha256 });
  const notes = [];
  makePlan(order, loaded, REQ, { onNote: (x) => notes.push(x) });
  assert.deepEqual(notes.map((x) => x.path), ['tariff.sha256']);
  const r = await checkFactory({ order, pkg: loaded, request: REQ });
  assert.equal(r.ok, true);
  assert.deepEqual(r.order.notes, notes);
  order.tariff = { ...order.tariff, sha256: loaded.tariffSha256, contentSha256: 'f'.repeat(64) };
  assert.equal(ruleOf(() => makePlan(order, loaded, REQ)), 'F11');
});

test('a package of 0.3 with a file that its manifest does not list is refused', () => {
  const dir = copyPkg(() => {});
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not listed');
  assert.throws(() => loadFactoryPackage(dir), /not listed/);
});

test('item.range is the first range, in the order of the document, that lists the product', () => {
  const range = (ranges) => buildUnits({ items: [{ line: 1, result: { product: 'p' } }] }, { ranges })[0].range;
  assert.equal(range([{ id: 'outer', products: ['p'], ranges: [{ id: 'inner', products: ['p'] }] }]), 'outer');
  assert.equal(range([{ id: 'group', ranges: [{ id: 'inner', products: ['p'] }] }, { id: 'later', products: ['p'] }]), 'inner');
});

test('the paper of a form is taken member by member', () => {
  const p = pkgWith((f) => {
    f.manifest.page = { size: 'A3' };
    f.manifest.forms.find((x) => x.id === 'window-reno').page = { orientation: 'landscape' };
    delete f.forms['window-reno'].design.paper;
  });
  assert.equal(makePlan(sampleOrder(), p, REQ).forms[0].paper, 'A3-landscape');
});

test('the check of a PDF compares the plan attached to it by its comparable form, not by its hash', async () => {
  const order = sampleOrder();
  const plan = makePlan(order, pkg, REQ);
  const out = path.join(tmp, `out-${++n}`);
  const r = await renderPlan(plan, pkg, { out, order });
  const other = structuredClone(plan);
  other.todo[0].hint = 'said in other words';
  const report = await checkFactory({ order, pkg, request: REQ, plan: other, pdf: r.documents[0].pdf, validate: false });
  assert.deepEqual(report.violations, []);
});

test('onMiss raw with no value to write (the key it names is null) gives an empty cell, no-value', () => {
  const p = pkgWith((f) => { Object.assign(f.forms['window-reno'].mapping.slots.glass, { from: { table: 'glass_code', key: ['remark', 'glass'], column: 'code' }, onMiss: 'raw' }); f.tables.glass_code.key = ['remark', 'glass']; f.tables.glass_code.columns.unshift({ id: 'remark', type: 'text' }); f.tables.glass_code.rows.forEach((r) => r.unshift('plain')); });
  const plan = makePlan(buildOrder([win(1, 'A')], { tariff: { id: 'demo_factory', version: '2026.1' } }), p, REQ);
  assert.deepEqual(plan.forms[0].sheets[0].entries[0].cells.glass, { state: 'empty', value: null, reason: 'no-value', origin: { kind: 'none' } });
});
