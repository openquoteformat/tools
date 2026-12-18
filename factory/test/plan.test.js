import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlan, planHash, canonicalJson, FactoryError } from '../src/index.js';
import { pkg, pkgWith, buildOrder, win, door, shutter, sampleOrder, validator, formOf, entriesOf } from './helpers.js';

const REQ = { locale: 'en', generatedOn: '2026-12-18' };
const plan = (order, p = pkg, req = REQ, opts) => makePlan(order, p, req, opts);
const cell = (pl, form, slot, i = 0) => entriesOf(pl, form)[i].cells[slot];
const planSchema = validator('factory-plan');
const okSchema = (pl) => { const r = planSchema(pl); assert.ok(r.ok, r.errors.join('\n')); };

// ---- the sample order (Part 4 section 6.7): merge, todo, annex ---------------------------------------------------

test('section 6.7: windows 1 and 2 merge into one entry, window 3 has a glass the table does not know, the door has an annex', () => {
  const pl = plan(sampleOrder());
  okSchema(pl);
  assert.deepEqual(pl.forms.map((f) => f.form), ['window-reno', 'door-sheet', 'door-fanlight']);
  assert.deepEqual(pl.forms.map((f) => f.paper), ['A4-landscape', 'A4-portrait', 'A4-portrait']);
  const w = formOf(pl, 'window-reno');
  assert.deepEqual(w.units, ['1', '2', '3']);
  assert.deepEqual(w.selected, { serves: 'product win_reno' });
  assert.equal(w.sheets.length, 1);
  assert.deepEqual(w.sheets[0].entries.map((e) => e.units), [['1', '2'], ['3']]);
  const merged = w.sheets[0].entries[0].cells;
  assert.deepEqual(merged.mark, { state: 'filled', value: 'Living room, Bedroom 1', origin: { kind: 'item', field: 'mark', units: ['1', '2'], merge: 'join' } });
  assert.deepEqual(merged.qty, { state: 'filled', value: '2', origin: { kind: 'item', field: 'quantity', units: ['1', '2'], merge: 'sum' } });
  assert.deepEqual(merged.glass, { state: 'filled', value: 'D1', origin: { kind: 'table', table: 'glass_code', key: { glass: 'dg_4_16_4' }, column: 'code', unit: '1' } });
  assert.deepEqual(merged.ral, { state: 'empty', value: null, reason: 'no-value', origin: { kind: 'none' } });
  assert.deepEqual(w.sheets[0].entries[1].cells.glass, {
    state: 'todo', value: null, reason: 'table-miss', hint: 'glass dg_acoustic_44_2 is not in the table glass_code',
    origin: { kind: 'table', table: 'glass_code', key: { glass: 'dg_acoustic_44_2' }, column: 'code', unit: '3' },
  });
  assert.equal(w.sheets[0].blank, 10);
  assert.deepEqual(w.sheets[0].totals, { qty_total: { state: 'filled', value: '3', origin: { kind: 'total', aggregate: 'sum', slot: 'qty', over: 'form' } } });
  assert.deepEqual(pl.todo, [
    { form: 'window-reno', unit: '3', slot: 'glass', reason: 'table-miss', hint: 'glass dg_acoustic_44_2 is not in the table glass_code' },
    { form: 'door-sheet', unit: '4', slot: 'barrel_ref', reason: 'source-todo', hint: 'Barrel reference to specify' },
  ]);
  assert.deepEqual(pl.summary, { forms: 3, sheets: 3, entries: 4, cells: 33, todo: 2, unserved: 0 });
  assert.deepEqual(pl.documents, [{ id: 'all', forms: ['window-reno', 'door-sheet', 'door-fanlight'] }]);
  assert.deepEqual(pl.unserved, []);
  assert.deepEqual(pl.scripts, []);
});

