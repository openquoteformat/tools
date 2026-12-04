import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTariff } from '../src/index.js';
import { doc, withProduct, errorsOf, fmt } from './helpers.js';

/** Assert that the document is refused with an error whose path and message contain the given texts. */
function refused(d, pathPart, messagePart) {
  const errs = errorsOf(d);
  assert.ok(
    errs.some((e) => e.path.includes(pathPart) && e.message.includes(messagePart)),
    `expected an error at '${pathPart}' mentioning '${messagePart}', got:\n${fmt(errs) || '(none)'}`,
  );
}

test('the base document is valid', () => {
  const v = validateTariff(doc());
  assert.deepEqual(v.errors, []);
  assert.equal(v.valid, true);
});

// ---- rule 1: identifiers, reserved words, uniqueness
test('rule 1: identifier syntax', () => {
  refused(withProduct({ properties: [{ id: 'Width', type: 'number' }] }), 'properties[0].id', 'not an identifier');
  refused(withProduct({ properties: [{ id: '1a', type: 'number' }] }), 'properties[0].id', 'not an identifier');
  refused(withProduct({ properties: [{ id: 'a'.repeat(65), type: 'number' }] }), 'properties[0].id', 'not an identifier');
  refused(doc((d) => { d.products.Bad = d.products.p; }), 'products.Bad', 'not an identifier');
  refused(withProduct({ constants: { 'Max-W': 1 } }), 'constants.Max-W', 'not an identifier');
});

test('rule 1: reserved words', () => {
  for (const w of ['true', 'false', 'null', 'if', 'then', 'else', 'match', 'in', 'and', 'or', 'not', 'parent', 'row', 'quantity']) {
    refused(withProduct({ properties: [{ id: w, type: 'number' }] }), 'properties[0].id', 'reserved word');
  }
});

test('rule 1: uniqueness of properties, computed values, constants and components together', () => {
  refused(withProduct({ properties: [{ id: 'a', type: 'number' }, { id: 'a', type: 'number' }] }), 'properties[1].id', 'duplicates');
  refused(withProduct({ computed: [{ id: 'width', expr: '1' }] }), 'computed[0].id', 'duplicates property');
  refused(withProduct({ constants: { width: 3 } }), 'constants.width', 'duplicates');
  refused(withProduct({ components: [{ id: 'width', accepts: ['p'] }] }, (d) => { d.products.q = { label: 'q', lines: d.products.p.lines }; d.products.p.components[0].accepts = ['q']; }), 'components[0].id', 'duplicates');
});

test('rule 1: uniqueness of line ids and rule ids; also across blocks after merging', () => {
  refused(withProduct({ lines: [{ id: 'base', price: '1' }, { id: 'base', price: '2' }] }), 'lines[1].id', 'defined twice');
  const rule = { id: 'r', when: 'true', effect: 'info', message: 'x' };
  refused(withProduct({ rules: [rule, rule] }), 'rules[1].id', 'defined twice');
  const d = doc((x) => {
    x.blocks = { b: { lines: [{ id: 'base', price: '1' }] } };
    x.products.p.use = ['b'];
  });
  refused(d, 'products.p.lines[0].id', 'defined twice');
});

test('rule 1: value ids are unique non-empty texts of at most 128 characters', () => {
  const choice = (values) => withProduct({ properties: [{ id: 'c', type: 'choice', values }] });
  refused(choice([{ id: 'a' }, { id: 'a' }]), 'values[1].id', 'duplicate value id');
  refused(choice([{ id: '' }]), 'values[0].id', 'non-empty');
  refused(choice([{ id: 'x'.repeat(129) }]), 'values[0].id', '128');
  assert.deepEqual(errorsOf(choice([{ id: 'Any Text 123!' }, { id: 'x'.repeat(128) }])), []);
});

test('rule 1: keys (tariff id, supplier id, discount codes, ranges, profile)', () => {
  refused(doc((d) => { d.tariff.id = '-bad'; }), 'tariff.id', 'key');
  refused(doc((d) => { d.supplier.id = 'a b'; }), 'supplier.id', 'key');
  refused(doc((d) => { d.discountCodes[0].id = 'a b'; }), 'discountCodes[0]', 'key');
  refused(withProduct({ profile: 'x y' }), 'profile', 'key');
  refused(doc((d) => { d.tariff.version = 'v'.repeat(33); }), 'tariff.version', '32');
  assert.deepEqual(errorsOf(doc((d) => { d.tariff.id = 'Acme.Outdoor-2026'; })), []);
});

