// The sandbox of the scripts (Part 4 section 7.4): QuickJS in WebAssembly, limits, forbidden globals, determinism; and the scripts through makePlan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanner, canonicalJson } from '../src/index.js';
import { runScript } from '../src/sandbox.js';
import { pkgWith, sampleOrder, validator, formOf, entriesOf } from './helpers.js';

const { makePlan } = await createPlanner();
const api = { table: (id, key, column) => (id === 'glass_code' && key?.glass === 'dg_4_16_4' ? (column ?? 'code') === 'code' ? 'D1' : null : null), expr: (text) => (text === '1 + 1' ? 2 : null), label: (id) => `label of ${id}` };
const input = { factory: '0.3', role: 'form', request: { locale: 'en', documents: 'one' }, units: [{ path: '1', product: 'win_reno', values: { width: 1200 }, visible: { width: true } }], order: { order: { id: 'X' } } };
const run = (src, over = {}) => runScript(src, input, api, { rights: ['order.read', 'plan.fill'], ...over });

test('a script gets the frozen input and the api, and returns operations and a log', () => {
  const r = run(`export default function (input, api) {
    return { ops: [{ op: 'todo', form: 'f', slot: 's', hint: api.table('glass_code', { glass: 'dg_4_16_4' }), why: String(api.expr('1 + 1', '1')) }],
             log: [input.order.order.id, api.label('win_reno'), String(Object.isFrozen(input.units[0].values)), typeof fetch] };
  }`);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.ops, [{ op: 'todo', form: 'f', slot: 's', hint: 'D1', why: '2' }]);
  assert.deepEqual(r.log, ['X', 'label of win_reno', 'true', 'undefined']);
});

test('the input is read only: a write is an error of the script', () => {
  const r = run('export default (input) => { input.units[0].product = "x"; return { ops: [] }; }');
  assert.equal(r.error, 'script-failed');
  assert.match(r.log[0], /read-only/);
});

test('order and tariff are given only with their rights', () => {
  const r = runScript('export default (input) => ({ ops: [], log: [String("order" in input), String("tariff" in input)] })', { ...input, tariff: { id: 't' } }, api, { rights: ['tariff.read'] });
  assert.deepEqual(r.log, ['false', 'true']);
});

test('a script that loops forever stops with script-timeout (default limit 5 s, answer within 6 s)', () => {
  const t0 = performance.now();
  const r = run('export default () => { while (true) {} }');
  const dt = performance.now() - t0;
  assert.equal(r.error, 'script-timeout');
  assert.deepEqual(r.ops, []);
  assert.ok(dt < 6000, `took ${dt} ms`);
  assert.ok(dt >= 4500, 'the limit is 5 s');
});

test('jobs queued by a script are bounded: an endless chain is script-limit, a loop inside a job is script-timeout, and the sandbox survives', () => {
  assert.equal(run('export default () => { const f = () => Promise.resolve().then(f); f(); return { ops: [] }; }').error, 'script-limit');
  assert.equal(run('export default () => { Promise.resolve().then(() => { for (;;) {} }); return { ops: [] }; }', { limits: { timeMs: 200 } }).error, 'script-timeout');
  assert.deepEqual(run('export default () => ({ ops: [] })'), { ops: [], log: [] });
});

test('the time limit can be set by the caller', () => {
  const t0 = performance.now();
  assert.equal(run('export default () => { for (;;) {} }', { limits: { timeMs: 200 } }).error, 'script-timeout');
  assert.ok(performance.now() - t0 < 2000);
});

test('memory beyond the limit is script-limit, an infinite recursion too, and the sandbox is still usable after', () => {
  assert.equal(run('export default () => { const a = []; for (;;) a.push(new Array(1e6).fill(1)); }', { limits: { memoryBytes: 16 * 1024 * 1024 } }).error, 'script-limit');
  assert.equal(run('export default function f() { return f() + 1; }').error, 'script-limit');
  assert.deepEqual(run('export default () => ({ ops: [] })'), { ops: [], log: [] });
});

