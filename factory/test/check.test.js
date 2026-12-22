// check.test.js: the check of Part 4 section 11 and the rules F1 to F14 of section 12. Each rule has a faulty package or plan whose report cites the rule.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256HexSync } from '@openquoteformat/reader/browser';
import { loadFactoryPackage, createPlanner, canonicalJson } from '../src/index.js';
import { validateFactory } from '../src/rules.js';
import { checkFactory } from '../src/check.js';
import { renderPlan } from '../src/render.js';
import { loadPdf } from '@openquoteformat/print/pdfdoc';
import { PKG_DIR, pkg, pkgWith, sampleOrder, buildOrder, win, door, shutter } from './helpers.js';

const REQ = { locale: 'en', generatedOn: '2026-12-18' };
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-check-'));
let n = 0;
const rules = (r) => new Set(r.violations.map((v) => v.rule));
const validate = (p) => validateFactory(p, { overflow: false });

/** A copy of a fixture package in a temporary folder; `change(dir)` edits it, then the manifest is written again (unless `keepHashes`). */
function copyPkg(change, { keepHashes = false, from = PKG_DIR } = {}) {
  const dir = path.join(tmp, `pkg-${++n}`);
  fs.cpSync(from, dir, { recursive: true });
  change(dir);
  if (!keepHashes) {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name)).split(path.sep).join('/')]));
    const files = walk(dir).filter((f) => f !== 'manifest.json').sort();
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    m.files = files.map((f) => ({ path: f, sha256: sha256HexSync(new Uint8Array(fs.readFileSync(path.join(dir, f)))) }));
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  }
  return dir;
}
const editJson = (dir, rel, fn) => { const f = path.join(dir, rel); const j = JSON.parse(fs.readFileSync(f, 'utf8')); fn(j); fs.writeFileSync(f, JSON.stringify(j, null, 2)); };

let good;
before(async () => {
  good = await checkFactory({ order: sampleOrder(), pkg, request: REQ });
});

// ---- the verdict ---------------------------------------------------------------------------------------------------------------

test('a good order and a good package: the check passes, the report has the members of section 11.2', () => {
  assert.equal(good.ok, true, JSON.stringify(good.violations));
  assert.deepEqual(good.plan.differences, []);
  assert.equal(good.plan.replayed, true);
  assert.ok(good.origins.checked > 20 && good.origins.mismatches.length === 0);
  assert.equal(good.coverage.units, 4);
  assert.deepEqual(good.coverage.quantities.mismatches, []);
  assert.equal(good.hashes.bad.length, 0);
  assert.ok(good.hashes.checked > 10);
  assert.match(good.plan.sha256, /^[0-9a-f]{64}$/);
  assert.equal(good.order.id, 'D-2026-00417');
  assert.deepEqual(good.violations, []);
});

test('todo and unserved are signals: they are listed and the verdict stays green', async () => {
  const r = await checkFactory({ order: buildOrder([...sampleOrder().items.map((i) => ({ line: i.line, mark: i.mark, input: i.input })), shutter(5, 'Shutter')]), pkg, request: REQ });
  assert.ok(r.signals.todo.length >= 1, 'a cell to complete');
  assert.ok(r.coverage.unserved.length >= 1, 'a unit that no form serves');
  assert.equal(r.ok, true, JSON.stringify(r.violations));
});

test('a plan that differs by one byte from the replay fails the check under rule F9, and the difference is named', async () => {
  const { makePlan } = await createPlanner();
  const plan = makePlan(sampleOrder(), pkg, REQ);
  const text = canonicalJson(plan);
  const same = await checkFactory({ order: sampleOrder(), pkg, request: REQ, plan: text });
  assert.equal(same.ok, true, JSON.stringify(same.violations));
  const edited = text.replace('Living room', 'Living roon');
  assert.equal(edited.length, text.length);
  const r = await checkFactory({ order: sampleOrder(), pkg, request: REQ, plan: edited });
  assert.equal(r.ok, false);
  assert.ok(rules(r).has('F9'));
  assert.match(r.plan.differences[0].path, /mark/);
  // the same plan in another byte form is the same plan: the check does not compare the hash of the file (section 6.6)
  const spaced = await checkFactory({ order: sampleOrder(), pkg, request: REQ, plan: JSON.stringify(plan, null, 1) });
  assert.equal(spaced.ok, true, JSON.stringify(spaced.violations));
});

