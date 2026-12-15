import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, validateTariff } from '../src/index.js';
import { doc, fmt } from './helpers.js';

/** A parent product `p` and a child product `k` (+ optional second child `k2`). */
function tariff({ parent = {}, child = {}, child2 }) {
  return doc((d) => {
    d.products.k = {
      label: 'K',
      properties: [{ id: 'w', type: 'number', min: 100, max: 500 }, { id: 'col', type: 'choice', values: [{ id: 'red', label: 'Red' }, { id: 'blue', label: 'Blue' }, { id: 'green', allowedWhen: 'false' }] }],
      lines: [{ id: 'base', kind: 'base', price: 'if_null(w, 0) * 2' }],
      ...child,
    };
    if (child2) d.products.k2 = { label: 'K2', lines: [{ id: 'base', kind: 'base', price: '1' }], ...child2 };
    d.products.p = { label: 'P', properties: [{ id: 'size', type: 'number' }, { id: 'flag', type: 'boolean' }, { id: 'tone', type: 'choice', values: [{ id: 'red' }, { id: 'blue' }] }], lines: [{ id: 'base', kind: 'base', price: '10' }], ...parent };
  });
}
function run(t, input) {
  const v = validateTariff(t);
  assert.deepEqual(v.errors, [], fmt(v.errors));
  return evaluate(t, { product: 'p', ...input });
}
const inst = (r, cid, i = 0) => r.components.find((c) => c.id === cid).instances[i];
const prop = (r, id) => r.properties.find((p) => p.id === id);
const comp = (extra) => ({ components: [{ id: 'c', accepts: ['k'], ...extra }] });

test('6 user-placed instances: min, max, component-count, extras ignored', () => {
  const t = tariff({ parent: comp({ min: 1, max: 2 }) });
  const none = run(t, {});
  assert.deepEqual(none.messages.map((m) => [m.code, m.on, m.severity]), [['component-count', 'c', 'error']]);
  assert.equal(none.status, 'blocked');
  const one = run(t, { components: { c: [{ product: 'k', values: { w: 200 } }] } });
  assert.deepEqual(one.messages, []);
  assert.equal(one.unitTotal, '410.00'); // 10 + 400
  const three = run(t, { components: { c: [{ product: 'k', values: { w: 100 } }, { product: 'k', values: { w: 100 } }, { product: 'k', values: { w: 100 } }] } });
  assert.equal(three.components[0].instances.length, 2);
  assert.deepEqual(three.messages.map((m) => m.code), ['component-count']);
  assert.equal(three.unitTotal, '410.00'); // 10 + 2 x 200
  // default max is 1, default min is 0
  const d = tariff({ parent: comp({}) });
  assert.deepEqual(run(d, {}).messages, []);
  assert.equal(run(d, { components: { c: [{ product: 'k' }, { product: 'k' }] } }).components[0].instances.length, 1);
  assert.equal(run(d, { components: { c: [{ product: 'k' }, { product: 'k' }] } }).messages[0].code, 'component-count');
});

test('6 a product that is not accepted is not placed; a missing product means the first accepted', () => {
  const t = tariff({ parent: { components: [{ id: 'c', accepts: ['k'], max: 3 }] }, child2: {} });
  const r = run(t, { components: { c: [{ product: 'k2' }, { values: { w: 100 } }] } });
  assert.equal(r.components[0].instances.length, 1);
  assert.equal(inst(r, 'c').product, 'k');
  assert.ok(r.ignored.includes('components.c[0]'));
});

