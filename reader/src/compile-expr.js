// Expressions compiled to closures (sections 8.3 to 8.6). `compileNode(ast, env)` returns a function of the scope that gives
// exactly the value `evalExpr(ast, scope)` gives; nothing is parsed or looked up by node type at run time. No `eval`, no `new Function`:
// the closures are built from the tree, so a strict content security policy lets them run.
//
// `env` is the compiled tariff's view: `{ tables, gridCell }` (the tables are fixed for a tariff, so a table named in `grid`, `lookup`
// or `has` is found once, here, and a column once, here).

import { Decimal } from './decimal.js';
import { aggregate, callPlain, compareCodePoints, resolvePath, valuesEqual } from './evaluator.js';
import { findRow } from './tables.js';

const isNumber = (x) => x instanceof Decimal;

/** Names `resolvePath` gives a special meaning to: a path that starts with one of them goes through the general resolver. */
const SPECIAL = new Set(['parent', 'row', 'position', 'index', 'measure', 'performance', 'item']);

/** The name of a bare-name argument (table, column, component), else null. */
function bareName(node) {
  return node.t === 'ref' && node.path.length === 1 ? node.path[0] : null;
}

/** The order of two values of a comparison: a number, or null when they cannot be compared. */
function order(a, b) {
  if (isNumber(a) && isNumber(b)) return a.cmp(b);
  if (typeof a === 'string' && typeof b === 'string') return compareCodePoints(a, b);
  return null;
}

const COMPARE = {
  '<': (c) => c < 0,
  '<=': (c) => c <= 0,
  '>': (c) => c > 0,
  '>=': (c) => c >= 0,
};

/**
 * @param {import('./parser.js').Node} node
 * @param {{ tables: Record<string, any>, gridCell: (grid: any, args: unknown[]) => unknown }} env
 * @returns {(scope: any) => unknown}
 */
export function compileNode(node, env) {
  switch (node.t) {
    case 'lit': {
      const v = node.v;
      return () => v;
    }
    case 'ref':
      return compileRef(node.path);
    case 'op':
      return compileOp(node, env);
    case 'if': {
      const c = compileNode(node.cond, env);
      const a = compileNode(node.then, env);
      const b = compileNode(node.else, env);
      return (sc) => (c(sc) === true ? a(sc) : b(sc));
    }
    case 'match': {
      const subject = compileNode(node.subject, env);
      const arms = node.arms.map((arm) => ({ when: arm.when, then: compileNode(arm.then, env) }));
      const otherwise = node.else ? compileNode(node.else, env) : null;
      return (sc) => {
        const x = subject(sc);
        for (const arm of arms) if (arm.when.some((p) => valuesEqual(x, p))) return arm.then(sc);
        return otherwise ? otherwise(sc) : null;
      };
    }
    case 'call':
      return compileCall(node, env);
    default:
      return () => null; // a list or a range alone: only meaningful on the right of `in`
  }
}

function compileRef(segs) {
  if (segs.length === 1 && !SPECIAL.has(segs[0])) {
    // the common case: one name, a property, a computed value, a constant, `quantity` or `market`
    const name = segs[0];
    return (sc) => {
      const kind = sc.kindOf(name);
      return kind === null || kind === 'component' ? null : sc.get(name);
    };
  }
  return (sc) => resolvePath(segs, sc);
}

