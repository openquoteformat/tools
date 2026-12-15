// Layers of conditions (Part 1 section 13.4): several conditions documents applied in cascade, supplier then program then dealer,
// with the trace per layer; the restrictions of every layer add up. The conformance cases are in
// spec/conformance/0.1/valid/conditions-layers (amounts checked to the cent); these tests check what the cases cannot show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyConditions, evaluate, evaluateBasket, loadTariff, runCases, validateConditions } from '../src/index.js';
import { Decimal } from '../src/decimal.js';

const here = dirname(fileURLToPath(import.meta.url));
const SPEC = join(here, '..', '..', '..', 'spec');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const DIR = join(SPEC, 'conformance', '0.1', 'valid', 'conditions-layers');
const tariff = loadTariff(join(DIR, 'tariff.json'));
const cases = json(join(DIR, 'cases.json')).cases;
const byId = (id) => cases.find((c) => c.id === id);
const [supplier, program, dealer] = byId('three-layers').conditions;
const date = '2027-03-15';
const pergola = { product: 'pergola', values: { lighting: true } };

// a pergola of the example, with a component instance and eco lines, and conditions of supplier 'demo' in three layers
const P = loadTariff(join(SPEC, 'examples', 'pergola', 'tariff.json'));
const pInput = { product: 'bioclim_px', values: { width: 4500, lighting: 'led', front_closure: 'screen' }, components: { left_screen: [{ product: 'screen_zip', values: { fabric: 's1_black' } }] } };
const pLayers = [
  { oqf: '0.1', id: 's', layer: 'supplier', supplier: 'demo', codes: { pergola: { discounts: ['38.5', '5'], coefficient: '2.2' }, '*': { discounts: ['30'], coefficient: '2' } } },
  { oqf: '0.1', id: 'p', layer: 'program', supplier: 'demo', codes: { '*': { discounts: ['2'] } } },
  { oqf: '0.1', id: 'd', layer: 'dealer', supplier: 'demo', codes: { screen: { discounts: ['1.5'], coefficient: '2.4' } } },
];
const sum = (xs) => xs.reduce((a, x) => a.add(Decimal.parse(x)), new Decimal(0n)).toFixed(2);

test('13.4 one document as it is gives the same amounts as a list of one layer, without the trace', () => {
  const r = evaluate(tariff, pergola);
  const one = applyConditions(tariff, r, supplier, { date });
  const list = applyConditions(tariff, r, [supplier], { date });
  assert.equal(one.purchaseTotal, list.purchaseTotal);
  assert.equal(one.saleTotal, list.saleTotal);
  assert.equal(one.purchaseByLayer, undefined);
  assert.equal(one.lines.some((l) => l.layers), false);
  assert.deepEqual(list.lines.map((l) => l.purchase), one.lines.map((l) => l.purchase));
});

test('13.4 the last layer of the trace is the purchase of the line, without agreements', () => {
  const r = applyConditions(tariff, evaluate(tariff, pergola), [supplier, program, dealer], { date });
  for (const l of r.lines) assert.equal(l.layers.at(-1).purchase, l.purchase);
  assert.equal(r.purchaseByLayer.at(-1).purchaseTotal, r.purchaseTotal);
  assert.deepEqual(r.purchaseByLayer.map((e) => e.layer), ['supplier', 'program', 'dealer']);
});

test('13.4 component instances and eco lines: the totals per layer add up, eco lines are touched by no layer', () => {
  const r = applyConditions(P, evaluate(P, pInput), pLayers);
  const eco = r.lines.filter((l) => l.kind === 'eco');
  for (const l of eco) {
    assert.equal(l.purchase, l.amount);
    assert.equal(l.sale, l.amount);
    assert.ok(l.layers.every((e) => e.purchase === l.amount && e.discounts.length === 0));
  }
  const inst = r.components.flatMap((c) => c.instances);
  assert.ok(inst.length > 0 && inst.every((i) => i.purchaseByLayer.length === 3));
  pLayers.forEach((_, k) => {
    // the purchase after layer k: the own lines (eco aside) plus the instances, as for purchaseUnitTotal (section 13)
    const own = r.lines.filter((l) => l.kind !== 'eco').map((l) => l.layers[k].purchase);
    assert.equal(r.purchaseByLayer[k].purchaseUnitTotal, sum([...own, ...inst.map((i) => i.purchaseByLayer[k].purchaseTotal)]));
  });
  assert.equal(r.purchaseByLayer[2].purchaseTotal, r.purchaseTotal);
  // the screen code of the instance: the coefficient of the dealer (2.4) wins over the supplier's (2)
  const screenLine = inst[0].lines.find((l) => l.discountCode === 'screen' && l.kind !== 'eco');
  assert.deepEqual(screenLine.layers.map((e) => e.coefficient), ['2', undefined, '2.4']);
  assert.equal(Number(screenLine.sale), Math.round(Number(screenLine.purchase) * 2.4 * 100) / 100);
});

