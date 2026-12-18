// Evaluate an expression of Part 1 section 8 in a plain scope (a JSON-like object), with no tariff.
// Used by programs that read an order, not a tariff (the factory planner, Part 4): the language is the same, parsed and evaluated by the same code.
//
// A plain scope is an object:
//   - a scalar member (text, number, boolean, null) is a value, read by its name; a number is read as a Decimal;
//   - `parent` is the plain scope of the parent (`parent.x`);
//   - `item` is an object of members (`item.product`);
//   - any other object member, or an array of objects, is a component: a path through it (`c.x`) reads its first instance.

import { Decimal } from './decimal.js';
import { evalExpr } from './evaluator.js';
import { toExpr } from './expr.js';

/** A JSON scalar -> a runtime value of the language. */
function runtimeValue(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return Decimal.tryFrom(v);
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  if (v instanceof Decimal) return v;
  return null;
}

const isScalar = (v) => v === null || v === undefined || ['string', 'number', 'boolean'].includes(typeof v) || v instanceof Decimal;
const isComponent = (v) => Array.isArray(v) || (v !== null && typeof v === 'object' && !(v instanceof Decimal));

/** The scope object the evaluator reads, built on a plain scope (and built again for its parent and its instances). */
function adapt(plain) {
  const own = (name) => Object.hasOwn(plain, name);
  const scope = {
    tables: {},
    row: null,
    parent: isComponent(plain.parent) && !Array.isArray(plain.parent) ? adapt(plain.parent) : null,
    kindOf(name) {
      if (!own(name) || name === 'parent' || name === 'item') return null;
      return isScalar(plain[name]) ? 'property' : isComponent(plain[name]) ? 'component' : null;
    },
    get: (name) => runtimeValue(plain[name]),
    selectedValue: () => null,
    instances(name) {
      const v = plain[name];
      const list = Array.isArray(v) ? v : [v];
      return list.filter((x) => x !== null && typeof x === 'object').map(adapt);
    },
    countOf(name) {
      const v = plain[name];
      return Array.isArray(v) ? v.length : v === null || v === undefined ? 0 : 1;
    },
    measureValue: () => null,
    performanceValue: () => null,
    itemValue: (member) => (isComponent(plain.item) ? runtimeValue(plain.item[member]) : null),
  };
  return scope;
}

/**
 * Evaluate the text of an expression in a plain scope.
 * @param {string} text an expression of Part 1 section 8 (text form)
 * @param {object} scope a plain scope (see above)
 * @returns {null|boolean|string|Decimal}
 * @throws {ExprError} when the text is not an expression
 */
export function evaluateExpression(text, scope) {
  return evalExpr(toExpr(text), adapt(scope ?? {}));
}

/**
 * The paths an expression reads (`width`, `parent.colour`, `c.code`), in order of first appearance, without duplicates.
 * @param {string} text
 * @returns {string[]}
 * @throws {ExprError} when the text is not an expression
 */
export function expressionReferences(text) {
  const out = [];
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n === null || typeof n !== 'object') return;
    if (n.t === 'ref' && Array.isArray(n.path)) {
      const p = n.path.join('.');
      if (!out.includes(p)) out.push(p);
      return;
    }
    for (const v of Object.values(n)) walk(v);
  };
  walk(toExpr(text));
  return out;
}
