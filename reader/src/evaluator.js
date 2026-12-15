// Evaluation of an AST in a scope (sections 8.3 to 8.6). The language is total: it never throws
// for a well-typed tariff and returns `null` for impossible operations.
//
// Values: null | boolean | Decimal | string (| array, only for list constants).
//
// A scope provides:
//   tables                    { [name]: compiled table }
//   parent                    scope | null
//   row                       { column: value } | null        (only inside valuesFrom)
//   kindOf(name)              'property' | 'computed' | 'constant' | 'quantity' | 'component' | null
//   get(name)                 value of a property / computed value / constant / quantity
//   selectedValue(name)       { code, label, data } of the selected value of a choice property, or null
//   instances(name)           scopes of the instances of a component
//   countOf(name)             number of instances of a component
//   measureValue(id)          unit value of a measure of the item (section 4.4), a number or null
//   performanceValue(id)      value of a performance of the item (section 4.5), a number, a text or null
//   itemValue(member)         `item.product` (a text) or `item.total` (a number or null) of an item read by a basket aggregate (section 9.9)

import { Decimal, ONE } from './decimal.js';
import { findRow, gridCell, rowCell } from './tables.js';

/** Equality of section 8.3. */
export function valuesEqual(a, b) {
  if (a === null || b === null) return a === b;
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  if (a instanceof Decimal && b instanceof Decimal) return a.eq(b);
  if (typeof a === 'string' && typeof b === 'string') return a === b;
  return false;
}

/** Order by Unicode code point (not by UTF-16 unit). */
export function compareCodePoints(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const p = x[i].codePointAt(0);
    const q = y[i].codePointAt(0);
    if (p !== q) return p < q ? -1 : 1;
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1;
}

/** Canonical text of a value as used in message placeholders (section 2.3). */
export function placeholderText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Decimal) return v.toString();
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  return '';
}

/** Resolve a path in a scope (section 8.4). Never throws. */
export function resolvePath(segs, scope) {
  let sc = scope;
  for (let i = 0; i < segs.length; i++) {
    const name = segs[i];
    const last = i === segs.length - 1;
    if (name === 'parent') {
      sc = sc.parent;
      if (!sc || last) return null;
      continue;
    }
    if (name === 'row') {
      if (!sc.row || last || i + 2 !== segs.length) return null;
      return sc.row[segs[i + 1]] ?? null;
    }
    if ((name === 'position' || name === 'index') && typeof sc.special === 'function') return last ? sc.special(name) : null;
    if (name === 'measure') return !last && i + 2 === segs.length && typeof sc.measureValue === 'function' ? sc.measureValue(segs[i + 1]) : null; // measure.<id> (section 4.4)
    if (name === 'item') return !last && i + 2 === segs.length && typeof sc.itemValue === 'function' ? sc.itemValue(segs[i + 1]) : null; // item.product, item.total (basket aggregates, section 9.9)
    if (name === 'performance') return !last && i + 2 === segs.length && typeof sc.performanceValue === 'function' ? sc.performanceValue(segs[i + 1]) : null; // performance.<id> (section 4.5)
    const kind = sc.kindOf(name);
    if (kind === 'component') {
      if (last) return null;
      const inst = sc.instances(name);
      if (!inst || inst.length === 0) return null;
      sc = inst[0];
      continue;
    }
    if (kind === 'property' && !last) {
      if (i + 2 !== segs.length) return null;
      const sel = sc.selectedValue(name);
      if (!sel) return null;
      const key = segs[i + 1];
      if (key === 'code') return sel.code ?? null;
      if (key === 'label') return sel.label ?? null;
      return Object.hasOwn(sel.data, key) ? sel.data[key] : null;
    }
    if (!last) return null;
    if (kind === null) return null;
    return sc.get(name);
  }
  return null;
}

const is_number = (x) => x instanceof Decimal;

const MODES = new Set(['half-up', 'half-even', 'up', 'down']);

/** Is the value `true` in the sense of "an expression is true" (section 8.3). */
export const isTrue = (v) => v === true;

/**
 * Evaluate an AST.
 * @param {import('./parser.js').Node} node
 * @param {object} scope
 * @returns {unknown}
 */
export function evalExpr(node, scope) {
  switch (node.t) {
    case 'lit':
      return node.v;
    case 'ref':
      return resolvePath(node.path, scope);
    case 'op':
      return evalOp(node, scope);
    case 'if':
      return isTrue(evalExpr(node.cond, scope)) ? evalExpr(node.then, scope) : evalExpr(node.else, scope);
    case 'match': {
      const x = evalExpr(node.subject, scope);
      for (const arm of node.arms) {
        if (arm.when.some((p) => valuesEqual(x, p))) return evalExpr(arm.then, scope);
      }
      return node.else ? evalExpr(node.else, scope) : null;
    }
    case 'call':
      return evalCall(node, scope);
    case 'list':
    case 'range':
      return null; // only meaningful on the right of 'in'
    default:
      return null;
  }
}

