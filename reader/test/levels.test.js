// Sections 6 and 11.2: tariff-decided components (presentWhen), reads across levels, order of the instances.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/index.js';
import { doc, errorsOf, fmt } from './helpers.js';

const refused = (d, re) => { const e = fmt(errorsOf(d)); assert.match(e, re, e); };
const accepted = (d) => assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
const inst = (r, cid, i = 0) => r.components.find((c) => c.id === cid).instances[i];
const prop = (r, id) => r.properties.find((p) => p.id === id);

/** Child `k` (property v, default 4) and the parent `p` with the given members. */
function tariff(parent, child = {}) {
  return doc((d) => {
    d.products.k = { label: 'K', properties: [{ id: 'v', type: 'number', default: 4 }], lines: [{ id: 'base', kind: 'base', price: '1' }], ...child };
    d.products.p = { label: 'P', properties: [{ id: 'w', type: 'number', default: 100 }, { id: 'flag', type: 'boolean' }], lines: [{ id: 'base', kind: 'base', price: '10' }], ...parent };
  });
}

test('6 presentWhen: min MUST be 0 or absent, max MUST be 1 or absent', () => {
  refused(tariff({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag', min: 1 }] }), /min MUST be 0 or absent/);
  refused(tariff({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag', max: 2 }] }), /max MUST be 1/);
  accepted(tariff({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag', min: 0, max: 1 }] }));
  accepted(tariff({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag' }] }));
});
test('6 presentWhen: at most one entry; the others are ignored and listed; a first entry that is not accepted is ignored and the first of accepts is used', () => {
  const t = tariff({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag' }] });
  const run = (comps, values = { flag: true }) => evaluate(t, { product: 'p', values, components: { c: comps } });
  let r = run([{ values: { v: 1 } }, { values: { v: 2 } }, { product: 'k' }]);
  assert.deepEqual([prop(inst(r, 'c'), 'v').value, r.ignored], [1, ['components.c[1]', 'components.c[2]']]);
  r = run([{ product: 'zzz', values: { v: 1 } }, { values: { v: 2 } }]);
  assert.deepEqual([prop(inst(r, 'c'), 'v').value, r.ignored], [4, ['components.c[0]', 'components.c[1]']]);
  r = run(['not an object']);
  assert.deepEqual([r.components[0].instances.length, prop(inst(r, 'c'), 'v').value, r.ignored], [1, 4, ['components.c[0]']]);
  r = run([]);
  assert.deepEqual([r.components[0].instances.length, r.ignored], [1, []]);
  // not present: the entries are not used and not reported (as for a hidden property)
  r = run([{ values: { v: 1 } }, { values: { v: 2 } }], { flag: false });
  assert.deepEqual([r.components[0].instances.length, r.ignored], [0, []]);
});
test('11.1 ignored of an item: its input values first, then its components entries; an instance lists its own', () => {
  const t = tariff({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'flag' }, { id: 'u', accepts: ['k'] }] });
  const r = evaluate(t, { product: 'p', values: { flag: true, nope: 1 }, components: { c: [{ values: { zzz: 1 } }, {}], u: [{ product: 'p' }, { values: { yyy: 1 } }] } });
  assert.deepEqual(r.ignored, ['nope', 'components.c[1]', 'components.u[0]']);
  assert.deepEqual(inst(r, 'c').ignored, ['zzz']);
  assert.deepEqual(inst(r, 'u').ignored, ['yyy']);
});
test('11.1 an instance is evaluated at the stage of its parent', () => {
  const t = tariff({ components: [{ id: 'c', accepts: ['k'], presentWhen: 'true' }] }, { properties: [{ id: 'v', type: 'number', stage: 'order', required: true }] });
  assert.equal(evaluate(t, { product: 'p', stage: 'quote' }).status, 'ok');
  const r = evaluate(t, { product: 'p', stage: 'order' });
  assert.deepEqual([r.status, inst(r, 'c').stage, inst(r, 'c').messages.map((m) => m.code)], ['blocked', 'order', ['required']]);
});

test('6 a component reads count() and present() of another component; a presentWhen and a visibleWhen do not read c.<name>', () => {
  accepted(tariff({ components: [{ id: 'a', accepts: ['k'], presentWhen: 'flag' }, { id: 'b', accepts: ['k'], presentWhen: 'present(a) and count(a) == 1' }, { id: 'u', accepts: ['k'], visibleWhen: 'present(b)' }] }));
  refused(tariff({ components: [{ id: 'a', accepts: ['k'], presentWhen: 'flag' }, { id: 'b', accepts: ['k'], presentWhen: 'a.v > 1' }] }), /presentWhen of a component must not read a component value \(a\.v\)/);
  refused(tariff({ components: [{ id: 'a', accepts: ['k'] }, { id: 'b', accepts: ['k'], visibleWhen: 'a.v > 1' }] }), /visibleWhen of a component must not read a component value \(a\.v\)/);
  // through a computed value
  refused(tariff({ computed: [{ id: 'cv', expr: 'a.v' }], components: [{ id: 'a', accepts: ['k'] }, { id: 'b', accepts: ['k'], presentWhen: 'cv > 1' }] }), /presentWhen of a component must not read a component value/);
  // a component that reads its own instance
  refused(tariff({ components: [{ id: 'a', accepts: ['k'], visibleWhen: 'a.v > 1' }] }), /visibleWhen of a component must not read a component value \(a\.v\)/);
  // the parent's rules, lines and visual still read c.<name>
  accepted(tariff({ components: [{ id: 'a', accepts: ['k'], presentWhen: 'flag' }], rules: [{ id: 'r', when: 'a.v > 1', effect: 'info', message: 'm' }], visual: { v: 'a.v' } }));
});
test('6 a binding does not read c.<name> (an instance does not depend on another one); it may read count() and present()', () => {
  refused(tariff({ components: [{ id: 'a', accepts: ['k'] }, { id: 'b', accepts: ['k'], bind: { v: { expr: 'a.v' } } }] }), /binding must not read a component value \(a\.v\)/);
  refused(tariff({ computed: [{ id: 'cv', expr: 'a.v' }], components: [{ id: 'a', accepts: ['k'] }, { id: 'b', accepts: ['k'], bind: { v: { expr: 'cv', locked: true } } }] }), /binding must not read a component value/);
  accepted(tariff({ components: [{ id: 'a', accepts: ['k'] }, { id: 'b', accepts: ['k'], bind: { v: { expr: 'count(a)' } } }] }));
});
test('4 the presence of a component does not depend on itself through count() and present()', () => {
  refused(tariff({ components: [{ id: 'a', accepts: ['k'], presentWhen: 'present(b)' }, { id: 'b', accepts: ['k'], presentWhen: 'present(a)' }] }), /presence of component 'a' depends on itself \(a -> b -> a\)/);
  refused(tariff({ components: [{ id: 'a', accepts: ['k'], presentWhen: 'present(a)' }] }), /presence of component 'a' depends on itself \(a -> a\)/);
  refused(tariff({ components: [{ id: 'a', accepts: ['k'], visibleWhen: 'count(b) > 0' }, { id: 'b', accepts: ['k'], presentWhen: 'cp' }], computed: [{ id: 'cp', expr: 'present(a)' }] }), /presence of component 'a' depends on itself \(a -> b -> a\)/);
  refused(tariff({ components: [{ id: 'a', accepts: ['k'], presentWhen: 'present(b)' }, { id: 'b', accepts: ['k'], presentWhen: 'present(c)' }, { id: 'c', accepts: ['k'], visibleWhen: 'present(a)' }] }), /depends on itself \(a -> b -> c -> a\)/);
  // a chain is not a cycle; a property may read present() of a component that reads the property (the passes settle it)
  accepted(tariff({ components: [{ id: 'a', accepts: ['k'], presentWhen: 'flag' }, { id: 'b', accepts: ['k'], presentWhen: 'present(a)' }, { id: 'c', accepts: ['k'], presentWhen: 'present(b) and present(a)' }] }));
  accepted(tariff({ properties: [{ id: 'w', type: 'number', default: 100 }, { id: 'flag', type: 'boolean', visibleWhen: 'not present(a)' }], components: [{ id: 'a', accepts: ['k'], presentWhen: 'flag' }] }));
});

test('11.2 an instance never sees the instances of its parent: a c.<name> read through parent. is null, count() and present() are readable', () => {
  const child = { properties: [
    { id: 'direct', type: 'number', default: { expr: 'if_null(parent.a.v, -1)' } },
    { id: 'via_computed', type: 'number', default: { expr: 'if_null(parent.seen_a, -2)' } },
    { id: 'via_deep', type: 'number', default: { expr: 'if_null(parent.deep, -3)' } },
    { id: 'count', type: 'number', default: { expr: 'parent.n_a' } },
    { id: 'present', type: 'boolean', default: { expr: 'parent.has_a' } },
    { id: 'plain', type: 'number', default: { expr: 'parent.w' } },
  ], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  const t = tariff({
    computed: [{ id: 'seen_a', expr: 'a.v' }, { id: 'deep', expr: 'seen_a + 1' }, { id: 'n_a', expr: 'count(a)' }, { id: 'has_a', expr: 'present(a)' }],
    components: [{ id: 'a', accepts: ['k'], presentWhen: 'flag' }, { id: 'b', accepts: ['k2'], presentWhen: 'flag' }],
    rules: [{ id: 'r', when: 'a.v == 4 and b.plain == 100', effect: 'info', message: 'm' }],
  });
  t.products.k2 = { label: 'K2', ...child };
  const r = evaluate(t, { product: 'p', values: { flag: true } });
  const b = inst(r, 'b');
  assert.deepEqual(['direct', 'via_computed', 'via_deep', 'count', 'present', 'plain'].map((id) => prop(b, id).value), [-1, -2, -3, 1, true, 100]);
  // the parent itself reads the instances: its rule fires
  assert.deepEqual(r.messages.map((m) => m.rule), ['r']);
  // same result whatever the order of the components
  const t2 = structuredClone(t);
  t2.products.p.components.reverse();
  assert.deepEqual(prop(inst(evaluate(t2, { product: 'p', values: { flag: true } }), 'b'), 'direct').value, -1);
});
test('11.2 three levels: a grandchild reads parent.parent.x, but still no c.<name> of the levels above', () => {
  const t = doc((d) => {
    d.products.g = { label: 'G', properties: [
      { id: 'up', type: 'number', default: { expr: 'if_null(parent.parent.w, -1)' } },
      { id: 'sibling', type: 'number', default: { expr: 'if_null(parent.parent.s.v, -2)' } },
      { id: 'mid', type: 'number', default: { expr: 'if_null(parent.m, -3)' } }], lines: [] };
    d.products.k = { label: 'K', properties: [{ id: 'v', type: 'number', default: 4 }, { id: 'm', type: 'number', default: 8 }], components: [{ id: 'g', accepts: ['g'], presentWhen: 'true' }], lines: [] };
    d.products.p = { label: 'P', properties: [{ id: 'w', type: 'number', default: 100 }], components: [{ id: 's', accepts: ['k'], presentWhen: 'true' }, { id: 'c', accepts: ['k'], presentWhen: 'true' }], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  });
  accepted(t);
  const r = evaluate(t, { product: 'p' });
  const g = inst(inst(r, 'c'), 'g');
  assert.deepEqual(['up', 'sibling', 'mid'].map((id) => prop(g, id).value), [100, -2, 8]);
});
