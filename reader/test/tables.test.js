import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from '../src/decimal.js';
import { checkTableShape, compileTable, findRow, gridCell, rowCell, rowObject } from '../src/tables.js';

const D = (s) => Decimal.parse(String(s));
const grid2 = (lookups = ['ceil', 'ceil']) => compileTable({ type: 'grid',
  axes: [{ id: 'h', values: [1000, 1500, 2000], lookup: lookups[0] }, { id: 'w', values: [800, 1200, 1600], lookup: lookups[1] }],
  values: [['120.00', '150.00', '185.00'], ['140.00', '176.00', '214.00'], ['163.00', '204.00', null]] });
const cell = (g, ...a) => gridCell(g, a.map((x) => (x === null || typeof x === 'string' ? x : D(x))))?.toString() ?? null;

test('7.1 lookup ceil (default): the smallest axis value >= x, no extrapolation', () => {
  const g = grid2();
  assert.equal(cell(g, 1000, 800), '120');
  assert.equal(cell(g, 1001, 800), '140');
  assert.equal(cell(g, 1, 1), '120');
  assert.equal(cell(g, 2000, 1200), '204');
  assert.equal(cell(g, 2001, 800), null);
  assert.equal(cell(g, 1000, 1601), null);
  assert.equal(cell(g, 2000, 1600), null); // empty cell
  assert.equal(gridCell(g, [D('1500.5'), D(800)]).toString(), '163');
  const dflt = compileTable({ type: 'grid', axes: [{ id: 'a', values: [10, 20] }], values: ['1.5', '2.5'] });
  assert.equal(dflt.axes[0].lookup, 'ceil');
});

test('7.1 lookup floor: the largest axis value <= x', () => {
  const g = grid2(['floor', 'floor']);
  assert.equal(cell(g, 1500, 1200), '176');
  assert.equal(cell(g, 1999, 1599), '176');
  assert.equal(cell(g, 3000, 3000), null); // floor 2000 x 1600 is the empty cell
  assert.equal(cell(g, 999, 800), null);
  assert.equal(cell(g, 1000, 799), null);
  assert.equal(cell(g, 2500, 1600), null); // [2000][1600] is empty
});

test('7.1 lookup exact: the axis value equal to x', () => {
  const g = grid2(['exact', 'exact']);
  assert.equal(cell(g, 1500, 1200), '176');
  assert.equal(cell(g, 1500, 1201), null);
  assert.equal(gridCell(g, [D('1500.0'), D(1200)]).toString(), '176');
  const mixed = grid2(['exact', 'ceil']);
  assert.equal(cell(mixed, 1500, 1000), '176');
  assert.equal(cell(mixed, 1499, 1000), null);
});

test('7.1 one axis, arguments not numbers, wrong argument count', () => {
  const g = compileTable({ type: 'grid', axes: [{ id: 'a', values: [10, 20] }], values: ['1.5', null] });
  assert.equal(cell(g, 5), '1.5');
  assert.equal(cell(g, 15), null);
  assert.equal(cell(g, 'x'), null);
  assert.equal(cell(g, null), null);
  assert.equal(cell(g, 5, 5), null);
  assert.equal(gridCell(grid2(), [D(1000)]), null);
});

test('7.1 cells may be JSON numbers or decimal strings', () => {
  const g = compileTable({ type: 'grid', axes: [{ id: 'a', values: ['10', 20.5] }], values: [3, '4.25'] });
  assert.equal(gridCell(g, [D('20.5')]).toString(), '4.25');
  assert.equal(cell(g, 10), '3');
});

test('7.2 rows: key lookup with the rule of ==, typed cells, columns', () => {
  const t = compileTable({ type: 'rows', columns: [{ id: 'k', type: 'number' }, { id: 'name', type: 'text' }, { id: 'ok', type: 'boolean' }], key: 'k',
    rows: [[1, 'one', true], ['2.50', 'two and half', null]] });
  assert.deepEqual(findRow(t, D(1)).slice(1), ['one', true]);
  assert.equal(findRow(t, D('1.0')) !== null, true);
  assert.equal(findRow(t, D('2.5'))[1], 'two and half');
  assert.equal(findRow(t, '1'), null); // text does not equal number
  assert.equal(findRow(t, D(3)), null);
  assert.equal(findRow(t, null), null);
  assert.equal(rowCell(t, findRow(t, D(1)), 'ok'), true);
  assert.equal(rowCell(t, findRow(t, D('2.5')), 'ok'), null);
  assert.equal(rowCell(t, findRow(t, D(1)), 'zzz'), undefined);
  const o = rowObject(t, findRow(t, D('2.5')));
  assert.equal(o.k.toString(), '2.5');
  assert.equal(o.name, 'two and half');
});

test('15 rule 9 shape checks return a path and a message', () => {
  const errs = checkTableShape({ type: 'rows', columns: [{ id: 'a', type: 'text' }], key: 'a', rows: [['x'], ['x']] }, 'tables.t');
  assert.deepEqual(errs.map((e) => e.path), ['tables.t.rows[1][0]']);
  assert.deepEqual(checkTableShape(null, 'tables.t').length, 1);
});

test('7.1 more than two axes; a text axis is found by equality only', () => {
  // operation (text) x height x width
  const g = compileTable({ type: 'grid',
    axes: [{ id: 'op', type: 'text', values: ['strap', 'radio'] }, { id: 'h', values: [1000, 2000] }, { id: 'w', values: [800, 1200, 1600], lookup: 'ceil' }],
    values: [[['100', '110', '120'], ['130', '140', '150']], [['200', '210', '220'], ['230', '240', null]]] });
  assert.equal(cell(g, 'strap', 1000, 800), '100');
  assert.equal(cell(g, 'strap', 1500, 900), '140');   // height 1500 -> 2000, width 900 -> 1200
  assert.equal(cell(g, 'radio', 1000, 1600), '220');
  assert.equal(cell(g, 'radio', 2000, 1600), null);   // empty cell
  assert.equal(cell(g, 'solar', 1000, 800), null);    // not a value of the text axis
  assert.equal(cell(g, 'Strap', 1000, 800), null);    // case-sensitive
  assert.equal(cell(g, 1, 1000, 800), null);          // a number where a text is expected
  assert.equal(cell(g, 'strap', 'x', 800), null);     // a text where a number is expected
  assert.equal(cell(g, 'strap', 1000), null);         // one argument per axis
  // four axes
  const g4 = compileTable({ type: 'grid',
    axes: [{ id: 'a', values: [1, 2] }, { id: 'b', values: [1, 2] }, { id: 'c', values: [1, 2] }, { id: 'd', values: [1, 2] }],
    values: [[[[1, 2], [3, 4]], [[5, 6], [7, 8]]], [[[9, 10], [11, 12]], [[13, 14], [15, 16]]]] });
  assert.equal(cell(g4, 1, 1, 1, 1), '1');
  assert.equal(cell(g4, 2, 1, 2, 1), '11');
  assert.equal(cell(g4, 2, 2, 2, 2), '16');
});
