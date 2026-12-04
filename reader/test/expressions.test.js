import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from '../src/decimal.js';
import { parseExpression } from '../src/parser.js';
import { fromJson } from '../src/ast-json.js';
import { evalExpr } from '../src/evaluator.js';
import { toExpr } from '../src/expr.js';
import { ExprError } from '../src/lexer.js';
import { compileTable } from '../src/tables.js';

const D = (s) => Decimal.parse(s);

/** Build a scope from plain JS vars: strings stay texts, `{n:'1.5'}` numbers, etc. */
function mkScope(vars = {}, extra = {}) {
  const conv = (v) => (v && typeof v === 'object' && 'n' in v ? D(v.n) : v);
  const props = new Map(Object.entries(vars.props ?? {}).map(([k, v]) => [k, conv(v)]));
  const consts = new Map(Object.entries(vars.consts ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.map(conv) : conv(v)]));
  const selected = vars.selected ?? {};
  const comps = vars.comps ?? {};
  return {
    tables: vars.tables ?? {},
    parent: extra.parent ?? null,
    row: extra.row ?? null,
    kindOf: (n) => (props.has(n) ? 'property' : consts.has(n) ? 'constant' : n === 'quantity' ? 'quantity' : n in comps ? 'component' : null),
    get: (n) => (n === 'quantity' ? D('1') : props.has(n) ? props.get(n) : consts.get(n)),
    selectedValue: (n) => selected[n] ?? null,
    instances: (n) => comps[n] ?? [],
    countOf: (n) => (comps[n] ?? []).length,
  };
}

const ev = (src, vars, extra) => evalExpr(toExpr(src), mkScope(vars, extra));
const num = (s) => D(s);
const same = (src, expected, vars) => {
  const r = ev(src, vars);
  if (expected instanceof Decimal) assert.ok(r instanceof Decimal && r.eq(expected), `${src} -> ${r} (expected ${expected})`);
  else assert.equal(r, expected, src);
};

test('parser: precedence and associativity (8.2)', () => {
  same('1 + 2 * 3', num('7'));
  same('(1 + 2) * 3', num('9'));
  same('10 - 2 - 3', num('5'));
  same('8 / 2 / 2', num('2'));
  same('-2 * 3', num('-6'));
  same('--2', num('2'));
  same('not false and false', false);
  same('true or false and false', true);
  same('1 < 2 and 2 < 3', true);
  same('if true then 1 else 2 + 3', num('1'));
  same('if false then 1 else 2 + 3', num('5'));
  same('1 + if true then 1 else 2', num('2'));
});

test('parser: errors', () => {
  for (const bad of ['1 +', '1 < 2 < 3', "'abc", 'a b', 'if 1 then 2', 'match x { else => 1; 1 => 2 }', '(1', '1 in 2', "'a\\n'", '@', 'f(1,)', 'match x { }']) {
    assert.throws(() => parseExpression(bad), ExprError, bad);
  }
});

test('text literals and escapes', () => {
  same("'it\\'s'", "it's");
  same("'a\\\\b'", 'a\\b');
  same("len('héé')", num('3'));
});

test('numbers: literal syntax and range tokenisation', () => {
  same('1.50 == 1.5', true);
  same('5 in 1..10', true);
  same('1.5 in 1.5..2.5', true);
  same('0.1 + 0.2 == 0.3', true);
});

// ---- 8.3 operators, line by line
test('8.3 arithmetic: numbers give numbers, otherwise null', () => {
  same('2 + 3', num('5'));
  same('2 - 3', num('-1'));
  same('2 * 3', num('6'));
  same('1 / 3', num('0.333333333333'));
  same('1 / 0', null);
  same("1 + 'a'", null);
  same("'a' + 'b'", null);
  same('null * 2', null);
  same('-null', null);
  same("-'a'", null);
  same('-(3)', num('-3'));
});

