// AST -> the JSON form of expressions (section 8.7), the reverse of ast-json.js. Used to store the trees of a compiled tariff
// so that opening it again parses nothing. A tree that the JSON form cannot carry exactly (a decimal literal of more than 15
// significant digits does not survive a JSON number) is refused with `Unrepresentable`: the caller keeps the source text instead.

import { Decimal } from './decimal.js';
import { fromJson } from './ast-json.js';

export class Unrepresentable extends Error {}

/** A literal value as a JSON scalar, or throws when the JSON number would not give back the same decimal. */
function scalar(v) {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (v instanceof Decimal) {
    const n = Number(v.toString());
    if (!Decimal.fromNumber(n).eq(v)) throw new Unrepresentable(`decimal ${v.toString()}`);
    return n;
  }
  throw new Unrepresentable('literal');
}

/** @param {import('./parser.js').Node} node @returns {unknown} */
export function astToJson(node) {
  switch (node.t) {
    case 'lit':
      return { lit: scalar(node.v) };
    case 'ref':
      return { ref: node.path.slice() };
    case 'op':
      return { op: node.op, args: node.args.map(astToJson) };
    case 'if':
      return { if: [astToJson(node.cond), astToJson(node.then), astToJson(node.else)] };
    case 'match':
      return {
        match: astToJson(node.subject),
        arms: node.arms.map((a) => ({ when: a.when.map((w) => ({ lit: scalar(w) })), then: astToJson(a.then) })),
        ...(node.else ? { else: astToJson(node.else) } : {}),
      };
    case 'call':
      return { call: node.name, args: node.args.map(astToJson) };
    case 'range':
      return { range: [astToJson(node.lo), astToJson(node.hi)] };
    case 'list':
      return { list: node.items.map(astToJson) };
    default:
      throw new Unrepresentable(`node ${node.t}`);
  }
}

/** Two trees are the same (decimals by value). */
export function sameAst(a, b) {
  if (a instanceof Decimal || b instanceof Decimal) return a instanceof Decimal && b instanceof Decimal && a.eq(b);
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameAst(a[k], b[k]));
}

/**
 * The JSON form of a tree if it gives back exactly the same tree, else null.
 * @param {import('./parser.js').Node} node
 * @returns {unknown|null}
 */
export function exactJson(node) {
  try {
    const json = astToJson(node);
    return sameAst(fromJson(JSON.parse(JSON.stringify(json))), node) ? json : null;
  } catch (e) {
    if (e instanceof Unrepresentable) return null;
    throw e;
  }
}
