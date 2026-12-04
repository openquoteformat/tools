// Section 15 as completed by the review of 11 November 2026: rules 1 to 3 and 11, structure checks aligned with the schemas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/index.js';
import { doc, errorsOf, fmt, withProduct } from './helpers.js';

const refused = (d, re) => { const e = fmt(errorsOf(d)); assert.match(e, re, e); };
const accepted = (d) => assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));

test('rule 1 (4.1): a line id differs from the ids of the properties; line ids, rule ids and group ids are unique', () => {
  refused(withProduct({ properties: [{ id: 'o', type: 'boolean', price: '1' }], lines: [{ id: 'base', kind: 'base', price: '1' }, { id: 'o', price: '2' }] }), /lines\[1\]\.id.*line id 'o' is also the id of a property/);
  refused(withProduct({ properties: [{ id: 'o', type: 'boolean' }], lines: [{ id: 'o', kind: 'base', price: '2' }] }), /line id 'o' is also the id of a property/); // even a property without price
  accepted(withProduct({ properties: [{ id: 'o', type: 'boolean', price: '1' }], lines: [{ id: 'base', kind: 'base', price: '1' }, { id: 'o_fee', price: '2' }] }));
  // across blocks, after merging
  refused(doc((d) => { d.blocks = { b: { lines: [{ id: 'width', price: '1' }] } }; d.products.p.use = ['b']; }), /line id 'width' is also the id of a property/);
  refused(withProduct({ groups: [{ id: 'g' }, { id: 'g' }] }), /group id 'g' is defined twice/);
  refused(doc((d) => { d.blocks = { b: { groups: [{ id: 'g' }] } }; d.products.p.use = ['b']; d.products.p.groups = [{ id: 'g' }]; }), /group id 'g' is defined twice/);
});
test('rule 1: the percent of a line that carries a property id is not ambiguous (a line id is never a property id)', () => {
  const d = withProduct({ properties: [{ id: 'o', type: 'boolean', default: true, price: '20' }], lines: [{ id: 'base', kind: 'base', price: '100' }, { id: 'ins', kind: 'fee', price: { percent: '10', of: ['o'] } }] });
  accepted(d);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.lines.map((l) => [l.id, l.amount]), [['base', '100.00'], ['o', '20.00'], ['ins', '2.00']]);
});
test('rule 2 (9.2): a base line is not a percentage of the base lines; of lists only earlier lines', () => {
  refused(withProduct({ lines: [{ id: 'a', kind: 'base', price: '100' }, { id: 'b', kind: 'base', price: { percent: '10', of: 'base' } }] }), /lines\[1\]\.price\.of.*cannot be a percentage of the base lines/);
  accepted(withProduct({ lines: [{ id: 'a', kind: 'base', price: '100' }, { id: 'b', kind: 'fee', price: { percent: '10', of: 'base' } }] }));
  accepted(withProduct({ lines: [{ id: 'a', kind: 'base', price: '100' }, { id: 'b', kind: 'base', price: { percent: '10', of: ['a'] } }] }));
  refused(withProduct({ lines: [{ id: 'a', kind: 'fee', price: { percent: '10', of: ['b'] } }, { id: 'b', kind: 'fee', price: '1' }] }), /does not come before this line/);
  refused(withProduct({ lines: [{ id: 'a', kind: 'fee', price: { percent: '10', of: ['a'] } }] }), /does not come before this line/); // itself
});
test('9.2 of: previous as the first line of the result order is valid: the sum is empty and the amount is zero', () => {
  const d = withProduct({ lines: [{ id: 'first', kind: 'base', price: { percent: '10', of: 'previous' } }, { id: 'second', kind: 'base', price: '100' }, { id: 'third', kind: 'fee', showZero: false, price: { percent: '10', of: 'previous' } }] });
  accepted(d);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.lines.map((l) => [l.id, l.amount]), [['second', '100.00'], ['third', '10.00']]); // `first` is zero, omitted
  const z = evaluate(withProduct({ lines: [{ id: 'first', kind: 'base', showZero: true, price: { percent: '10', of: 'previous' } }] }), { product: 'p' });
  assert.deepEqual(z.lines.map((l) => [l.id, l.amount]), [['first', '0.00']]);
  assert.equal(z.status, 'ok');
});
test('rule 3: list constants are usable only on the right of in', () => {
  const lists = { colors: ['a', 'b'] };
  refused(withProduct({ constants: lists, computed: [{ id: 'c', expr: 'colors' }] }), /colors: a list constant is usable only on the right of 'in'/);
  refused(withProduct({ constants: lists, visual: { v: 'colors' } }), /colors: a list constant is usable only on the right of 'in'/);
  refused(withProduct({ constants: lists, computed: [{ id: 'c', expr: 'if_null(colors, 1)' }] }), /list constant/);
  refused(withProduct({ constants: lists, orderCode: 'X-{colors}' }), /placeholder \{colors\}/);
  accepted(withProduct({ constants: lists, properties: [{ id: 'k', type: 'text' }], computed: [{ id: 'c', expr: 'k in colors' }] }));
});
test('rule 3 (2.3): every placeholder of a message label and of orderCode names something that exists', () => {
  refused(withProduct({ rules: [{ id: 'r', when: 'true', effect: 'info', message: 'width {unk}' }] }), /placeholder \{unk\}: unknown name 'unk'/);
  refused(withProduct({ rules: [{ id: 'r', when: 'true', effect: 'info', message: { en: { technical: 'a {width.nope} b' } } }] }), /placeholder \{width\.nope\}/);
  refused(withProduct({ orderCode: 'P-{nothing}' }), /orderCode.*placeholder \{nothing\}/);
  accepted(withProduct({ orderCode: 'P-{width}', rules: [{ id: 'r', when: 'true', effect: 'info', message: 'w {width} { nothing } {width+1} {{ {' }] })); // what is not a placeholder is not checked
});
test('2.3 placeholders: `{` that does not start a placeholder and any `}` outside one stand for themselves; no escape', () => {
  const d = withProduct({ properties: [{ id: 'n', type: 'number', default: 1.5 }], orderCode: 'x{{n}}y|{ n }|{n+1}|{n|}|{n}}|{unk' });
  accepted(d);
  assert.equal(evaluate(d, { product: 'p' }).orderCode, 'x{1.5}y|{ n }|{n+1}|{n|}|1.5}|{unk');
});
test('rule 11 (5.1): value ids, discount code ids, range ids are unique', () => {
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a' }, { id: 'b' }, { id: 'a' }] }] }), /duplicate value id 'a'/);
  refused(doc((d) => { d.discountCodes.push({ id: 'std' }); }), /duplicate discount code 'std'/);
  refused(doc((d) => { d.ranges = [{ id: 'r', label: 'R' }, { id: 'r', label: 'R2' }]; }), /duplicate range id 'r'/);
  refused(doc((d) => { d.ranges = [{ id: 'r', label: 'R', ranges: [{ id: 'x', label: 'X' }] }, { id: 's', label: 'S', ranges: [{ id: 'x', label: 'X2' }] }]; }), /ranges\[1\]\.ranges\[0\]\.id.*duplicate range id 'x'/);
  accepted(doc((d) => { d.ranges = [{ id: 'r', label: 'R', ranges: [{ id: 'x', label: 'X' }] }, { id: 's', label: 'S' }]; }));
});
test('rule 11 (6): min is not greater than max; with presentWhen min is 0 and max is 1', () => {
  const k = (d) => { d.products.k = { label: 'K', lines: [{ id: 'base', kind: 'base', price: '1' }] }; };
  refused(doc((d) => { k(d); d.products.p.components = [{ id: 'c', accepts: ['k'], min: 3, max: 2 }]; }), /min is greater than max/);
  refused(doc((d) => { k(d); d.products.p.components = [{ id: 'c', accepts: ['k'], presentWhen: 'true', min: 1 }]; }), /min MUST be 0 or absent/);
  refused(doc((d) => { k(d); d.products.p.components = [{ id: 'c', accepts: ['k', 'k'] }]; }), /lists a product twice/);
});
test('rule 11 (10.1): tuples have the length of of, and a scalar of the type of the property or null', () => {
  const rule = (of, forbidden, props) => withProduct({ properties: props, rules: [{ id: 'r', effect: 'forbid', message: 'm', combination: { of, forbidden } }] });
  const props = [{ id: 'c', type: 'choice', values: [{ id: 'a' }] }, { id: 'n', type: 'number' }, { id: 'b', type: 'boolean' }, { id: 't', type: 'text' }];
  accepted(rule(['c', 'n'], [['a', 5], [null, 1.5], ['a', null]], props));
  accepted(rule(['b', 't'], [[true, 'x'], [false, null]], props));
  refused(rule(['c', 'n'], [['a']], props), /a tuple has 2 scalars/);
  refused(rule(['c', 'n'], [['a', 5, 6]], props), /a tuple has 2 scalars/);
  refused(rule(['c', 'n'], [['a', 'five']], props), /'n' is a number property: its scalar is a number or null/);
  refused(rule(['c', 'n'], [[1, 5]], props), /'c' is a choice property: its scalar is a text or null/);
  refused(rule(['b', 't'], [['yes', 'x']], props), /'b' is a boolean property: its scalar is a boolean or null/);
  refused(rule(['b', 't'], [[true, 7]], props), /'t' is a text property: its scalar is a text or null/);
});
test('rule 11 (5.1, 5.3): data keys code and label; step greater than 0; rounding.step a decimal string greater than 0', () => {
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', data: { code: 'x' } }] }] }), /'code' is not allowed as a data key/);
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', data: { label: 'x' } }] }] }), /'label' is not allowed as a data key/);
  accepted(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', data: { torque: 1 } }] }] }));
  for (const step of [0, -1, '0.5', '1']) {
    const d = withProduct({ properties: [{ id: 'n', type: 'number', step }] });
    if (typeof step === 'number' && step > 0) accepted(d);
    else refused(d, /step is a JSON number greater than zero/);
  }
  accepted(withProduct({ properties: [{ id: 'n', type: 'number', step: 0.5 }] }));
  for (const step of ['0', '-1', '0.00']) refused(doc((d) => { d.tariff.rounding = { step }; }), /rounding\.step/);
  refused(doc((d) => { d.tariff.rounding = { step: 0.01 }; }), /rounding\.step: step must be a decimal string/); // a JSON number has no decimals: "0.10" and 0.1 differ
  accepted(doc((d) => { d.tariff.rounding = { step: '0.10' }; }));
});
test('rule 11 (3): dates are calendar dates, validFrom is not after validTo', () => {
  for (const date of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-04-31', '2027-02-29', '2026-1-01']) refused(doc((d) => { d.tariff.validFrom = date; }), /validFrom.*date of the calendar/);
  for (const date of ['2028-02-29', '2000-02-29', '2026-12-31', '0001-01-01']) accepted(doc((d) => { d.tariff.validTo = date; }));
  refused(doc((d) => { d.tariff.validFrom = '1900-02-29'; }), /date of the calendar/); // 1900 is not a leap year
  refused(doc((d) => { d.tariff.validFrom = '2026-06-02'; d.tariff.validTo = '2026-06-01'; }), /validFrom \(2026-06-02\) is after validTo \(2026-06-01\)/);
  accepted(doc((d) => { d.tariff.validFrom = '2026-06-01'; d.tariff.validTo = '2026-06-01'; })); // inclusive: one day
});

// -- structure: what the schemas refuse, the reader refuses too (the schemas are `schemas/0.1`)
test('structure aligned with the schemas: language tags, labels, units, supplier, defaults', () => {
  for (const tag of ['fr_FR', 'french-', '', 'f', 'fr-', '1234', 'de-1996', 'x-private', 'FR-be', 'fr-419', 'xx']) refused(doc((d) => { d.tariff.defaultLanguage = tag; }), /defaultLanguage/);
  for (const tag of ['fr', 'en-GB', 'zh-Hant-TW', 'fr-CA', 'nl-BE', 'de-CH']) accepted(doc((d) => { d.tariff.defaultLanguage = tag; }));
  refused(doc((d) => { d.tariff.languages = ['en', 'en_GB']; }), /tariff\.languages/);
  refused(doc((d) => { d.tariff.languages = []; }), /tariff\.languages/);
  refused(withProduct({ label: {} }), /a label object has at least one language/);
  refused(withProduct({ label: { fr_FR: 'x' } }), /'fr_FR': use a hyphen, not an underscore/);
  accepted(withProduct({ label: { 'fr-FR': 'x', en: { simple: 'a', technical: 'b' } } }));
  refused(withProduct({ properties: [{ id: 'n', type: 'number', unit: 'mm' }] }), /unit is a UN\/ECE Recommendation 20 code/);
  refused(withProduct({ properties: [{ id: 'n', type: 'number', unit: 'MMTX' }] }), /unit is a UN\/ECE Recommendation 20 code/);
  accepted(withProduct({ properties: [{ id: 'n', type: 'number', unit: 'MMT' }, { id: 'm', type: 'number', unit: 'C62' }] }));
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', price: { rate: '1', quantity: '2', unit: 'metre' } }] }), /unit is a UN\/ECE/);
  refused(doc((d) => { d.supplier.website = 5; }), /supplier\.website/);
  refused(doc((d) => { d.supplier.phone = false; }), /supplier\.phone/);
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a' }], default: [] }] }), /a default has at least one candidate/);
});
test('7.1 the values of a number axis are JSON numbers (cells may be decimal strings)', () => {
  const grid = (values) => doc((d) => { d.tables = { g: { type: 'grid', axes: [{ id: 'a', values }], values: values.map(() => '1.00') } }; });
  accepted(grid([1, 2.5, 10]));
  refused(grid(['1', '2']), /axis values must be JSON numbers/);
  refused(grid([1, '2']), /axis values must be JSON numbers/);
});

test('2.1 function names are not reserved: a property, a computed value or a constant may be called min', () => {
  const d = withProduct({
    properties: [{ id: 'min', type: 'number', default: 3 }, { id: 'count', type: 'number', default: 4 }],
    computed: [{ id: 'max', expr: 'min(min, count) + max(min, count)' }, { id: 'abs', expr: 'max * 2' }],
    lines: [{ id: 'base', kind: 'base', price: 'abs' }],
  });
  accepted(d);
  assert.equal(evaluate(d, { product: 'p' }).unitTotal, '14.00'); // min(3,4) + max(3,4) = 7, doubled
});
test('8.2 a name has only lower-case letters, digits and underscore: a capital letter is a syntax error', () => {
  refused(withProduct({ computed: [{ id: 'c', expr: 'Width + 1' }] }), /expression: unexpected character 'W'/);
  refused(withProduct({ computed: [{ id: 'c', expr: 'width + Max(1, 2)' }] }), /unexpected character 'M'/);
  refused(withProduct({ computed: [{ id: 'c', expr: "width + 'ok' + é" }] }), /unexpected character/);
});
test('8.7 a JSON tree takes the place of an expression, an operator has its arity', () => {
  refused(withProduct({ computed: [{ id: 'c', expr: { op: '+', args: [{ lit: 1 }] } }] }), /needs two arguments/);
  refused(withProduct({ computed: [{ id: 'c', expr: { op: '+', args: [{ lit: 1 }, { lit: 2 }, { lit: 3 }] } }] }), /'args' needs 1 to 2/);
  refused(withProduct({ computed: [{ id: 'c', expr: { op: 'not', args: [{ lit: true }, { lit: false }] } }] }), /./);
  accepted(withProduct({ computed: [{ id: 'c', expr: { op: '-', args: [{ lit: 1 }] } }, { id: 'd', expr: { op: 'not', args: [{ lit: true }] } }] }));
});
test('5 a JSON boolean is a literal wherever an expression is accepted, price included (it gives no amount)', () => {
  const d = withProduct({ lines: [{ id: 'base', kind: 'base', price: '1' }, { id: 'b', kind: 'fee', price: true }] });
  accepted(d);
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual([r.status, r.unitTotal, r.messages.map((m) => `${m.code}:${m.on}`)], ['blocked', null, ['price-unavailable:b']]);
});