test('8.3 ordering: numbers numerically, texts by code point, else null', () => {
  same('2 < 10', true);
  same("'2' < '10'", false);
  same("'a' < 'b'", true);
  same("'B' < 'a'", true);
  same("'z' < '\u{1F600}'", true); // astral code point sorts after BMP letters
  same("'～' < '\u{1F600}'", true); // U+FF5E < U+1F600 (UTF-16 order would say otherwise)
  same('1 <= 1', true);
  same('2 >= 3', false);
  same("1 < 'a'", null);
  same('null < 1', null);
  same('true > false', null);
});

test('8.3 equality: always boolean, different types never equal', () => {
  same('1.0 == 1', true);
  same("'a' == 'a'", true);
  same("'a' == 'A'", false);
  same('null == null', true);
  same('true == true', true);
  same('true == 1', false);
  same("1 == '1'", false);
  same('null == 0', false);
  same('null != 0', true);
  same('1 != 1', false);
  same('x == null', true, { props: { x: null } });
});

test('8.3 in: list, list constant, range', () => {
  same("'a' in ['a', 'b']", true);
  same("'c' in ['a', 'b']", false);
  same('2 in [1, 1 + 1]', true);
  same('x in cols', true, { props: { x: 'b' }, consts: { cols: ['a', 'b'] } });
  same('x in cols', false, { props: { x: 'z' }, consts: { cols: ['a', 'b'] } });
  same('x in []', false, { props: { x: 1 } });
  same('5 in 1 .. 5', true);
  same('6 in 1 .. 5', false);
  same("'x' in 1 .. 5", null);
  same('null in [null]', true);
  same('x in lo .. hi', true, { props: { x: { n: '3' }, lo: { n: '1' }, hi: { n: '4' } } });
});

test('8.3 not / and / or: three-valued', () => {
  same('not true', false);
  same('not false', true);
  same('not null', null);
  same('not 1', null);
  same('true and true', true);
  same('false and null', false);
  same('null and false', false);
  same('true and null', null);
  same('null and null', null);
  same('true or null', true);
  same('null or true', true);
  same('false or false', false);
  same('false or null', null);
  same('1 and true', null);
});

test('8.3 and/or/if/match evaluate only what they need', () => {
  // the right operand would divide by zero if evaluated -> null is harmless, so prove laziness with a counter
  let reads = 0;
  const scope = mkScope();
  const base = scope.get;
  scope.kindOf = (n) => (n === 'probe' ? 'property' : null);
  scope.get = () => {
    reads++;
    return true;
  };
  void base;
  assert.equal(evalExpr(toExpr('false and probe'), scope), false);
  assert.equal(evalExpr(toExpr('true or probe'), scope), true);
  assert.equal(evalExpr(toExpr('if true then 1 else probe'), scope).toString(), '1');
  assert.equal(evalExpr(toExpr("match 1 { 1 => 2; else => probe }"), scope).toString(), '2');
  assert.equal(evalExpr(toExpr('if_null(1, probe)'), scope).toString(), '1');
  assert.equal(reads, 0);
});

test('8.3 if: null condition takes the else branch', () => {
  same('if null then 1 else 2', num('2'));
  same("if 'x' then 1 else 2", num('2'));
  same('if 1 < 2 then 1 else 2', num('1'));
});

test('8.3 match: first matching arm, else arm, null when none', () => {
  same("match 2 { 1 => 'a'; 2, 3 => 'b'; else => 'c' }", 'b');
  same("match 9 { 1 => 'a'; else => 'c' }", 'c');
  same("match 9 { 1 => 'a' }", null);
  same("match 3 { 1 => 'a'; 3 => 'b'; 3 => 'c'; }", 'b');
  same("match 'x' { 'x' => 1; else => 2 }", num('1'));
  same("match null { null => 'n'; else => 'v' }", 'n');
  same("match true { true => 'y'; false => 'n' }", 'y');
  same("match -1 { -1 => 'neg' }", 'neg');
  same("match 1.0 { 1 => 'one' }", 'one');
});

test('8.3 "is true": false, null and non-booleans count as not true', () => {
  same('if 1 then 1 else 0', num('0'));
  same("if 'true' then 1 else 0", num('0'));
});

