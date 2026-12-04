// JSON form of expressions (section 8.7) -> the same AST as the text parser produces.

import { Decimal } from './decimal.js';
import { ExprError } from './lexer.js';
import { parseExpression } from './parser.js';

const BINARY = new Set(['+', '-', '*', '/', '==', '!=', '<', '<=', '>', '>=', 'and', 'or', 'in']);
const UNARY_OK = new Set(['-', 'not']);

/** JSON scalar -> expression value. */
export function scalarToValue(x) {
  if (x === null || typeof x === 'boolean' || typeof x === 'string') return x;
  if (typeof x === 'number') {
    try {
      return Decimal.fromNumber(x);
    } catch (e) {
      throw new ExprError(`${x} is not a finite number`);
    }
  }
  throw new ExprError(`not a JSON scalar: ${JSON.stringify(x)}`);
}

/**
 * Convert a node of the JSON form to an AST. A bare JSON string inside the tree is the text form
 * (section 8.7), a bare number or boolean is a literal.
 * @param {unknown} node
 * @returns {import('./parser.js').Node}
 */
export function fromJson(node) {
  if (typeof node === 'string') return parseExpression(node);
  if (typeof node === 'number' || typeof node === 'boolean') return { t: 'lit', v: scalarToValue(node) };
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    throw new ExprError(`not an expression node: ${JSON.stringify(node)}`);
  }
  const keys = Object.keys(node);
  const has = (k) => Object.hasOwn(node, k);
  const only = (...allowed) => {
    const extra = keys.find((k) => !allowed.includes(k) && !k.startsWith('x-')); // an extension `x-...` is ignored (Part 0, section 4.4)
    if (extra !== undefined) throw new ExprError(`unexpected member '${extra}' in expression node {${keys.join(', ')}}`);
  };
  const arr = (k, min, max) => {
    const a = node[k];
    if (!Array.isArray(a)) throw new ExprError(`'${k}' must be an array`);
    if (a.length < min || a.length > max) throw new ExprError(`'${k}' needs ${min === max ? min : `${min} to ${max}`} element(s)`);
    return a;
  };
  if (has('lit')) {
    only('lit');
    return { t: 'lit', v: scalarToValue(node.lit) };
  }
  if (has('ref')) {
    only('ref');
    const p = arr('ref', 1, Infinity);
    if (!p.every((s) => typeof s === 'string')) throw new ExprError("'ref' must be an array of names");
    return { t: 'ref', path: p.slice() };
  }
  if (has('name')) {
    only('name');
    if (typeof node.name !== 'string') throw new ExprError("'name' must be a string");
    return { t: 'ref', path: [node.name] };
  }
  if (has('op')) {
    only('op', 'args');
    const op = node.op;
    const args = arr('args', 1, 2);
    if (args.length === 1) {
      if (!UNARY_OK.has(op)) throw new ExprError(`operator '${op}' needs two arguments`);
      return { t: 'op', op, args: [fromJson(args[0])] };
    }
    if (!BINARY.has(op)) throw new ExprError(`unknown or non-binary operator '${op}'`);
    if (op === 'in') {
      const right = args[1];
      if (right && typeof right === 'object' && !Array.isArray(right) && (has0(right, 'list') || has0(right, 'range'))) {
        return { t: 'op', op, args: [fromJson(args[0]), fromJson(right)] };
      }
      const r = fromJson(right);
      if (r.t !== 'ref') throw new ExprError("right side of 'in' must be a list, a range or a list constant");
      return { t: 'op', op, args: [fromJson(args[0]), r] };
    }
    return { t: 'op', op, args: [fromJson(args[0]), fromJson(args[1])] };
  }
  if (has('range')) {
    only('range');
    const r = arr('range', 2, 2);
    return { t: 'range', lo: fromJson(r[0]), hi: fromJson(r[1]) };
  }
  if (has('list')) {
    only('list');
    return { t: 'list', items: arr('list', 0, Infinity).map(fromJson) };
  }
  if (has('if')) {
    only('if');
    const a = arr('if', 3, 3);
    return { t: 'if', cond: fromJson(a[0]), then: fromJson(a[1]), else: fromJson(a[2]) };
  }
  if (has('match')) {
    only('match', 'arms', 'else');
    const arms = arr('arms', 0, Infinity).map((arm) => {
      if (!arm || !Array.isArray(arm.when) || arm.when.length === 0 || !has0(arm, 'then')) {
        throw new ExprError("a match arm is { when: [literal...], then: expr }");
      }
      return { when: arm.when.map(armLiteral), then: fromJson(arm.then) };
    });
    return { t: 'match', subject: fromJson(node.match), arms, else: has('else') ? fromJson(node.else) : null };
  }
  if (has('call')) {
    only('call', 'args');
    if (typeof node.call !== 'string') throw new ExprError("'call' must be a function name");
    const args = has('args') ? arr('args', 0, Infinity) : [];
    return { t: 'call', name: node.call, args: args.map(fromJson) };
  }
  throw new ExprError(`unknown expression node {${keys.join(', ')}}`);
}

function has0(o, k) {
  return Object.hasOwn(o, k);
}

/** A match literal: a JSON scalar or {"lit": scalar}. */
function armLiteral(x) {
  if (x && typeof x === 'object' && !Array.isArray(x)) {
    if (!has0(x, 'lit')) throw new ExprError('match literals are scalars or {"lit": scalar}');
    return scalarToValue(x.lit);
  }
  return scalarToValue(x);
}