// ---- rule 2: references
test('rule 2: blocks in use, products in ranges and accepts', () => {
  refused(withProduct({ use: ['nope'] }), 'products.p.use[0]', "unknown block 'nope'");
  refused(doc((d) => { d.ranges = [{ id: 'r', label: 'R', products: ['zzz'] }]; }), 'ranges[0].products[0]', "unknown product 'zzz'");
  refused(withProduct({ components: [{ id: 'c', accepts: ['zzz'] }] }), 'components[0].accepts[0]', "unknown product 'zzz'");
});

test('rule 2: tables and columns in functions and valuesFrom', () => {
  refused(withProduct({ computed: [{ id: 'x', expr: 'grid(nope, 1)' }] }), 'computed[0].expr', "unknown table 'nope'");
  const tables = (d) => {
    d.tables = {
      g: { type: 'grid', axes: [{ id: 'a', values: [1, 2] }], values: ['1.00', '2.00'] },
      r: { type: 'rows', columns: [{ id: 'ref', type: 'text' }, { id: 'n', type: 'number' }], key: 'ref', rows: [['a', 1]] },
    };
  };
  refused(withProduct({ computed: [{ id: 'x', expr: 'lookup(r, width, zzz)' }] }, tables), 'computed[0].expr', "no column 'zzz'");
  refused(withProduct({ computed: [{ id: 'x', expr: 'lookup(g, width, n)' }] }, tables), 'computed[0].expr', 'not a rows table');
  refused(withProduct({ computed: [{ id: 'x', expr: 'grid(r, width)' }] }, tables), 'computed[0].expr', 'not a grid');
  refused(withProduct({ computed: [{ id: 'x', expr: 'grid(g, 1, 2)' }] }, tables), 'computed[0].expr', '1 axis');
  refused(withProduct({ computed: [{ id: 'x', expr: 'has(g, 1)' }] }, tables), 'computed[0].expr', 'not a rows table');
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', valuesFrom: { table: 'nope', id: 'ref' } }] }, tables), 'valuesFrom.table', 'unknown table');
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', valuesFrom: { table: 'r', id: 'zzz' } }] }, tables), 'valuesFrom.id', "no column 'zzz'");
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', valuesFrom: { table: 'r', id: 'ref', label: 'zzz' } }] }, tables), 'valuesFrom.label', "no column 'zzz'");
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', valuesFrom: { table: 'g', id: 'ref' } }] }, tables), 'valuesFrom.table', 'not a rows table');
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', valuesFrom: { table: 'r' } }] }, tables), 'valuesFrom.id', 'required');
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', valuesFrom: { table: 'r', id: 'ref', where: 'row.zzz == 1' } }] }, tables), 'valuesFrom.where', "no column 'zzz'");
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', valuesFrom: { table: 'r', id: 'n' } }] }, (d) => { tables(d); d.tables.r.rows.push(['b', 1]); }), 'tables.r.rows[1]', 'given by two rows');
});

test('rule 2: groups, discount codes, line ids in percent, components, bind and on', () => {
  refused(withProduct({ properties: [{ id: 'a', type: 'number', group: 'g' }] }), 'properties[0].group', "unknown group 'g'");
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', price: '1', discountCode: 'zzz' }] }), 'discountCode', "unknown discount code 'zzz'");
  refused(doc((d) => { d.tariff.defaultDiscountCode = 'zzz'; }), 'defaultDiscountCode', 'unknown');
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', price: '1' }, { id: 'pct', price: { percent: 5, of: ['zzz'] } }] }), 'price.of[0]', "unknown line 'zzz'");
  refused(withProduct({ computed: [{ id: 'x', expr: 'count(zzz)' }] }), 'computed[0].expr', "unknown component 'zzz'");
  refused(withProduct({ computed: [{ id: 'x', expr: 'zzz.width' }] }), 'computed[0].expr', "unknown name 'zzz'");
  refused(withProduct({ rules: [{ id: 'r', when: 'true', effect: 'info', message: 'm', on: 'zzz' }] }), 'rules[0].on', 'unknown');
  const comp = (bindKey) => withProduct({ components: [{ id: 'c', accepts: ['q'], bind: { [bindKey]: { expr: '1' } } }] }, (d) => {
    d.products.q = { label: 'Q', properties: [{ id: 'w', type: 'number' }], lines: [{ id: 'base', price: '1' }] };
  });
  refused(comp('zzz'), 'bind.zzz', "no product accepted by 'c' has a property 'zzz'");
  assert.deepEqual(errorsOf(comp('w')), []);
});