// ---- 8.4 paths
test('8.4 names: property, computed (via scope), constant, quantity', () => {
  same('w + 1', num('11'), { props: { w: { n: '10' } } });
  same('k * 2', num('6'), { consts: { k: { n: '3' } } });
  same('quantity', num('1'));
  same('unknown', null);
});

test('8.4 p.k, p.code, p.label, null cases', () => {
  const vars = { props: { op: 'radio' }, selected: { op: { code: 'MR', label: 'Radio', data: { torque: D('20') } } } };
  same('op.torque', num('20'), vars);
  same("op.code == 'MR'", true, vars);
  same("op.label == 'Radio'", true, vars);
  same('op.missing', null, vars);
  same('op.torque.deeper', null, vars);
  same('op.torque', null, { props: { op: null }, selected: {} });
});

test('8.4 c.name, count, present, parent.name', () => {
  const child = mkScope({ props: { width: { n: '800' } } });
  const vars = { comps: { left: [child] , right: [] } };
  same('left.width', num('800'), vars);
  same('right.width', null, vars);
  same('count(left)', num('1'), vars);
  same('present(left)', true, vars);
  same('present(right)', false, vars);
  same('count(right)', num('0'), vars);
  // parent
  const parent = mkScope({ props: { power: true } });
  assert.equal(ev('parent.power', {}, { parent }), true);
  assert.equal(ev('parent.power', {}), null); // no parent
  assert.equal(ev('parent.nothing', {}, { parent }), null); // parent has no such name
  assert.equal(ev('parent.parent.power', {}, { parent }), null);
  const grand = mkScope({ props: { gp: { n: '7' } } });
  const mid = mkScope({}, { parent: grand });
  assert.equal(ev('parent.parent.gp', {}, { parent: mid }).toString(), '7');
});

test('8.4 row.col', () => {
  assert.equal(ev('row.price * 2', {}, { row: { price: D('4') } }).toString(), '8');
  assert.equal(ev('row.price', {}), null);
  assert.equal(ev('row.nope', {}, { row: { price: D('4') } }), null);
});

// ---- 8.5 type helpers
test('8.5 helpers', () => {
  same('is_null(null)', true);
  same('is_null(0)', false);
  same('is_number(1)', true);
  same("is_number('1')", false);
  same("is_text('a')", true);
  same('is_text(1)', false);
  same('if_null(null, 5)', num('5'));
  same('if_null(3, 5)', num('3'));
  same("number('12.50')", num('12.5'));
  same("number('abc')", null);
  same("number('1e3')", null);
  same('number(4)', num('4'));
  same('number(true)', null);
  same('text(12.50)', '12.5');
  same('text(true)', 'true');
  same("text('a')", 'a');
  same('text(null)', null);
  same('format(2, 2)', '2.00');
  same('format(0.125, 2)', '0.13');
  same('format(1234.5, 0)', '1235');
  same('format(1, 13)', null);
  same('format(1, 1.5)', null);
  same("format('x', 1)", null);
});

// ---- 8.6 functions
test('8.6 min, max, abs', () => {
  same('min(3, 1, 2)', num('1'));
  same('max(3, 1, 2)', num('3'));
  same('max(5)', num('5'));
  same("min(1, 'a')", null);
  same('min(1, null)', null);
  same('abs(-4.5)', num('4.5'));
  same("abs('a')", null);
});

test('8.6 round, floor, ceil', () => {
  same('round(2.5)', num('3'));
  same('round(-2.5)', num('-3'));
  same("round(2.5, 1, 'half-even')", num('2'));
  same("round(3.5, 1, 'half-even')", num('4'));
  same("round(2.1, 1, 'up')", num('3'));
  same("round(-2.1, 1, 'up')", num('-2'));
  same("round(2.9, 1, 'down')", num('2'));
  same("round(-2.1, 1, 'down')", num('-3'));
  same('round(12.3, 0.5)', num('12.5'));
  same('round(1.005, 0.01)', num('1.01'));
  same('round(1, 0)', null);
  same('round(1, -1)', null);
  same("round(1, 1, 'sideways')", null);
  same("round('a')", null);
  same('floor(-1.5)', num('-2'));
  same('ceil(-1.5)', num('-1'));
  same('ceil(1.2)', num('2'));
  same('floor(1.9)', num('1'));
});