test('more than 10 000 operations, or an output of more than 1 MiB, is script-limit', () => {
  const many = run('export default () => ({ ops: Array.from({ length: 10001 }, () => ({ op: "todo" })) })');
  assert.equal(many.error, 'script-limit');
  assert.equal(run('export default () => ({ ops: Array.from({ length: 10000 }, () => ({ op: "todo" })) })').error, undefined);
  const big = run('export default () => ({ ops: [], log: Array.from({ length: 100 }, () => "x".repeat(1000)), pad: "y".repeat(1100000) })');
  assert.equal(big.error, 'script-limit');
});

test('the log is cut at 100 lines of 1 000 characters', () => {
  const r = run('export default () => ({ ops: [], log: Array.from({ length: 150 }, () => "x".repeat(1500)) })');
  assert.equal(r.log.length, 100);
  assert.equal(r.log[0].length, 1000);
});

test('Date is absent: new Date() is script-forbidden', () => {
  for (const code of ['new Date()', 'Date.now()', 'typeof Date === "undefined" ? Date.now() : 0']) {
    assert.equal(run(`export default () => ({ ops: [${code}] })`).error, 'script-forbidden', code);
  }
});

test('the other forbidden globals are absent or raise', () => {
  assert.deepEqual(run('export default () => ({ ops: [], log: [typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof process, typeof require, typeof setTimeout, typeof queueMicrotask, typeof performance, typeof crypto, typeof Intl, typeof document] })').log, Array(11).fill('undefined'));
  for (const code of ['fetch("http://x")', 'process.env', 'require("fs")', 'setTimeout(() => 1, 0)', 'Math.random()', 'eval("1")', 'new Function("return 1")()', '(1234.5).toLocaleString()', '"a".localeCompare("b")', '(() => {}).constructor("return 1")()', 'new Intl.NumberFormat()', 'crypto.randomUUID()', 'performance.now()']) {
    assert.equal(run(`export default () => ({ ops: [${code}] })`).error, 'script-forbidden', code);
  }
});

test('import is refused: a module has no import, and import() fails', () => {
  assert.equal(run('import x from "y"; export default () => ({ ops: [] })').error, 'script-forbidden');
  assert.equal(run('export default () => { import("y"); return { ops: [] }; }').error, 'script-forbidden');
});

test('the async generator constructor is poisoned too; WeakRef and FinalizationRegistry are absent', () => {
  assert.equal(run('export default () => ({ ops: [Object.getPrototypeOf(async function* () {}).constructor("return 1")] })').error, 'script-forbidden');
  assert.equal(run('export default () => ({ ops: [Object.getPrototypeOf(function* () {}).constructor("return 1")] })').error, 'script-forbidden');
  assert.deepEqual(run('export default () => ({ ops: [], log: [typeof WeakRef, typeof FinalizationRegistry] })').log, ['undefined', 'undefined']);
  assert.equal(run('export default () => ({ ops: [new WeakRef({})] })').error, 'script-forbidden');
});

test('a deeply nested output is script-limit, never an exception, and the sandbox survives', () => {
  const nest = 'export default () => { let o = {}; for (let i = 0; i < 20000; i++) o = { o }; return { ops: [], deep: o }; }';
  const r = run(nest);
  assert.equal(r.error, 'script-limit');
  assert.deepEqual(r.ops, []);
  assert.equal(run('export default () => { const a = {}; a.a = a; return { ops: [], a }; }').error, 'script-limit', 'a cycle too');
  assert.equal(run('export default () => { let o = {}; for (let i = 0; i < 60; i++) o = [o]; return { ops: [], o }; }').error, undefined, 'a depth of 60 is fine');
  assert.deepEqual(run('export default () => ({ ops: [] })'), { ops: [], log: [] });
});

test('a script with no default function, a syntax error, an exception or a bad return is script-failed', () => {
  for (const src of ['// nothing', 'export const a = 1;', 'export default 1;', 'export default () => {', 'export default () => { throw new Error("no"); }', 'export default () => 1', 'export default () => null', 'export default () => ({ log: [] })', undefined]) {
    assert.equal(run(src).error, 'script-failed', String(src));
  }
});