// ---- rule 3: expressions
test('rule 3: expressions parse, names resolve, functions exist with the right arity', () => {
  refused(withProduct({ computed: [{ id: 'x', expr: '1 +' }] }), 'computed[0].expr', 'expression');
  refused(withProduct({ computed: [{ id: 'x', expr: 'nothing + 1' }] }), 'computed[0].expr', "unknown name 'nothing'");
  refused(withProduct({ computed: [{ id: 'x', expr: 'frobnicate(1)' }] }), 'computed[0].expr', "unknown function 'frobnicate'");
  refused(withProduct({ computed: [{ id: 'x', expr: 'abs(1, 2)' }] }), 'computed[0].expr', 'abs() takes 1');
  refused(withProduct({ computed: [{ id: 'x', expr: 'min()' }] }), 'computed[0].expr', 'min() takes at least 1');
  refused(withProduct({ computed: [{ id: 'x', expr: 'round(1, 2, 3, 4)' }] }), 'computed[0].expr', 'round() takes 1 to 3');
  refused(withProduct({ computed: [{ id: 'x', expr: 'isnull(1)' }] }), 'computed[0].expr', "unknown function 'isnull'");
  refused(withProduct({ computed: [{ id: 'x', expr: 'isNull(1)' }] }), 'computed[0].expr', 'unexpected character'); // names are lower-case (8.2)
  refused(withProduct({ computed: [{ id: 'x', expr: 'width.k' }] }), 'computed[0].expr', 'not a choice');
  refused(withProduct({ computed: [{ id: 'x', expr: 'row.k' }] }), 'computed[0].expr', "'row'");
  refused(withProduct({ computed: [{ id: 'x', expr: 'width in width' }] }), 'computed[0].expr', 'list');
  refused(withProduct({ computed: [{ id: 'x', expr: { op: '~', args: [1, 2] } }] }), 'computed[0].expr', 'operator');
  refused(withProduct({ rules: [{ id: 'r', when: 'zzz', effect: 'info', message: 'm' }] }), 'rules[0].when', 'unknown name');
  refused(withProduct({ properties: [{ id: 'a', type: 'number', min: 'zzz' }] }), 'properties[0].min', 'unknown name');
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', price: { rate: '1', quantity: 'zzz' } }] }), 'price.quantity', 'unknown name');
  refused(withProduct({ orderCode: 'X-{zzz}' }), 'orderCode', 'placeholder {zzz}');
  refused(withProduct({ rules: [{ id: 'r', when: 'true', effect: 'info', message: { en: 'a {zzz.y}' } }] }), 'rules[0].message.en', 'placeholder');
  refused(withProduct({ visual: { a: 'zzz' } }), 'visual.a', 'unknown name');
  refused(withProduct({ visual: { a: 'plain text' } }), 'visual.a', 'expression'); // strings in visual are expressions
});

test('rule 3: c.name must resolve in a product accepted by c; parent.name is not checked', () => {
  const mk = (expr) => withProduct({ computed: [{ id: 'x', expr }], components: [{ id: 'c', accepts: ['q'] }] }, (d) => {
    d.products.q = { label: 'Q', properties: [{ id: 'w', type: 'number' }], lines: [{ id: 'base', price: '1' }], computed: [{ id: 'y', expr: 'parent.anything_at_all' }] };
  });
  assert.deepEqual(errorsOf(mk('c.w')), []);
  assert.deepEqual(errorsOf(mk('c.y')), []);
  refused(mk('c.zzz'), 'computed[0].expr', 'does not resolve in any product accepted');
  refused(mk('c'), 'computed[0].expr', 'is a component');
});

test('rule 3: p.k needs a data entry somewhere', () => {
  const mk = (k) => withProduct({ properties: [{ id: 'c', type: 'choice', values: [{ id: 'a', data: { torque: 1 } }] }], computed: [{ id: 'x', expr: `c.${k}` }] });
  assert.deepEqual(errorsOf(mk('torque')), []);
  assert.deepEqual(errorsOf(mk('code')), []);
  assert.deepEqual(errorsOf(mk('label')), []);
  refused(mk('nothing'), 'computed[0].expr', 'no value of');
});