function compileOp(node, env) {
  const { op } = node;
  const args = node.args;
  switch (op) {
    case 'and': {
      const [fa, fb] = args.map((a) => compileNode(a, env));
      return (sc) => {
        const a = fa(sc);
        if (a === false) return false;
        const b = fb(sc);
        if (b === false) return false;
        return a === true && b === true ? true : null;
      };
    }
    case 'or': {
      const [fa, fb] = args.map((a) => compileNode(a, env));
      return (sc) => {
        const a = fa(sc);
        if (a === true) return true;
        const b = fb(sc);
        if (b === true) return true;
        return a === false && b === false ? false : null;
      };
    }
    case 'not': {
      const fa = compileNode(args[0], env);
      return (sc) => {
        const a = fa(sc);
        return a === true ? false : a === false ? true : null;
      };
    }
    case '==': {
      const [fa, fb] = args.map((a) => compileNode(a, env));
      return (sc) => valuesEqual(fa(sc), fb(sc));
    }
    case '!=': {
      const [fa, fb] = args.map((a) => compileNode(a, env));
      return (sc) => !valuesEqual(fa(sc), fb(sc));
    }
    case '<':
    case '<=':
    case '>':
    case '>=': {
      const [fa, fb] = args.map((a) => compileNode(a, env));
      const test = COMPARE[op];
      return (sc) => {
        const c = order(fa(sc), fb(sc));
        return c === null ? null : test(c);
      };
    }
    case 'in':
      return compileIn(args[0], args[1], env);
    case '-':
      if (args.length === 1) {
        const fa = compileNode(args[0], env);
        return (sc) => {
          const a = fa(sc);
          return isNumber(a) ? a.neg() : null;
        };
      }
    // falls through
    case '+':
    case '*':
    case '/': {
      const [fa, fb] = args.map((a) => compileNode(a, env));
      const apply = op === '+' ? (a, b) => a.add(b) : op === '-' ? (a, b) => a.sub(b) : op === '*' ? (a, b) => a.mul(b) : (a, b) => a.div(b);
      return (sc) => {
        const a = fa(sc);
        const b = fb(sc);
        return isNumber(a) && isNumber(b) ? apply(a, b) : null;
      };
    }
    default:
      return () => null;
  }
}

function compileIn(left, right, env) {
  const fa = compileNode(left, env);
  if (right.t === 'range') {
    // a in lo .. hi  ==  a >= lo and a <= hi
    const lo = compileNode(right.lo, env);
    const hi = compileNode(right.hi, env);
    return (sc) => {
      const a = fa(sc);
      const c1 = order(a, lo(sc));
      const ge = c1 === null ? null : c1 >= 0;
      if (ge === false) return false;
      const c2 = order(a, hi(sc));
      const le = c2 === null ? null : c2 <= 0;
      if (le === false) return false;
      return ge === true && le === true ? true : null;
    };
  }
  if (right.t === 'list') {
    const items = right.items.map((i) => compileNode(i, env));
    return (sc) => {
      const a = fa(sc);
      for (const item of items) if (valuesEqual(a, item(sc))) return true;
      return false;
    };
  }
  // the name of a list constant
  const fr = compileNode(right, env);
  return (sc) => {
    const a = fa(sc);
    const list = fr(sc);
    return Array.isArray(list) ? list.some((x) => valuesEqual(a, x)) : null;
  };
}

function compileCall(node, env) {
  const { name } = node;
  const args = node.args;
  switch (name) {
    case 'if_null': {
      const [fa, fb] = args.map((a) => compileNode(a, env));
      return (sc) => {
        const x = fa(sc);
        return x === null ? fb(sc) : x;
      };
    }
    case 'count':
    case 'present': {
      const c = bareName(args[0]);
      return (sc) => {
        if (c === null || sc.kindOf(c) !== 'component') return null;
        const n = sc.countOf(c);
        return name === 'count' ? Decimal.fromInt(n) : n > 0;
      };
    }
    case 'sum_of':
    case 'min_of':
    case 'max_of':
    case 'count_of':
    case 'any_of':
    case 'all_of': {
      const c = bareName(args[0]);
      const each = compileNode(args[1], env);
      return (sc) => {
        if (c === null || sc.kindOf(c) !== 'component') return null;
        return aggregate(name, sc.allInstances(c).map((inst) => each(inst)));
      };
    }
    case 'grid': {
      const t = env.tables[bareName(args[0])];
      if (!t || t.type !== 'grid') return () => null;
      const fs = args.slice(1).map((a) => compileNode(a, env));
      return (sc) => env.gridCell(t, fs.map((f) => f(sc)));
    }
    case 'lookup': {
      const t = env.tables[bareName(args[0])];
      const col = bareName(args[2]);
      if (!t || t.type !== 'rows' || col === null) return () => null;
      const j = t.columns.findIndex((c) => c.id === col); // the column is named in the expression: found once
      const key = compileNode(args[1], env);
      if (j < 0) return () => null;
      return (sc) => {
        const row = findRow(t, key(sc));
        return row ? (row[j] === undefined ? null : row[j]) : null;
      };
    }
    case 'has': {
      const t = env.tables[bareName(args[0])];
      if (!t || t.type !== 'rows') return () => null;
      const key = compileNode(args[1], env);
      return (sc) => findRow(t, key(sc)) !== null;
    }
    default: {
      const fs = args.map((a) => compileNode(a, env));
      return (sc) => callPlain(name, fs.map((f) => f(sc)));
    }
  }
}
