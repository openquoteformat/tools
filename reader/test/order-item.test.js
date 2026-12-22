// 0.3 corrections B3: orderItem makes an ordered item that the supplier, who has no conditions, accepts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkOrder, orderItem, OrderError } from '../src/index.js';
import { load, orderFor, tariffDoc } from './corrections-helpers.js';

const cond = (...restrictions) => ({ oqf: '0.3', supplier: 's', codes: { std: { discounts: ['40'], coefficient: '2' } }, restrictions });
const restrict = (target, mode, extra) => ({ id: 'r', target, mode, ...extra });
/** The order made of what `orderItem` gives is accepted. */
function accepted(t, made) {
  const order = orderFor(t);
  order.items[0] = { line: 1, ...made };
  assert.deepEqual(checkOrder(t, order).issues, []);
}

test('a warning on a chosen value: the item is ordered without it', () => {
  const t = load();
  const made = orderItem(t, { product: 'awning', values: { color: 'grey' } }, { conditions: cond(restrict({ property: 'color', value: 'grey' }, 'warn')) });
  assert.equal(made.input.stage, 'order');
  assert.deepEqual(made.input.values, { color: 'grey' });
  assert.equal(made.result.purchaseTotal, undefined);
  accepted(t, made);
});

test('a blocked default: the value the dealer saw is written in the input', () => {
  const t = load();
  const given = { product: 'awning' };
  const made = orderItem(t, given, { conditions: cond(restrict({ property: 'color', value: 'white' }, 'block')) });
  assert.deepEqual(made.input.values, { color: 'grey' });
  assert.deepEqual(given, { product: 'awning' }, 'the input given is not modified');
  accepted(t, made);
});

test('a blocked default with no other candidate: the option is left empty', () => {
  const doc = tariffDoc();
  doc.products.awning.properties[0].default = 'white';
  const t = load(doc);
  const made = orderItem(t, { product: 'awning' }, { conditions: cond(restrict({ property: 'color', value: 'white' }, 'block')) });
  assert.deepEqual(made.input.values, { color: null });
  accepted(t, made);
});

test('a hidden option whose default costs something: it is emptied, and the amounts are those the dealer saw', () => {
  const t = load();
  for (const property of ['led', 'color']) {
    const made = orderItem(t, { product: 'awning' }, { conditions: cond(restrict({ property }, 'hide')) });
    assert.equal(made.input.values[property], property === 'led' ? false : null);
    assert.equal(made.result.unitTotal, property === 'led' ? '195.00' : '235.00');
    accepted(t, made);
  }
});

test('a hidden option the tariff requires cannot be ordered: the message names it', () => {
  const doc = tariffDoc();
  doc.products.awning.properties[0].required = true;
  const t = load(doc);
  assert.throws(() => orderItem(t, { product: 'awning' }, { conditions: cond(restrict({ property: 'color' }, 'hide')) }), (e) => e instanceof OrderError && /'color'/.test(e.message) && /cannot be ordered with this restriction/.test(e.message));
});

test('a component: the value of the instance is written in its input', () => {
  const t = load();
  const made = orderItem(t, { product: 'awning' }, { conditions: cond(restrict({ product: 'motor', property: 'kind', value: 'radio' }, 'block')) });
  assert.deepEqual(made.input.components, { drive: [{ product: 'motor', values: { kind: 'wired' } }] });
  accepted(t, made);
});

test('a component placed by the user, after an instance that is not accepted', () => {
  const doc = tariffDoc();
  doc.products.awning.components = [{ id: 'drive', label: 'Drive', accepts: ['motor'], max: null }];
  const t = load(doc);
  const input = { product: 'awning', components: { drive: [{ product: 'awning' }, { product: 'motor', values: { kind: 'radio' } }, { product: 'motor', quantity: 2 }] } };
  const made = orderItem(t, input, { conditions: cond(restrict({ property: 'kind', value: 'radio' }, 'warn'), { id: 'r2', target: { property: 'color', value: 'white' }, mode: 'hide' }) });
  accepted(t, made);
  const blocked = orderItem(t, { product: 'awning', components: { drive: [{ product: 'awning' }, { product: 'motor' }] } }, { conditions: cond(restrict({ property: 'kind', value: 'radio' }, 'block')) });
  assert.deepEqual(blocked.input.components.drive, [{ product: 'awning' }, { product: 'motor', values: { kind: 'wired' } }]);
  accepted(t, blocked);
});

test('a value offered by the parent is written; a value locked by the parent that is restricted refuses the item', () => {
  const doc = tariffDoc();
  doc.products.awning.components[0].bind = { kind: { expr: "'radio'", locked: false } };
  doc.products.motor.properties[0].default = 'wired';
  const block = { conditions: cond(restrict({ property: 'kind', value: 'radio' }, 'block')) };
  const t = load(doc);
  accepted(t, orderItem(t, { product: 'awning' }, block));
  doc.products.awning.components[0].bind.kind.locked = true;
  assert.throws(() => orderItem(load(doc), { product: 'awning' }, block), (e) => e instanceof OrderError);
});

test('an item that is blocked with the restrictions is refused, with the reason', () => {
  const t = load();
  assert.throws(() => orderItem(t, { product: 'awning', values: { color: 'grey' } }, { conditions: cond(restrict({ property: 'color', value: 'grey' }, 'block', { message: 'Grey is gone.' })) }), (e) => e instanceof OrderError && /Grey is gone/.test(e.message));
});

test('without conditions, orderItem is the evaluation at the order stage', () => {
  const t = load();
  const made = orderItem(t, { product: 'awning' });
  assert.deepEqual(made.input, { product: 'awning', stage: 'order' });
  accepted(t, made);
});
