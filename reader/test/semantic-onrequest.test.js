// Review of a real trial: semantic codes with hyphens (2.1), numbers written as texts (4.2), prices on request (9.2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOrder, evaluate, loadTariff, validateTariff } from '../src/index.js';
import { doc, errorsOf, fmt, withProduct } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..', '..', '..'); // openquote-format/ : sibling repos spec/ and agent-kit/
const VOCAB = join(ROOT, 'spec', 'profiles', 'vocabulary.json');
const TOOL = join(ROOT, 'agent-kit', 'tools', 'apply_correspondence.mjs');
const PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$/;

test('2.1 semantic codes: segments of lower-case letters, digits and hyphens, at most 128 characters', () => {
  const on = (code) => withProduct({ properties: [{ id: 'p1', type: 'number', semantic: code }] });
  for (const code of ['dimension.width', 'final-slat', 'bottom-bar', 'installation.built-in', 'opening.tilt-and-turn', 'up-and-over', 'a', 'a.1', 'a.1b', 'operation.motor.radio', 'coating.3d', 'a-b.c-d'])
    assert.deepEqual(errorsOf(on(code)), [], code);
  for (const code of ['final_slat', 'Final-slat', '1abc', 'a.', '.a', 'a..b', 'a.-b', 'a b', 'a/b', 'é', '', '-a', `a.${'b'.repeat(127)}`])
    assert.match(fmt(errorsOf(on(code))), /semantic code/, JSON.stringify(code));
  assert.deepEqual(errorsOf(on(`a${'b'.repeat(127)}`)), []); // exactly 128 characters
  // the same on a computed value, a value, a component
  assert.deepEqual(errorsOf(withProduct({ computed: [{ id: 'c1', expr: '1', semantic: 'final-slat' }] })), []);
  assert.deepEqual(errorsOf(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', semantic: 'installation.built-in' }] }] })), []);
  assert.match(fmt(errorsOf(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', semantic: 'bad_code' }] }] }))), /values\[0\]\.semantic/);
});
test('2.1 every code of profiles/vocabulary.json has the form of a semantic code, and a tariff can carry it', { skip: !existsSync(VOCAB) && 'no vocabulary' }, () => {
  const codes = JSON.parse(readFileSync(VOCAB, 'utf8')).codes.map((c) => c.code);
  assert.ok(codes.length >= 70);
  assert.equal(new Set(codes).size, codes.length, 'duplicate code');
  assert.deepEqual(codes.filter((c) => !PATTERN.test(c) || c.length > 128), []);
  assert.ok(codes.some((c) => c.includes('-')), 'the vocabulary has codes with a hyphen');
  const d = withProduct({ properties: codes.map((c, i) => ({ id: `p${i}`, type: 'boolean', semantic: c })) });
  assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
});
test('agent-kit/tools/apply_correspondence.mjs accepts every code of the vocabulary', { skip: !existsSync(TOOL) && 'no agent kit' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'oqf-corr-'));
  const vocab = JSON.parse(readFileSync(VOCAB, 'utf8'));
  // the tool checks the form of a code and its kind: every code is declared a property code here, so only the form is tested
  writeFileSync(join(dir, 'vocabulary.json'), JSON.stringify({ ...vocab, codes: vocab.codes.map((c) => ({ ...c, kind: 'property' })) }));
  const properties = vocab.codes.map((c, i) => ({ id: `p${i}`, type: 'boolean' }));
  writeFileSync(join(dir, 'tariff.json'), JSON.stringify(doc((d) => { d.products.p.properties = properties; })));
  writeFileSync(join(dir, 'corr.json'), JSON.stringify({ correspondence: '0.1', products: { p: { properties: Object.fromEntries(vocab.codes.map((c, i) => [`p${i}`, { semantic: c.code }])) } } }));
  const r = spawnSync(process.execPath, [TOOL, join(dir, 'tariff.json'), join(dir, 'corr.json'), '--vocabulary', join(dir, 'vocabulary.json'), '--dry-run'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // and, with the real vocabulary, the codes of each kind in a slot of that kind
  const byKind = (k) => vocab.codes.filter((c) => c.kind === k).map((c) => c.code);
  const t2 = doc((d) => {
    d.products.k = { label: 'K', lines: [{ id: 'base', kind: 'base', price: '1' }] };
    d.products.p.properties = [...byKind('property').map((c, i) => ({ id: `p${i}`, type: 'boolean' })), { id: 'ch', type: 'choice', values: byKind('value').map((c, i) => ({ id: `v${i}` })) }];
    d.products.p.components = byKind('component').map((c, i) => ({ id: `c${i}`, accepts: ['k'] }));
  });
  writeFileSync(join(dir, 'tariff2.json'), JSON.stringify(t2));
  writeFileSync(join(dir, 'corr2.json'), JSON.stringify({ correspondence: '0.1', products: { p: {
    properties: { ...Object.fromEntries(byKind('property').map((c, i) => [`p${i}`, { semantic: c }])), ch: { values: Object.fromEntries(byKind('value').map((c, i) => [`v${i}`, { semantic: c }])) } },
    components: Object.fromEntries(byKind('component').map((c, i) => [`c${i}`, { semantic: c }])) } } }));
  const r2 = spawnSync(process.execPath, [TOOL, join(dir, 'tariff2.json'), join(dir, 'corr2.json'), '--dry-run'], { encoding: 'utf8' });
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
});

test('4.2 a constant written as a text that looks like a number gives a warning, not an error', () => {
  const d = withProduct({ constants: { price_per_m2: '71.67', ok: 71.67, name: 'abc', code: '007x', neg: '-3', lst: ['1', 'a'] } });
  const v = validateTariff(d);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings.map((w) => w.path).filter((p) => p.includes('constants')).sort(), ['products.p.constants.lst', 'products.p.constants.neg', 'products.p.constants.price_per_m2']);
  assert.match(v.warnings.find((w) => w.path.endsWith('price_per_m2')).message, /constant 'price_per_m2' is a text that looks like a number/);
  assert.equal(validateTariff(withProduct({ constants: { a: 71.67, b: 'abc', c: true, d: null, e: '1e3', f: '.5', g: '1.' } })).warnings.filter((w) => w.path.includes('constants')).length, 0);
  // the arithmetic gives null: the line is unavailable
  const p = withProduct({ constants: { rate: '71.67' }, properties: [{ id: 'w', type: 'number', default: 2 }], lines: [{ id: 'base', kind: 'base', price: 'w * rate' }] });
  const r = evaluate(p, { product: 'p' });
  assert.deepEqual([r.status, r.unitTotal, r.messages.map((m) => m.code)], ['blocked', null, ['price-unavailable']]);
});
test('4.2 a data entry of a value that is a text looking like a number gives a warning', () => {
  const d = withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', data: { torque: '20', note: 'x', n: 20 } }] }] });
  const v = validateTariff(d);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings.filter((w) => w.path.includes('.data.')).map((w) => w.path), ['products.p.properties[0].values[0].data.torque']);
  assert.match(v.warnings.find((w) => w.path.endsWith('data.torque')).message, /data entry 'torque' is a text that looks like a number/);
});

// -- price on request (9.2, 9.3, 10.2)
const onRequestValue = () => withProduct({
  properties: [{ id: 'fit', type: 'choice', default: 'std', values: [{ id: 'std', price: '5.00' }, { id: 'special', label: 'Special', price: { onRequest: true } }] }, { id: 'opt', type: 'boolean', default: true, price: '3.00' }],
  lines: [{ id: 'base', kind: 'base', price: '100.00' }, { id: 'ins', kind: 'fee', price: { percent: '10', of: ['fit'] } }],
});
test('9.2 onRequest: the line has no amount and is omitted, the item gets price-on-request, totals are null, status blocked', () => {
  const d = onRequestValue();
  assert.deepEqual(errorsOf(d), []);
  const ok = evaluate(d, { product: 'p' });
  assert.deepEqual([ok.status, ok.unitTotal, ok.messages], ['ok', '108.50', []]);
  const r = evaluate(d, { product: 'p', values: { fit: 'special' } });
  assert.deepEqual(r.lines.map((l) => l.id), ['base', 'opt']);
  assert.deepEqual([r.status, r.unitTotal, r.total], ['blocked', null, null]);
  // the percent of the line on request is unavailable, a line that only counts on it
  assert.deepEqual(r.messages.map((m) => [m.code, m.severity, m.on]), [['price-on-request', 'request', 'fit'], ['price-unavailable', 'error', 'ins']]);
});
test('9.2 onRequest on a line of `lines` and on the price of a property; the order of the messages is the order of the lines', () => {
  const d = withProduct({ properties: [{ id: 'x', type: 'boolean', default: true, price: { onRequest: true } }],
    lines: [{ id: 'base', kind: 'base', price: '1' }, { id: 'later', kind: 'fee', when: 'true', price: { onRequest: true } }, { id: 'ecoline', kind: 'eco', scheme: 'FR-DEEE', price: { onRequest: true, 'x-note': 'ask' } }] });
  assert.deepEqual(errorsOf(d), []);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.messages.map((m) => `${m.code}:${m.on}`), ['price-on-request:x', 'price-on-request:later', 'price-on-request:ecoline']);
  assert.deepEqual(r.lines.map((l) => l.id), ['base']);
  // a `when` that is false: no line, no message
  const e = withProduct({ lines: [{ id: 'base', kind: 'base', price: '1' }, { id: 'later', kind: 'fee', when: 'false', price: { onRequest: true } }] });
  assert.deepEqual([evaluate(e, { product: 'p' }).status, evaluate(e, { product: 'p' }).messages], ['ok', []]);
});
test('9.2 onRequest is alone in its object (except x-), and is true', () => {
  const l = (price) => withProduct({ lines: [{ id: 'base', kind: 'base', price }] });
  assert.deepEqual(errorsOf(l({ onRequest: true })), []);
  for (const price of [{ onRequest: false }, { onRequest: 'yes' }, { onRequest: true, amount: '1' }, { onRequest: true, level: 1 }, { onRequest: true, minAmount: '1' }])
    assert.notEqual(errorsOf(l(price)).length, 0, JSON.stringify(price));
  assert.match(fmt(errorsOf(l({ onRequest: false }))), /'onRequest' is true/);
});
test('Part 2: an item on request cannot be ordered (status blocked)', () => {
  const d = onRequestValue();
  const t = loadTariff(d);
  const input = { product: 'p', stage: 'order', values: { fit: 'special' } };
  const order = { supplier: { id: 's' }, tariff: { id: 't', version: '1' }, items: [{ line: 1, input, result: evaluate(t, input) }] };
  const res = checkOrder(t, order);
  assert.equal(res.ok, false);
  assert.ok(res.issues.some((i) => /blocked configuration cannot be ordered/.test(i.message)));
});