// ---- rule 4: cycles
test('rule 4: use chains are not circular', () => {
  const d = doc((x) => {
    x.blocks = { a: { use: ['b'] }, b: { use: ['a'] } };
    x.products.p.use = ['a'];
  });
  refused(d, 'use', 'circular');
  refused(doc((x) => { x.blocks = { a: { use: ['a'] } }; x.products.p.use = ['a']; }), 'blocks.a.use[0]', 'circular');
});

test('rule 4: computed values do not depend on themselves', () => {
  refused(withProduct({ computed: [{ id: 'a', expr: 'a + 1' }] }), 'computed[0]', 'depends on itself');
  refused(withProduct({ computed: [{ id: 'a', expr: 'b + 1' }, { id: 'b', expr: 'a + 1' }] }), 'computed', 'depends on itself');
});

test('rule 4: a product does not contain itself, directly or indirectly', () => {
  refused(withProduct({ components: [{ id: 'c', accepts: ['p'] }] }), 'components[0].accepts', 'circular containment');
  const d = doc((x) => {
    x.products.p.components = [{ id: 'c', accepts: ['q'] }];
    x.products.q = { label: 'Q', components: [{ id: 'd', accepts: ['p'] }], lines: [{ id: 'base', price: '1' }] };
  });
  refused(d, 'accepts', 'circular containment: ');
});

// ---- rule 5: property definitions of a parent do not read c.name
test('rule 5: property definitions do not read component values (directly or through computed values)', () => {
  const kids = (d) => {
    d.products.q = { label: 'Q', properties: [{ id: 'w', type: 'number' }], lines: [{ id: 'base', price: '1' }] };
  };
  const mk = (prop, computed = []) => withProduct({ components: [{ id: 'c', accepts: ['q'] }], properties: [{ id: 'a', type: 'number' }, prop], computed }, kids);
  refused(mk({ id: 'b', type: 'number', visibleWhen: 'c.w > 1' }), 'visibleWhen', 'component value');
  refused(mk({ id: 'b', type: 'number', max: 'c.w' }), '.max', 'component value');
  refused(mk({ id: 'b', type: 'number', default: { expr: 'c.w' } }), 'default', 'component value');
  refused(mk({ id: 'b', type: 'boolean', required: 'c.w > 1' }), 'required', 'component value');
  refused(mk({ id: 'b', type: 'choice', values: [{ id: 'x', allowedWhen: 'c.w > 1' }] }), 'allowedWhen', 'component value');
  refused(mk({ id: 'b', type: 'number', visibleWhen: 'cw > 1' }, [{ id: 'cw', expr: 'c.w' }]), 'visibleWhen', 'component value');
  // count and present are allowed; rules, lines, orderCode and visual may read c.name
  assert.deepEqual(errorsOf(mk({ id: 'b', type: 'number', visibleWhen: 'present(c) and count(c) > 0' })), []);
  assert.deepEqual(
    errorsOf(withProduct({ components: [{ id: 'c', accepts: ['q'] }], rules: [{ id: 'r', when: 'c.w > 1', effect: 'info', message: 'm' }], lines: [{ id: 'base', price: 'c.w' }], orderCode: 'X{c.w}', visual: { w: 'c.w' } }, kids)),
    [],
  );
});