test('two runs of a script give identical outputs, and the iteration order is the insertion order', () => {
  const src = `export default (input, api) => {
    const o = { b: 1, a: 2 }; o.c = 3;
    const ops = Object.keys(o).map((k) => ({ op: 'todo', form: 'f', slot: 's', hint: k, why: String(Math.max(3, 4)) }));
    return { ops: [...ops].sort((x, y) => (x.hint < y.hint ? -1 : 1)), log: [Object.keys(o).join()] };
  }`;
  const a = run(src), b = run(src);
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.deepEqual(a.log, ['b,a,c']);
  assert.deepEqual(a.ops.map((o) => o.hint), ['a', 'b', 'c']);
});

test('the realm of one run does not leak into the next', () => {
  assert.deepEqual(run('globalThis.seen = (globalThis.seen ?? 0) + 1; export default () => ({ ops: [], log: [String(globalThis.seen)] })').log, ['1']);
  assert.deepEqual(run('globalThis.seen = (globalThis.seen ?? 0) + 1; export default () => ({ ops: [], log: [String(globalThis.seen)] })').log, ['1']);
});

// ---- through createPlanner: makePlan with the sandbox injected --------------------------------------------------------

const REQ = { locale: 'en', generatedOn: '2026-12-18' };
const planSchema = validator('factory-plan');
const withSources = (dispatch, fill, rights = {}) => pkgWith((f) => {
  f.manifest.scripts = [
    { id: 'dispatcher', role: 'dispatcher', path: 'scripts/dispatch.js', rights: rights.dispatcher ?? ['order.read', 'tariff.read', 'plan.route'] },
    { id: 'door_fill', role: 'form', form: 'door-sheet', path: 'scripts/door.js', rights: rights.fill ?? ['order.read', 'plan.fill'] },
  ];
  f.scripts = { dispatcher: { source: dispatch }, door_fill: { source: fill } };
});
const DISPATCH = `export default function (input) {
  const ops = [];
  for (const u of input.units) if (u.product === 'shutter_roller') ops.push({ op: 'add-form', form: 'pergola-sheet', units: [u.path], why: 'test' });
  return { ops, log: ['units ' + input.units.length] };
}`;
const FILL = `export default function (input, api) {
  const door = input.units.find((u) => u.product === 'door_entry');
  return { ops: [
    { op: 'set', form: 'door-sheet', unit: door.path, slot: 'barrel_ref', value: 'CYL-' + door.values.width, why: 'barrel length from the door' },
    { op: 'todo', form: 'door-sheet', unit: door.path, slot: 'lock', hint: 'Lock to confirm', why: 'lock not in the order' },
  ], log: ['filled'] };
}`;

test('a set of a form script is a cell of origin script, a todo is flagged, and the plan matches its schema', () => {
  const pl = makePlan(sampleOrder(), withSources(DISPATCH, FILL), REQ);
  assert.ok(planSchema(pl).ok, planSchema(pl).errors.join('\n'));
  const c = entriesOf(pl, 'door-sheet')[0].cells;
  assert.deepEqual(c.barrel_ref, { state: 'filled', value: 'CYL-900', origin: { kind: 'script', script: 'door_fill', op: 0, why: 'barrel length from the door' } });
  assert.deepEqual(c.lock, { state: 'todo', value: null, reason: 'script-flag', hint: 'Lock to confirm', origin: { kind: 'script', script: 'door_fill', op: 1, why: 'lock not in the order' } });
  assert.deepEqual(pl.scripts, [
    { script: 'dispatcher', ops: 0, rejected: [], log: ['units 4'] },
    { script: 'door_fill', ops: 2, rejected: [], log: ['filled'] },
  ]);
  assert.ok(pl.todo.some((t) => t.slot === 'lock' && t.reason === 'script-flag'));
  assert.ok(!pl.todo.some((t) => t.slot === 'barrel_ref'));
});

test('a dispatcher adds a form for a unit', () => {
  const order = sampleOrder();
  const src = `export default (input) => ({ ops: [{ op: 'add-form', form: 'pergola-sheet', units: ['1'], why: 'extra sheet for the first window' }] })`;
  const pl = makePlan(order, withSources(src, 'export default () => ({ ops: [] })'), REQ);
  assert.deepEqual(formOf(pl, 'pergola-sheet').units, ['1']);
  assert.deepEqual(pl.scripts[0], { script: 'dispatcher', ops: 1, rejected: [], log: [] });
});

