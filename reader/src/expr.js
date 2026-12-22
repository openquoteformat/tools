// Turn any expression-bearing JSON member into an AST (with caching).
// Wherever a member accepts an expression: a JSON boolean or number is a literal, a string is the
// text form (section 5), an object is the JSON form (section 8.7).

import { fromJson } from './ast-json.js';
import { ExprError } from './lexer.js';
import { checkHeight, parseExpression } from './parser.js';
import { isTooDeep, LIMITS } from './limits.js';

const textCache = new Map();
const jsonCache = new WeakMap();

/** While a recorder is set, every expression member that goes through `toExpr` is noted with its tree (see `recordExpressions`). */
let recorder = null;

/**
 * Run `fn` and return the expression members it met, with their trees: a Map from the member (a text, or the object of a JSON-form
 * expression) to its AST. Used by the compiled mode to find every expression of a tariff without walking the document by shape.
 * @param {() => void} fn
 * @returns {Map<string|object, import('./parser.js').Node>}
 */
export function recordExpressions(fn) {
  const seen = new Map();
  const before = recorder;
  recorder = seen;
  try {
    fn();
  } finally {
    recorder = before;
  }
  return seen;
}

/**
 * @param {unknown} member
 * @returns {import('./parser.js').Node}
 * @throws {ExprError}
 */
export function toExpr(member) {
  const ast = toExprUncached(member);
  if (recorder !== null && member !== null && typeof member !== 'number' && typeof member !== 'boolean') recorder.set(member, ast);
  return ast;
}

function toExprUncached(member) {
  if (typeof member === 'string') {
    let ast = textCache.get(member);
    if (!ast) {
      ast = parseExpression(member);
      textCache.set(member, ast);
    }
    return ast;
  }
  if (member !== null && typeof member === 'object') {
    let ast = jsonCache.get(member);
    if (!ast) {
      if (isTooDeep(member)) throw new ExprError(`over the limit of ${LIMITS.depth} levels of nested JSON values in an expression`);
      ast = fromJson(member);
      checkHeight(ast);
      jsonCache.set(member, ast);
    }
    return ast;
  }
  if (typeof member === 'number' || typeof member === 'boolean') return fromJson(member);
  throw new ExprError(`not an expression: ${JSON.stringify(member)}`);
}