// ---- rule 6: order-stage properties
test('rule 6: a customer-visible line does not read an order-stage property', () => {
  const props = [{ id: 'side', type: 'choice', stage: 'order', values: [{ id: 'l' }, { id: 'r' }] }];
  const prod = (line, more = {}) => withProduct({ properties: [...props, { id: 'width', type: 'number' }], lines: [{ id: 'base', kind: 'base', price: '1' }, line], ...more });
  refused(prod({ id: 'x', price: "if side == 'l' then 5 else 0" }), 'lines[1]', 'order-stage property');
  refused(prod({ id: 'x', when: "side == 'l'", price: '5' }), 'lines[1]', 'order-stage property');
  refused(prod({ id: 'x', price: 'g' }, { computed: [{ id: 'g', expr: "if side == 'l' then 5 else 0" }] }), 'lines[1]', 'order-stage property');
  assert.deepEqual(errorsOf(prod({ id: 'x', visibility: 'dealer', when: "side == 'l'", price: '5' })), []);
  // a property that produces customer lines may not be order-stage itself
  refused(withProduct({ properties: [{ id: 'pal', type: 'boolean', stage: 'order', price: '5' }] }), 'properties[0]', 'order-stage');
  assert.deepEqual(errorsOf(withProduct({ properties: [{ id: 'pal', type: 'boolean', stage: 'order', lineVisibility: 'dealer', price: '5' }] })), []);
  // a quote property whose price reads an order-stage property
  refused(withProduct({ properties: [...props, { id: 'b', type: 'boolean', price: "if side == 'l' then 5 else 6" }] }), 'properties[1]', 'order-stage property');
});

// ---- rule 7: both price and priced values
test('rule 7: a property does not have its own price and priced values', () => {
  refused(withProduct({ properties: [{ id: 'c', type: 'choice', price: '1', values: [{ id: 'a', price: '2' }] }] }), 'properties[0]', 'own price and priced values');
  assert.deepEqual(errorsOf(withProduct({ properties: [{ id: 'c', type: 'choice', price: '1', values: [{ id: 'a' }] }] })), []);
});

// ---- rule 8: discount codes
test('rule 8: every line that can be produced has a discount code', () => {
  const noDefault = (members) => withProduct(members, (d) => { delete d.tariff.defaultDiscountCode; });
  refused(noDefault({}), 'lines[0]', 'no discount code');
  assert.deepEqual(errorsOf(noDefault({ discountCode: 'std' })), []);
  assert.deepEqual(errorsOf(noDefault({ lines: [{ id: 'base', price: '1', discountCode: 'std' }] })), []);
  refused(noDefault({ properties: [{ id: 'o', type: 'boolean', price: '1' }], lines: [{ id: 'base', price: '1', discountCode: 'std' }] }), 'properties[0]', 'no discount code');
  assert.deepEqual(errorsOf(noDefault({ properties: [{ id: 'o', type: 'boolean', discountCode: 'std', price: '1' }], lines: [{ id: 'base', price: '1', discountCode: 'std' }] })), []);
  refused(noDefault({ properties: [{ id: 'o', type: 'choice', values: [{ id: 'a', price: '1' }] }], lines: [{ id: 'base', price: '1', discountCode: 'std' }] }), 'values[0]', 'no discount code');
  assert.deepEqual(errorsOf(noDefault({ properties: [{ id: 'o', type: 'choice', values: [{ id: 'a', price: '1', discountCode: 'std' }] }], lines: [{ id: 'base', price: '1', discountCode: 'std' }] })), []);
});

