// Dealer conditions in layers in the viewer (Part 1 sections 13.3, 13.4), on the example examples/dealer-conditions:
// the layers of a package, a loaded file, what the controls and the catalogue show, and the prices, which come from the reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assemblePackage } from '../src/package.js';
import { evaluate, applyConditions } from '../../reader/src/browser.js';
import { conditionLayers, readConditions, enabledLayers, inForce, layerOf } from '../src/agreements.js';
import { evaluateView, catalogueView } from '../src/model.js';
import { controlOf } from '../src/controls.js';
import { encodeState, decodeState } from '../src/state.js';
import { SPEC, folder } from './helpers.js';

const pkg = await assemblePackage(folder(join(SPEC, 'examples', 'dealer-conditions')));
const tariff = pkg.tariff;
const layers = conditionLayers(pkg.files).map((x) => ({ ...x, on: true }));
const on = enabledLayers(layers);
const DATE = '2027-03-15';
const view = (input, conds = on, date = DATE) => evaluateView(tariff, { language: 'en', market: 'FR', ...input }, { evaluate: (t, i) => evaluate(t, i, { conditions: conds, date }), restrictions: { conditions: conds, date } });

test('layers: the conditions of a package are found under conditions/, and sorted supplier, program, dealer', () => {
  assert.deepEqual(layers.map((l) => l.file), ['conditions/1-supplier.json', 'conditions/2-program.json', 'conditions/3-dealer.json']);
  const shuffled = [layers[2], layers[0], layers[1]];
  assert.deepEqual(enabledLayers(shuffled).map(layerOf), ['supplier', 'program', 'dealer']);
  assert.deepEqual(enabledLayers([{ ...layers[0], on: false }, layers[2]]).map((d) => d.id), ['dealer-own-2027']);
  assert.equal(inForce(on[2], '2027-06-30'), true);
  assert.equal(inForce(on[2], '2027-07-01'), false);
  assert.equal(inForce(on[1], '2030-01-01'), true); // no dates: always
});

test('layers: a loaded file is checked against the tariff', () => {
  assert.ok(readConditions('d.json', JSON.stringify(on[2]), tariff).entry);
  assert.match(readConditions('x.json', '{', tariff).error, /not JSON/);
  assert.match(readConditions('x.json', '{"oqf":"0.1"}', tariff).error, /not a conditions document/);
  assert.match(readConditions('x.json', JSON.stringify({ ...on[2], supplier: 'other' }), tariff).error, /supplier/);
  assert.match(readConditions('x.json', JSON.stringify({ ...on[2], layer: 'shop' }), tariff).error, /layer/);
});

test('layers: the price of each layer comes from the reader, to the cent', () => {
  const r = evaluate(tariff, { product: 'pergola', values: { lighting: true } }, { conditions: on, date: DATE });
  const p = applyConditions(tariff, r, on, { date: DATE });
  assert.equal(r.unitTotal, '4693.33');
  assert.deepEqual(p.purchaseByLayer.map((x) => [x.layer, x.purchaseTotal]), [['supplier', '3153.16'], ['program', '3063.07'], ['dealer', '2996.70']]);
  assert.equal(p.purchaseTotal, '2996.70');
  assert.equal(p.saleTotal, '6541.01');
  const base = p.lines.find((l) => l.id === 'base');
  assert.deepEqual(base.layers.map((x) => x.purchase), ['2736.50', '2654.41', '2588.04']);
  // out of its period, the dealer layer is refused: never applied quietly
  assert.throws(() => applyConditions(tariff, r, on, { date: '2027-08-01' }), /not in force on 2027-08-01/);
});

test('controls: a hidden value is left out, a blocked one greyed with its reason and its layer, a warned one flagged', () => {
  const ev = view({ product: 'pergola' });
  const color = ev.form.properties.find((p) => p.id === 'color');
  const c = controlOf(color);
  const anth = c.options.find((o) => o.id === 'anthracite');
  const bronze = c.options.find((o) => o.id === 'bronze');
  // the strictest wins: anthracite is blocked by the supplier (the dealer only warns), bronze blocked by the dealer (the supplier only warns)
  assert.deepEqual([anth.disabled, anth.restriction.mode, anth.restriction.by], [true, 'block', 'supplier']);
  assert.deepEqual([bronze.disabled, bronze.restriction.mode, bronze.restriction.by], [true, 'block', 'dealer']);
  assert.equal(bronze.restriction.text, 'We do not quote bronze.');
  // the heater: the property itself is blocked
  const heat = controlOf(ev.form.properties.find((p) => p.id === 'heating'));
  assert.deepEqual([heat.disabled, heat.restriction.mode, heat.restriction.by], [true, 'block', 'supplier']);
  // the striped fabric of the awning: a warning only, still selectable
  const fab = controlOf(view({ product: 'awning' }).form.properties.find((p) => p.id === 'fabric'));
  const striped = fab.options.find((o) => o.id === 'striped');
  assert.deepEqual([striped.disabled, striped.restriction.mode], [false, 'warn']);
  // a value hidden by a restriction is not drawn at all
  const hid = controlOf({ type: 'choice', visible: true, origin: 'default', value: 'a', allowed: ['a'], values: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], restrictions: [{ value: 'b', mode: 'hide', by: 'dealer' }] });
  assert.deepEqual(hid.options.map((o) => o.id), ['a']);
  // without conditions, nothing is restricted
  const free = controlOf(evaluateView(tariff, { product: 'pergola', language: 'en' }).form.properties.find((p) => p.id === 'color'));
  assert.ok(free.options.every((o) => !o.disabled && !o.restriction));
});

test('catalogue: hidden products are absent, blocked ones greyed with the layer, and a market restriction applies in its market only', () => {
  const cat = (market) => catalogueView(tariff, { language: 'en', market, restrictions: { conditions: on, date: DATE } });
  const flat = (c) => c.ranges.flatMap((r) => r.products.map((p) => [p.id, p.mode ?? '', p.restriction?.by ?? '']));
  assert.deepEqual(flat(cat('FR')), [['pergola', '', ''], ['pergola_xl', 'block', 'supplier'], ['screen_zip', '', ''], ['awning', '', '']]);
  assert.deepEqual(flat(cat('BE')), [['pergola', '', ''], ['pergola_xl', 'block', 'supplier'], ['screen_zip', 'block', 'supplier'], ['awning', '', '']]);
  const all = catalogueView(tariff, { language: 'en', market: 'FR' });
  assert.ok(all.ranges.some((r) => r.products.some((p) => p.id === 'screen_indoor'))); // without the dealer layer, it is there
});

test('state: a layer switched off is kept in the address', () => {
  const h = encodeState({ example: 'dealer-conditions', agr: { codes: [], layers: [{ file: 'conditions/3-dealer.json', on: false }, { file: 'conditions/1-supplier.json', on: true }], date: DATE } });
  assert.match(h, /off=conditions%2F3-dealer\.json/);
  assert.deepEqual(decodeState(h).agr.off, ['conditions/3-dealer.json']);
  assert.equal(decodeState(h).agr.date, DATE);
});
