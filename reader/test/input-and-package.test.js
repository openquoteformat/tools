// Review of 11 November 2026: invalid inputs (11.1), ignored (12), labels (2.3), blocks (4.1), valuesFrom (5.2),
// totals with a quantity (13), packages (1.1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { applyConditions, checkOrder, evaluate, loadTariff, LoadError, validateTariff, EvaluationError } from '../src/index.js';
import { doc, baseDoc, errorsOf, fmt, withProduct } from './helpers.js';

const prop = (r, id) => r.properties.find((p) => p.id === id);

test('11.1 an input with an unknown product, a stage that is not quote or order, or a quantity not greater than 0 is not evaluated', () => {
  const d = withProduct({ components: [{ id: 'c', accepts: ['k'], max: 2 }] }, (x) => { x.products.k = { label: 'K', lines: [{ id: 'base', kind: 'base', price: '1' }] }; });
  assert.throws(() => evaluate(d, { product: 'nope' }), EvaluationError);
  assert.throws(() => evaluate(d, { product: 'p', stage: 'foo' }), /stage is 'quote' or 'order'/);
  for (const q of [0, -1, '0', '-2', 'abc', true, null, '', []]) assert.throws(() => evaluate(d, { product: 'p', quantity: q }), /quantity must be a number greater than zero/, JSON.stringify(q));
  assert.throws(() => evaluate(d, {}), EvaluationError);
  assert.throws(() => evaluate(d, null), EvaluationError);
  // an instance is held to the same rule
  assert.throws(() => evaluate(d, { product: 'p', components: { c: [{ product: 'k', quantity: 0 }] } }), /quantity of an instance of 'c' must be a number greater than zero/);
  // a tiny or a huge positive number is a number (an exponent is allowed, 2.2)
  assert.equal(evaluate(d, { product: 'p', quantity: 1e-9 }).quantity, 1e-9);
  assert.equal(evaluate(d, { product: 'p', quantity: '2.5' }).quantity, 2.5);
  assert.equal(evaluate(d, { product: 'p', quantity: 1e21 }).quantity, '1000000000000000000000');
});
test('11.1 a null in values: empty on purpose for a choice, a number, a text; ignored for a boolean and for an unknown name', () => {
  const d = withProduct({ properties: [{ id: 'n', type: 'number', default: 4 }, { id: 'b', type: 'boolean' }, { id: 'c', type: 'choice', default: 'a', values: [{ id: 'a' }] }, { id: 't', type: 'text', default: 'x' }] });
  const r = evaluate(d, { product: 'p', values: { n: null, b: null, c: null, t: null, unknown: null } });
  assert.deepEqual(r.ignored, ['b', 'unknown']);
  assert.deepEqual(['n', 'b', 'c', 't'].map((id) => [prop(r, id).value, prop(r, id).origin]), [[null, 'input'], [false, 'none'], [null, 'input'], [null, 'input']]);
});

test('2.3 any language: the first of the tariff languages the label has, else the smallest tag; the order of the keys does not matter', () => {
  const t = (languages, label) => doc((d) => {
    d.tariff.defaultLanguage = 'fr';
    if (languages) d.tariff.languages = languages;
    d.products.p.rules = [{ id: 'r', when: 'true', effect: 'info', message: label }];
  });
  const text = (d, language) => evaluate(d, { product: 'p', language }).messages[0].text;
  assert.equal(text(t(undefined, { en: 'E', de: 'D' }), 'it'), 'D');
  assert.equal(text(t(undefined, { de: 'D', en: 'E' }), 'it'), 'D');
  assert.equal(text(t(['fr', 'en', 'de'], { de: 'D', en: 'E' }), 'it'), 'E');
  assert.equal(text(t(['fr', 'en', 'de'], { de: 'D', en: 'E' }), 'fr'), 'E'); // the default language 'fr' is absent too
  assert.equal(text(t(['fr', 'en'], { de: 'D', en: 'E', fr: 'F' }), 'it'), 'F'); // the default language first
  assert.equal(text(t(['fr'], { en: 'E', de: 'D' }), 'it'), 'D'); // none of the languages: the smallest tag
});