// ---- rule 9: tables
test('rule 9: table shapes', () => {
  const grid = (g) => doc((d) => { d.tables = { g }; });
  const rows = (r) => doc((d) => { d.tables = { r }; });
  const G = { type: 'grid', axes: [{ id: 'a', values: [1, 2] }, { id: 'b', values: [1, 2, 3] }], values: [[1, 2, 3], [4, 5, null]] };
  assert.deepEqual(errorsOf(grid(G)), []);
  refused(grid({ ...G, axes: [{ id: 'a', values: [2, 1] }, G.axes[1]] }), 'axes[0].values', 'strictly increasing');
  refused(grid({ ...G, axes: [{ id: 'a', values: [1, 1] }, G.axes[1]] }), 'axes[0].values', 'strictly increasing');
  refused(grid({ ...G, values: [[1, 2, 3]] }), 'tables.g.values', 'axis');
  refused(grid({ ...G, values: [[1, 2], [4, 5]] }), 'values[0]', 'axis');
  refused(grid({ ...G, values: [[1, 2, 'x'], [4, 5, 6]] }), 'values[0][2]', 'cell');
  refused(grid({ type: 'grid', axes: [], values: [] }), 'axes', 'one to 8');
  // more than two axes, and a text axis (section 7.1)
  const G3 = { type: 'grid',
    axes: [{ id: 'op', type: 'text', values: ['strap', 'radio'] }, { id: 'a', values: [1, 2] }, { id: 'b', values: [1, 2, 3] }],
    values: [[[1, 2, 3], [4, 5, 6]], [[7, 8, 9], [10, 11, null]]] };
  assert.deepEqual(errorsOf(grid(G3)), []);
  refused(grid({ ...G3, values: [[[1, 2, 3], [4, 5, 6]]] }), 'tables.g.values', 'axis');
  refused(grid({ ...G3, values: [[[1, 2, 3], [4, 5]], [[7, 8, 9], [10, 11, null]]] }), 'values[0][1]', 'axis');
  refused(grid({ ...G3, axes: [{ id: 'op', type: 'text', values: ['strap', 'strap'] }, G3.axes[1], G3.axes[2]] }), 'axes[0].values', 'distinct');
  refused(grid({ ...G3, axes: [{ id: 'op', type: 'text', values: ['strap', 1] }, G3.axes[1], G3.axes[2]] }), 'axes[0].values', 'texts');
  refused(grid({ ...G3, axes: [{ id: 'op', type: 'text', values: ['strap', 'radio'], lookup: 'ceil' }, G3.axes[1], G3.axes[2]] }), 'axes[0].lookup', 'exact');
  refused(grid({ ...G3, axes: [{ id: 'op', type: 'date', values: ['strap', 'radio'] }, G3.axes[1], G3.axes[2]] }), 'axes[0].type', 'number');
  refused(grid({ ...G, axes: [{ id: 'a', values: [1, 2], lookup: 'near' }, G.axes[1]] }), 'lookup', 'ceil');
  refused(grid({ type: 'grid', axes: [{ id: 'a', values: [1, 2] }], values: [['1.00'], ['2.00']] }), 'values[0]', 'cell');
  const R = { type: 'rows', columns: [{ id: 'ref', type: 'text' }, { id: 'n', type: 'number' }, { id: 'ok', type: 'boolean' }], key: 'ref', rows: [['a', 1, true], ['b', '2.5', null]] };
  assert.deepEqual(errorsOf(rows(R)), []);
  refused(rows({ ...R, rows: [['a', 1]] }), 'rows[0]', 'cell');
  refused(rows({ ...R, rows: [['a', 'x', true]] }), 'rows[0][1]', "type 'number'");
  refused(rows({ ...R, rows: [['a', 1, 'yes']] }), 'rows[0][2]', "type 'boolean'");
  refused(rows({ ...R, rows: [[1, 1, true]] }), 'rows[0][0]', "type 'text'");
  refused(rows({ ...R, rows: [['a', 1, true], ['a', 2, true]] }), 'rows[1][0]', 'duplicate key');
  refused(rows({ ...R, rows: [[null, 1, true]] }), 'rows[0][0]', 'null');
  refused(rows({ ...R, key: 'zzz' }), 'key', 'does not exist');
  const { key, ...noKey } = R;
  refused(rows(noKey), 'key', 'required');
  refused(rows({ ...R, columns: [{ id: 'ref', type: 'text' }, { id: 'ref', type: 'number' }, R.columns[2]] }), 'columns[1].id', 'duplicate');
  refused(rows({ ...R, columns: [{ id: 'ref', type: 'date' }, R.columns[1], R.columns[2]] }), 'columns[0].type', 'text');
  refused(grid({ type: 'pie' }), 'type', 'grid');
});

