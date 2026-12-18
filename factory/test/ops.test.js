// applyOps (Part 4 section 7.3): rights, scope, targets and types of the operations of a script.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../src/index.js';

const slots = {
  hdr: { scope: 'order', type: 'text' }, name: { scope: 'entry', type: 'text' }, qty: { scope: 'entry', type: 'number' },
  box: { scope: 'entry', type: 'check' }, pick: { scope: 'entry', type: 'choice' }, tot: { scope: 'total', type: 'number' },
};
const cellOf = (v) => ({ state: 'filled', value: v, origin: { kind: 'const' } });
const fresh = () => ({
  forms: [
    { form: 'a', layout: 'sheet', units: ['1', '2'], common: { hdr: cellOf('H') }, entries: ['1', '2'].map((u) => ({ units: [u], cells: { name: cellOf('n'), qty: cellOf('1'), box: cellOf(false), pick: cellOf('x') } })) },
    { form: 'b', layout: 'sheet', units: ['1'], entries: [{ units: ['1'], cells: { name: cellOf('n'), qty: cellOf('1'), box: cellOf(false), pick: cellOf('x') } }] },
    { form: 'empty', layout: 'sheet', units: [] },
  ],
});
const context = { units: new Set(['1', '2', '3', '1/motor/0']), slotsOf: (id) => (id === 'empty' ? null : slots) };
const DISP = { id: 'dispatcher', role: 'dispatcher', rights: ['order.read', 'plan.route'] };
const FILL = { id: 'fill', role: 'form', form: 'a', rights: ['order.read', 'plan.fill'] };
const apply = (ops, script, d = fresh()) => ({ ...applyOps(d, ops, script, context), d });
const set = (over = {}) => ({ op: 'set', form: 'a', unit: '1', slot: 'name', value: 'v', why: 'w', ...over });

test('a valid set is a filled cell with the origin script, op being the rank of the operation', () => {
  const { rejected, d } = apply([set({ slot: 'qty', value: '2' }), set({ slot: 'name', value: 'Z' })], FILL);
  assert.deepEqual(rejected, []);
  assert.deepEqual(d.forms[0].entries[0].cells.name, { state: 'filled', value: 'Z', origin: { kind: 'script', script: 'fill', op: 1, why: 'w' } });
  assert.deepEqual(d.forms[0].entries[0].cells.qty, { state: 'filled', value: '2', origin: { kind: 'script', script: 'fill', op: 0, why: 'w' } });
  assert.equal(d.forms[0].entries[1].cells.name.value, 'n', 'the other unit is untouched');
});

test('set of a check takes a boolean, of a number a decimal string, of a text a string', () => {
  const ok = apply([set({ slot: 'box', value: true }), set({ slot: 'qty', value: '-1.50' }), set({ slot: 'pick', value: 'left' })], FILL);
  assert.deepEqual(ok.rejected, []);
  const bad = apply([set({ slot: 'box', value: 'true' }), set({ slot: 'qty', value: 'two' }), set({ slot: 'name', value: true }), set({ slot: 'name', value: 3 }), set({ slot: 'name', value: null })], FILL);
  assert.deepEqual(bad.rejected, [0, 1, 2, 3, 4].map((op) => ({ op, reason: 'wrong-type' })));
  assert.equal(bad.d.forms[0].entries[0].cells.box.value, false);
});

test('todo is a todo cell with the reason script-flag; with no unit it flags a header cell', () => {
  const { rejected, d } = apply([{ op: 'todo', form: 'a', unit: '2', slot: 'name', hint: 'ask', why: 'w' }, { op: 'todo', form: 'a', slot: 'hdr', hint: 'give', why: 'w' }], FILL);
  assert.deepEqual(rejected, []);
  assert.deepEqual(d.forms[0].entries[1].cells.name, { state: 'todo', value: null, reason: 'script-flag', hint: 'ask', origin: { kind: 'script', script: 'fill', op: 0, why: 'w' } });
  assert.deepEqual(d.forms[0].common.hdr, { state: 'todo', value: null, reason: 'script-flag', hint: 'give', origin: { kind: 'script', script: 'fill', op: 1, why: 'w' } });
});