test('the door sheet: choice, check, calculation, composite table; the annex follows with its `when`', () => {
  const pl = plan(sampleOrder());
  const c = entriesOf(pl, 'door-sheet')[0].cells;
  assert.deepEqual(c.hand, { state: 'filled', value: 'left', origin: { kind: 'choice', unit: '4', property: 'hand', valueId: 'left' } });
  assert.deepEqual(c.has_fanlight, { state: 'filled', value: true, origin: { kind: 'choice', unit: '4', property: 'fanlight', valueId: 'yes', test: "fanlight == 'yes'" } });
  assert.deepEqual(c.width_fab, { state: 'filled', value: '890', origin: { kind: 'calc', expr: 'width - 10', inputs: { width: 900 }, unit: '4' } });
  assert.deepEqual(c.lock.origin, { kind: 'table', table: 'lock_code', key: { lock: 'multi_5' }, column: 'code', unit: '4' });
  assert.equal(c.pack.value, 'P5', 'a composite key with * in the table');
  assert.deepEqual(formOf(pl, 'door-fanlight').selected, { follows: 'door-sheet', when: "fanlight != 'none'" });
  assert.equal(cell(pl, 'door-fanlight', 'fl_height').value, '400');
  assert.deepEqual(formOf(pl, 'door-sheet').common.ref, { state: 'filled', value: 'Smith site', origin: { kind: 'order', path: 'order.reference' } });
});

test('a door without a fanlight has no annex and no page for it', () => {
  const pl = plan(buildOrder([door(1, 'Back door', { fanlight: 'none' })]));
  okSchema(pl);
  assert.deepEqual(pl.forms.map((f) => f.form), ['door-sheet']);
  assert.equal(cell(pl, 'door-sheet', 'has_fanlight').value, false);
  assert.equal(cell(pl, 'door-sheet', 'has_fanlight').origin.test, "fanlight == 'yes'");
});

// ---- review focus 1: identity is the cells printed on the form --------------------------------------------------

test('focus 1: two items identical except a property that is not on the form are merged (merge-identical)', () => {
  // `remark` is a property of the tariff that no slot of the form reads: for the workshop the two lines are the same
  const pl = plan(buildOrder([win(1, 'A', { remark: 'first floor' }), win(2, 'B', { remark: 'ground floor' })]));
  assert.deepEqual(formOf(pl, 'window-reno').sheets[0].entries.map((e) => e.units), [['1', '2']]);
  assert.equal(cell(pl, 'window-reno', 'qty').value, '2');
  assert.equal(cell(pl, 'window-reno', 'mark').value, 'A, B');
});

test('focus 1: two items that differ by a cell to complete (todo) are not merged', () => {
  // the second has a glass the table does not know: its cell is todo, the first one is filled
  const pl = plan(buildOrder([win(1, 'A'), win(2, 'B', { glass: 'dg_acoustic_44_2' })]));
  const entries = formOf(pl, 'window-reno').sheets[0].entries;
  assert.deepEqual(entries.map((e) => e.units), [['1'], ['2']]);
  assert.equal(entries[0].cells.glass.state, 'filled');
  assert.equal(entries[1].cells.glass.state, 'todo');
});

test('two todo cells that wait for the same thing merge; for different things they do not', () => {
  const same = plan(buildOrder([win(1, 'A', { glass: 'dg_acoustic_44_2' }), win(2, 'B', { glass: 'dg_acoustic_44_2' })]));
  assert.deepEqual(formOf(same, 'window-reno').sheets[0].entries.map((e) => e.units), [['1', '2']]);
  assert.equal(same.todo.length, 1, 'one cell to complete, not two');
  const p2 = pkgWith((f) => { f.tables.glass_code.rows = [['dg_4_16_4', 'D1', 'x']]; });
  const diff = plan(buildOrder([win(1, 'A', { glass: 'dg_acoustic_44_2' }), win(2, 'B', { glass: 'tg_4_12_4_12_4' })]), p2);
  assert.deepEqual(formOf(diff, 'window-reno').sheets[0].entries.map((e) => e.units), [['1'], ['2']]);
});

test('an empty cell and a cell to complete have the same value (null) but not the same state: not merged', () => {
  const p = pkgWith((f) => {
    const m = f.forms['window-reno'].mapping.slots;
    m.width.merge = 'ignore'; // the two windows differ by their width only, which is outside the identity
    m.wide_note = { scope: 'entry', type: 'text', from: { todo: 'Reinforcement to specify' }, when: 'width > 1250' };
  });
  const pl = plan(buildOrder([win(1, 'A', { width: 1200 }), win(2, 'B', { width: 1300 })]), p);
  assert.deepEqual(formOf(pl, 'window-reno').sheets[0].entries.map((e) => e.units), [['1'], ['2']]);
  assert.deepEqual(entriesOf(pl, 'window-reno').map((e) => e.cells.wide_note.state), ['empty', 'todo']);
  const same = plan(buildOrder([win(1, 'A', { width: 1200 }), win(2, 'B', { width: 1210 })]), p);
  assert.deepEqual(formOf(same, 'window-reno').sheets[0].entries.map((e) => e.units), [['1', '2']]);
});