// ---- other structure checks, defaults and warnings
test('structure: document members, enums and forms', () => {
  refused(doc((d) => { d.oqf = '9'; }), 'oqf', '0.1');
  refused(doc((d) => { delete d.supplier; }), 'supplier', 'required');
  refused(doc((d) => { delete d.supplier.name; }), 'supplier.name', 'required');
  refused(doc((d) => { d.tariff.currency = 'euro'; }), 'currency', 'ISO');
  refused(doc((d) => { delete d.products; }), 'products', 'required');
  refused(doc((d) => { d.tariff.rounding = { step: '0', mode: 'half-up' }; }), 'rounding.step', 'greater than zero');
  refused(doc((d) => { d.tariff.rounding = { step: '0.01', mode: 'sideways' }; }), 'rounding.mode', 'half-up');
  refused(withProduct({ properties: [{ id: 'a', type: 'colour' }] }), 'type', 'choice');
  refused(withProduct({ properties: [{ id: 'a', type: 'choice' }] }), 'properties[0]', 'exactly one');
  refused(withProduct({ properties: [{ id: 'a', type: 'choice', values: [], valuesFrom: { table: 't', id: 'x' } }] }), 'properties[0]', 'exactly one');
  refused(withProduct({ rules: [{ id: 'r', when: 'true', effect: 'explode', message: 'm' }] }), 'effect', 'forbid');
  refused(withProduct({ lines: [{ id: 'base', kind: 'weird', price: '1' }] }), 'kind', 'base');
  refused(withProduct({ lines: [{ id: 'base', visibility: 'me', price: '1' }] }), 'visibility', 'customer');
  refused(withProduct({ properties: [{ id: 'a', type: 'boolean', lineVisibility: 'x' }] }), 'lineVisibility', 'customer');
  refused(withProduct({ properties: [{ id: 'a', type: 'number', stage: 'later' }] }), 'stage', 'quote');
  refused(withProduct({ lines: [{ id: 'base', price: { amount: '1', rate: '2', quantity: '1' } }] }), 'price', 'exactly one');
  refused(withProduct({ lines: [{ id: 'base', price: { rate: '2' } }] }), 'quantity', 'needs');
  refused(withProduct({ lines: [{ id: 'base', price: { percent: 5 } }] }), 'of', 'base');
  refused(withProduct({ lines: [{ id: 'base', price: { grid: 'zzz', at: ['1'] } }] }), 'grid', 'unknown table');
  refused(withProduct({ lines: [{ id: 'base', kind: 'base', price: { percent: 5, of: 'base' } }] }), 'of', 'base');
  refused(withProduct({ lines: [{ id: 'a', kind: 'fee', price: { percent: 5, of: ['b'] } }, { id: 'b', kind: 'fee', price: '1' }] }), 'of[0]', 'does not come before');
  refused(withProduct({ lines: [{ id: 'a', kind: 'eco', scheme: 'FR-DEEE', price: '1' }, { id: 'b', kind: 'base', price: { percent: 5, of: ['a'] } }] }), 'of[0]', 'does not come before'); // result order: base lines first
  assert.deepEqual(errorsOf(withProduct({ lines: [{ id: 'a', kind: 'eco', scheme: 'FR-DEEE', price: { percent: 5, of: ['b'] } }, { id: 'b', kind: 'base', price: '1' }] })), []);
  refused(withProduct({ components: [{ id: 'c', accepts: ['p'], presentWhen: 'true', max: 2 }] }), 'max', 'MUST be 1');
  refused(withProduct({ components: [{ id: 'c', accepts: [] }] }), 'accepts', 'non-empty');
  refused(withProduct({ properties: [{ id: 'a', type: 'number', default: { first: true } }] }), 'default', "choice");
  refused(withProduct({ properties: [{ id: 'a', type: 'number', default: { value: 1, expr: '2' } }] }), 'default', 'exactly one');
  refused(withProduct({ constants: { x: { a: 1 } } }), 'constants.x', 'scalar');
  assert.deepEqual(errorsOf(withProduct({ constants: { x: 1e30, y: 1e-7 } })), []); // an exponent is allowed (2.2)
  refused(withProduct({ properties: [{ id: 'a', type: 'number', media: [{ path: 'x.jpg', role: 'poster' }] }] }), 'media[0].role', 'photo');
  refused(doc((d) => { d.blocks = { b: { label: 'x' } }; }), 'blocks.b.label', 'block cannot');
  refused(withProduct({ label: { en: 12 } }), 'label.en', 'string');
});

test('warnings: a property reading a property declared after it; unused block; missing product label', () => {
  const v = validateTariff(withProduct({ properties: [{ id: 'a', type: 'number', visibleWhen: 'b > 1' }, { id: 'b', type: 'number' }] }));
  assert.equal(v.valid, true);
  assert.ok(v.warnings.some((w) => w.path.includes('properties[0].visibleWhen') && w.message.includes("'b'")), fmt(v.warnings));
  // through a computed value
  const v2 = validateTariff(withProduct({ properties: [{ id: 'a', type: 'number', visibleWhen: 'cb > 1' }, { id: 'b', type: 'number' }], computed: [{ id: 'cb', expr: 'b' }] }));
  assert.ok(v2.warnings.some((w) => w.message.includes("'b'")));
  assert.deepEqual(validateTariff(withProduct({ properties: [{ id: 'b', type: 'number' }, { id: 'a', type: 'number', visibleWhen: 'b > 1' }] })).warnings, []);
  const v3 = validateTariff(doc((d) => { d.blocks = { unused: { constants: { x: 1 } } }; delete d.products.p.label; }));
  assert.ok(v3.warnings.some((w) => w.path === 'blocks.unused'));
  assert.ok(v3.warnings.some((w) => w.path.endsWith('.label')));
});