test('8.6 text functions', () => {
  same("len('abc')", num('3'));
  same("len('\u{1F600}a')", num('2'));
  same('len(1)', null);
  same("concat('a', 1.50, 'b')", 'a1.5b');
  same("concat('a', null)", null);
  same("concat('a', true)", null);
  same("contains('hello', 'ell')", true);
  same("contains('hello', 'ELL')", false);
  same("starts_with('hello', 'he')", true);
  same("ends_with('hello', 'lo')", true);
  same("ends_with('hello', 'he')", false);
  same("contains(1, 'a')", null);
  same("substring('hello', 1, 3)", 'ell');
  same("substring('hello', 2)", 'llo');
  same("substring('hello', 3, 10)", 'lo');
  same("substring('hello', 9, 2)", '');
  same("substring('hello', 0, 0)", '');
  same("substring('hello', -2, 4)", 'he');
  same("substring('\u{1F600}ab', 1, 1)", 'a');
  same("substring('hello', 1.5)", null);
  same("upper('abc é')", 'ABC É');
  same("lower('ABC É')", 'abc é');
  same("upper('ß')", 'ß'); // simple mapping only
  same("replace('a-b-c', '-', '+')", 'a+b+c');
  same("replace('abc', '', 'x')", null);
  same("replace('abc', 'z', 'x')", 'abc');
  same("replace('aaa', 'aa', 'b')", 'ba');
});

test('8.6 grid, lookup, has', () => {
  const tables = {
    g2: compileTable({ type: 'grid', axes: [{ id: 'h', values: [1000, 1500, 2000], lookup: 'ceil' }, { id: 'w', values: [800, 1200, 1600], lookup: 'ceil' }], values: [['120.00', '150.00', '185.00'], ['140.00', '176.00', '214.00'], ['163.00', '204.00', null]] }),
    g1: compileTable({ type: 'grid', axes: [{ id: 'w', values: [10, 20], lookup: 'floor' }], values: ['1.5', '2.5'] }),
    gx: compileTable({ type: 'grid', axes: [{ id: 'w', values: [10, 20], lookup: 'exact' }], values: ['1.5', '2.5'] }),
    m: compileTable({ type: 'rows', columns: [{ id: 'ref', type: 'text' }, { id: 'torque', type: 'number' }, { id: 'ok', type: 'boolean' }], key: 'ref', rows: [['m10', 10, true], ['m20', 20, null]] }),
    n: compileTable({ type: 'rows', columns: [{ id: 'k', type: 'number' }, { id: 'name', type: 'text' }], key: 'k', rows: [[1, 'one'], [2.5, 'two and a half']] }),
  };
  const vars = { tables, props: { op: 'm20', h: { n: '1500' }, w: { n: '1000' } } };
  same('grid(g2, h, w)', num('176'), vars);
  same('grid(g2, 1000, 800)', num('120'), vars);
  same('grid(g2, 2000, 1600)', null, vars); // empty cell
  same('grid(g2, 2001, 800)', null, vars); // beyond the last value: no extrapolation
  same('grid(g2, 1, 1)', num('120'), vars); // ceil: smallest value >= x
  same("grid(g2, 'a', 800)", null, vars);
  same('grid(g2, null, 800)', null, vars);
  same('grid(g2, 1000)', null, vars); // wrong arity at run time
  same('grid(g1, 25)', num('2.5'), vars); // floor
  same('grid(g1, 10)', num('1.5'), vars);
  same('grid(g1, 9)', null, vars); // floor with nothing below
  same('grid(gx, 20)', num('2.5'), vars);
  same('grid(gx, 15)', null, vars);
  same('lookup(m, op, torque)', num('20'), vars);
  same("lookup(m, 'm10', ok)", true, vars);
  same("lookup(m, 'm20', ok)", null, vars);
  same("lookup(m, 'zz', torque)", null, vars);
  same('lookup(m, null, torque)', null, vars);
  same("lookup(n, 2.50, name)", 'two and a half', vars);
  same("lookup(n, '1', name)", null, vars); // text key does not equal a number
  same("has(m, 'm10')", true, vars);
  same("has(m, 'zz')", false, vars);
  same('has(m, null)', false, vars);
});