function evalOp(node, scope) {
  const { op, args } = node;
  switch (op) {
    case 'and': {
      const a = evalExpr(args[0], scope);
      if (a === false) return false;
      const b = evalExpr(args[1], scope);
      if (b === false) return false;
      return a === true && b === true ? true : null;
    }
    case 'or': {
      const a = evalExpr(args[0], scope);
      if (a === true) return true;
      const b = evalExpr(args[1], scope);
      if (b === true) return true;
      return a === false && b === false ? false : null;
    }
    case 'not': {
      const a = evalExpr(args[0], scope);
      return a === true ? false : a === false ? true : null;
    }
    case '==':
      return valuesEqual(evalExpr(args[0], scope), evalExpr(args[1], scope));
    case '!=':
      return !valuesEqual(evalExpr(args[0], scope), evalExpr(args[1], scope));
    case '<':
    case '<=':
    case '>':
    case '>=':
      return compare(op, evalExpr(args[0], scope), evalExpr(args[1], scope));
    case 'in':
      return evalIn(args[0], args[1], scope);
    case '-':
      if (args.length === 1) {
        const a = evalExpr(args[0], scope);
        return is_number(a) ? a.neg() : null;
      }
    // falls through
    case '+':
    case '*':
    case '/': {
      const a = evalExpr(args[0], scope);
      const b = evalExpr(args[1], scope);
      if (!is_number(a) || !is_number(b)) return null;
      if (op === '+') return a.add(b);
      if (op === '-') return a.sub(b);
      if (op === '*') return a.mul(b);
      return a.div(b);
    }
    default:
      return null;
  }
}

function compare(op, a, b) {
  let c;
  if (is_number(a) && is_number(b)) c = a.cmp(b);
  else if (typeof a === 'string' && typeof b === 'string') c = compareCodePoints(a, b);
  else return null;
  switch (op) {
    case '<':
      return c < 0;
    case '<=':
      return c <= 0;
    case '>':
      return c > 0;
    default:
      return c >= 0;
  }
}

function evalIn(leftNode, right, scope) {
  if (right.t === 'range') {
    // a in lo .. hi  ==  a >= lo and a <= hi
    return evalOp(
      {
        op: 'and',
        args: [
          { t: 'op', op: '>=', args: [leftNode, right.lo] },
          { t: 'op', op: '<=', args: [leftNode, right.hi] },
        ],
      },
      scope,
    );
  }
  const a = evalExpr(leftNode, scope);
  if (right.t === 'list') {
    for (const item of right.items) if (valuesEqual(a, evalExpr(item, scope))) return true;
    return false;
  }
  // name of a list constant
  const list = evalExpr(right, scope);
  if (!Array.isArray(list)) return null;
  return list.some((x) => valuesEqual(a, x));
}

/** Bare-name arguments (table, column, component) are not evaluated. */
function bareName(node) {
  return node.t === 'ref' && node.path.length === 1 ? node.path[0] : null;
}

function evalCall(node, scope) {
  const { name, args } = node;
  // functions that need lazy or unevaluated arguments
  switch (name) {
    case 'if_null': {
      const x = evalExpr(args[0], scope);
      return x === null ? evalExpr(args[1], scope) : x;
    }
    case 'count':
    case 'present': {
      const c = bareName(args[0]);
      if (c === null || scope.kindOf(c) !== 'component') return null;
      const n = scope.countOf(c);
      return name === 'count' ? Decimal.fromInt(n) : n > 0;
    }
    case 'sum_of':
    case 'min_of':
    case 'max_of':
    case 'count_of':
    case 'any_of':
    case 'all_of': {
      const c = bareName(args[0]);
      if (c === null || scope.kindOf(c) !== 'component') return null;
      return aggregate(name, scope.allInstances(c).map((inst) => evalExpr(args[1], inst)));
    }
    case 'grid': {
      const t = scope.tables[bareName(args[0])];
      if (!t || t.type !== 'grid') return null;
      return gridCell(t, args.slice(1).map((a) => evalExpr(a, scope)));
    }
    case 'lookup': {
      const t = scope.tables[bareName(args[0])];
      const col = bareName(args[2]);
      if (!t || t.type !== 'rows' || col === null) return null;
      const row = findRow(t, evalExpr(args[1], scope));
      if (!row) return null;
      const v = rowCell(t, row, col);
      return v === undefined ? null : v;
    }
    case 'has': {
      const t = scope.tables[bareName(args[0])];
      if (!t || t.type !== 'rows') return null;
      return findRow(t, evalExpr(args[1], scope)) !== null;
    }
    default:
  }
  const v = args.map((a) => evalExpr(a, scope));
  return callPlain(name, v);
}

const is_text = (x) => typeof x === 'string';