test('an identity slot that differs keeps the entries apart; the merged entry takes the place of its first unit', () => {
  const pl = plan(buildOrder([win(1, 'A'), win(2, 'B', { width: 1300 }), win(3, 'C')]));
  assert.deepEqual(formOf(pl, 'window-reno').sheets[0].entries.map((e) => e.units), [['1', '3'], ['2']]);
});

test('a slot marked unused is outside the identity; merge ignore and first keep the first cell', () => {
  const p = pkgWith((f) => { f.forms['window-reno'].mapping.slots.colour_name.unused = true; });
  const pl = plan(buildOrder([win(1, 'A', { colour: 'white_9016' }), win(2, 'B', { colour: 'anthracite_7016' })]), p);
  // colour (a table code) still differs: two entries; but with colour code equal and only the name differing they would merge
  assert.equal(formOf(pl, 'window-reno').sheets[0].entries.length, 2);
  const p2 = pkgWith((f) => { f.forms['window-reno'].mapping.slots.mark.merge = 'first'; });
  const pl2 = plan(buildOrder([win(1, 'A'), win(2, 'B')]), p2);
  assert.equal(cell(pl2, 'window-reno', 'mark').value, 'A');
  assert.equal(cell(pl2, 'window-reno', 'mark').origin.merge, 'first');
});

// ---- entries modes ------------------------------------------------------------------------------------------------

test('per-unit: one entry for each unit, with the quantity of the unit; per-piece: one entry for each piece, quantity 1', () => {
  const items = [win(1, 'A', {}, 3), win(2, 'B', { width: 1300 }, 1)];
  const unit = plan(buildOrder(items), pkgWith((f) => { f.forms.find; f.manifest.forms[0].entries.mode = 'per-unit'; }));
  assert.deepEqual(entriesOf(unit, 'window-reno').map((e) => [e.units, e.cells.qty.value]), [[['1'], '3'], [['2'], '1']]);
  const piece = plan(buildOrder(items), pkgWith((f) => { f.manifest.forms[0].entries.mode = 'per-piece'; }));
  assert.deepEqual(entriesOf(piece, 'window-reno').map((e) => [e.units, e.cells.qty.value]), [[['1'], '1'], [['1'], '1'], [['1'], '1'], [['2'], '1']]);
  okSchema(piece);
});

test('merge-identical sums the quantities of the units: nothing is lost or doubled', () => {
  const pl = plan(buildOrder([win(1, 'A', {}, 2), win(2, 'B', {}, 5)]));
  assert.equal(cell(pl, 'window-reno', 'qty').value, '7');
  assert.equal(formOf(pl, 'window-reno').sheets[0].totals.qty_total.value, '7');
});

// ---- pagination ---------------------------------------------------------------------------------------------------

test('13 distinct entries with perPage 12 give two sheets: the second has the 13th entry and blank 11; n/of count in this form', () => {
  const items = Array.from({ length: 13 }, (_, i) => win(i + 1, `W${i + 1}`, { width: 1000 + i * 10 }));
  const pl = plan(buildOrder(items));
  okSchema(pl);
  const w = formOf(pl, 'window-reno');
  assert.equal(w.sheets.length, 2);
  assert.deepEqual(w.sheets.map((s) => [s.n, s.of, s.entries.length, s.blank]), [[1, 2, 12, 0], [2, 2, 1, 11]]);
  assert.deepEqual(w.sheets[1].entries[0].units, ['13']);
  assert.equal(w.sheets[0].totals, undefined, 'the totals of the form stand on the last page');
  assert.equal(w.sheets[1].totals.qty_total.value, '13');
  assert.deepEqual(w.common, plan(buildOrder(items)).forms[0].common);
  assert.equal(pl.summary.sheets, 2);
});