test('two plans of the same input are byte for byte identical, scripts included', () => {
  const p = withSources(DISPATCH, FILL);
  assert.equal(canonicalJson(makePlan(sampleOrder(), p, REQ)), canonicalJson(makePlan(sampleOrder(), p, REQ)));
});

test('a looping script: the declarative plan is kept, script-timeout is recorded', { timeout: 20000 }, () => {
  const base = makePlan(sampleOrder(), withSources('export default () => ({ ops: [] })', 'export default () => ({ ops: [] })'), REQ);
  const t0 = performance.now();
  const pl = makePlan(sampleOrder(), withSources(DISPATCH, 'export default () => { for (;;) {} }'), REQ);
  assert.ok(performance.now() - t0 < 6500);
  const fill = pl.scripts.find((s) => s.script === 'door_fill');
  assert.equal(fill.failed, 'script-timeout');
  assert.equal(fill.ops, 0);
  assert.deepEqual(pl.forms, base.forms, 'the plan is the declarative one');
  assert.ok(planSchema(pl).ok);
});

test('new Date() in a script: the plan stays declarative and the script is recorded as failed', () => {
  const base = makePlan(sampleOrder(), withSources('export default () => ({ ops: [] })', 'export default () => ({ ops: [] })'), REQ);
  const pl = makePlan(sampleOrder(), withSources(DISPATCH, `export default () => ({ ops: [{ op: 'set', form: 'door-sheet', unit: '4', slot: 'barrel_ref', value: String(new Date()), why: 'x' }] })`), REQ);
  const fill = pl.scripts.find((s) => s.script === 'door_fill');
  assert.equal(fill.failed, 'script-forbidden');
  assert.match(fill.log[0], /Date/);
  assert.deepEqual(pl.forms, base.forms);
});

test('a set without plan.fill is rejected (no-right), the plan is unchanged', () => {
  const base = makePlan(sampleOrder(), withSources('export default () => ({ ops: [] })', 'export default () => ({ ops: [] })'), REQ);
  const pl = makePlan(sampleOrder(), withSources(DISPATCH, FILL, { fill: ['order.read'] }), REQ);
  assert.deepEqual(pl.scripts[1].rejected, [{ op: 0, reason: 'no-right' }, { op: 1, reason: 'no-right' }]);
  assert.deepEqual(pl.forms, base.forms);
  assert.ok(planSchema(pl).ok);
});

test('a form script that touches another form is rejected (outside-form)', () => {
  const src = `export default () => ({ ops: [{ op: 'set', form: 'window-reno', unit: '1', slot: 'ral', value: 'x', why: 'not my form' }] })`;
  const base = makePlan(sampleOrder(), withSources('export default () => ({ ops: [] })', 'export default () => ({ ops: [] })'), REQ);
  const pl = makePlan(sampleOrder(), withSources(DISPATCH, src), REQ);
  assert.deepEqual(pl.scripts[1].rejected, [{ op: 0, reason: 'outside-form' }]);
  assert.deepEqual(pl.forms, base.forms);
});

test('a script is given the order only with order.read', () => {
  const src = `export default (input) => ({ ops: [], log: [String('order' in input), String('tariff' in input)] })`;
  const pl = makePlan(sampleOrder(), withSources(src, src, { dispatcher: ['plan.route'], fill: ['plan.fill', 'tariff.read'] }), REQ);
  assert.deepEqual(pl.scripts.map((s) => s.log), [['false', 'false'], ['false', 'true']]);
});

test('createPlanner runs a package with scripts; makePlan alone never loads an interpreter and records the scripts as failed', async () => {
  const p = withSources(DISPATCH, FILL);
  const bare = (await import('../src/plan.js')).makePlan(sampleOrder(), p, REQ);
  assert.deepEqual(bare.scripts.map((s) => s.failed), ['script-failed', 'script-failed']);
  const planner = await createPlanner({ limits: { timeMs: 1000 } });
  const pl = planner.makePlan(sampleOrder(), p, REQ);
  assert.deepEqual(pl.scripts.map((s) => s.failed), [undefined, undefined]);
  assert.equal(pl.forms.find((f) => f.form === 'door-sheet').sheets[0].entries[0].cells.barrel_ref.value, 'CYL-900');
});
