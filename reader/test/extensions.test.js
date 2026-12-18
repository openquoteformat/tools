// Part 0, section 4.4: a reader ignores the `x-` members it does not know, in every object that the
// specification defines with a fixed list of members; an extension never changes a result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, loadTariff, runCases, validateTariff } from '../src/index.js';
import { doc, errorsOf, fmt, withProduct } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const EXT = join(here, '..', '..', '..', 'spec', 'conformance', '0.1', 'valid', 'extensions');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));

/** The same document without any member whose name starts with `x-` (the extensions of this tariff are all at extension points). */
function strip(x) {
  if (Array.isArray(x)) return x.map(strip);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith('x-')).map(([k, v]) => [k, strip(v)]));
  return x;
}
const count = (x) => (Array.isArray(x) ? x.reduce((n, e) => n + count(e), 0) : x && typeof x === 'object' ? Object.entries(x).reduce((n, [k, v]) => n + (k.startsWith('x-') ? 1 : 0) + count(v), 0) : 0);

test('4.4 the extension tariff of the suite carries x- members everywhere and gives the same results as without them', () => {
  const withExt = json(join(EXT, 'tariff.json'));
  const without = strip(withExt);
  assert.ok(count(withExt) >= 40, `only ${count(withExt)} extension members`);
  assert.equal(count(without), 0);
  assert.deepEqual(errorsOf(withExt), [], fmt(errorsOf(withExt)));
  assert.deepEqual(errorsOf(without), []);
  const cases = json(join(EXT, 'cases.json'));
  // `visual` is free: its `x-free` member is a member like any other (it is evaluated and kept), not an extension
  const noFree = (r) => { delete r.visual?.['x-free']; return r; };
  for (const c of cases.cases) {
    assert.deepEqual(noFree(evaluate(withExt, c.input)), evaluate(without, strip(c.input)), c.id);
    assert.deepEqual(evaluate(withExt, c.input), evaluate(withExt, strip(c.input)), c.id); // an extension in the input changes nothing either
  }
  const res = runCases(loadTariff(withExt), cases);
  assert.deepEqual(res.results.filter((r) => !r.ok), []);
  // and the expected results without the extensions are the same cases
  assert.deepEqual(runCases(loadTariff(without), strip(cases)).results.filter((r) => !r.ok), []);
});