test('blank none leaves no blank line; over: sheet gives a total on every page', () => {
  const items = Array.from({ length: 5 }, (_, i) => win(i + 1, `W${i + 1}`, { width: 1000 + i * 10 }));
  const p = pkgWith((f) => {
    f.manifest.forms[0].entries = { mode: 'merge-identical', perPage: 2, blank: 'none' };
    f.forms['window-reno'].mapping.slots.qty_total.from = { sum: 'qty', over: 'sheet' };
  });
  const pl = plan(buildOrder(items), p);
  const sheets = formOf(pl, 'window-reno').sheets;
  assert.deepEqual(sheets.map((s) => [s.blank, s.entries.length, s.totals.qty_total.value, s.totals.qty_total.origin.over]), [[0, 2, '2', 'sheet'], [0, 2, '2', 'sheet'], [0, 1, '1', 'sheet']]);
});

test('a sheet form has one page for each entry, `of` is the number of sheets of the form', () => {
  const pl = plan(buildOrder([door(1, 'D1'), door(2, 'D2', { hand: 'right' })]));
  const sheets = formOf(pl, 'door-sheet').sheets;
  assert.deepEqual(sheets.map((s) => [s.n, s.of, s.entries.length, s.blank]), [[1, 2, 1, 0], [2, 2, 1, 0]]);
  assert.deepEqual(formOf(pl, 'door-fanlight').sheets.map((s) => [s.n, s.of]), [[1, 2], [2, 2]]);
});

// ---- units, serves, level, when, unserved ----------------------------------------------------------------------

test('units: an instance has a path, is served by the form of its own product, and `parent.x` reads the parent', () => {
  const pl = plan(buildOrder([shutter(1, 'Kitchen', 2)]));
  okSchema(pl);
  assert.deepEqual(formOf(pl, 'motor-list').units, ['1/motor/0']);
  const c = cell(pl, 'motor-list', 'brand');
  assert.deepEqual(c, { state: 'filled', value: 'Acme', origin: { kind: 'choice', unit: '1/motor/0', property: 'brand', valueId: 'acme' } });
  assert.equal(cell(pl, 'motor-list', 'shutter_width').value, '1000');
  assert.deepEqual(cell(pl, 'motor-list', 'shutter_width').origin, { kind: 'calc', expr: 'parent.width', inputs: { 'parent.width': 1000 }, unit: '1/motor/0' });
  assert.equal(cell(pl, 'motor-list', 'mark').value, 'Kitchen', 'an instance has the mark of its item');
  assert.deepEqual(formOf(pl, 'motor-list').sheets[0].totals.brand_count, { state: 'filled', value: '1', origin: { kind: 'total', aggregate: 'count', slot: 'brand', over: 'form' } });
  // the shutter itself has no form: listed, not lost
  assert.deepEqual(pl.unserved, [{ unit: '1', product: 'shutter_roller', reason: 'no-form' }]);
  assert.equal(pl.summary.unserved, 1);
});

test('unserved: no-form when no form serves the product, not-selected when a form serves it and its `when` is false', () => {
  const small = plan(buildOrder([{ line: 1, input: { product: 'pergola', values: { width: 4000 } } }, { line: 2, input: { product: 'gate', values: { width: 3000 } } }]));
  assert.deepEqual(small.unserved, [{ unit: '1', product: 'pergola', reason: 'not-selected' }, { unit: '2', product: 'gate', reason: 'no-form' }]);
  assert.deepEqual(small.forms, []);
  assert.deepEqual(small.documents, []);
  okSchema(small);
  const big = plan(buildOrder([{ line: 1, input: { product: 'pergola', values: { width: 6000 } } }]));
  assert.deepEqual(big.unserved, []);
  assert.deepEqual(formOf(big, 'pergola-sheet').selected, { serves: 'product pergola', when: 'width > 5000' });
});

test('serves.ranges serves the products of a range; level item leaves the instances out', () => {
  const p = pkgWith((f) => { f.manifest.forms[3].serves = { ranges: ['shutters'], level: 'instance' }; });
  const pl = plan(buildOrder([shutter(1, 'K')]), p);
  assert.deepEqual(formOf(pl, 'motor-list').selected, { serves: 'range shutters' });
  assert.deepEqual(formOf(pl, 'motor-list').units, ['1/motor/0'], 'the item itself is in the range but level instance leaves it out');
  const p2 = pkgWith((f) => { f.manifest.forms[3].serves = { ranges: ['shutters'], level: 'item' }; });
  assert.deepEqual(formOf(plan(buildOrder([shutter(1, 'K')]), p2), 'motor-list').units, ['1']);
});

