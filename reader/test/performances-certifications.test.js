// Performances (Part 1, section 4.5) and certifications (section 4.6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareExpect, compareResults, evaluate, runCases } from '../src/index.js';
import { doc, errorsOf, fmt } from './helpers.js';

const refused = (d, re) => {
  const e = errorsOf(d);
  assert.notEqual(e.length, 0, 'expected an error');
  assert.match(fmt(e), re);
};

/** A product `p` with a width and a glazing choice, plus the given members. */
function tariff(members = {}, mutate) {
  return doc((d) => {
    Object.assign(d.products.p, {
      properties: [
        { id: 'width', type: 'number', default: 1000 },
        { id: 'glazing', type: 'choice', default: 'double', values: [{ id: 'double' }, { id: 'triple', price: '50' }] },
        { id: 'order_note', type: 'text', stage: 'order' },
      ],
      ...members,
    });
    mutate?.(d);
  });
}
const perf = (r, id) => r.performances?.find((x) => x.id === id);

test('4.5 a performance is a number, a text or null; the result keeps unit, unitText and standard, in definition order', () => {
  const d = tariff({
    performances: {
      uw: { label: 'Uw', unitText: 'W/(m²·K)', standard: 'EN ISO 10077-1', value: "if glazing == 'triple' then 0.9 else 1.4" },
      rw: { unit: '2N', value: 'width / 100' },
      aev: { value: "'A*4 E*7B V*A2'" },
      none: { value: 'null' },
      flag: { value: 'true' },
      lit: { value: 1.25 },
    },
  });
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.performances.map((x) => x.id), ['uw', 'rw', 'aev', 'none', 'flag', 'lit']);
  assert.deepEqual(r.performances[0], { id: 'uw', value: 1.4, unitText: 'W/(m²·K)', standard: 'EN ISO 10077-1' });
  assert.deepEqual(r.performances[1], { id: 'rw', value: 10, unit: '2N' });
  assert.equal(perf(r, 'aev').value, 'A*4 E*7B V*A2');
  assert.equal(perf(r, 'none').value, null);
  assert.equal(perf(r, 'flag').value, null, 'a boolean is neither a number nor a text');
  assert.equal(perf(r, 'lit').value, 1.25);
  assert.equal(evaluate(d, { product: 'p', values: { glazing: 'triple' } }).performances[0].value, 0.9);
});

test('4.5 no performance defined: no member in the result; a performance changes no price and no total', () => {
  const plain = evaluate(tariff(), { product: 'p', values: { glazing: 'triple' } });
  assert.equal(plain.performances, undefined);
  assert.equal(plain.certifications, undefined);
  const withThem = evaluate(tariff({ performances: { a: { value: '1' } }, certifications: [{ id: 'ce', scheme: 'CE' }] }), { product: 'p', values: { glazing: 'triple' } });
  assert.equal(withThem.unitTotal, plain.unitTotal);
  assert.deepEqual(withThem.lines, plain.lines);
});

test('4.5 a performance reads properties, constants, measures and tables', () => {
  const d = tariff({
    constants: { base: 2 },
    measures: { weight: { unit: 'KGM', value: 'width / 100' } },
    performances: { p1: { value: 'base + measure.weight + width / 1000' } },
  });
  assert.equal(perf(evaluate(d, { product: 'p' }), 'p1').value, 13);
});

test('4.5 readable by rules, lines, message placeholders and order code (not by property definitions)', () => {
  const d = tariff({
    performances: { uw: { unitText: 'W/(m²·K)', value: "if glazing == 'triple' then 0.9 else 1.4" } },
    rules: [{ id: 'high', when: 'performance.uw > 1.3', effect: 'warn', message: 'Uw {performance.uw} is high.' }],
    lines: [{ id: 'base', kind: 'base', price: '10' }, { id: 'bonus', label: 'Report', when: 'performance.uw <= 1', price: '5' }],
    orderCode: 'P-{performance.uw}',
  });
  const hi = evaluate(d, { product: 'p' });
  assert.equal(hi.messages[0].text, 'Uw 1.4 is high.');
  assert.deepEqual(hi.lines.map((l) => l.id), ['base']);
  assert.equal(hi.orderCode, 'P-1.4');
  const lo = evaluate(d, { product: 'p', values: { glazing: 'triple' } });
  assert.deepEqual(lo.messages, []);
  assert.deepEqual(lo.lines.map((l) => [l.id, l.amount]), [['base', '10.00'], ['glazing', '50.00'], ['bonus', '5.00']]);
});

