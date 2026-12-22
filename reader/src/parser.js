// Recursive-descent parser for the expression grammar (section 8.2). Text -> AST.
//
// AST node shapes (shared with ast-json.js):
//   { t: 'lit',  v }                      v: null | boolean | Decimal | string
//   { t: 'ref',  path: string[] }
//   { t: 'op',   op, args: Node[] }       + - * / (unary '-' has one arg), not, and, or, == != < <= > >=, in
//   { t: 'list', items: Node[] }          only as right operand of 'in'
//   { t: 'range', lo: Node, hi: Node }    only as right operand of 'in'
//   { t: 'if',   cond, then, else }
//   { t: 'match', subject, arms: [{ when: (null|boolean|Decimal|string)[], then }], else: Node|null }
//   { t: 'call', name, args: Node[] }

import { Decimal } from './decimal.js';
import { ExprError, tokenize } from './lexer.js';
import { LIMITS } from './limits.js';

/** @typedef {{t: string, [k: string]: any}} Node */

class Parser {
  /** @param {string} src */
  constructor(src) {
    this.src = src;
    this.toks = tokenize(src);
    this.i = 0;
    this.depth = 0;
  }

  /** The methods that call themselves go through here: nesting is limited before the call stack is. */
  nested(fn) {
    if (this.depth === LIMITS.depth) throw new ExprError(TOO_DEEP, this.tok.pos);
    this.depth++;
    const node = fn();
    this.depth--;
    return node;
  }

  get tok() {
    return this.toks[this.i];
  }

  is(type, value) {
    const t = this.tok;
    return t.type === type && (value === undefined || t.value === value);
  }

  accept(type, value) {
    if (this.is(type, value)) return this.toks[this.i++];
    return null;
  }

  expect(type, value) {
    const t = this.accept(type, value);
    if (!t) throw new ExprError(`expected ${value ?? type} but found ${describe(this.tok)}`, this.tok.pos);
    return t;
  }

  parseAll() {
    const node = this.expr();
    if (!this.is('eof')) throw new ExprError(`unexpected ${describe(this.tok)}`, this.tok.pos);
    return node;
  }

  expr() {
    return this.nested(() => this.or());
  }

  or() {
    let left = this.and();
    while (this.accept('kw', 'or')) left = { t: 'op', op: 'or', args: [left, this.and()] };
    return left;
  }

  and() {
    let left = this.not();
    while (this.accept('kw', 'and')) left = { t: 'op', op: 'and', args: [left, this.not()] };
    return left;
  }

  not() {
    if (this.accept('kw', 'not')) return { t: 'op', op: 'not', args: [this.nested(() => this.not())] };
    return this.cmp();
  }