test('replay of the origins: a cell whose value does not come from its origin, a quantity that does not add up', async () => {
  const { makePlan } = await createPlanner();
  const plan = makePlan(sampleOrder(), pkg, REQ);
  const bad = structuredClone(plan);
  const form = bad.forms.find((f) => f.form === 'window-reno');
  form.sheets[0].entries[0].cells.width.value = '1201';
  form.sheets[0].entries[0].cells.qty.value = '9';
  const r = await checkFactory({ order: sampleOrder(), pkg, request: REQ, plan: bad });
  assert.ok(r.origins.mismatches.some((m) => m.slot === 'width'), 'the width does not come from the choice');
  assert.ok(r.origins.mismatches.some((m) => m.slot === 'qty'));
  assert.equal(r.coverage.quantities.mismatches.length >= 1, true, 'the quantities of the units do not add up');
  assert.ok(rules(r).has('F9'));
});

test('replay of a merged slot: the cells of each unit are recomputed and the merge rule applied (join, sum)', async () => {
  const order = buildOrder([win(1, 'A'), win(2, 'B', {}, 3), win(3, 'C')]);
  const r = await checkFactory({ order, pkg, request: REQ });
  assert.equal(r.ok, true, JSON.stringify(r.violations));
  const { makePlan } = await createPlanner();
  const plan = makePlan(order, pkg, REQ);
  const entry = plan.forms[0].sheets[0].entries[0];
  assert.equal(entry.units.length, 3, 'the three windows are one entry');
  assert.equal(entry.cells.mark.value, 'A, B, C');
  assert.equal(entry.cells.qty.value, '5');
  const bad = structuredClone(plan);
  bad.forms[0].sheets[0].entries[0].cells.mark.value = 'A, C, B';
  const r2 = await checkFactory({ order, pkg, request: REQ, plan: bad });
  assert.ok(r2.origins.mismatches.some((m) => m.slot === 'mark'));
});

test('a calculation replayed in the scope of its unit must give its value', async () => {
  const { makePlan } = await createPlanner();
  const p = pkgWith((f) => { f.forms['window-reno'].mapping.slots.width_fab = { scope: 'entry', type: 'number', from: { expr: 'width - 10' }, unused: true }; });
  const order = sampleOrder();
  const plan = makePlan(order, p, REQ);
  const bad = structuredClone(plan);
  const cell = bad.forms[0].sheets[0].entries[0].cells.width_fab;
  assert.equal(cell.origin.kind, 'calc');
  cell.value = '1191';
  const r = await checkFactory({ order, pkg: p, request: REQ, plan: bad, validate: false });
  assert.ok(r.origins.mismatches.some((m) => /scope of the unit/.test(m.reason ?? '')));
});

// ---- F1 to F4: the package on disk ----------------------------------------------------------------------------------------------

test('F1: a file whose hash is not the manifest one, a file of factory/ that is not listed', async () => {
  const dir = copyPkg((d) => fs.appendFileSync(path.join(d, 'factory/tables/glass_code.json'), ' '), { keepHashes: true });
  const v = await validate(dir);
  assert.ok(rules(v).has('F1'));
  const dir2 = copyPkg((d) => fs.writeFileSync(path.join(d, 'factory/notes.txt'), 'x'), { keepHashes: true });
  assert.ok(rules(await validate(dir2)).has('F1'));
  // the check re-reads the hashes of a package that was changed after it was loaded
  const dir3 = copyPkg(() => {});
  const p = loadFactoryPackage(dir3);
  fs.appendFileSync(path.join(dir3, 'factory/tables/glass_code.json'), ' ');
  const r = await checkFactory({ order: sampleOrder(), pkg: p, request: REQ, validate: false });
  assert.ok(rules(r).has('F1'));
  assert.equal(r.ok, false);
  // uses.print without 'print' in modules
  const p4 = pkgWith((f) => { f.manifest.uses = { print: ['shared/theme.css'] }; });
  p4.manifest = { ...pkg.manifest, files: pkg.manifest.files };
  assert.ok(rules(await validate(p4)).has('F1'));
});