test('4.5 not aggregated: an instance reports its own; the parent reads the first instance with c.performance.<id>; a child never sees the performances of its parent', () => {
  const d = doc((x) => {
    x.products.g = {
      label: 'G',
      performances: { uw: { value: '1.1' }, up: { value: 'if_null(parent.performance.uw, -1)' } },
      lines: [{ id: 'base', kind: 'base', price: '10' }],
    };
    x.products.p = {
      label: 'P',
      components: [{ id: 'glass', accepts: ['g'], max: 2 }],
      performances: { uw: { value: '1.3' } },
      rules: [{ id: 'child_uw', when: 'glass.performance.uw < 1.2', effect: 'info', message: 'Child {glass.performance.uw}' }],
      lines: [{ id: 'base', kind: 'base', price: '100' }],
    };
  });
  const r = evaluate(d, { product: 'p', components: { glass: [{ product: 'g' }, { product: 'g' }] } });
  assert.deepEqual(r.performances, [{ id: 'uw', value: 1.3 }]);
  assert.deepEqual(r.components[0].instances[0].performances, [{ id: 'uw', value: 1.1 }, { id: 'up', value: -1 }]);
  assert.equal(r.messages[0].text, 'Child 1.1');
  // nothing in the parent when it defines none
  d.products.p.performances = {};
  assert.equal(evaluate(d, { product: 'p', components: { glass: [{ product: 'g' }] } }).performances, undefined);
});

test('4.5 merged by id: a later definition replaces an earlier one and keeps its place', () => {
  const d = tariff({ use: ['b'], performances: { a: { value: '9' } } }, (x) => {
    x.blocks = { b: { performances: { a: { value: '1' }, z: { value: '2' } } } };
  });
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.performances.map((x) => [x.id, x.value]), [['a', 9], ['z', 2]]);
});

test('15 a performance is checked: members, unit shapes, value required, identifiers', () => {
  refused(tariff({ performances: { a: { unit: 'W/m2K', value: '1' } } }), /performances\.a\.unit.*Recommendation 20/);
  refused(tariff({ performances: { a: { value: '1', unitText: '' } } }), /unitText.*non-empty/);
  refused(tariff({ performances: { a: { unitText: 'x' } } }), /value.*required/);
  refused(tariff({ performances: { a: { value: '1', extra: 1 } } }), /unknown member 'extra'/);
  refused(tariff({ performances: { A: { value: '1' } } }), /performance id/);
  refused(tariff({ performances: { measure: { value: '1' } } }), /reserved word/);
  refused(tariff({ performances: { a: { value: '1 +' } } }), /expression/);
  refused(tariff({ performances: [] }), /'performances' is an object/);
  assert.deepEqual(errorsOf(tariff({ performances: { a: { value: '1', unit: '2N', standard: 'EN 1', label: { en: 'A' }, description: { default: 'd' } } } })), []);
});

test('15 rule 5: a performance is not read by a property definition, a component member, a measure or another performance', () => {
  const perfs = { performances: { uw: { value: '1.3' } } };
  refused(tariff({ ...perfs, properties: [{ id: 'a', type: 'boolean', visibleWhen: 'performance.uw < 2' }] }), /properties\[0\]\.visibleWhen.*must not read a performance \(performance\.uw\)/);
  refused(tariff({ ...perfs, measures: { m: { unit: 'KGM', value: 'performance.uw' } } }), /reads a performance/);
  refused(tariff({ performances: { uw: { value: '1.3' }, b: { value: 'performance.uw' } } }), /does not depend on another performance/);
  refused(tariff({ ...perfs, components: [{ id: 'c', accepts: ['p'], presentWhen: 'performance.uw > 1' }] }), /presentWhen of a component must not read a performance/);
  // a default of a property, a computed value used by one
  refused(tariff({ ...perfs, computed: [{ id: 'k', expr: 'performance.uw' }], properties: [{ id: 'a', type: 'number', default: { expr: 'k' } }] }), /must not read a performance/);
  refused(tariff({ ...perfs, rules: [{ id: 'r', when: 'performance.nope > 1', effect: 'warn', message: 'x' }] }), /unknown performance 'nope'/);
  refused(tariff({ rules: [{ id: 'r', when: 'performance > 1', effect: 'warn', message: 'x' }] }), /exactly one performance id/);
});

test('15 rule 6: a performance does not read an order-stage property', () => {
  refused(tariff({ performances: { a: { value: "if order_note == 'x' then 1 else 2" } } }), /performance 'a' reads order-stage property 'order_note'/);
});