test('two forms that serve the same unit both serve it', () => {
  const p = pkgWith((f) => {
    const copy = structuredClone(f.manifest.forms[1]);
    copy.id = 'door-copy';
    f.manifest.forms.splice(2, 0, copy);
    f.forms['door-copy'] = structuredClone(f.forms['door-sheet']);
    f.forms['door-copy'].mapping.form = 'door-copy';
  });
  const pl = plan(buildOrder([door(1, 'D')]), p);
  assert.deepEqual(pl.forms.map((f) => f.form), ['door-sheet', 'door-fanlight', 'door-copy']);
  assert.deepEqual(pl.unserved, []);
});

test('the annex of a form that serves nothing has no unit and no page; an annex follows the units of its form', () => {
  const pl = plan(buildOrder([win(1, 'A')]));
  assert.deepEqual(pl.forms.map((f) => f.form), ['window-reno']);
});

// ---- sources ------------------------------------------------------------------------------------------------------

test('value as label reads the label in the language of the request; the plan carries the request', () => {
  const fr = plan(sampleOrder(), pkg, { locale: 'fr' });
  assert.equal(cell(fr, 'window-reno', 'colour_name').value, 'Blanc');
  assert.equal(cell(fr, 'window-reno', 'colour_name').origin.valueId, 'white_9016', 'the origin keeps the id, never the label');
  assert.deepEqual(fr.request, { locale: 'fr', documents: 'one' });
  const en = plan(sampleOrder(), pkg, { locale: 'en' });
  assert.equal(cell(en, 'window-reno', 'colour_name').value, 'White');
});

test('table onMiss: todo (default), empty, raw, error', () => {
  const order = buildOrder([win(1, 'A', { glass: 'dg_acoustic_44_2' })]);
  const withMiss = (onMiss) => pkgWith((f) => { f.forms['window-reno'].mapping.slots.glass.onMiss = onMiss; });
  const todo = cell(plan(order, withMiss('todo')), 'window-reno', 'glass');
  assert.equal(todo.state, 'todo');
  assert.equal(todo.reason, 'table-miss');
  const empty = plan(order, withMiss('empty'));
  assert.deepEqual(cell(empty, 'window-reno', 'glass'), { state: 'empty', value: null, reason: 'table-miss', origin: cell(empty, 'window-reno', 'glass').origin });
  assert.equal(empty.todo.length, 0, 'empty is not reported');
  assert.deepEqual(cell(plan(order, withMiss('raw')), 'window-reno', 'glass'), { state: 'filled', value: 'dg_acoustic_44_2', origin: { kind: 'choice', unit: '1', property: 'glass', valueId: 'dg_acoustic_44_2' } });
  const err = plan(order, withMiss('error'));
  assert.equal(cell(err, 'window-reno', 'glass').error, 'table-miss');
  assert.equal(cell(err, 'window-reno', 'glass').state, 'empty');
  okSchema(err);
});

test('a numeric table (lookup ceil) gives its row; no row with onMiss empty gives an empty cell', () => {
  assert.equal(cell(plan(buildOrder([win(1, 'A', { width: 1200 })])), 'window-reno', 'size').value, 'M');
  assert.equal(cell(plan(buildOrder([win(1, 'A', { width: 2700 })])), 'window-reno', 'size').state, 'empty');
});

test('expr: a number is a decimal string; null gives empty expr-null; a text that is not an expression is a visible error', () => {
  const p = (expr) => pkgWith((f) => { f.forms['door-sheet'].mapping.slots.width_fab.from = { expr }; });
  const order = buildOrder([door(1, 'D')]);
  assert.equal(cell(plan(order, p('width / 4')), 'door-sheet', 'width_fab').value, '225');
  assert.equal(cell(plan(order, p('width * 1.5')), 'door-sheet', 'width_fab').value, '1350');
  const nul = cell(plan(order, p('fanlight_height_none')), 'door-sheet', 'width_fab');
  assert.deepEqual([nul.state, nul.reason, nul.origin.kind], ['empty', 'expr-null', 'calc']);
  const bad = cell(plan(order, p('width +')), 'door-sheet', 'width_fab');
  assert.deepEqual([bad.state, bad.error], ['empty', 'expr-error']);
  okSchema(plan(order, p('width +')));
});

