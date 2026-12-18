import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression } from '@openquoteformat/reader';
import { buildUnits, unitScope, productRanges } from '../src/index.js';
import { pkg, buildOrder, win, door, shutter } from './helpers.js';

test('an item is a unit with its line as path; its instances follow with `line/component/rank`', () => {
  const order = buildOrder([shutter(2, 'Kitchen', 3), win(1, 'Living room')]);
  const units = buildUnits(order, pkg.tariff);
  assert.deepEqual(units.map((u) => [u.path, u.level, u.product, u.parent, u.component]), [
    ['1', 'item', 'win_reno', null, null],
    ['2', 'item', 'shutter_roller', null, null],
    ['2/motor/0', 'instance', 'motor_basic', '2', 'motor'],
  ], 'in the order of the line of the order, an item before its instances');
  const [, shutterUnit, motor] = units;
  assert.equal(shutterUnit.quantity, 3);
  assert.equal(motor.mark, 'Kitchen', 'an instance carries the mark of its item');
  assert.equal(motor.line, 2);
  assert.deepEqual(motor.values, { torque: 10, brand: 'acme' });
});

test('a property that is not visible has the value null and visible false', () => {
  const [d] = buildUnits(buildOrder([door(1, 'D', { fanlight: 'none' })]), pkg.tariff);
  assert.equal(d.values.fanlight_height, null);
  assert.equal(d.visible.fanlight_height, false);
  assert.equal(d.visible.width, true);
});

test('ranges of a product: the innermost first, then the group that contains it', () => {
  const m = productRanges(pkg.tariff);
  assert.deepEqual(m.get('door_entry'), ['doors', 'all']);
  assert.deepEqual(m.get('motor_basic'), ['shutters', 'all']);
  const [, , motor] = buildUnits(buildOrder([shutter(1, 'K')]), pkg.tariff).concat([null, null]);
  assert.equal(motor, null);
});

test('the scope of a unit: properties, quantity, market, item.x, parent.x and c.x in the expression language', () => {
  const units = buildUnits(buildOrder([shutter(1, 'Kitchen', 2)]), pkg.tariff);
  const [s, m] = units;
  const ev = (text, u) => evaluateExpression(text, unitScope(u, units));
  assert.equal(ev('width', s).toString(), '1000');
  assert.equal(ev('quantity', s).toString(), '2');
  assert.equal(ev("item.product == 'shutter_roller'", s), true);
  assert.equal(ev("item.mark == 'Kitchen'", m), true);
  assert.equal(ev('item.line', m).toString(), '1');
  assert.equal(ev('motor.torque', s).toString(), '10', 'c.x reads the first instance of the component');
  assert.equal(ev('parent.width', m).toString(), '1000');
  assert.equal(ev("motor.brand == 'acme'", s), true);
  assert.equal(ev('unknown_name', s), null, 'a name that resolves nowhere is null (Part 1 section 8.4)');
  assert.equal(ev('parent.width', s), null, 'a root unit has no parent');
});