test('8.6 count/present with a non-component name give null', () => {
  same('count(zzz)', null);
});

// ---- 8.7 JSON form
test('8.7 JSON form has the same meaning as the text form', () => {
  const pairs = [
    ['width + 2 * 3', { op: '+', args: [{ ref: ['width'] }, { op: '*', args: [{ lit: 2 }, { lit: 3 }] }] }],
    ['-width', { op: '-', args: [{ ref: ['width'] }] }],
    ['not (width > 1)', { op: 'not', args: [{ op: '>', args: [{ ref: ['width'] }, { lit: 1 }] }] }],
    ["width in [1, 2, 10]", { op: 'in', args: [{ ref: ['width'] }, { list: [{ lit: 1 }, { lit: 2 }, { lit: 10 }] }] }],
    ['width in 1..20', { op: 'in', args: [{ ref: ['width'] }, { range: [{ lit: 1 }, { lit: 20 }] }] }],
    ['width in cols', { op: 'in', args: [{ ref: ['width'] }, { ref: ['cols'] }] }],
    ['if width > 5 then 1 else 2', { if: [{ op: '>', args: [{ ref: ['width'] }, { lit: 5 }] }, { lit: 1 }, { lit: 2 }] }],
    ["match width { 10 => 'a'; else => 'b' }", { match: { ref: ['width'] }, arms: [{ when: [{ lit: 10 }], then: { lit: 'a' } }], else: { lit: 'b' } }],
    ["concat('a', width)", { call: 'concat', args: [{ lit: 'a' }, { ref: ['width'] }] }],
    ['grid(g, width)', { call: 'grid', args: [{ name: 'g' }, { ref: ['width'] }] }],
    ["width == 10 and true", { op: 'and', args: [{ op: '==', args: [{ ref: ['width'] }, { lit: 10 }] }, { lit: true }] }],
  ];
  const tables = { g: compileTable({ type: 'grid', axes: [{ id: 'w', values: [5, 10], lookup: 'ceil' }], values: ['1.00', '2.00'] }) };
  const vars = { tables, props: { width: { n: '10' } }, consts: { cols: [num('3'), num('10')] } };
  for (const [text, json] of pairs) {
    const a = evalExpr(parseExpression(text), mkScope(vars));
    const b = evalExpr(fromJson(json), mkScope(vars));
    assert.deepEqual(String(b), String(a), text);
    assert.ok(b !== undefined);
  }
});

test('8.7 a bare string in the JSON tree is the text form; text literals use {"lit"}', () => {
  assert.equal(evalExpr(fromJson({ op: '+', args: ['1 + 1', 3] }), mkScope()).toString(), '5');
  assert.equal(evalExpr(fromJson({ lit: 'abc' }), mkScope()), 'abc');
  assert.equal(evalExpr(fromJson({ lit: null }), mkScope()), null);
  assert.equal(evalExpr(fromJson({ lit: 0.1 }), mkScope()).toString(), '0.1');
  assert.throws(() => fromJson({ bogus: 1 }), ExprError);
  assert.throws(() => fromJson({ op: '+', args: [{ lit: 1 }] }), ExprError);
  assert.throws(() => fromJson({ op: '~', args: [{ lit: 1 }, { lit: 2 }] }), ExprError);
  assert.equal(evalExpr(fromJson({ lit: 1e30 }), mkScope()).toString(), '1000000000000000000000000000000'); // an exponent is allowed (2.2)
});

test('members accepting expressions: JSON booleans and numbers are literals', () => {
  assert.equal(evalExpr(toExpr(true), mkScope()), true);
  assert.equal(evalExpr(toExpr(12.5), mkScope()).toString(), '12.5');
});