test('const and todo sources, and the `when` of a slot: a todo whose `when` is true is reported with its instruction', () => {
  const p = pkgWith((f) => {
    f.forms['door-sheet'].mapping.slots.note = { scope: 'entry', type: 'text', from: { const: { en: 'Fixed text', fr: 'Texte fixe' } } };
    f.forms['door-sheet'].mapping.slots.fl_todo = { scope: 'entry', type: 'text', from: { todo: 'Specify the fanlight glass' }, when: "fanlight == 'yes'" };
    f.forms['door-sheet'].mapping.slots.hdr = { scope: 'order', type: 'text', from: { const: 'Header' } };
    f.forms['door-sheet'].mapping.slots.hdr_todo = { scope: 'order', type: 'text', from: { todo: 'Fill the header' } };
  });
  const pl = plan(sampleOrder(), p, { locale: 'fr' });
  assert.deepEqual(cell(pl, 'door-sheet', 'note'), { state: 'filled', value: 'Texte fixe', origin: { kind: 'const' } });
  assert.deepEqual(cell(pl, 'door-sheet', 'fl_todo'), { state: 'todo', value: null, reason: 'source-todo', hint: 'Specify the fanlight glass', origin: { kind: 'none' } });
  assert.deepEqual(formOf(pl, 'door-sheet').common.hdr, { state: 'filled', value: 'Header', origin: { kind: 'const' } });
  assert.ok(pl.todo.some((t) => t.form === 'door-sheet' && t.slot === 'hdr_todo' && t.unit === undefined), 'a todo of the header has no unit');
  okSchema(pl);
});

test('order source: a list of scalars is joined, an absent member leaves the cell empty', () => {
  const order = buildOrder([door(1, 'D')], { delivery: { address: { lines: ['12 Workshop Street', 'Dock 2'], city: 'Exampleton', country: 'GB' } } });
  const p = pkgWith((f) => {
    f.forms['door-sheet'].mapping.slots.addr = { scope: 'order', type: 'text', from: { order: 'delivery.address.lines' } };
    f.forms['door-sheet'].mapping.slots.nothing = { scope: 'order', type: 'text', from: { order: 'delivery.contact.name' } };
  });
  const c = formOf(plan(order, p), 'door-sheet').common;
  assert.equal(c.addr.value, '12 Workshop Street, Dock 2');
  assert.deepEqual(c.nothing, { state: 'empty', value: null, reason: 'no-value', origin: { kind: 'none' } });
});

test('numbers are decimal strings in their shortest form', () => {
  const p = pkgWith((f) => { f.forms['door-sheet'].mapping.slots.width_fab.from = { expr: 'width * 0.5' }; });
  assert.equal(cell(plan(buildOrder([door(1, 'D', { width: 901 })]), p), 'door-sheet', 'width_fab').value, '450.5');
  assert.equal(cell(plan(buildOrder([door(1, 'D')]), p), 'door-sheet', 'width_fab').value, '450');
});

// ---- order, package, request refusals --------------------------------------------------------------------------

test('focus 4: an order whose tariff.sha256 is not the one of the package is refused (F11) before anything is planned', () => {
  const order = sampleOrder();
  order.tariff.sha256 = 'a'.repeat(64);
  assert.throws(() => plan(order), (e) => e instanceof FactoryError && e.rule === 'F11' && e.code === 'tariff-mismatch' && /hash/.test(e.message));
  const upper = sampleOrder();
  upper.tariff.sha256 = pkg.tariffSha256.toUpperCase();
  assert.doesNotThrow(() => plan(upper), 'hashes are compared without regard to case');
});