test('F2: a path that leaves the package, an address from outside in a template or a style', async () => {
  const dir = copyPkg((d) => editJson(d, 'factory/manifest.json', (m) => { m.forms[0].path = '../forms/window-reno/'; }));
  assert.ok(rules(await validate(dir)).has('F2'));
  const p = pkgWith((f) => { f.forms['door-fanlight'].template += '<img src="https://example.com/x.png">'; });
  assert.ok(rules(await validate(p)).has('F2'));
  const q = pkgWith((f) => { f.forms['window-reno'].design.columns[0].image = '//cdn.example.com/a.svg'; });
  assert.ok(rules(await validate(q)).has('F2'));
});

test('F3: the tariff carries a member of the factory module', async () => {
  const dir = copyPkg((d) => editJson(d, 'tariff.json', (t) => { t['x-factory-notes'] = 'x'; }));
  const v = await validate(dir);
  assert.ok(rules(v).has('F3'), JSON.stringify(v.violations));
});

test('F4: unique ids, follows that aims at a form and does not loop, the shape of the manifest, the version of the tariff', async () => {
  const dup = pkgWith((f) => { f.manifest.forms.push({ ...f.manifest.forms[0] }); });
  assert.ok(rules(await validate(dup)).has('F4'));
  const loop = pkgWith((f) => {
    const a = f.manifest.forms.find((x) => x.id === 'door-fanlight');
    const b = f.manifest.forms.find((x) => x.id === 'door-sheet');
    delete b.serves; b.follows = 'door-fanlight'; void a;
  });
  assert.ok((await validate(loop)).violations.some((v) => v.rule === 'F4' && /loop/.test(v.message)));
  const ghost = pkgWith((f) => { f.manifest.forms.find((x) => x.id === 'door-fanlight').follows = 'nobody'; });
  assert.ok((await validate(ghost)).violations.some((v) => v.rule === 'F4' && /nobody/.test(v.message)));
  const version = pkgWith((f) => { f.manifest.target.versions = '>=2027'; });
  assert.ok((await validate(version)).violations.some((v) => v.rule === 'F4' && /target\.versions/.test(v.message)));
  const send = copyPkg((d) => editJson(d, 'factory/manifest.json', (m) => { m.send = {}; }));
  assert.ok(rules(await validate(send)).has('F4'));
  const twoDisp = pkgWith((f) => { f.manifest.rights = ['forms.fill', 'plan.route']; f.manifest.scripts = [{ id: 'a', role: 'dispatcher', path: 'scripts/a.js', rights: ['plan.route'] }, { id: 'b', role: 'dispatcher', path: 'scripts/b.js', rights: ['plan.route'] }]; f.scripts = { a: { source: '' }, b: { source: '' } }; });
  assert.ok(rules(await validate(twoDisp)).has('F4'));
});

// ---- F5 to F6: names and tables --------------------------------------------------------------------------------------------------

test('F5: ids served exist, names resolve in the products served; a product served by no form is a warning', async () => {
  const ghost = pkgWith((f) => { f.manifest.forms[0].serves.products = ['win_reno', 'nope']; });
  assert.ok(rules(await validate(ghost)).has('F5'));
  const name = pkgWith((f) => { f.forms['window-reno'].mapping.slots.width_fab = { scope: 'entry', type: 'number', from: { expr: 'nosuch - 10' }, unused: true }; });
  const v = await validate(name);
  assert.ok(v.violations.some((x) => x.rule === 'F5' && /nosuch/.test(x.message)));
  const when = pkgWith((f) => { f.manifest.forms.find((x) => x.id === 'pergola-sheet').when = 'height > 5000'; });
  assert.ok((await validate(when)).violations.some((x) => x.rule === 'F5' && /height/.test(x.message)));
  const w = await validate(pkg);
  assert.equal(w.ok, true, JSON.stringify(w.violations));
  assert.ok(w.warnings.some((x) => x.rule === 'F5' && /gate/.test(x.message)), 'a warning, not a violation');
  const listed = pkgWith((f) => { f.manifest['x-unserved'] = ['gate', 'shutter_roller']; });
  assert.ok(!(await validate(listed)).warnings.some((x) => /gate/.test(x.message)));
});