  cmp() {
    const left = this.add();
    const t = this.tok;
    if (t.type === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.value)) {
      this.i++;
      return { t: 'op', op: t.value, args: [left, this.add()] };
    }
    if (this.accept('kw', 'in')) {
      if (this.is('op', '[')) {
        return { t: 'op', op: 'in', args: [left, this.list()] };
      }
      const first = this.add();
      if (this.accept('op', '..')) {
        const hi = this.add();
        return { t: 'op', op: 'in', args: [left, { t: 'range', lo: first, hi }] };
      }
      if (first.t !== 'ref') throw new ExprError("'in' needs a list, a range or the name of a list constant", this.tok.pos);
      return { t: 'op', op: 'in', args: [left, first] };
    }
    return left;
  }

  list() {
    this.expect('op', '[');
    const items = [];
    if (!this.is('op', ']')) {
      items.push(this.expr());
      while (this.accept('op', ',')) items.push(this.expr());
    }
    this.expect('op', ']');
    return { t: 'list', items };
  }

  add() {
    let left = this.mul();
    for (;;) {
      const t = this.tok;
      if (t.type === 'op' && (t.value === '+' || t.value === '-')) {
        this.i++;
        left = { t: 'op', op: t.value, args: [left, this.mul()] };
      } else return left;
    }
  }

  mul() {
    let left = this.unary();
    for (;;) {
      const t = this.tok;
      if (t.type === 'op' && (t.value === '*' || t.value === '/')) {
        this.i++;
        left = { t: 'op', op: t.value, args: [left, this.unary()] };
      } else return left;
    }
  }

  unary() {
    if (this.accept('op', '-')) return { t: 'op', op: '-', args: [this.nested(() => this.unary())] };
    return this.primary();
  }

  primary() {
    const t = this.tok;
    switch (t.type) {
      case 'num':
        this.i++;
        return { t: 'lit', v: Decimal.parse(t.value) };
      case 'text':
        this.i++;
        return { t: 'lit', v: t.value };
      case 'kw':
        if (t.value === 'true' || t.value === 'false') {
          this.i++;
          return { t: 'lit', v: t.value === 'true' };
        }
        if (t.value === 'null') {
          this.i++;
          return { t: 'lit', v: null };
        }
        if (t.value === 'if') return this.ifExpr();
        if (t.value === 'match') return this.matchExpr();
        throw new ExprError(`unexpected keyword '${t.value}'`, t.pos);
      case 'op':
        if (t.value === '(') {
          this.i++;
          const e = this.expr();
          this.expect('op', ')');
          return e;
        }
        throw new ExprError(`unexpected '${t.value}'`, t.pos);
      case 'name': {
        this.i++;
        if (this.accept('op', '(')) {
          const args = [];
          if (!this.is('op', ')')) {
            args.push(this.expr());
            while (this.accept('op', ',')) args.push(this.expr());
          }
          this.expect('op', ')');
          return { t: 'call', name: t.value, args };
        }
        const path = [t.value];
        while (this.is('op', '.')) {
          this.i++;
          path.push(this.expect('name').value);
        }
        return { t: 'ref', path };
      }
      default:
        throw new ExprError(`unexpected ${describe(t)}`, t.pos);
    }
  }

  ifExpr() {
    this.expect('kw', 'if');
    const cond = this.expr();
    this.expect('kw', 'then');
    const thenN = this.expr();
    this.expect('kw', 'else');
    const elseN = this.expr();
    return { t: 'if', cond, then: thenN, else: elseN };
  }

  literal() {
    const t = this.tok;
    if (t.type === 'op' && t.value === '-') {
      this.i++;
      const num = this.expect('num');
      return Decimal.parse(num.value).neg();
    }
    if (t.type === 'num') {
      this.i++;
      return Decimal.parse(t.value);
    }
    if (t.type === 'text') {
      this.i++;
      return t.value;
    }
    if (t.type === 'kw' && (t.value === 'true' || t.value === 'false')) {
      this.i++;
      return t.value === 'true';
    }
    if (t.type === 'kw' && t.value === 'null') {
      this.i++;
      return null;
    }
    throw new ExprError(`expected a literal in match arm but found ${describe(t)}`, t.pos);
  }

  matchExpr() {
    this.expect('kw', 'match');
    const subject = this.expr();
    this.expect('op', '{');
    const arms = [];
    let elseN = null;
    for (;;) {
      if (this.accept('kw', 'else')) {
        this.expect('op', '=>');
        elseN = this.expr();
        this.accept('op', ';');
        if (!this.is('op', '}')) throw new ExprError("'else' must be the last arm of a match", this.tok.pos);
        break;
      }
      const when = [this.literal()];
      while (this.accept('op', ',')) when.push(this.literal());
      this.expect('op', '=>');
      arms.push({ when, then: this.expr() });
      if (this.accept('op', ';')) {
        if (this.is('op', '}')) break;
        continue;
      }
      break;
    }
    this.expect('op', '}');
    return { t: 'match', subject, arms, else: elseN };
  }
}

function describe(t) {
  return t.type === 'eof' ? 'end of expression' : `'${t.value}'`;
}

/**
 * Parse the text form of an expression.
 * @param {string} src
 * @returns {Node}
 * @throws {ExprError}
 */
export function parseExpression(src) {
  const ast = new Parser(src).parseAll();
  checkHeight(ast);
  return ast;
}

const TOO_DEEP = `over the limit of ${LIMITS.depth} nested levels in an expression`;

/** A long sum is parsed by a loop and still makes a deep tree, which the evaluator walks recursively. Without recursion. */
export function checkHeight(ast) {
  const stack = [[ast, 1]];
  while (stack.length) {
    const [node, depth] = stack.pop();
    if (depth > LIMITS.depth) throw new ExprError(TOO_DEEP, 0);
    const children = node.t === 'match' ? [node.subject, node.else, ...node.arms.map((a) => a.then)] : [node.cond, node.then, node.else, node.lo, node.hi, ...(node.args ?? []), ...(node.items ?? [])];
    for (const c of children) if (c) stack.push([c, depth + 1]);
  }
}