test('15 rule 11: a performance id has one unit and one unit text in the whole tariff', () => {
  const two = (a, b) => tariff({ performances: { uw: { value: '1', ...a } } }, (d) => { d.products.q = { label: 'Q', performances: { uw: { value: '2', ...b } } }; });
  assert.deepEqual(errorsOf(two({ unitText: 'W/(m²·K)' }, { unitText: 'W/(m²·K)' })), []);
  assert.deepEqual(errorsOf(two({}, {})), []);
  refused(two({ unitText: 'W/(m²·K)' }, { unitText: 'W/m2K' }), /one unit in the whole tariff/);
  refused(two({ unit: '2N' }, { unit: 'C62' }), /one unit in the whole tariff/);
  refused(two({ unitText: 'x' }, {}), /one unit in the whole tariff/);
  // in a block and a product
  refused(tariff({ performances: { uw: { value: '1', unit: '2N' } } }, (d) => { d.blocks = { b: { performances: { uw: { value: '1', unit: 'C62' } } } }; }), /one unit in the whole tariff/);
});

test('4.6 a certification applies when its `when` is absent or true; label in the requested language; only the listed members are in the result', () => {
  const d = tariff({
    certifications: [
      { id: 'ce', scheme: 'CE', label: { en: { simple: 'CE mark', technical: 'CE marking' }, de: 'CE-Kennzeichen' }, reference: 'EN 14351-1', url: 'https://example.com', media: [{ path: 'media/ce.svg', role: 'icon' }] },
      { id: 'nf', scheme: 'NF', level: 'Th11 AC1', validTo: '2027-12-31', when: 'width <= 1500' },
    ],
  });
  d.tariff.languages = ['en', 'de'];
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.certifications, [
    { id: 'ce', scheme: 'CE', label: 'CE marking', reference: 'EN 14351-1' },
    { id: 'nf', scheme: 'NF', level: 'Th11 AC1', validTo: '2027-12-31' },
  ]);
  assert.equal(evaluate(d, { product: 'p', language: 'de' }).certifications[0].label, 'CE-Kennzeichen');
  assert.deepEqual(evaluate(d, { product: 'p', values: { width: 2000 } }).certifications.map((c) => c.id), ['ce']);
  // `when` may read the performances and the measures
  const e = tariff({ performances: { uw: { value: '1.2' } }, certifications: [{ id: 'good', scheme: 'ACOTHERM', when: 'performance.uw <= 1.3' }, { id: 'bad', scheme: 'X', when: 'performance.uw <= 1.0' }] });
  assert.deepEqual(evaluate(e, { product: 'p' }).certifications, [{ id: 'good', scheme: 'ACOTHERM' }]);
});

test('4.6 the supplier and the ranges are static and are not copied into a result; blocks and products merge by id', () => {
  const d = tariff({ use: ['b'], certifications: [{ id: 'ce', scheme: 'CE', reference: 'second' }] }, (x) => {
    x.supplier.certifications = [{ id: 'iso', scheme: 'ISO-9001' }];
    x.ranges = [{ id: 'r', label: 'R', products: ['p'], certifications: [{ id: 'qualicoat', scheme: 'QUALICOAT' }] }];
    x.blocks = { b: { certifications: [{ id: 'ce', scheme: 'CE', reference: 'first' }, { id: 'nf', scheme: 'NF' }] } };
  });
  const r = evaluate(d, { product: 'p' });
  assert.deepEqual(r.certifications, [{ id: 'ce', scheme: 'CE', reference: 'second' }, { id: 'nf', scheme: 'NF' }]);
});

