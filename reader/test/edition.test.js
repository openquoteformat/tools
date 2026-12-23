// Part 5 (dealer edition): the cases of conformance/0.4, and what they do not cover.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { dealerName, labelText, loadTariff, markedBy, packageEdition, signatureOf, validateConditions, validateDealerSettings, validateEdition, validateTariff, whiteLabelOf, evaluate } from '../src/index.js';
import { SPEC_04 } from './spec-0.4.js';
import { tariffDoc } from './corrections-helpers.js';

const skip = SPEC_04 ? false : 'the specification of 0.4 is not here';
const dir = SPEC_04 ? join(SPEC_04, 'conformance/0.4') : '';
const json = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'));
const list = (...p) => (SPEC_04 ? readdirSync(join(dir, ...p)).sort() : []);

for (const [kind, validate] of [['editions', validateEdition], ['settings', validateDealerSettings]]) for (const state of ['valid', 'refused']) for (const f of list(kind, state)) {
  test(`${kind}/${state}/${f}`, () => {
    const c = json(dir, kind, state, f), r = validate(c.document);
    assert.equal(r.valid, state === 'valid', JSON.stringify(r.errors));
    if (c.rule) assert.ok(r.errors.some((e) => e.rule === c.rule), `rule ${c.rule} expected, got ${JSON.stringify(r.errors)}`);
  });
}

test('who signs (signature.json)', { skip }, () => { for (const c of json(dir, 'signature.json').cases) assert.deepEqual(signatureOf(c), c.expect, c.name); });

test('the names shown (names.json)', { skip }, () => {
  for (const c of json(dir, 'names.json').cases) {
    const names = Object.fromEntries(Object.entries(c.names).map(([tag, text]) => [tag, { k: text }]));
    assert.equal(dealerName(names, 'k', c.language, c.default, c.languages) ?? labelText(c.label, c.language, c.default, 'technical', c.languages), c.expect, c.name);
  }
});

for (const state of ['valid', 'refused']) for (const d of list('packages', state)) {
  test(`packages/${state}/${d}`, () => {
    const root = join(dir, 'packages', state, d, 'package'), rule = json(root, '..', 'expect.json').rule;
    const paths = readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath ?? e.path, e.name)).split(sep).join('/'));
    const r = packageEdition({ manifest: json(root, 'manifest.json'), paths, read: (p) => json(root, p) });
    assert.equal(r.problems.length === 0, state === 'valid', JSON.stringify(r.problems));
    if (rule) assert.ok(r.problems.some((p) => p.rule === rule), JSON.stringify(r.problems));
    if (state === 'valid') assert.equal(evaluate(loadTariff(root), { product: 'slab' }).total, '10.00', 'an edition changes no amount (rule E1)');
  });
}

test('whiteLabel: a member of 0.4, given by the supplier alone, with no effect on a price', () => {
  const t = (oqf, w) => { const d = tariffDoc(oqf); d.supplier.whiteLabel = w; return validateTariff(d); };
  assert.deepEqual(t('0.4', 'allowed').errors, []);
  assert.ok(t('0.4', 'yes').errors.length && t('0.3', 'allowed').errors.length, 'an unknown value, and a tariff of an earlier version');
  const c = (x) => ({ oqf: '0.4', supplier: 's', codes: {}, whiteLabel: 'allowed', ...x });
  assert.deepEqual(validateConditions(c()).errors, []);
  assert.ok(validateConditions(c({ layer: 'dealer' })).errors.length);
  assert.equal(whiteLabelOf([c(), c({ whiteLabel: 'forbidden' })], '2026-12-22'), 'forbidden', 'the last one given');
  assert.equal(whiteLabelOf([c({ validTo: '2026-01-01' })], '2026-12-22'), null, 'out of its period');
  assert.equal(whiteLabelOf([c({ layer: 'dealer' })], '2026-12-22'), null, 'nobody grants it to oneself');
});

test('marks: ranges with their sub-ranges, products, options and values', { skip }, () => {
  const t = loadTariff(join(SPEC_04, 'examples/roller-shutter/tariff.json')), m = (marks) => markedBy({ marks }, t);
  assert.deepEqual([...m([{ target: { range: 'renovation' }, uses: ['print'] }]).marked], ['vr_alu37', 'vr_alu46']);
  const o = m([{ target: { property: 'operation', value: ['solar'] }, uses: ['omit'] }, { target: { property: 'slat_color', product: 'vr_alu37' }, uses: ['omit'] }]);
  assert.equal(o.omits('vr_alu37', 'operation', 'solar'), true); assert.equal(o.omits('vr_alu37', 'operation', 'radio'), false); assert.equal(o.omits('vr_alu37', 'operation'), false);
  assert.equal(o.omits('vr_alu37', 'slat_color', 'grey'), true); assert.equal(o.omits('vr_alu46', 'slat_color'), false);
  const w = validateEdition({ oqf: '0.4', tariff: { id: 'demo_shutters' }, marks: [{ target: { product: 'gone' }, uses: ['favorite'] }], names: { en: { 'products.gone.label': 'Old' } } }, t);
  assert.equal(w.valid, true); assert.equal(w.warnings.length, 2, 'a target that names nothing is kept and reported');
});