test('6 presentWhen: the tariff decides, one instance, product from input if accepted else first', () => {
  const t = tariff({ parent: { components: [{ id: 'c', accepts: ['k', 'k2'], presentWhen: 'flag' }] }, child2: {} });
  assert.equal(run(t, {}).components[0].instances.length, 0);
  assert.equal(run(t, { components: { c: [{ product: 'k' }] } }).components[0].instances.length, 0); // input cannot force it
  assert.equal(run(t, { values: { flag: true } }).components[0].instances[0].product, 'k');
  assert.equal(run(t, { values: { flag: true }, components: { c: [{ product: 'k2' }] } }).components[0].instances[0].product, 'k2');
  assert.equal(run(t, { values: { flag: true }, components: { c: [{ product: 'zzz' }] } }).components[0].instances[0].product, 'k');
  // input values apply to the chosen instance
  const r = run(t, { values: { flag: true }, components: { c: [{ product: 'k', values: { w: 150 } }] } });
  assert.equal(prop(inst(r, 'c'), 'w').value, 150);
  // no component-count message for a tariff-decided component
  assert.deepEqual(run(tariff({ parent: { components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag' }] } }), {}).messages, []);
  // `min` MUST be 0 or absent with presentWhen (a validation error: the case that used to give no message)
  assert.throws(() => run(tariff({ parent: { components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag', min: 1 }] } }), {}), /min MUST be 0/);
  assert.equal(run(tariff({ parent: { components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag', min: 0 }] } }), {}).status, 'ok');
});

test('6 visibleWhen of a component: not true means no instance and no count message', () => {
  const t = tariff({ parent: comp({ visibleWhen: 'flag', min: 1 }) });
  const r = run(t, {});
  assert.equal(r.components[0].instances.length, 0);
  assert.deepEqual(r.messages, []);
  assert.equal(run(t, { values: { flag: true } }).messages[0].code, 'component-count');
});

test('6 bind: locked value is bound (origin bound); explicit input on it is rejected; others stay free', () => {
  const t = tariff({ parent: { ...comp({ bind: { w: { expr: 'size * 2', locked: true } } }) } });
  const r = run(t, { values: { size: 100 }, components: { c: [{ product: 'k', values: { w: 300 } }] } });
  const k = inst(r, 'c');
  assert.deepEqual([prop(k, 'w').value, prop(k, 'w').origin], [200, 'bound']);
  assert.deepEqual(k.rejected, [{ property: 'w', value: 300 }]);
  assert.deepEqual(k.messages, []);
  assert.equal(k.lines[0].amount, '400.00');
});

test('6/11.3 locked binding not acceptable: a choice becomes null, a number or text keeps the value, binding-rejected', () => {
  const t = tariff({ parent: comp({ bind: { w: { expr: 'size', locked: true }, col: { expr: "'green'", locked: true } } }) });
  const r = run(t, { values: { size: 900 }, components: { c: [{ product: 'k' }] } });
  const k = inst(r, 'c');
  assert.deepEqual([prop(k, 'w').value, prop(k, 'w').origin], [900, 'bound']);
  assert.deepEqual([prop(k, 'col').value], [null]);
  assert.deepEqual(k.messages.map((m) => [m.code, m.on]), [['binding-rejected', 'w'], ['binding-rejected', 'col']]);
  assert.equal(k.messages.filter((m) => m.code === 'out-of-range').length, 0); // replaced by binding-rejected
  assert.equal(k.status, 'blocked');
  assert.equal(r.status, 'blocked');
  // acceptable bound values give no message
  const ok = run(t, { values: { size: 300 }, components: { c: [{ product: 'k' }] } });
  assert.deepEqual(inst(ok, 'c').messages.map((m) => m.on), ['col']);
  // a choice bound to an allowed value
  const t2 = tariff({ parent: comp({ bind: { col: { expr: 'tone', locked: true } } }) });
  const r2 = run(t2, { values: { tone: 'blue' }, components: { c: [{ product: 'k' }] } });
  assert.deepEqual([prop(inst(r2, 'c'), 'col').value, prop(inst(r2, 'c'), 'col').origin], ['blue', 'bound']);
});

test('6/11.3 unlocked binding counts as the first default candidate; input overrides it', () => {
  const t = tariff({ parent: comp({ bind: { col: { expr: 'tone' }, w: { expr: 'size' } } }), child: { properties: [
    { id: 'w', type: 'number', default: 111 },
    { id: 'col', type: 'choice', default: 'red', values: [{ id: 'red' }, { id: 'blue' }] }], lines: [{ id: 'base', kind: 'base', price: '1' }] } });
  const r = run(t, { values: { tone: 'blue', size: 222 }, components: { c: [{ product: 'k' }] } });
  assert.deepEqual([prop(inst(r, 'c'), 'col').value, prop(inst(r, 'c'), 'col').origin], ['blue', 'default']);
  assert.deepEqual([prop(inst(r, 'c'), 'w').value, prop(inst(r, 'c'), 'w').origin], [222, 'default']);
  const o = run(t, { values: { tone: 'blue', size: 222 }, components: { c: [{ product: 'k', values: { col: 'red', w: 5 } }] } });
  assert.deepEqual([prop(inst(o, 'c'), 'col').value, prop(inst(o, 'c'), 'col').origin], ['red', 'input']);
  assert.equal(prop(inst(o, 'c'), 'w').value, 5);
  // a binding with no value (null) falls through to the declared defaults
  const n = run(t, { components: { c: [{ product: 'k' }] } });
  assert.deepEqual([prop(inst(n, 'c'), 'col').value, prop(inst(n, 'c'), 'col').origin], ['red', 'default']);
  assert.equal(prop(inst(n, 'c'), 'w').value, 111);
  // a bound value the child cannot take does not apply as a default
  const bad = run(t, { values: { tone: 'blue' }, components: { c: [{ product: 'k' }] } });
  assert.equal(prop(inst(bad, 'c'), 'col').value, 'blue');
  const t3 = tariff({ parent: comp({ bind: { col: { expr: "'purple'" } } }), child: { properties: [{ id: 'col', type: 'choice', default: 'red', values: [{ id: 'red' }] }], lines: [{ id: 'base', kind: 'base', price: '1' }] } });
  assert.equal(prop(inst(run(t3, { components: { c: [{ product: 'k' }] } }), 'c'), 'col').value, 'red');
});

test('6 parent.name in a child; null without parent or when the parent has no such name', () => {
  const child = { rules: [{ id: 'r', when: 'parent.flag == true', effect: 'info', message: 'parent flag {parent.size}' }], properties: [{ id: 'q', type: 'number', default: { expr: 'parent.size + 1' } }, { id: 'ghost', type: 'number', default: { expr: 'if_null(parent.nothing, 7)' } }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  const t = tariff({ parent: comp({}), child });
  const r = run(t, { values: { size: 10, flag: true }, components: { c: [{ product: 'k' }] } });
  const k = inst(r, 'c');
  assert.equal(prop(k, 'q').value, 11);
  assert.equal(prop(k, 'ghost').value, 7);
  assert.equal(k.messages[0].text, 'parent flag 10');
  // evaluated alone: parent is null
  const alone = evaluate(t, { product: 'k' });
  assert.equal(prop(alone, 'q').value, null);
  assert.equal(alone.messages.length, 0);
  assert.equal(prop(alone, 'ghost').value, 7);
  // grandparent
  const t2 = doc((d) => {
    d.products.g = { label: 'G', properties: [{ id: 'gv', type: 'number', default: 5 }], lines: [{ id: 'base', price: '1' }] };
    d.products.m = { label: 'M', components: [{ id: 'gc', accepts: ['g'], max: 1 }], lines: [{ id: 'base', price: '1' }] };
    d.products.p = { label: 'P', properties: [{ id: 'top', type: 'number', default: 42 }], components: [{ id: 'mc', accepts: ['m'], presentWhen: 'true' }], lines: [{ id: 'base', price: '1' }] };
    d.products.g.properties.push({ id: 'seen', type: 'number', default: { expr: 'parent.parent.top' } });
  });
  const r2 = evaluate(t2, { product: 'p', components: { mc: [{ product: 'm', components: { gc: [{ product: 'g' }] } }] } });
  assert.equal(prop(r2.components[0].instances[0].components[0].instances[0], 'seen').value, 42);
});

test('6 c.name reads the first instance; null without instance or when the product has no such name', () => {
  const t = tariff({ parent: { components: [{ id: 'c', accepts: ['k', 'k2'], max: 2 }], computed: [{ id: 'cw', expr: 'c.w' }, { id: 'n', expr: 'count(c)' }, { id: 'any', expr: 'present(c)' }],
    rules: [{ id: 'r', when: 'true', effect: 'info', message: 'w={cw} n={n} any={any}' }] }, child2: {} });
  assert.equal(run(t, {}).messages[0].text, 'w= n=0 any=false');
  assert.equal(run(t, { components: { c: [{ product: 'k', values: { w: 150 } }, { product: 'k', values: { w: 99 } }] } }).messages[0].text, 'w=150 n=2 any=true');
  // first instance is a product without `w`: null, not an error
  assert.equal(run(t, { components: { c: [{ product: 'k2' }, { product: 'k', values: { w: 150 } }] } }).messages[0].text, 'w= n=2 any=true');
});

test('11.2 count(c) during the passes: user-placed (input count, at most max) and presentWhen', () => {
  const t = tariff({ parent: { properties: [{ id: 'size', type: 'number' }, { id: 'flag', type: 'boolean' },
    { id: 'needs_user', type: 'boolean', default: { expr: 'count(u) == 2' } },
    { id: 'needs_auto', type: 'boolean', default: { expr: 'present(a)' } }],
    components: [{ id: 'u', accepts: ['k'], max: 2 }, { id: 'a', accepts: ['k'], presentWhen: 'flag' }] } });
  const r = run(t, { values: { flag: true }, components: { u: [{ product: 'k' }, { product: 'k' }, { product: 'k' }] } });
  assert.equal(prop(r, 'needs_user').value, true); // 3 given, capped at max 2
  assert.equal(prop(r, 'needs_auto').value, true);
  const r2 = run(t, { components: { u: [{ product: 'k' }] } });
  assert.equal(prop(r2, 'needs_user').value, false);
  assert.equal(prop(r2, 'needs_auto').value, false);
});

test('9.3 totals: unitTotal includes instance totals, quantity of instances, unavailable instance gives null', () => {
  const t = tariff({ parent: comp({ max: 3 }) });
  const r = run(t, { quantity: 2, components: { c: [{ product: 'k', values: { w: 100 }, quantity: 3 }] } });
  const k = inst(r, 'c');
  assert.deepEqual([k.unitTotal, k.total, k.quantity], ['200.00', '600.00', 3]);
  assert.deepEqual([r.unitTotal, r.total], ['610.00', '1220.00']);
  assert.equal(r.lines.length, 1); // lines of instances are not copied into the parent
  const bad = tariff({ parent: comp({}), child: { lines: [{ id: 'base', kind: 'base', price: 'w' }] } });
  const u = run(bad, { components: { c: [{ product: 'k' }] } }); // w is null
  assert.deepEqual([inst(u, 'c').unitTotal, u.unitTotal, u.total], [null, null, null]);
  assert.equal(u.lines[0].amount, '10.00');
  assert.equal(u.status, 'blocked');
});

test('8 status: blocked when an instance below has an error', () => {
  const t = tariff({ parent: comp({}), child: { properties: [{ id: 'w', type: 'number', required: true }], lines: [{ id: 'base', kind: 'base', price: '1' }] } });
  const r = run(t, { components: { c: [{ product: 'k' }] } });
  assert.equal(r.messages.length, 0);
  assert.equal(inst(r, 'c').status, 'blocked');
  assert.equal(r.status, 'blocked');
  assert.equal(run(t, { components: { c: [{ product: 'k', values: { w: 1 } }] } }).status, 'ok');
});

test('6 nested instances carry the stage of the root (required at order stage)', () => {
  const t = tariff({ parent: comp({}), child: { properties: [{ id: 'o', type: 'number', stage: 'order', required: true }], lines: [{ id: 'base', kind: 'base', price: '1' }] } });
  assert.equal(run(t, { components: { c: [{ product: 'k' }] } }).status, 'ok');
  const r = run(t, { stage: 'order', components: { c: [{ product: 'k' }] } });
  assert.equal(r.status, 'blocked');
  assert.equal(inst(r, 'c').stage, 'order');
});

test('result: every component is listed, instances are complete results without oqf/tariff', () => {
  const t = tariff({ parent: { components: [{ id: 'c', accepts: ['k'] }, { id: 'e', accepts: ['k'], presentWhen: 'flag' }] } });
  const r = run(t, { components: { c: [{ product: 'k' }] } });
  assert.deepEqual(r.components.map((c) => [c.id, c.instances.length]), [['c', 1], ['e', 0]]);
  const k = inst(r, 'c');
  assert.equal('oqf' in k, false);
  assert.equal('tariff' in k, false);
  assert.deepEqual(Object.keys(k).slice(0, 4), ['product', 'stage', 'quantity', 'status']);
});

test('6 max: null is "no maximum"; min above the default max is refused (Part 1 section 6, section 15 rule 11)', () => {
  const k = (n) => Array.from({ length: n }, () => ({ product: 'k', values: { w: 100 } }));
  // no maximum: min 2, five instances, all kept and priced, no message
  const t = tariff({ parent: comp({ min: 2, max: null }) });
  const five = run(t, { components: { c: k(5) } });
  assert.equal(five.components[0].instances.length, 5);
  assert.deepEqual(five.messages, []);
  assert.equal(five.unitTotal, '1010.00'); // 10 + 5 x 200
  // one instance is too few; the text says "at least", not "2 to 1" or "2 to null"
  const one = run(t, { components: { c: k(1) } });
  assert.deepEqual(one.messages.map((m) => [m.code, m.on]), [['component-count', 'c']]);
  assert.match(one.messages[0].text, /expected at least 2\./);
  // count() reads the instances without a cap
  const t2 = tariff({ parent: { ...comp({ max: null }), computed: [{ id: 'n', expr: 'count(c)' }], lines: [{ id: 'base', kind: 'base', price: 'n' }] } });
  assert.equal(run(t2, { components: { c: k(7) } }).lines[0].amount, '7.00');
  // an absent max is still 1: the second instance is beyond it
  const t3 = tariff({ parent: comp({}) });
  const two = run(t3, { components: { c: k(2) } });
  assert.equal(two.components[0].instances.length, 1);
  assert.deepEqual(two.messages.map((m) => m.code), ['component-count']);
  assert.match(two.messages[0].text, /expected 0 to 1\./);
  // validation: min above the default max, with a message that says why
  const bad = validateTariff(tariff({ parent: comp({ min: 2 }) }));
  assert.match(fmt(bad.errors), /components\[0\]\.min: min is greater than max: max is 1 when it is not written/);
  assert.deepEqual(validateTariff(tariff({ parent: comp({ min: 1 }) })).errors, []); // min 1 = default max 1
  assert.match(fmt(validateTariff(tariff({ parent: comp({ min: 3, max: 2 }) })).errors), /min is greater than max$/m);
  assert.match(fmt(validateTariff(tariff({ parent: comp({ max: -1 }) })).errors), /max is an integer >= 0, or null/);
  assert.match(fmt(validateTariff(tariff({ parent: comp({ max: 'many' }) })).errors), /max is an integer >= 0, or null/);
  // max: null with presentWhen is refused (a presentWhen component has one instance at most)
  assert.match(fmt(validateTariff(tariff({ parent: comp({ presentWhen: 'true', max: null }) })).errors), /max MUST be 1/);
});

test('6 assembly: carried by the entry of the component in the result, changes no calculation, only integrated or supplied', () => {
  const plain = tariff({ parent: comp({ max: 2 }) });
  const withAsm = (a, extra = {}) => tariff({ parent: comp({ max: 2, assembly: a, ...extra }) });
  const input = { components: { c: [{ product: 'k', values: { w: 200 }, quantity: 2 }, { product: 'k', values: { w: 100 } }] } };
  const base = run(plain, input);
  assert.equal(base.components[0].assembly, undefined); // not stated: no member
  for (const a of ['integrated', 'supplied']) {
    const r = run(withAsm(a), input);
    assert.equal(r.components[0].assembly, a);
    // nothing else differs: same amounts, same lines, same messages, same instances
    const strip = (x) => ({ ...x, components: x.components.map(({ assembly, ...c }) => c) });
    assert.deepEqual(strip(r), strip(base));
    assert.equal(r.unitTotal, '1010.00'); // 10 + 2 x 400 + 200: the instances are in the total of the item
  }
  // with no instance the entry still carries it; with positions each expanded component has it
  assert.equal(run(withAsm('integrated'), {}).components[0].assembly, 'integrated');
  const pos = run(withAsm('supplied', { positions: ['l', 'r'] }), {});
  assert.deepEqual(pos.components.map((c) => [c.id, c.assembly]), [['c_l', 'supplied'], ['c_r', 'supplied']]);
  // any other value is refused
  const bad = validateTariff(withAsm('glued'));
  assert.match(fmt(bad.errors), /components\[0\]\.assembly.*'integrated' or 'supplied'/);
  assert.match(fmt(validateTariff(withAsm(true)).errors), /assembly/);
});