test('F11: another tariff id or another version is refused; an order that Part 2 section 4 refuses is refused too, not corrected', () => {
  const id = sampleOrder();
  id.tariff.id = 'other';
  assert.throws(() => plan(id), (e) => e.rule === 'F11' && /other/.test(e.message));
  const version = sampleOrder();
  version.tariff.version = '2025.1';
  assert.throws(() => plan(version), (e) => e.rule === 'F11');
  const wrong = sampleOrder();
  wrong.items[0].result.unitTotal = '1.00'; // the result is not the one the tariff gives
  assert.throws(() => plan(wrong), (e) => e.code === 'order-refused' && e.issues.length > 0);
  const blocked = sampleOrder();
  blocked.items[0].input.stage = 'quote';
  assert.throws(() => plan(blocked), (e) => e.code === 'order-refused');
});

test('the request: language among the languages of the module, documents one or per-form, generatedOn an ISO date', () => {
  assert.throws(() => plan(sampleOrder(), pkg, { locale: 'de' }), (e) => e.code === 'bad-request');
  assert.throws(() => plan(sampleOrder(), pkg, { documents: 'many' }), (e) => e.code === 'bad-request');
  assert.throws(() => plan(sampleOrder(), pkg, { generatedOn: 'yesterday' }), (e) => e.code === 'bad-request');
  const per = plan(sampleOrder(), pkg, { documents: 'per-form' });
  assert.deepEqual(per.documents, [{ id: 'window-reno', forms: ['window-reno'] }, { id: 'door-sheet', forms: ['door-sheet'] }, { id: 'door-fanlight', forms: ['door-fanlight'] }]);
  assert.deepEqual(plan(sampleOrder(), pkg, {}).request, { locale: 'en', documents: 'one' }, 'the planner never adds a date by itself');
  okSchema(per);
});

// ---- determinism and canonical form -----------------------------------------------------------------------------

test('the same order, package and request give the same plan, byte for byte, and the same hash', () => {
  const a = plan(sampleOrder());
  const b = plan(structuredClone(sampleOrder()));
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.equal(planHash(a), planHash(b));
  assert.match(planHash(a), /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(a), canonicalJson(a), 'the plan is returned in canonical key order');
  const other = plan(sampleOrder(), pkg, { ...REQ, generatedOn: '2026-12-19' });
  assert.notEqual(planHash(a), planHash(other), 'the request is part of the plan and of its hash');
  assert.notEqual(planHash(a), planHash(plan(buildOrder([win(1, 'A')]))));
});

test('the plan names the order by its hash (canonical form), and the package by the hashes of the tariff', () => {
  const order = sampleOrder();
  const pl = plan(order);
  assert.deepEqual(pl.order, { id: 'D-2026-00417', sha256: planHash(order) });
  assert.deepEqual(pl.package, { tariff: { id: 'demo_factory', version: '2026.1', sha256: pkg.tariffSha256 }, factory: { id: 'demo-factory', version: '1.0.0' } });
  assert.equal(pl.factory, '0.3');
  assert.deepEqual(pl.request, { locale: 'en', generatedOn: '2026-12-18', documents: 'one' });
});

test('the plan does not modify the order (F13)', () => {
  const order = sampleOrder();
  const copy = structuredClone(order);
  plan(order);
  assert.deepEqual(order, copy);
});

test('every plan produced by these tests matches the schema factory-plan', () => {
  for (const o of [sampleOrder(), buildOrder([shutter(1, 'K', 2), door(2, 'D', { fanlight: 'none' }), win(3, 'W')])]) okSchema(plan(o));
});

// ---- scripts (run by an injected runner: section 7) -------------------------------------------------------------

const withScripts = () => pkgWith((f) => {
  f.manifest.scripts = [
    { id: 'dispatcher', role: 'dispatcher', path: 'scripts/dispatch.js', rights: ['order.read', 'plan.route'] },
    { id: 'door_fill', role: 'form', form: 'door-sheet', path: 'scripts/door.js', rights: ['plan.fill'] },
  ];
  f.scripts = { dispatcher: { source: '// not run in these tests' }, door_fill: { source: '// not run in these tests' } };
});

test('a package with scripts and no runner plans its declarative part and records each script as failed (section 7.4)', () => {
  const pl = plan(sampleOrder(), withScripts());
  okSchema(pl);
  assert.deepEqual(pl.scripts.map((s) => [s.script, s.ops, s.failed]), [['dispatcher', 0, 'script-failed'], ['door_fill', 0, 'script-failed']]);
  assert.deepEqual(pl.forms.map((f) => f.form), ['window-reno', 'door-sheet', 'door-fanlight'], 'the declarative plan is as without scripts');
});