test('4.1 a block reached several times through use is taken once, at its first position', () => {
  const d = doc((x) => {
    x.blocks = {
      common: { properties: [{ id: 'w', type: 'number', default: 1 }], lines: [{ id: 'fixed', price: '1' }], constants: { k: 2 } },
      left: { use: ['common'], properties: [{ id: 'l', type: 'boolean' }] },
      right: { use: ['common'], properties: [{ id: 'r', type: 'boolean' }] },
    };
    x.products.p = { label: 'P', use: ['left', 'right', 'common'], properties: [{ id: 'own', type: 'number' }], lines: [{ id: 'base', kind: 'base', price: 'k' }] };
  });
  assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.properties.map((p) => p.id), ['w', 'l', 'r', 'own']);
  assert.deepEqual(r.lines.map((l) => [l.id, l.amount]), [['base', '2.00'], ['fixed', '1.00']]);
  // the same block twice in one use list
  const e = doc((x) => { x.blocks = { b: { properties: [{ id: 'w', type: 'number' }] } }; x.products.p.use = ['b', 'b']; x.products.p.properties = []; });
  assert.deepEqual(errorsOf(e), [], fmt(errorsOf(e)));
  assert.deepEqual(evaluate(e, { product: 'p' }).properties.map((p) => p.id), ['w']);
  // a circular use is still an error, even through a block already taken
  refused(doc((x) => { x.blocks = { a: { use: ['b'] }, b: { use: ['a'] } }; x.products.p.use = ['a', 'b']; }), /circular 'use'/);
});
const refused = (d, re) => { const e = fmt(errorsOf(d)); assert.match(e, re, e); };

test("9.4 the discountCode of a block is not the code of the lines of that block: it takes part in the code of the product", () => {
  const d = doc((x) => {
    x.blocks = { ba: { discountCode: 'other', lines: [{ id: 'la', kind: 'base', price: '1' }] } };
    x.products.p = { label: 'P', use: ['ba'], lines: [{ id: 'base', kind: 'fee', price: '1' }] };
  });
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.lines.map((l) => [l.id, l.discountCode]), [['la', 'other'], ['base', 'other']]); // the code of the product: the last block that defines one
  const e = doc((x) => { x.blocks = { ba: { discountCode: 'other', lines: [{ id: 'la', price: '1' }] } }; x.products.p = { label: 'P', use: ['ba'], discountCode: 'std', lines: [{ id: 'base', kind: 'base', price: '1' }] }; });
  assert.deepEqual(evaluate(e, { product: 'p' }).lines.map((l) => l.discountCode), ['std', 'std']);
});

test('5.2 valuesFrom: the columns code and label give no data entry; row.<column> still reads every column', () => {
  const d = doc((x) => {
    x.tables = { t: { type: 'rows', key: 'ref', columns: [{ id: 'ref', type: 'text' }, { id: 'label', type: 'text' }, { id: 'code', type: 'text' }, { id: 'x', type: 'number' }], rows: [['r1', 'Ten', 'C10', 10], ['r2', 'Twenty', 'C20', 20]] } };
    x.products.p = { label: 'P',
      properties: [{ id: 'o', type: 'choice', default: { first: true }, valuesFrom: { table: 't', id: 'ref', label: 'label', code: 'ref', where: "row.code != 'C20'", price: 'row.x' } }],
      computed: [{ id: 'lab', expr: 'o.label' }, { id: 'cd', expr: 'o.code' }, { id: 'x', expr: 'o.x' }],
      visual: { lab: 'lab', cd: 'cd', x: 'x' }, lines: [{ id: 'base', kind: 'base', price: '1' }] };
  });
  assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.visual, { lab: 'Ten', cd: 'r1', x: 10 }); // p.code reads the column named by valuesFrom.code (ref), not the column called code
  assert.deepEqual(prop(r, 'o').allowed, ['r1']); // row.code reads the column called code
  const t = loadTariff(d);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(evaluate(d, { product: 'p' }).visual))), ['lab', 'cd', 'x']);
  // data of a value: every column except code and label
  return import('../src/definition.js').then(({ choiceValues }) => {
    const [first] = choiceValues(t, t.document.products.p.properties[0]);
    assert.deepEqual(Object.keys(first.data).sort(), ['ref', 'x']);
  });
});

