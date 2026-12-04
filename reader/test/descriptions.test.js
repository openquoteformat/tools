// Descriptions with named variants (Part 1, section 2.6) and the range tree (section 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { describe, evaluate, loadTariff, validateTariff } from '../src/index.js';
import { doc, errorsOf, fmt, withProduct } from './helpers.js';

const refused = (d, re) => {
  const e = errorsOf(d);
  assert.notEqual(e.length, 0, 'expected an error');
  assert.match(fmt(e), re);
};

test('2.6 a text is the shorthand of { default: text }: the answer for every variant', () => {
  assert.equal(describe({ description: 'Plain' }, 'default'), 'Plain');
  assert.equal(describe({ description: 'Plain' }, 'detailed'), 'Plain');
  const t = { description: { en: 'Hello', fr: 'Bonjour' } };
  assert.equal(describe(t, 'simple', 'fr'), 'Bonjour');
  assert.equal(describe(t, 'simple', 'de'), 'Hello'); // language: asked, then the default language of the tariff... here none given, so the first by tag order
  assert.equal(describe({}, 'simple'), null);
  assert.equal(describe({ description: null }), null);
});

test('2.6 variants: the variant asked for, false = none, absent or null = default', () => {
  const item = { description: { default: 'General', simple: 'For the customer', detailed: { en: 'Trade detail', de: 'Fachlich' }, factory: false, supplier: null } };
  assert.equal(describe(item, 'simple'), 'For the customer');
  assert.equal(describe(item, 'detailed', 'de'), 'Fachlich');
  assert.equal(describe(item, 'detailed', 'en'), 'Trade detail');
  assert.equal(describe(item, 'factory'), null); // explicitly disabled, no fallback
  assert.equal(describe(item, 'supplier'), 'General'); // null: the default variant
  assert.equal(describe(item, 'unknown_variant'), 'General'); // absent: the default variant
  assert.equal(describe(item), 'General');
  // the default variant itself disabled or null: nothing to fall back on
  assert.equal(describe({ description: { default: false, simple: 'S' } }, 'detailed'), null);
  assert.equal(describe({ description: { default: null, simple: 'S' } }, 'detailed'), null);
  assert.equal(describe({ description: { default: null, simple: 'S' } }, 'simple'), 'S');
});

test('2.6 language resolution is that of labels: asked, tariff default, tariff languages, smallest tag', () => {
  const t = loadTariff(doc((d) => { d.tariff.defaultLanguage = 'de'; d.tariff.languages = ['de', 'en']; }));
  const item = { description: { default: { en: 'English', de: 'Deutsch', fr: 'Français' } } };
  assert.equal(describe(item, 'default', 'fr', t), 'Français');
  assert.equal(describe(item, 'default', 'it', t), 'Deutsch'); // the default language of the tariff
  assert.equal(describe(item, 'default', undefined, t), 'Deutsch');
  const only = { description: { fr: 'a', es: 'b' } };
  assert.equal(describe(only, 'default', 'it', t), 'b'); // none of the above: the smallest tag in code point order
});

test('2.6 validation: a text, or variants recognised by "default"; variant values are texts, false or null', () => {
  const ok = (description) => assert.deepEqual(errorsOf(withProduct({ description })), [], JSON.stringify(description));
  ok('A text');
  ok({ en: 'A', de: 'B' });
  ok({ default: 'A', simple: { en: 'x' }, factory: false, supplier: null, my_variant: 'z' });
  ok({ default: null });
  refused(withProduct({ description: {} }), /description text/);
  refused(withProduct({ description: 5 }), /description text/);
  refused(withProduct({ description: { simple: 'no default, so a language text: simple is no language' } }), /not a language tag/);
  refused(withProduct({ description: { default: 5 } }), /description text/);
  refused(withProduct({ description: { default: 'x', Bad: 'x' } }), /not an identifier/);
  refused(withProduct({ description: { en: { simple: 'x' } } }), /string/);
});

test('2.6 description is allowed on range, product, group, property, choice value, component and line only', () => {
  const d = doc((x) => {
    x.ranges = [{ id: 'r', label: 'R', description: { default: 'D', simple: 'S' }, products: ['p'] }];
    x.products.k = { label: 'K' };
    Object.assign(x.products.p, {
      description: 'P',
      groups: [{ id: 'g', label: 'G', description: 'G' }],
      properties: [{ id: 'c', type: 'choice', description: { default: 'C' }, values: [{ id: 'v', description: { default: 'V', detailed: 'VV' } }] }, { id: 'width', type: 'number', description: 'W' }],
      components: [{ id: 'comp', accepts: ['k'], description: 'Comp' }],
      lines: [{ id: 'base', kind: 'base', description: 'L', price: '1' }],
    });
  });
  assert.deepEqual(errorsOf(d), []);
  const t = loadTariff(d);
  assert.equal(describe(t.document.products.p.properties[0].values[0], 'detailed', 'en', t), 'VV');
  assert.deepEqual(errorsOf(doc((x) => { x.products.p.computed = [{ id: 'c1', expr: '1', description: 'no' }]; })).map((e) => e.message), ["unknown member 'description'"]);
  // a description never changes a calculation and is not copied into the result
  const withDesc = evaluate(d, { product: 'p' });
  const without = evaluate(JSON.parse(JSON.stringify(d), (k, v) => (k === 'description' ? undefined : v)), { product: 'p' });
  assert.equal(JSON.stringify(withDesc).includes('"description"'), false);
  assert.deepEqual(withDesc, without);
});

test('3 range tree: products or ranges, never both; any depth; display is a hint', () => {
  const tree = (ranges) => doc((d) => { d.products.k = { label: 'K' }; d.ranges = ranges; });
  assert.deepEqual(errorsOf(tree([{ id: 'a', label: 'A', display: 'grid', ranges: [{ id: 'b', label: 'B', display: 'images', ranges: [{ id: 'c', label: 'C', display: 'list', products: ['p', 'k'] }] }] }])), []);
  assert.deepEqual(errorsOf(tree([{ id: 'a', label: 'A', products: [], ranges: [{ id: 'b', label: 'B', products: ['p'] }] }])), []); // an empty list is not "non-empty"
  refused(tree([{ id: 'a', label: 'A', products: ['p'], ranges: [{ id: 'b', label: 'B' }] }]), /products or ranges, not both/);
  refused(tree([{ id: 'a', label: 'A', ranges: [{ id: 'b', label: 'B', products: ['p'], ranges: [{ id: 'c', label: 'C' }] }] }]), /ranges\[0\]\.ranges\[0\].*not both/);
  refused(tree([{ id: 'a', label: 'A', display: 'Grid View' }]), /display/);
  refused(tree([{ id: 'a', label: 'A', display: 5 }]), /display/);
});