test('rights: set and todo need plan.fill and a form script; add-form and drop-form need plan.route and the dispatcher', () => {
  const noFill = apply([set(), { op: 'todo', form: 'a', unit: '1', slot: 'name', hint: 'h', why: 'w' }], { ...FILL, rights: ['order.read'] });
  assert.deepEqual(noFill.rejected, [{ op: 0, reason: 'no-right' }, { op: 1, reason: 'no-right' }]);
  const dispatcherFills = apply([set()], { ...DISP, rights: ['plan.route', 'plan.fill'] });
  assert.deepEqual(dispatcherFills.rejected, [{ op: 0, reason: 'no-right' }]);
  const noRoute = apply([{ op: 'add-form', form: 'b', units: ['2'], why: 'w' }, { op: 'drop-form', form: 'b', why: 'w' }], { ...DISP, rights: ['order.read'] });
  assert.deepEqual(noRoute.rejected, [{ op: 0, reason: 'no-right' }, { op: 1, reason: 'no-right' }]);
  const formRoutes = apply([{ op: 'add-form', form: 'b', units: ['2'], why: 'w' }], { ...FILL, rights: ['plan.route', 'plan.fill'] });
  assert.deepEqual(formRoutes.rejected, [{ op: 0, reason: 'no-right' }]);
  assert.deepEqual(noRoute.d, fresh(), 'nothing changed');
});

test('scope: a form script touches its own form only', () => {
  const { rejected, d } = apply([set({ form: 'b' }), { op: 'todo', form: 'b', unit: '1', slot: 'name', hint: 'h', why: 'w' }], FILL);
  assert.deepEqual(rejected, [{ op: 0, reason: 'outside-form' }, { op: 1, reason: 'outside-form' }]);
  assert.deepEqual(d, fresh());
});

test('targets: an unknown form, unit, slot, or a unit that the form does not hold is unknown-target', () => {
  const r = apply([
    set({ form: 'zz' }), set({ unit: '3' }), set({ unit: '1/motor/0' }), set({ slot: 'nope' }), set({ slot: 'hdr' }), set({ slot: 'tot' }),
    { op: 'todo', form: 'a', slot: 'name', hint: 'h', why: 'w' },
  ], { ...FILL });
  assert.deepEqual(r.rejected, [{ op: 0, reason: 'outside-form' }, ...[1, 2, 3, 4, 5, 6].map((op) => ({ op, reason: 'unknown-target' }))]);
  const d = apply([{ op: 'add-form', form: 'zz', units: ['1'], why: 'w' }, { op: 'add-form', form: 'b', units: ['9'], why: 'w' }, { op: 'drop-form', form: 'b', units: ['9'], why: 'w' }], DISP);
  assert.deepEqual(d.rejected, [0, 1, 2].map((op) => ({ op, reason: 'unknown-target' })));
  const noEntries = apply([set({ form: 'empty' })], { ...FILL, form: 'empty' });
  assert.deepEqual(noEntries.rejected, [{ op: 0, reason: 'unknown-target' }], 'a form with no unit has no entries');
});

test('shape: an unknown operation, a missing why, a too long text, an extra member are wrong-type', () => {
  const r = apply([null, 'x', { op: 'delete-slot', form: 'a', slot: 'name' }, set({ why: '' }), set({ why: 'x'.repeat(201) }), set({ extra: 1 }), set({ unit: 'one' }), set({ slot: 'Bad' }), { op: 'todo', form: 'a', unit: '1', slot: 'name', hint: '', why: 'w' }, { op: 'todo', form: 'a', unit: '1', slot: 'name', hint: 'x'.repeat(201), why: 'w' }], FILL);
  assert.deepEqual(r.rejected, Array.from({ length: 10 }, (_, op) => ({ op, reason: 'wrong-type' })));
  const d = apply([{ op: 'add-form', form: 'b', units: [], why: 'w' }, { op: 'add-form', form: 'b', why: 'w' }, { op: 'drop-form', form: 'b', units: [], why: 'w' }], DISP);
  assert.deepEqual(d.rejected, [0, 1, 2].map((op) => ({ op, reason: 'wrong-type' })));
});

test('a rejected operation does not stop the next ones; add-form and drop-form edit the units', () => {
  const r = apply([{ op: 'add-form', form: 'b', units: ['9'], why: 'w' }, { op: 'add-form', form: 'b', units: ['2', '1', '2'], why: 'w' }, { op: 'drop-form', form: 'a', units: ['1'], why: 'w' }, { op: 'drop-form', form: 'b', why: 'w' }], DISP);
  assert.deepEqual(r.rejected, [{ op: 0, reason: 'unknown-target' }]);
  assert.deepEqual(r.d.forms.map((f) => f.units), [['2'], [], []]);
});