/** `mutate` adds an `x-a` member somewhere; the document stays valid and evaluates the same. */
function ignored(label, mutate, product = {}) {
  test(`4.4 x- is ignored: ${label}`, () => {
    const plain = withProduct({
      properties: [{ id: 'n', type: 'number', default: 3 }, { id: 'c', type: 'choice', default: { first: true }, values: [{ id: 'a', price: '1' }, { id: 'b' }] }],
      lines: [{ id: 'base', kind: 'base', price: '10' }],
      ...product,
    });
    const ext = structuredClone(plain);
    mutate(ext);
    assert.deepEqual(errorsOf(ext), [], fmt(errorsOf(ext)));
    assert.ok(count(ext) > 0);
    assert.deepEqual(evaluate(ext, { product: 'p' }), evaluate(strip(ext), { product: 'p' })); // the same document without the extensions
  });
}
ignored('root', (d) => { d['x-a'] = 1; });
ignored('tariff', (d) => { d.tariff['x-a'] = [1]; });
ignored('tariff.rounding', (d) => { d.tariff.rounding = { step: '0.01', 'x-a': 1 }; });
ignored('supplier', (d) => { d.supplier['x-a'] = 1; });
ignored('supplier media', (d) => { d.supplier.media = [{ path: 'media/a.png', 'x-a': 1 }]; });
ignored('discount code', (d) => { d.discountCodes[0]['x-a'] = 1; });
ignored('range', (d) => { d.ranges = [{ id: 'r', label: 'R', products: ['p'], 'x-a': 1 }]; });
ignored('product', (d) => { d.products.p['x-a'] = 1; });
ignored('group', (d) => { d.products.p.groups = [{ id: 'g', 'x-a': 1 }]; });
ignored('property (number)', (d) => { d.products.p.properties[0]['x-a'] = 1; });
ignored('property (choice), value, default candidates', (d) => {
  const c = d.products.p.properties[1];
  c['x-a'] = 1;
  c.values[0]['x-a'] = 1;
  c.default = [{ value: 'b', when: 'false', 'x-a': 1 }, { first: true, 'x-a': 1 }];
});
ignored('default candidate with expr', (d) => { d.products.p.properties[0].default = { expr: '3', 'x-a': 1 }; });
ignored('component and binding', (d) => {
  d.products.k = { label: 'K', properties: [{ id: 'w', type: 'number' }], lines: [] };
  d.products.p.components = [{ id: 'c1', accepts: ['k'], 'x-a': 1, bind: { w: { expr: '1', 'x-a': 1 } } }];
});
ignored('block and constants holder', (d) => { d.blocks = { b: { 'x-a': 1, constants: { m: 1 } } }; d.products.p.use = ['b']; });
ignored('rule with when', (d) => { d.products.p.rules = [{ id: 'r', when: 'false', effect: 'info', message: 'm', 'x-a': 1 }]; });
ignored('rule with combination', (d) => { d.products.p.rules = [{ id: 'r', effect: 'info', message: 'm', combination: { of: ['n', 'c'], forbidden: [[1, 'a']], 'x-a': 1 } }]; });
ignored('line', (d) => { d.products.p.lines[0]['x-a'] = 1; });
for (const [name, price] of [
  ['amount', { amount: '10', 'x-a': 1 }],
  ['rate', { rate: '5', quantity: '2', 'x-a': 1 }],
  ['percent', { percent: '10', of: 'previous', 'x-a': 1 }],
  ['grid', { grid: 'g', at: ['1'], 'x-a': 1 }],
]) {
  test(`4.4 x- is ignored: price form ${name}`, () => {
    const mk = (extra) => doc((d) => {
      d.tables = { g: { type: 'grid', axes: [{ id: 'a', values: [1], ...(extra ? { 'x-a': 1 } : {}) }], values: ['10.00'], ...(extra ? { 'x-a': 1 } : {}) } };
      d.products.p.lines = [{ id: 'z', kind: 'base', price: '10' }, { id: 'base', kind: 'fee', price: extra ? price : Object.fromEntries(Object.entries(price).filter(([k]) => !k.startsWith('x-'))) }];
    });
    assert.deepEqual(errorsOf(mk(true)), [], fmt(errorsOf(mk(true))));
    assert.deepEqual(evaluate(mk(true), { product: 'p' }), evaluate(mk(false), { product: 'p' }));
  });
}
test('4.4 x- is ignored: tables (grid, axis, rows, column) and JSON expression nodes of every kind', () => {
  const plain = withProduct({
    constants: { colors: ['a', 'b'] },
    properties: [{ id: 'n', type: 'number', default: 2 }, { id: 'c', type: 'choice', default: 'a', values: [{ id: 'a' }, { id: 'b' }] }],
    computed: [
      { id: 'e1', expr: { op: '+', args: [{ ref: ['n'] }, { lit: 1 }] } },
      { id: 'e2', expr: { if: [{ op: 'in', args: [{ ref: ['c'] }, { list: [{ lit: 'a' }] }] }, { match: { ref: ['c'] }, arms: [{ when: ['a'], then: { lit: 7 } }], else: { lit: 8 } }, { lit: 0 }] } },
      { id: 'e3', expr: { op: 'in', args: [{ ref: ['n'] }, { range: [{ lit: 1 }, { lit: 3 }] }] } },
      { id: 'e4', expr: { call: 'lookup', args: [{ name: 't' }, { lit: 'k' }, { name: 'v' }] } },
    ],
    lines: [{ id: 'base', kind: 'base', price: 'e1 * e2 + if e3 then 1 else 0 + e4' }],
  }, (d) => {
    d.tables = { t: { type: 'rows', key: 'k', columns: [{ id: 'k', type: 'text' }, { id: 'v', type: 'number' }], rows: [['k', 5]] } };
  });
  const ext = structuredClone(plain);
  const e = ext.products.p.computed;
  e[0].expr = { op: '+', 'x-a': 1, args: [{ ref: ['n'], 'x-a': 1 }, { lit: 1, 'x-a': 1 }] };
  e[1].expr = { if: [{ op: 'in', 'x-a': 1, args: [{ ref: ['c'] }, { list: [{ lit: 'a' }], 'x-a': 1 }] }, { match: { ref: ['c'] }, 'x-a': 1, arms: [{ when: ['a'], then: { lit: 7 }, 'x-a': 1 }], else: { lit: 8 } }, { lit: 0 }], 'x-a': 1 };
  e[2].expr = { op: 'in', args: [{ ref: ['n'] }, { range: [{ lit: 1 }, { lit: 3 }], 'x-a': 1 }] };
  e[3].expr = { call: 'lookup', 'x-a': 1, args: [{ name: 't', 'x-a': 1 }, { lit: 'k' }, { name: 'v' }] };
  ext.tables.t['x-a'] = 1;
  ext.tables.t.columns[0]['x-a'] = 1;
  ext.tables.g = { type: 'grid', 'x-a': 1, axes: [{ id: 'a', values: [1], 'x-a': 1 }], values: ['1.00'] };
  plain.tables.g = { type: 'grid', axes: [{ id: 'a', values: [1] }], values: ['1.00'] };
  assert.deepEqual(errorsOf(ext), [], fmt(errorsOf(ext)));
  assert.deepEqual(evaluate(ext, { product: 'p' }), evaluate(plain, { product: 'p' }));
  assert.equal(evaluate(ext, { product: 'p' }).lines[0].amount, '22.00'); // (2 + 1) * 7 + (if e3 then 1 else 0 + e4): the `if` extends to the right, e3 is true, so 21 + 1
});
test('4.4 an included file may carry x- members; they are ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oqf-ext-'));
  mkdirSync(join(dir, 'tariff'));
  const root = doc((d) => { d.include = ['tariff/a.json']; d['x-a'] = 1; });
  writeFileSync(join(dir, 'tariff.json'), JSON.stringify(root));
  writeFileSync(join(dir, 'tariff', 'a.json'), JSON.stringify({ 'x-a': 1, products: { q: { label: 'Q', lines: [{ id: 'base', price: '1' }] } } }));
  const t = loadTariff(join(dir, 'tariff.json'));
  assert.deepEqual(validateTariff(t).errors, []);
  assert.equal(evaluate(t, { product: 'q' }).unitTotal, '1.00');
});
test('4.4 not an extension point: objects whose members are names chosen by the author; other prefixes are unknown members', () => {
  // a name in such an object is an identifier, and `x-a` is not one
  assert.match(fmt(errorsOf(doc((d) => { d.products['x-a'] = { label: 'X' }; }))), /product id 'x-a' is not an identifier/);
  assert.match(fmt(errorsOf(withProduct({ constants: { 'x-a': 1 } }))), /constant name 'x-a' is not an identifier/);
  assert.match(fmt(errorsOf(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', data: { 'x-a': 1 } }] }] }))), /data key 'x-a' is not an identifier/);
  assert.match(fmt(errorsOf(doc((d) => { d.tables = { 'x-a': { type: 'grid', axes: [{ id: 'a', values: [1] }], values: ['1'] } }; }))), /table id 'x-a' is not an identifier/);
  // another prefix is an unknown member
  assert.match(fmt(errorsOf(doc((d) => { d['y-a'] = 1; }))), /unknown member 'y-a'/);
  assert.match(fmt(errorsOf(withProduct({ lines: [{ id: 'base', kind: 'base', price: { amount: '1', 'y-a': 1 } }] }))), /unknown member 'y-a'/);
});

test('Part 3 rule P4: a 0.2 tariff refuses `print` and `x-print*` at its root; a 0.1 tariff keeps its extensions', () => {
  const full = json(join(here, '..', '..', '..', 'spec', 'examples', 'roller-shutter', 'tariff.json')), base = { ...full, tariff: { ...full.tariff, translations: undefined } }; // no catalogue files here
  assert.deepEqual(errorsOf({ ...base, oqf: '0.2' }), [], 'a 0.2 tariff without printing members is valid');
  assert.deepEqual(errorsOf({ ...base, 'x-print-model': {} }), [], '0.1 keeps x-print-model');
  assert.match(fmt(errorsOf({ ...base, oqf: '0.2', 'x-print-model': {} })), /rule P4/);
  assert.match(fmt(errorsOf({ ...base, oqf: '0.2', print: {} })), /unknown member 'print'/);
  assert.deepEqual(errorsOf({ ...base, oqf: '0.2', 'x-other': 1 }), [], 'other extensions stay free');
});
