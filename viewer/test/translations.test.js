// The labels of the page come from the translation catalogues of the package too (section 2.8), not only from the document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadTariff, evaluate } from '../../reader/src/index.js';
import { describeItem, labeller, listProducts } from '../src/describe.js';

const tariff = loadTariff(fileURLToPath(new URL('../../../spec/examples/showcase/tariff.json', import.meta.url)));

/** The label of one value of one property of a product, as the form shows it in `language`. */
function valueLabel(language, product, property, value) {
  const input = { product, language };
  const form = describeItem(tariff, labeller(tariff, language, 'technical'), product, evaluate(tariff, input), input, { language });
  return form.properties.find((p) => p.id === property).values.find((v) => v.id === value).label;
}

test('a RAL colour and a fabric (rows of a table) are shown in French and in German', () => {
  assert.equal(valueLabel('fr', 'win_comfort', 'colour', 'ral7035'), 'Gris clair');
  assert.equal(valueLabel('fr', 'aw_comfort', 'fabric', 'grey5'), 'Gris clair, ouverture 5 %');
  assert.equal(valueLabel('de', 'win_comfort', 'colour', 'ral7035'), tariff.catalogues.get('de', 'tables.ral.rows.ral7035.name'));
  assert.equal(valueLabel('de', 'aw_comfort', 'fabric', 'grey5'), tariff.catalogues.get('de', 'tables.fabrics.rows.grey5.name'));
  assert.notEqual(valueLabel('de', 'win_comfort', 'colour', 'ral7035'), 'Light grey');
});

test('the labels written only in a catalogue are read: products, properties, values of a list', () => {
  const de = (key) => tariff.catalogues.get('de', key);
  assert.ok(de('products.win_comfort.label'));
  assert.equal(listProducts(tariff, labeller(tariff, 'de', 'technical')).find((p) => p.id === 'win_comfort').label, de('products.win_comfort.label'));
  assert.equal(valueLabel('de', 'win_comfort', 'security', 'rc2'), de('products.win_comfort.properties.security.values.rc2.label'));
});