/** The aggregates over the instances of a component (section 8.6): `values` is the value of the expression for each instance. */
export function aggregate(name, values) {
  switch (name) {
    case 'count_of':
      return Decimal.fromInt(values.filter((v) => v === true).length);
    case 'any_of':
      return values.some((v) => v === true);
    case 'all_of':
      return values.every((v) => v === true);
    case 'sum_of':
      if (!values.every(is_number)) return null;
      return values.reduce((a, b) => a.add(b), new Decimal(0n));
    default:
      if (values.length === 0 || !values.every(is_number)) return null;
      return values.reduce((a, b) => ((name === 'min_of' ? b.lt(a) : b.gt(a)) ? b : a));
  }
}

export function callPlain(name, v) {
  switch (name) {
    case 'is_null':
      return v[0] === null;
    case 'is_number':
      return is_number(v[0]);
    case 'is_text':
      return is_text(v[0]);
    case 'number':
      if (is_number(v[0])) return v[0];
      if (is_text(v[0]) && Decimal.isDecimalString(v[0])) return Decimal.parse(v[0]);
      return null;
    case 'text':
      if (is_number(v[0])) return v[0].toString();
      if (typeof v[0] === 'boolean') return v[0] ? 'true' : 'false';
      return is_text(v[0]) ? v[0] : null;
    case 'format': {
      const [x, d] = v;
      if (!is_number(x) || !is_number(d) || !d.isInteger() || d.lt(new Decimal(0n)) || d.gt(Decimal.fromInt(12))) return null;
      return x.toFixed(Number(d.m));
    }
    case 'min':
    case 'max': {
      if (v.length === 0 || !v.every(is_number)) return null;
      return v.reduce((a, b) => ((name === 'min' ? b.lt(a) : b.gt(a)) ? b : a));
    }
    case 'abs':
      return is_number(v[0]) ? v[0].abs() : null;
    case 'round': {
      const x = v[0];
      const step = v.length > 1 ? v[1] : ONE;
      const mode = v.length > 2 ? v[2] : 'half-up';
      if (!is_number(x) || !is_number(step) || !is_text(mode) || !MODES.has(mode)) return null;
      return x.round(step, mode);
    }
    case 'floor':
      return is_number(v[0]) ? v[0].round(ONE, 'down') : null;
    case 'ceil':
      return is_number(v[0]) ? v[0].round(ONE, 'up') : null;
    case 'len':
      return is_text(v[0]) ? Decimal.fromInt(Array.from(v[0]).length) : null;
    case 'concat': {
      let out = '';
      for (const x of v) {
        if (is_text(x)) out += x;
        else if (is_number(x)) out += x.toString();
        else return null;
      }
      return out;
    }
    case 'contains':
      return is_text(v[0]) && is_text(v[1]) ? v[0].includes(v[1]) : null;
    case 'starts_with':
      return is_text(v[0]) && is_text(v[1]) ? v[0].startsWith(v[1]) : null;
    case 'ends_with':
      return is_text(v[0]) && is_text(v[1]) ? v[0].endsWith(v[1]) : null;
    case 'substring': {
      const [t, start, len] = v;
      if (!is_text(t) || !is_number(start) || !start.isInteger()) return null;
      if (v.length > 2 && (!is_number(len) || !len.isInteger())) return null;
      const cps = Array.from(t);
      const from = Number(start.m);
      const to = v.length > 2 ? from + Number(len.m) : cps.length;
      // the window [from, to) clipped to the text
      return cps.slice(Math.max(0, from), Math.max(0, Math.min(cps.length, to))).join('');
    }
    case 'upper':
    case 'lower': {
      if (!is_text(v[0])) return null;
      // simple (one-to-one) case mapping: keep a character when its full mapping is not a single code point
      return Array.from(v[0])
        .map((ch) => {
          const m = name === 'upper' ? ch.toUpperCase() : ch.toLowerCase();
          return Array.from(m).length === 1 ? m : ch;
        })
        .join('');
    }
    case 'replace':
      if (!is_text(v[0]) || !is_text(v[1]) || !is_text(v[2]) || v[1] === '') return null;
      return v[0].split(v[1]).join(v[2]);
    default:
      return null;
  }
}

/** Function names with their allowed argument counts (used by the validator). */
export const FUNCTION_ARITY = {
  is_null: [1, 1],
  is_number: [1, 1],
  is_text: [1, 1],
  if_null: [2, 2],
  number: [1, 1],
  text: [1, 1],
  format: [2, 2],
  min: [1, Infinity],
  max: [1, Infinity],
  abs: [1, 1],
  round: [1, 3],
  floor: [1, 1],
  ceil: [1, 1],
  len: [1, 1],
  concat: [1, Infinity],
  contains: [2, 2],
  starts_with: [2, 2],
  ends_with: [2, 2],
  substring: [2, 3],
  upper: [1, 1],
  lower: [1, 1],
  replace: [3, 3],
  grid: [2, 9],
  lookup: [3, 3],
  has: [2, 2],
  count: [1, 1],
  present: [1, 1],
  sum_of: [2, 2],
  min_of: [2, 2],
  max_of: [2, 2],
  count_of: [2, 2],
  any_of: [2, 2],
  all_of: [2, 2],
};