test('F6: a table that is cited and does not exist, a key column or a column asked that does not, a stale row (violation), values with no row (reported)', async () => {
  const stale = pkgWith((f) => { f.tables.glass_code.rows.push(['dg_removed', 'D9', 'gone']); });
  const v = await validate(stale);
  assert.ok(v.violations.some((x) => x.rule === 'F6' && /dg_removed/.test(x.message)));
  assert.equal(v.stale.length, 1);
  const base = await validate(pkg);
  assert.ok(base.uncovered.some((u) => u.slot === 'glass' && u.values.includes('dg_acoustic_44_2')), 'uncovered values are reported, not violations');
  assert.equal(base.ok, true);
  const col = pkgWith((f) => { f.forms['window-reno'].mapping.slots.glass.from.column = 'nope'; });
  assert.ok(rules(await validate(col)).has('F6'));
  const miss = pkgWith((f) => { f.forms['window-reno'].mapping.slots.glass.from.table = 'not_declared'; });
  assert.ok(rules(await validate(miss)).has('F6'));
  const key = pkgWith((f) => { f.tables.glass_code.key = ['nope']; });
  assert.ok(rules(await validate(key)).has('F6'));
});

// ---- F7 to F10: rights, scripts, determinism, amounts --------------------------------------------------------------------------

test('F7: a form without the right of the function it uses, rights that are not the module rights, plan.route given to a form script', async () => {
  const noFill = pkgWith((f) => { f.manifest.forms.find((x) => x.id === 'door-fanlight').rights = []; });
  assert.ok((await validate(noFill)).violations.some((v) => v.rule === 'F7' && /slot/.test(v.message)));
  const outside = pkgWith((f) => { f.manifest.forms[0].rights = ['forms.fill', 'order.read']; });
  assert.ok((await validate(outside)).violations.some((v) => v.rule === 'F7' && /order\.read/.test(v.message)));
  const route = pkgWith((f) => {
    f.manifest.rights = ['forms.fill', 'plan.route', 'plan.fill'];
    f.manifest.scripts = [{ id: 'door_fill', role: 'form', form: 'door-sheet', path: 'scripts/door.js', rights: ['plan.route'] }];
    f.scripts = { door_fill: { source: 'export default () => ({ ops: [] });' } };
  });
  assert.ok((await validate(route)).violations.some((v) => v.rule === 'F7' && /dispatcher only/.test(v.message)));
  const ops = pkgWith((f) => {
    f.manifest.rights = ['forms.fill', 'plan.route'];
    f.manifest.scripts = [{ id: 'dispatcher', role: 'dispatcher', path: 'scripts/d.js', rights: [] }];
    f.scripts = { dispatcher: { source: 'export default () => ({ ops: [{ op: "add-form", form: "door-sheet", units: ["4"], why: "x" }] });' } };
  });
  assert.ok((await validate(ops)).violations.some((v) => v.rule === 'F7' && /plan\.route/.test(v.message)));
  const tpl = pkgWith((f) => { f.forms['door-fanlight'].template += '{{ order.dealer.name }}'; });
  assert.ok((await validate(tpl)).violations.some((v) => v.rule === 'F7' && /order\.read/.test(v.message)));
});

const withScript = (source, rights = ['plan.fill']) => pkgWith((f) => {
  f.manifest.rights = ['forms.fill', 'plan.fill', 'order.read'];
  f.manifest.scripts = [{ id: 'door_fill', role: 'form', form: 'door-sheet', path: 'scripts/door.js', rights }];
  f.scripts = { door_fill: { source } };
});

test('F8: a forbidden global in a script, then a script that fails, an operation that is rejected', async () => {
  const p = withScript('export default () => { const t = Date.now(); return { ops: [], log: [String(t)] }; };');
  const v = await validate(p);
  assert.ok(rules(v).has('F8') && rules(v).has('F9'), 'Date: forbidden global and a clock');
  assert.equal((await validate(withScript('// Date is not used here\nexport default () => ({ ops: [], log: ["Date"] });'))).ok, true, 'a word in a comment or a text is not a use');
  const failed = await checkFactory({ order: sampleOrder(), pkg: p, request: REQ, validate: false });
  assert.equal(failed.ok, false);
  assert.ok(failed.errors.some((e) => e.rule === 'F8' && e.code === 'script-forbidden'), JSON.stringify(failed.errors));
  const rejected = withScript('export default () => ({ ops: [{ op: "set", form: "window-reno", unit: "1", slot: "mark", value: "x", why: "other form" }] });');
  const r = await checkFactory({ order: sampleOrder(), pkg: rejected, request: REQ, validate: false });
  assert.equal(r.scripts[0].rejected[0].reason, 'outside-form');
  assert.equal(r.ok, false);
  assert.ok(rules(r).has('F8'));
  const fine = withScript('export default () => ({ ops: [{ op: "set", form: "door-sheet", unit: "4", slot: "barrel_ref", value: "CYL-30/35", why: "length" }] });');
  const g = await checkFactory({ order: sampleOrder(), pkg: fine, request: REQ, validate: false });
  assert.equal(g.ok, true, JSON.stringify(g.violations) + JSON.stringify(g.origins.mismatches));
  assert.equal(g.scripts[0].stable, true);
});

