// Entry path (steps, prompt), visual fidelity, media of role model with a fallback (Part 1 sections 2.4, 5.7, 12.1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/index.js';
import { errorsOf, fmt, withProduct } from './helpers.js';

const base = (extra = {}) =>
  withProduct({
    groups: [{ id: 'a' }, { id: 'b' }],
    properties: [
      { id: 'w', type: 'number', group: 'a', required: true },
      { id: 'c', type: 'choice', group: 'b', required: 'w > 10', values: [{ id: 'x', price: '3' }] },
      { id: 'o', type: 'boolean', prompt: 'optional', price: '2' },
    ],
    lines: [{ id: 'base', kind: 'base', price: '10' }],
    ...extra,
  });
const ok = (d) => assert.deepEqual(errorsOf(d), [], fmt(errorsOf(d)));
const bad = (d, re) => { const e = fmt(errorsOf(d)); assert.match(e, re, e); };
const stepsOf = (d, values = {}, stage) => evaluate(d, { product: 'p', values, ...(stage ? { stage } : {}) }).steps;

test('5.7 steps: accepted, and listed in the result in order, with complete', () => {
  const d = base({ steps: [{ id: 's1', groups: ['b'] }, { id: 's2', label: 'Size', description: 'd', groups: ['a'] }] });
  ok(d);
  assert.deepEqual(stepsOf(d), [{ id: 's1', complete: true }, { id: 's2', complete: false }]);
  assert.deepEqual(stepsOf(d, { w: 20 }), [{ id: 's1', complete: false }, { id: 's2', complete: true }]); // c is required when w > 10
  assert.deepEqual(stepsOf(d, { w: 20, c: 'x' }), [{ id: 's1', complete: true }, { id: 's2', complete: true }]);
});

test('5.7 a product without steps has no steps in its result', () => {
  assert.equal(stepsOf(base()), undefined);
});

test('5.7 steps of the blocks come first, then those of the product', () => {
  const d = base({ use: ['blk'], steps: [{ id: 'own', groups: ['b'] }] });
  d.blocks = { blk: { groups: [{ id: 'g0' }], steps: [{ id: 'first', groups: ['g0'] }] } };
  ok(d);
  assert.deepEqual(stepsOf(d).map((s) => s.id), ['first', 'own']);
});

test('5.7 a hidden property or an order-stage property does not hold a step at the quote stage', () => {
  const d = withProduct({
    groups: [{ id: 'a' }],
    steps: [{ id: 's', groups: ['a'] }],
    properties: [
      { id: 'h', type: 'text', group: 'a', required: true, visibleWhen: 'false' },
      { id: 'side', type: 'choice', group: 'a', stage: 'order', required: true, values: [{ id: 'l' }] },
    ],
    lines: [{ id: 'base', kind: 'base', price: '10' }],
  });
  ok(d);
  assert.deepEqual(stepsOf(d), [{ id: 's', complete: true }]);
  assert.deepEqual(stepsOf(d, {}, 'order'), [{ id: 's', complete: false }]);
});

test('5.7 refusals: duplicate id, unknown group, a group in two steps, wrong shapes', () => {
  bad(base({ steps: [{ id: 's', groups: ['a'] }, { id: 's', groups: ['b'] }] }), /step id 's' is defined twice/);
  bad(base({ steps: [{ id: 's', groups: ['zz'] }] }), /unknown group 'zz'/);
  bad(base({ steps: [{ id: 's', groups: ['a'] }, { id: 't', groups: ['a'] }] }), /one step at most/);
  bad(base({ steps: [{ id: 's' }] }), /'groups' of a step is an array/);
  bad(base({ steps: [{ id: 's', groups: ['a'], extra: 1 }] }), /extra/);
  bad(base({ steps: {} }), /'steps' must be an array/);
});

test('5.7 prompt: recommended or optional, and never changes a calculation', () => {
  const d = base();
  ok(d);
  const r = (prompt) => {
    const dd = base();
    dd.products.p.properties[0].prompt = prompt;
    dd.products.p.properties[2].prompt = prompt;
    return evaluate(dd, { product: 'p', values: { o: true } });
  };
  const a = r('recommended'), b = r('optional'), c = r(undefined);
  assert.equal(a.unitTotal, '12.00');
  assert.deepEqual(a.messages, b.messages);
  assert.deepEqual(a.lines, c.lines);
  assert.deepEqual(b.properties, c.properties);
  bad(withProduct({ properties: [{ id: 'q', type: 'boolean', prompt: 'asked' }] }), /prompt is 'recommended' or 'optional'/);
});

test('12.1 visual: fidelity is a literal among realistic, similar, example', () => {
  for (const f of ['realistic', 'similar', 'example']) {
    const d = withProduct({ visual: { type: 'window', fidelity: f } });
    ok(d);
    assert.equal(evaluate(d, { product: 'p' }).visual.fidelity, f); // a literal: not read as an expression
  }
  bad(withProduct({ visual: { type: 'window', fidelity: 'photo' } }), /'fidelity' of a visual/);
  bad(withProduct({ visual: { type: 'window', fidelity: "'similar'" } }), /'fidelity' of a visual/);
  ok(withProduct({ visual: { type: 'window' } })); // absent: not declared
});

test('12.1.1 common visual members are free: written as expressions, nothing is required', () => {
  const d = withProduct({
    properties: [{ id: 'width', type: 'number', default: 1000 }],
    visual: {
      type: 'window',
      environment: { support: "'wall'", reveals: { left: '100', right: '100' }, depth: '300', wallFinish: { ral: "'9010'" } },
      placement: { anchor: "'top-right'", side: "'W1'" },
      opening: { width: 'width', height: '900' },
      ordered: { width: 'width - 10', height: '890' },
      overall: { width: 'width + 40', height: '940', depth: '70' },
      sides: { W1: { items: ["'shutter'"] } },
    },
  });
  ok(d);
  const v = evaluate(d, { product: 'p' }).visual;
  assert.equal(v.placement.anchor, 'top-right');
  assert.deepEqual(v.overall, { width: 1040, height: 940, depth: 70 });
});

test('2.4 media: role model with a fallback image', () => {
  const m = (e) => withProduct({ properties: [{ id: 'q', type: 'boolean', media: [e] }] });
  ok(m({ path: 'media/shutter.glb', role: 'model', fallback: 'media/shutter.png', label: 'Shutter' }));
  ok(m({ path: 'media/shutter.gltf', role: 'model' }));
  bad(m({ path: 'media/a.glb', role: 'model', fallback: '/abs.png' }), /fallback.*relative/);
  bad(m({ path: 'media/a.glb', role: 'model', fallback: '' }), /fallback is the path of an image/);
  bad(m({ path: 'media/a.glb', role: 'mesh' }), /role is/);
});