test('15 a certification is checked: scheme, ids, date, `when`, static owners, order stage', () => {
  const one = (c, extra = {}) => tariff({ certifications: [{ id: 'ce', scheme: 'CE', ...c }], ...extra });
  assert.deepEqual(errorsOf(one({ label: 'x', reference: 'r', level: 'l', validTo: '2028-02-29', url: 'u', media: [{ path: 'media/a.svg' }], when: 'true' })), []);
  refused(one({ scheme: 'ce' }), /scheme.*capital letters/);
  refused(one({ scheme: undefined }), /scheme.*capital letters/);
  refused(one({ scheme: 'A_B' }), /scheme.*capital letters/);
  refused(one({ validTo: '2027-02-29' }), /validTo.*calendar/);
  refused(one({ reference: '' }), /reference.*non-empty/);
  refused(one({ when: 'width >' }), /expression/);
  refused(one({ when: 'nope > 1' }), /unknown name 'nope'/);
  refused(one({ when: "order_note == 'x'" }), /certification 'ce' reads order-stage property 'order_note'/);
  refused(one({ media: [{ path: '../x.svg' }] }), /relative to the package root/);
  refused(one({ extra: 1 }), /unknown member 'extra'/);
  refused(tariff({ certifications: [{ id: 'ce', scheme: 'CE' }, { id: 'ce', scheme: 'NF' }] }), /defined twice/);
  refused(tariff({ certifications: [{ scheme: 'CE' }] }), /certification id/);
  refused(tariff({ certifications: {} }), /'certifications' is an array/);
  refused(tariff({}, (d) => { d.supplier.certifications = [{ id: 'x', scheme: 'ISO-9001', when: 'true' }]; }), /supplier\.certifications\[0\]\.when.*static/);
  refused(tariff({}, (d) => { d.ranges = [{ id: 'r', label: 'R', products: ['p'], certifications: [{ id: 'x', scheme: 'NF', when: 'true' }] }]; }), /ranges\[0\]\.certifications\[0\]\.when.*static/);
  refused(tariff({}, (d) => { d.ranges = [{ id: 'r', label: 'R', products: ['p'], certifications: [{ id: 'x' }] }]; }), /ranges\[0\]\.certifications\[0\]\.scheme/);
});

test('14 conformance: performances and certifications are compared as exact lists, listed members only, numbers numerically', () => {
  const d = tariff({ performances: { a: { unit: '2N', value: 12.5 }, t: { value: "'RC2'" } }, certifications: [{ id: 'ce', scheme: 'CE', reference: 'EN 1' }] });
  const ok = { input: { product: 'p' }, expect: { performances: [{ id: 'a', value: 12.50, unit: '2N' }, { id: 't', value: 'RC2' }], certifications: [{ id: 'ce', scheme: 'CE' }] } };
  assert.equal(runCases(d, { cases: [{ id: 'ok', ...ok }] }).passed, 1);
  const res = runCases(d, { cases: [
    { id: 'wrong-value', input: ok.input, expect: { performances: [{ id: 'a', value: 12 }, { id: 't', value: 'RC2' }] } },
    { id: 'text-vs-number', input: ok.input, expect: { performances: [{ id: 'a', value: 'x' }, { id: 't', value: 3 }] } },
    { id: 'too-few', input: ok.input, expect: { performances: [{ id: 'a' }] } },
    { id: 'cert-wrong', input: ok.input, expect: { certifications: [{ id: 'ce', reference: 'EN 2' }] } },
    { id: 'none-expected', input: ok.input, expect: { certifications: [] } },
  ] });
  assert.equal(res.passed, 0);
  assert.match(res.results[0].differences[0].path, /performances\[0\]\(a\)\.value/);
  assert.equal(res.results[1].differences.length, 2);
  assert.match(res.results[2].differences[0].note ?? '', /expected 1 performances entry, got 2/);
  assert.match(res.results[3].differences[0].path, /certifications\[0\]\(ce\)\.reference/);
  assert.match(res.results[4].differences[0].note ?? '', /expected 0 certifications entries, got 1/);
  assert.deepEqual(compareExpect({ performances: [] }, { performances: undefined }), []);
});

test('Part 2 §4: an order is checked on performances and certifications (labels are not compared)', () => {
  const d = tariff({ performances: { uw: { unitText: 'W/(m²·K)', value: '1.3' } }, certifications: [{ id: 'ce', scheme: 'CE', label: 'CE', reference: 'EN 1' }] });
  const computed = evaluate(d, { product: 'p' });
  const same = structuredClone(computed);
  same.certifications[0].label = 'other wording';
  assert.deepEqual(compareResults(same, computed), []);
  const changed = structuredClone(computed);
  changed.performances[0].value = 1.2;
  changed.certifications[0].reference = 'EN 2';
  assert.deepEqual(compareResults(changed, computed).map((x) => x.path), ['result.performances.uw.value', 'result.certifications.ce.reference']);
  const missing = structuredClone(computed);
  delete missing.performances;
  delete missing.certifications;
  assert.deepEqual(compareResults(missing, computed).map((x) => x.path), ['result.performances.length', 'result.certifications.length']);
  const text = structuredClone(computed);
  text.performances[0].value = 'x';
  assert.deepEqual(compareResults(text, computed).map((x) => x.path), ['result.performances.uw.value']);
});