test('an injected runner: operations go to applyOps with the draft, the log and the rejected operations land in scripts[]', () => {
  const calls = [];
  const runScript = (script, input, api) => {
    calls.push({ id: script.id, role: input.role, hasOrder: 'order' in input, hasTariff: 'tariff' in input, units: input.units.map((u) => u.path), api: typeof api.table });
    if (script.id === 'dispatcher') return { ops: [{ op: 'add-form', form: 'motor-list', units: ['4'], why: 'test' }], log: ['routed'] };
    return { ops: [{ op: 'set', form: 'door-sheet', unit: '4', slot: 'barrel_ref', value: 'X', why: 'test' }, { op: 'drop-form', form: 'x', why: 'no right' }] };
  };
  const applyOps = (draft, ops, script) => {
    const rejected = [];
    ops.forEach((op, i) => {
      if (op.op === 'add-form') draft.forms.find((f) => f.form === op.form).units.push(...op.units);
      else if (op.op === 'set') {
        const e = draft.forms.find((f) => f.form === op.form).entries.find((x) => x.units.includes(op.unit));
        e.cells[op.slot] = { state: 'filled', value: op.value, origin: { kind: 'script', script: script.id, op: i, why: op.why } };
      } else rejected.push({ op: i, reason: 'no-right' });
    });
    return { rejected };
  };
  const pl = plan(sampleOrder(), withScripts(), REQ, { runScript, applyOps });
  assert.deepEqual(calls.map((c) => [c.id, c.role, c.hasOrder, c.hasTariff]), [['dispatcher', 'dispatcher', true, false], ['door_fill', 'form', false, false]]);
  assert.deepEqual(pl.scripts, [
    { script: 'dispatcher', ops: 1, rejected: [], log: ['routed'] },
    { script: 'door_fill', ops: 2, rejected: [{ op: 1, reason: 'no-right' }], log: [] },
  ]);
  assert.deepEqual(formOf(pl, 'motor-list').units, ['4'], 'the dispatcher added the form for a unit');
  assert.deepEqual(cell(pl, 'door-sheet', 'barrel_ref'), { state: 'filled', value: 'X', origin: { kind: 'script', script: 'door_fill', op: 0, why: 'test' } });
  assert.equal(pl.todo.some((t) => t.slot === 'barrel_ref'), false, 'the script filled the cell: it is no longer to complete');
  okSchema(pl);
});

test('a script that fails leaves the declarative plan as it was and says why; a runner needs applyOps', () => {
  const runScript = () => ({ ops: [{ op: 'add-form', form: 'motor-list', units: ['4'], why: 'x' }], error: 'script-timeout', log: ['loop'] });
  const applyOps = () => { throw new Error('must not be called'); };
  const pl = plan(sampleOrder(), withScripts(), REQ, { runScript, applyOps });
  assert.deepEqual(pl.scripts[0], { script: 'dispatcher', ops: 0, rejected: [], log: ['loop'], failed: 'script-timeout' });
  assert.equal(formOf(pl, 'motor-list'), undefined);
  assert.throws(() => plan(sampleOrder(), withScripts(), REQ, { runScript }), TypeError);
  const crash = plan(sampleOrder(), withScripts(), REQ, { runScript: () => { throw new Error('boom'); }, applyOps });
  assert.equal(crash.scripts[0].failed, 'script-failed');
});

test('an annex follows the units of its form after the dispatcher', () => {
  const runScript = (script) => (script.id === 'dispatcher' ? { ops: [{ op: 'drop-form', form: 'door-sheet', units: ['4'], why: 'x' }] } : { ops: [] });
  const applyOps = (draft, ops) => {
    for (const op of ops) draft.forms.find((f) => f.form === op.form).units = draft.forms.find((f) => f.form === op.form).units.filter((u) => !op.units.includes(u));
    return { rejected: [] };
  };
  const pl = plan(sampleOrder(), withScripts(), REQ, { runScript, applyOps });
  assert.deepEqual(pl.forms.map((f) => f.form), ['window-reno'], 'the door sheet is dropped, its annex has no unit left');
  assert.deepEqual(pl.unserved, [{ unit: '4', product: 'door_entry', reason: 'no-form' }]);
});