test('13.4 a basket: every item and the lines of the basket in layers, the basket totals per layer add them up', () => {
  const B = loadTariff(join(SPEC, 'conformance', '0.1', 'valid', 'basket-lines', 'tariff.json'));
  const bc = json(join(SPEC, 'conformance', '0.1', 'valid', 'basket-lines', 'cases.json')).cases.find((c) => Array.isArray(c.input?.items));
  const sup = B.document.supplier.id;
  const layers = [
    { oqf: '0.1', layer: 'supplier', supplier: sup, codes: { '*': { discounts: ['40'], coefficient: '2' } } },
    { oqf: '0.1', layer: 'dealer', supplier: sup, codes: { '*': { discounts: ['2'], coefficient: '2.5' } } },
  ];
  const r = applyConditions(B, evaluateBasket(B, bc.input), layers);
  layers.forEach((_, k) => {
    const parts = [...r.items.map((i) => i.purchaseByLayer[k].purchaseTotal), ...r.lines.filter((l) => l.kind !== 'eco').map((l) => l.layers[k].purchase)];
    assert.equal(r.purchaseByLayer[k].purchaseTotal, sum(parts));
  });
  assert.equal(r.purchaseByLayer[1].purchaseTotal, r.purchaseTotal);
});

test('13.4 refusals: one layer of another supplier, an unknown layer, an empty list', () => {
  const r = evaluate(tariff, pergola);
  assert.throws(() => applyConditions(tariff, r, [supplier, { ...dealer, supplier: 'other' }], { date }), /dealer conditions 'dealer-own-2027': these conditions are from supplier 'other'/);
  assert.throws(() => applyConditions(tariff, r, [supplier, { ...program, layer: 'customer' }], { date }), /'layer' is "supplier", "program" or "dealer"/);
  assert.throws(() => applyConditions(tariff, r, [], { date }), /at least one conditions document/);
  assert.throws(() => applyConditions(tariff, r, [supplier, dealer], { date: '2027-07-01' }), /dealer conditions 'dealer-own-2027': these conditions are not in force on 2027-07-01/);
});

test('13.4 the restrictions add up: `by` defaults to the layer of the document, an explicit `by` is kept', () => {
  const own = { ...dealer, restrictions: [{ id: 'no-lighting', target: { property: 'lighting' }, mode: 'block' }, { id: 'relay', target: { product: 'screen' }, mode: 'warn', by: 'supplier' }] };
  const r = evaluate(tariff, pergola, { conditions: [supplier, program, own], date });
  const m = r.messages.find((x) => x.restriction === 'no-lighting');
  assert.equal(m.by, 'dealer');
  const s = evaluate(tariff, { product: 'screen' }, { conditions: [supplier, own], date });
  assert.equal(s.messages.find((x) => x.restriction === 'relay').by, 'supplier');
  // a layer never lifts a restriction of another: the dealer's warn on anthracite leaves the supplier's block
  const c = evaluate(tariff, { product: 'pergola', values: { color: 'anthracite' } }, { conditions: [supplier, dealer], date });
  assert.equal(c.status, 'blocked');
  assert.equal(c.messages.find((x) => x.code === 'restricted').restriction, 'anthracite-stop');
});

test('13.4 a coefficient is optional in a rule (rule 13): absent, the line keeps the coefficient of an earlier layer, 1 when none', () => {
  assert.equal(validateConditions(program, tariff).valid, true);
  const r = applyConditions(tariff, evaluate(tariff, pergola), [program], { date });
  for (const l of r.lines) assert.equal(l.sale, l.purchase);
});

test('section 14: a case that expects refused fails when the conditions are applied', () => {
  const c = { ...byId('dealer-layer-out-of-period'), context: { date } };
  const rep = runCases(tariff, { cases: [c] });
  assert.equal(rep.passed, 0);
  assert.equal(rep.results[0].differences[0].path, 'refused');
});

test('13.4 oqf price takes --conditions several times: the layers, in cascade, with the trace', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'oqf-layers-'));
  const f = (name, d) => { const p = join(tmp, name); writeFileSync(p, JSON.stringify(d)); return p; };
  const out = execFileSync(process.execPath, [join(here, '..', 'bin', 'oqf.js'), 'price', join(DIR, 'tariff.json'), f('in.json', pergola), '--conditions', f('d.json', dealer), '--conditions', f('s.json', supplier), '--conditions', f('p.json', program), '--date', date], { encoding: 'utf8' });
  const r = JSON.parse(out);
  assert.equal(r.purchaseTotal, '2996.70');
  assert.equal(r.saleTotal, '6541.01');
  assert.deepEqual(r.purchaseByLayer.map((e) => e.purchaseTotal), ['3153.16', '3063.07', '2996.70']);
});
