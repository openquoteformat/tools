import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from '@openquoteformat/reader';
import { findRow } from '../src/tables.js';
import { pkg } from './helpers.js';

const find = (id, values) => findRow(pkg.factory.tables[id], values, Decimal)?.row ?? null;

test('a single key: the first row that fits', () => {
  assert.deepEqual(find('glass_code', ['dg_4_16_4'])?.[1], 'D1');
  assert.equal(find('glass_code', ['dg_acoustic_44_2']), null);
  assert.equal(find('glass_code', [null]), null);
});

test('a composite key, the key cell * (any value), special case first (Part 4 section 5.1)', () => {
  assert.equal(find('pack_code', ['multi_5', 'single'])[2], 'P5');
  assert.equal(find('pack_code', ['multi_5', 'double'])[2], 'P5');
  assert.equal(find('pack_code', ['multi_3', 'single'])[2], 'P3');
  assert.equal(find('pack_code', ['multi_3', 'double'])[2], 'P3D');
  assert.equal(find('pack_code', ['other', 'single']), null);
});

test('a key cell null fits a property with no value, and only that', () => {
  const t = { columns: [{ id: 'a', type: 'text' }, { id: 'code', type: 'text' }], key: ['a'], rows: [[null, 'NONE'], ['x', 'X']] };
  assert.equal(findRow(t, [null], Decimal).row[1], 'NONE');
  assert.equal(findRow(t, ['x'], Decimal).row[1], 'X');
  assert.equal(findRow({ ...t, rows: [['x', 'X']] }, [null], Decimal), null);
});

test('lookup ceil: the smallest row at or above the value; above the last row there is none', () => {
  assert.equal(find('width_class', [1000])[1], 'S');
  assert.equal(find('width_class', [1001])[1], 'M');
  assert.equal(find('width_class', [1200])[1], 'M');
  assert.equal(find('width_class', [2500])[1], 'L');
  assert.equal(find('width_class', [2501]), null);
  assert.equal(find('width_class', [null]), null);
});

test('lookup floor: the largest row at or below the value, whatever the order of the rows', () => {
  const t = { columns: [{ id: 'w', type: 'number', lookup: 'floor' }, { id: 'size', type: 'text' }], key: ['w'], rows: [[2500, 'L'], [1000, 'S'], [1500, 'M']] };
  assert.equal(findRow(t, [1600], Decimal).row[1], 'M');
  assert.equal(findRow(t, [1500], Decimal).row[1], 'M');
  assert.equal(findRow(t, [999], Decimal), null);
});

test('lookup: rows are tried in order, a `*` row written before the numeric rows wins at its position (section 5.1)', () => {
  const t = (rows) => ({ columns: [{ id: 'w', type: 'number', lookup: 'ceil' }, { id: 'size', type: 'text' }], key: ['w'], rows });
  assert.equal(findRow(t([['*', 'ANY'], [1000, 'S']]), [500], Decimal).row[1], 'ANY');
  assert.equal(findRow(t([[1000, 'S'], ['*', 'ANY']]), [500], Decimal).row[1], 'S');
  assert.equal(findRow(t([[1000, 'S'], ['*', 'ANY']]), [5000], Decimal).row[1], 'ANY', 'above every row: only the * row fits');
  assert.equal(findRow(t([[1500, 'M'], [1000, 'S']]), [900], Decimal).row[1], 'S', 'the ceil is the smallest, not the first');
});

test('lookup: a key that is not a number fits no numeric row (only `*`); a numeric string is a number', () => {
  const t = (rows) => ({ columns: [{ id: 'w', type: 'number', lookup: 'floor' }, { id: 'size', type: 'text' }], key: ['w'], rows });
  assert.equal(findRow(t([[1000, 'S']]), ['wide'], Decimal), null);
  assert.equal(findRow(t([[1000, 'S'], ['*', 'ANY']]), ['wide'], Decimal).row[1], 'ANY');
  assert.equal(findRow(t([[1000, 'S']]), ['1200'], Decimal).row[1], 'S');
  assert.equal(findRow(t([[1000, 'S']]), [true], Decimal), null);
});