test('13 purchaseTotal = round(purchaseUnitTotal x quantity), likewise saleTotal; not the sum of lines rounded after the multiplication', () => {
  const d = withProduct({ properties: [], lines: [{ id: 'a', kind: 'base', price: '10.01' }, { id: 'b', kind: 'fee', price: '0.03' }, { id: 'c', kind: 'fee', price: '7' }] });
  const r = evaluate(d, { product: 'p', quantity: 1.5 });
  assert.deepEqual([r.unitTotal, r.total], ['17.04', '25.56']);
  const c = applyConditions(d, r, { oqf: '0.1', supplier: 's', codes: { '*': { discounts: [], coefficient: '1' } } });
  assert.deepEqual([c.purchaseUnitTotal, c.purchaseTotal, c.saleUnitTotal, c.saleTotal], ['17.04', '25.56', '17.04', '25.56']); // 25.57 if each line were multiplied then rounded
});
test('13 the conditions are those of the supplier of the tariff', () => {
  const d = withProduct({ lines: [{ id: 'a', kind: 'base', price: '1' }] });
  const r = evaluate(d, { product: 'p' });
  assert.throws(() => applyConditions(d, r, { oqf: '0.1', supplier: 'other', codes: {} }), /from supplier 'other', the tariff is from 's'/);
  // the dates are not looked at: they are for the program that chooses the conditions
  assert.doesNotThrow(() => applyConditions(d, r, { oqf: '0.1', supplier: 's', validFrom: '2001-01-01', validTo: '2001-01-02', codes: {} }));
});

// -- packages
const tmp = () => mkdtempSync(join(tmpdir(), 'oqf-rev-'));
const sha = (s) => createHash('sha256').update(s).digest('hex');
function pkg({ root = baseDoc(), manifestTariff = { id: 't', version: '1' }, include, hashCase = (h) => h } = {}) {
  const dir = tmp();
  const files = { 'tariff.json': JSON.stringify({ ...root, ...(include ? { include } : {}) }) };
  for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ oqf: '0.1', tariff: manifestTariff, files: [{ path: 'tariff.json', sha256: hashCase(sha(files['tariff.json'])) }] }));
  return dir;
}
test('1.1 the manifest describes tariff.json: tariff.id and tariff.version are equal, else the package is rejected', () => {
  const ok = pkg();
  assert.equal(loadTariff(ok).document.tariff.id, 't');
  assert.throws(() => loadTariff(pkg({ manifestTariff: { id: 'other', version: '1' } })), (e) => e instanceof LoadError && /does not describe tariff\.json/.test(e.message) && /'other'/.test(e.errors[0].message));
  assert.throws(() => loadTariff(pkg({ manifestTariff: { id: 't', version: '9' } })), LoadError);
  rmSync(ok, { recursive: true });
});
test('1.1 hashes are compared without regard to case', () => {
  const dir = pkg({ hashCase: (h) => h.toUpperCase() });
  assert.equal(validateTariff(loadTariff(dir)).valid, true);
  rmSync(dir, { recursive: true });
});
test('1.1 a path of include is relative and stays in the package', () => {
  for (const inc of ['../x.json', '/etc/passwd', 'a/../../x.json', 'a\\b.json']) {
    const dir = pkg({ include: [inc] });
    assert.throws(() => loadTariff(dir), LoadError, inc);
    rmSync(dir, { recursive: true });
  }
});
test('2 the media path is relative to the package root: no leading / and no ..', () => {
  for (const path of ['/etc/passwd', '../x.png', 'media/../../x.png']) refused(doc((d) => { d.supplier.media = [{ path }]; }), /media path is relative to the package root/);
  assert.deepEqual(errorsOf(doc((d) => { d.supplier.media = [{ path: 'media/a.png' }]; })), []);
});
test('Part 2 §2: the hash of the tariff is compared without regard to case', () => {
  const t = loadTariff(baseDoc());
  const order = { supplier: { id: 's' }, tariff: { id: 't', version: '1', sha256: 'ABC123' }, items: [] };
  assert.equal(checkOrder(t, order, { sha256: 'abc123' }).issues.some((i) => i.path === 'tariff.sha256'), false);
  assert.equal(checkOrder(t, order, { sha256: 'abc124' }).issues.some((i) => i.path === 'tariff.sha256'), true);
});