test('F9: a clock or a random number in a script or a template; the replay of the plan is identical', async () => {
  assert.ok(rules(await validate(withScript('export default () => ({ ops: [], log: [String(Math.random())] });'))).has('F9'));
  const tpl = pkgWith((f) => { f.forms['door-fanlight'].template += '{{ "now" | date: "%Y" }}'; });
  assert.ok(rules(await validate(tpl)).has('F9'));
  const twice = await checkFactory({ order: sampleOrder(), pkg, request: REQ });
  assert.equal(twice.plan.sha256, good.plan.sha256, 'the same order, package and request give the same plan');
});

test('F10: an amount in a mapping, a table, a design or a script; a price function in a template', async () => {
  const mapping = pkgWith((f) => { f.forms['window-reno'].mapping.slots.ral.from = { todo: 'Add 12,50 € for RAL' }; });
  assert.ok(rules(await validate(mapping)).has('F10'));
  const table = pkgWith((f) => { f.tables.glass_code.rows[0][2] = 'Double glazing 120 EUR'; });
  assert.ok(rules(await validate(table)).has('F10'));
  const design = pkgWith((f) => { f.forms['window-reno'].design.title = { en: 'Order form $ 15' }; });
  assert.ok(rules(await validate(design)).has('F10'));
  assert.ok(rules(await validate(withScript('export default () => ({ ops: [], log: ["total 10 €"] });'))).has('F10'));
  const fn = pkgWith((f) => { f.forms['door-fanlight'].template += '{% price product: "door_entry" %}'; });
  assert.ok(rules(await validate(fn)).has('F10'));
  // the HTML and the text of the PDF are read too
  const html = path.join(tmp, 'amount.html');
  fs.writeFileSync(html, '<p>Total: 125,00 €</p>');
  const r = await checkFactory({ order: sampleOrder(), pkg, request: REQ, html, validate: false });
  assert.ok(r.errors.some((e) => e.rule === 'F10'));
});

test('F11: an order for another version or another hash of the tariff is refused, not corrected', async () => {
  const o = sampleOrder();
  o.tariff.version = '2025.9';
  const r = await checkFactory({ order: o, pkg, request: REQ });
  assert.equal(r.ok, false);
  assert.ok(rules(r).has('F11'));
  const h = sampleOrder();
  h.tariff.sha256 = '0'.repeat(64);
  assert.ok(rules(await checkFactory({ order: h, pkg, request: REQ })).has('F11'));
  const refused = sampleOrder();
  refused.items[0].result.total = '1';
  const r3 = await checkFactory({ order: refused, pkg, request: REQ });
  assert.equal(r3.ok, false);
  assert.ok(r3.errors.some((e) => e.code === 'order-refused'));
});

test('F12: the line rule is written once; a slot cited is declared, with a type that fits; a slot declared is used or unused (a warning)', async () => {
  const col = pkgWith((f) => { f.forms['window-reno'].design.columns.push({ slot: 'nosuch', w: 5 }); });
  assert.ok(rules(await validate(col)).has('F12'));
  const kind = pkgWith((f) => { f.forms['door-sheet'].design.body = f.forms['door-sheet'].design.body; delete f.forms['window-reno'].design.columns; f.forms['window-reno'].design.body = [[{ slot: 'mark' }]]; });
  assert.ok(rules(await validate(kind)).has('F12'), 'a design with a body for a table');
  const tpl = pkgWith((f) => { f.forms['door-fanlight'].template += '{% slot "ghost" %}{% tick slot: "fl_height" %}'; });
  const v = await validate(tpl);
  assert.ok(v.violations.some((x) => x.rule === 'F12' && /ghost/.test(x.message)));
  assert.ok(v.violations.some((x) => x.rule === 'F12' && /fl_height/.test(x.message)), 'a tick for a number');
  const lines = pkgWith((f) => { f.forms['door-fanlight'].template += '{% for i in (1..12) %}x{% endfor %}'; });
  assert.ok((await validate(lines)).violations.some((x) => x.rule === 'F12' && /number of lines/.test(x.message)));
  const unused = pkgWith((f) => { f.forms['window-reno'].mapping.slots.extra = { scope: 'entry', type: 'text', from: { const: 'x' } }; });
  const u = await validate(unused);
  assert.equal(u.ok, true, JSON.stringify(u.violations));
  assert.ok(u.warnings.some((x) => x.rule === 'F12' && /extra/.test(x.message)));
});

