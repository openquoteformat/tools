// The dependency graph of a product: for every property, the properties its state is computed from. The state of a property
// (visible, value, allowed values, selected value) is a function of the values of the properties that the expressions of its
// definition read, directly or through computed values (section 11.3); the compiled mode computes it again only when one of them
// has a new value. A property that also reads components (`count`, `present`, aggregates, `c.x`) is marked dynamic (null):
// it is always computed again, as in the interpreter, because the instances are built the first time something asks for them.

import { choiceValues } from './definition.js';

const COMPONENT_FUNCTIONS = new Set(['count', 'present', 'sum_of', 'min_of', 'max_of', 'count_of', 'any_of', 'all_of']);
/** Heads of a path that read nothing that varies during the passes (the parent is settled; a row is a constant of the table; the rest is null before the passes end). */
const CONSTANT_HEADS = new Set(['parent', 'row', 'position', 'index', 'measure', 'performance']);

/**
 * @param {import('./definition.js').Tariff} tariff
 * @param {import('./definition.js').EffectiveDefinition} def
 * @param {(member: unknown) => import('./parser.js').Node} astOf
 * @param {Map<string, string>} kinds the kinds of the names of the definition (see the plan of the compiled tariff)
 * @returns {Map<string, string[]|null>} property id -> the ids of the properties it reads, or null when it is dynamic
 */
export function propertyDependencies(tariff, def, astOf, kinds) {
  const computed = new Map(def.computed.map((c) => [c.id, c]));
  /** What an expression reads: a set of property ids, or null (dynamic). Computed values are followed. */
  const readsOf = (member, into, visiting) => {
    if (member === undefined || into.dynamic) return;
    const walk = (node) => {
      if (into.dynamic || !node || typeof node !== 'object') return;
      switch (node.t) {
        case 'ref': {
          const head = node.path[0];
          if (CONSTANT_HEADS.has(head)) return;
          const kind = kinds.get(head) ?? null;
          if (kind === 'property') into.ids.add(head);
          else if (kind === 'component') into.dynamic = true;
          else if (kind === 'computed' && !visiting.has(head)) readsOf(computed.get(head).expr, into, new Set([...visiting, head]));
          return;
        }
        case 'op':
          node.args.forEach(walk);
          return;
        case 'if':
          walk(node.cond);
          walk(node.then);
          walk(node.else);
          return;
        case 'match':
          walk(node.subject);
          node.arms.forEach((a) => walk(a.then));
          if (node.else) walk(node.else);
          return;
        case 'call':
          if (COMPONENT_FUNCTIONS.has(node.name)) {
            into.dynamic = true;
            return;
          }
          node.args.forEach(walk);
          return;
        case 'range':
          walk(node.lo);
          walk(node.hi);
          return;
        case 'list':
          node.items.forEach(walk);
          return;
        default:
      }
    };
    walk(astOf(member));
  };
  const result = new Map();
  for (const pr of def.properties) {
    const into = { ids: new Set(), dynamic: false };
    const read = (m) => readsOf(m, into, new Set());
    // the members computeState evaluates: visibility, the conditions of the values, the candidates of the default, the bounds
    read(pr.visibleWhen);
    if (pr.type === 'choice') for (const cv of choiceValues(tariff, pr)) read(cv.allowedWhen);
    const cands = pr.default === undefined ? [] : Array.isArray(pr.default) ? pr.default : [pr.default];
    for (const c of cands) {
      if (c === null || typeof c !== 'object' || Array.isArray(c)) continue;
      read(c.when);
      if (Object.hasOwn(c, 'expr')) read(c.expr);
    }
    read(pr.min);
    read(pr.max);
    result.set(pr.id, into.dynamic ? null : [...into.ids]);
  }
  return result;
}