test('a block is checked in the context of the products that use it', () => {
  const d = doc((x) => {
    x.blocks = { b: { computed: [{ id: 'twice', expr: 'width * 2' }] } };
    x.products.p.use = ['b'];
  });
  assert.deepEqual(errorsOf(d), []);
  d.products.p.properties = [];
  refused(d, 'blocks.b.computed[0].expr', "unknown name 'width'");
});

test('validation is memoised and never throws on garbage', () => {
  for (const junk of [null, 5, [], {}, { products: 3 }, { oqf: '0.1', products: { p: 5 } }, { products: { p: { use: 'x', properties: 'y' } } }]) {
    const v = validateTariff(junk);
    assert.equal(v.valid, false);
  }
});

test('structure: members the schema does not know are refused (additionalProperties: false)', () => {
  refused(doc((d) => { d.extra = 1; }), 'extra', "unknown member 'extra'");
  refused(doc((d) => { d.tariff.colour = 1; }), 'tariff.colour', 'unknown member');
  refused(doc((d) => { d.supplier.fax = 1; }), 'supplier.fax', 'unknown member');
  refused(withProduct({ colour: 1 }), 'products.p.colour', 'unknown member');
  refused(withProduct({ properties: [{ id: 'a', type: 'number', values: [] }] }), 'properties[0].values', 'unknown member'); // `values` is for choices
  refused(withProduct({ properties: [{ id: 'a', type: 'boolean', min: 1 }] }), 'properties[0].min', 'unknown member');
  refused(withProduct({ lines: [{ id: 'base', price: '1', colour: 1 }] }), 'lines[0].colour', 'unknown member');
  refused(withProduct({ lines: [{ id: 'base', price: { amount: '1', unit: 'MTK' } }] }), 'price.unit', 'unknown member');
  refused(doc((d) => { d.blocks = { b: { orderCode: 'x' } }; }), 'blocks.b.orderCode', 'block cannot');
  refused(doc((d) => { d.tables = { g: { type: 'grid', axes: [{ id: 'a', values: [1], x: 1 }], values: ['1'] } }; }), 'axes[0].x', 'unknown member');
  refused(withProduct({ computed: [{ id: 'x', expr: { lit: 1, extra: 2 } }] }), 'computed[0].expr', 'unexpected member');
});

// ---- section 10.1: combination rules
test('10.1 a rule has exactly one of when and combination; the combination is well formed', () => {
  const P = (rule, extra) => withProduct({
    properties: [
      { id: 'a', type: 'choice', values: [{ id: 'x' }, { id: 'y' }] },
      { id: 'b', type: 'choice', values: [{ id: 'u' }, { id: 'v' }] },
    ],
    rules: [{ id: 'r', effect: 'forbid', message: 'no', ...rule }],
  }, extra);
  assert.deepEqual(errorsOf(P({ combination: { of: ['a', 'b'], forbidden: [['x', 'v']] } })), []);
  assert.deepEqual(errorsOf(P({ combination: { of: ['a', 'b'], allowed: [['x', 'u'], ['y', null]] } })), []);
  refused(P({}), 'rules[0]', 'exactly one');
  refused(P({ when: 'true', combination: { of: ['a', 'b'], forbidden: [] } }), 'rules[0]', 'exactly one');
  refused(P({ combination: { of: ['a'], forbidden: [] } }), 'combination.of', 'two or more');
  refused(P({ combination: { of: ['a', 'a'], forbidden: [] } }), 'combination.of', 'distinct');
  refused(P({ combination: { of: ['a', 'b'] } }), 'combination', 'exactly one');
  refused(P({ combination: { of: ['a', 'b'], allowed: [], forbidden: [] } }), 'combination', 'exactly one');
  refused(P({ combination: { of: ['a', 'b'], forbidden: [['x']] } }), 'forbidden[0]', 'tuple');
  refused(P({ combination: { of: ['a', 'zz'], forbidden: [['x', 'v']] } }), 'combination.of[1]', "unknown property 'zz'");
});