test('F12 design-overflow: a design that does not fit its paper is a violation (the tables are read)', async () => {
  const dir = copyPkg((d) => editJson(d, 'factory/forms/window-reno/design.json', (g) => { g.columns[0].w = 400; }));
  const v = await validateFactory(dir);
  assert.ok(v.violations.some((x) => x.rule === 'F12' && /usable width/.test(x.message)), JSON.stringify(v.violations));
  assert.equal((await validateFactory(PKG_DIR)).ok, true, 'the fixture designs fit');
});

test('F13: planning never changes the order or the tariff', async () => {
  const planner = { makePlan: (order) => { order.order.reference = 'changed'; return { forms: [], documents: [], unserved: [], todo: [], scripts: [], request: {} }; } };
  const r = await checkFactory({ order: sampleOrder(), pkg, request: REQ, planner, validate: false });
  assert.ok(r.errors.some((e) => e.rule === 'F13'));
  assert.equal(r.ok, false);
  assert.equal(good.errors.filter((e) => e.rule === 'F13').length, 0);
});

test('F14: nothing is sent: no right, no script and no member that reaches the network', async () => {
  const right = pkgWith((f) => { f.manifest.rights = ['forms.fill', 'net.send']; });
  assert.ok(rules(await validate(right)).has('F14'));
  assert.ok(rules(await validate(withScript('export default () => { fetch("x"); return { ops: [] }; };'))).has('F14'));
  const w = pkgWith((f) => { f.manifest.writers = []; });
  assert.ok(rules(await validate(w)).has('F14'));
});

test('validate: a good package passes (loaded, no violation)', async () => {
  const v = await validateFactory(PKG_DIR);
  assert.equal(v.ok, true, JSON.stringify(v.violations));
  assert.equal(v.loaded, true);
});

// ---- the PDF: steps 6 to 9 --------------------------------------------------------------------------------------------------------

const RENDER_DIR = path.join(here, 'fixtures', 'render-pkg');
const rpkg = loadFactoryPackage(RENDER_DIR);
const rorder = (items) => buildOrder(items, { tariff: { id: 'demo_factory', version: '2026.1', sha256: rpkg.tariffSha256 } });
const ritems = () => rorder([win(1, 'Living room'), win(2, 'Office', { colour: 'special' }), door(3, 'Entrance')]);

test('a PDF made from the plan passes steps 6 to 9: pages, fields, initial values', async () => {
  const order = ritems();
  const { makePlan } = await createPlanner();
  const plan = makePlan(order, rpkg, REQ);
  const out = path.join(tmp, 'render-ok');
  const rr = await renderPlan(plan, rpkg, { out });
  const d = rr.documents[0];
  const r = await checkFactory({ order, pkg: rpkg, request: REQ, pdf: d.pdf, html: d.html });
  assert.equal(r.ok, true, JSON.stringify(r.violations) + JSON.stringify(r.pdf));
  assert.equal(r.pages.count, 2);
  assert.deepEqual(r.pages.sizes, ['297x210', '210x297']);
  assert.ok(r.pdf.fields_expected > 100);
  assert.deepEqual([r.pdf.missing, r.pdf.different, r.pdf.orphans], [[], [], []]);
  // a field retouched by hand differs from the plan; a PDF of another order has other pages and other fields
  const doc = await loadPdf(fs.readFileSync(d.pdf));
  doc.getForm().getTextField('order-table__s1__r1__mark').setText('Retouched');
  const edited = path.join(tmp, 'edited.pdf');
  fs.writeFileSync(edited, await doc.save());
  const r2 = await checkFactory({ order, pkg: rpkg, request: REQ, pdf: edited });
  assert.equal(r2.ok, false);
  assert.equal(r2.pdf.different[0].name, 'order-table__s1__r1__mark');
  const other = rorder([win(1, 'Only one')]);
  const rr2 = await renderPlan(makePlan(other, rpkg, REQ), rpkg, { out: path.join(tmp, 'render-other') });
  const r3 = await checkFactory({ order, pkg: rpkg, request: REQ, pdf: rr2.documents[0].pdf });
  assert.equal(r3.ok, false);
  assert.ok(r3.pages.mismatch.length >= 1);
  assert.ok(r3.pdf.missing.length >= 1);
});

test('a slot that is declared and not drawn: a warning for validate, no field in the PDF, and the check passes', async () => {
  const p = { ...rpkg, factory: { ...rpkg.factory, forms: { ...rpkg.factory.forms, 'order-table': { ...rpkg.factory.forms['order-table'], mapping: structuredClone(rpkg.factory.forms['order-table'].mapping) } } } };
  p.factory.forms['order-table'].mapping.slots.extra = { scope: 'entry', type: 'text', from: { const: 'x' } };
  const v = await validateFactory(p, { overflow: false });
  assert.equal(v.ok, true, JSON.stringify(v.violations));
  assert.ok(v.warnings.some((w) => w.rule === 'F12' && /extra/.test(w.message)));
  const order = ritems();
  const { makePlan } = await createPlanner();
  const plan = makePlan(order, p, REQ);
  const rr = await renderPlan(plan, p, { out: path.join(tmp, 'render-undrawn') });
  assert.equal(rr.ok, true, JSON.stringify(rr.errors));
  assert.ok(!rr.documents[0].fields.some((f) => /__extra$/.test(f.name)), 'no field for a slot that is not drawn');
  const r = await checkFactory({ order, pkg: p, request: REQ, pdf: rr.documents[0].pdf, html: rr.documents[0].html });
  assert.equal(r.ok, true, JSON.stringify(r.violations) + JSON.stringify(r.pdf.missing.slice(0, 3)));
  assert.equal(r.pdf.missing.length, 0);
});

test('a document whose PDF was not given, and a PDF that matches no document, fail the PDF step and are reported', async () => {
  const order = ritems();
  const { makePlan } = await createPlanner();
  const req = { ...REQ, documents: 'per-form' };
  const plan = makePlan(order, rpkg, req);
  assert.equal(plan.documents.length, 2);
  const rr = await renderPlan(plan, rpkg, { out: path.join(tmp, 'render-perform') });
  const [a, b] = rr.documents;
  // only one of the two documents: the other is reported absent
  const r1 = await checkFactory({ order, pkg: rpkg, request: req, pdf: { [a.id]: a.pdf } });
  assert.equal(r1.ok, false);
  assert.deepEqual(r1.pdf.absent, [b.id]);
  assert.equal(r1.pdf.checked, true, 'one document was compared');
  assert.ok(r1.violations.some((v) => v.where === 'pdf.absent'));
  // a PDF that is the PDF of no document: nothing is compared, the step fails
  const stray = path.join(tmp, 'stray.pdf');
  fs.copyFileSync(a.pdf, stray);
  const r2 = await checkFactory({ order, pkg: rpkg, request: req, pdf: [stray] });
  assert.equal(r2.ok, false);
  assert.equal(r2.pdf.checked, false, 'nothing was compared');
  assert.deepEqual(r2.pdf.absent.sort(), [a.id, b.id].sort());
  assert.equal(r2.pdf.unmatched[0].name, 'stray');
  assert.ok(r2.violations.some((v) => v.where === 'pdf.unmatched'));
  // both given, plus a stray one: the stray one fails the check
  const r3 = await checkFactory({ order, pkg: rpkg, request: req, pdf: [a.pdf, b.pdf, stray] });
  assert.equal(r3.ok, false);
  assert.deepEqual(r3.pdf.absent, []);
  assert.equal(r3.pdf.unmatched.length, 1);
  const r4 = await checkFactory({ order, pkg: rpkg, request: req, pdf: [a.pdf, b.pdf] });
  assert.equal(r4.ok, true, JSON.stringify(r4.violations));
});
