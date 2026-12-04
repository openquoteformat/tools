import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage, formatMessage, MessageSyntaxError, evaluate } from '../src/index.js';
import { withProduct } from './helpers.js';

const can = (v) => (v === null || v === undefined ? '' : String(v));
const fmt = (text, vars, locale = 'en') => formatMessage(text, (p) => vars[p] ?? null, locale, can, (v) => v, (v) => typeof v === 'number');

test('2.9 legacy mode: no typed argument, `{path}` only; everything else stands for itself, no escape', () => {
  const p = parseMessage("x{{n}}y|{ n }|{n+1}|{n|}|L'option ''");
  assert.equal(p.mode, 'legacy');
  assert.deepEqual(p.args, ['n']);
  assert.equal(fmt("x{{n}}y|{ n }|{n+1}|{n}}|L'option ''", { n: 1.5 }), "x{1.5}y|{ n }|{n+1}|1.5}|L'option ''");
});

test('2.9 ICU mode is chosen by a typed argument: apostrophe quoting, spaces in an argument', () => {
  assert.equal(parseMessage('{ n , plural, other {#}}').mode, 'icu');
  assert.equal(fmt("L''option '{n}' vaut { n } et {n, number}", { n: 3 }), "L'option {n} vaut 3 et 3");
  assert.equal(fmt("it's {n, select, other {ok}}", { n: 1 }), "it's ok"); // an apostrophe that quotes nothing stands for itself
  assert.equal(fmt("{n, select, other {'#' '{' ''}}", { n: 1 }), "'#' { '"); // `#` is special only inside a plural; `'{'` and `''` quote
});

test('2.9 plural: exact =N first, then the CLDR category of the locale of the text; # is the number minus the offset', () => {
  const t = '{n, plural, =0 {none} one {# item} other {# items}}';
  assert.deepEqual([0, 1, 2].map((n) => fmt(t, { n })), ['none', '1 item', '2 items']);
  const u = '{n, plural, one {# article} other {# articles}}';
  assert.equal(fmt(u, { n: 0 }, 'fr'), '0 article'); // French: 0 is `one`
  assert.equal(fmt(u, { n: 0 }, 'en'), '0 articles');
  assert.equal(fmt(u, { n: 2 }, 'fr-BE'), '2 articles');
  assert.equal(fmt('{n, plural, offset:1 =1 {just you} one {you and # other} other {you and # others}}', { n: 3 }), 'you and 2 others');
  assert.equal(fmt('{n, plural, other {x#}}', { n: null }), 'x'); // not a number: `other`, `#` empty
  assert.equal(fmt('{n, plural, one {a} other {b}}', { n: 'text' }), 'b');
});

test('2.9 other languages with more categories: Russian few/many, Arabic zero', () => {
  const ru = '{n, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}';
  assert.deepEqual([1, 2, 5, 21].map((n) => fmt(ru, { n }, 'ru')), ['1 файл', '2 файла', '5 файлов', '21 файл']);
  assert.equal(fmt('{n, plural, zero {z} one {o} two {t} few {f} many {m} other {x}}', { n: 0 }, 'ar'), 'z');
});

test('2.9 select, selectordinal, number', () => {
  assert.equal(fmt('{c, select, red {rouge} other {autre}}', { c: 'red' }), 'rouge');
  assert.equal(fmt('{c, select, red {rouge} other {autre}}', { c: 'blue' }), 'autre');
  assert.equal(fmt('{c, select, red {rouge} other {autre}}', { c: null }), 'autre');
  assert.deepEqual([1, 2, 3, 4].map((n) => fmt('{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}', { n })), ['1st', '2nd', '3rd', '4th']);
  assert.equal(fmt('{n, number}', { n: 1234.5 }, 'en'), '1,234.5');
  assert.equal(fmt('{n, number}', { n: 1234.5 }, 'nl-BE'), '1.234,5');
  assert.equal(fmt('{n, number, integer}', { n: 2.6 }, 'en'), '3');
  assert.equal(fmt('{n, number, percent}', { n: 0.25 }, 'en'), '25%');
  assert.equal(fmt('{n, number}', { n: 'x' }), '');
});

test('2.9 syntax errors name the problem', () => {
  const bad = {
    '{n, plural, one {x}}': /needs an 'other' branch/,
    '{n, plural, other {x}': /not closed|expected/,
    '{n, foo, other {x}}': /unsupported argument type 'foo'/,
    '{n, select, a {x} a {y} other {z}}': /selector 'a' twice/,
    '{n, number, scientific}': /unsupported number style/,
    '{n, plural, many2 {x} other {y}}': /expected '\{'/,
    '{n, select, other {x}} }': /unexpected '}'/,
    '{n, select, other {{m, select, a {x}}}}': /needs an 'other' branch/,
  };
  for (const [t, re] of Object.entries(bad)) assert.throws(() => parseMessage(t), (e) => e instanceof MessageSyntaxError && re.test(e.message), t);
});

test('2.9 in a tariff: rule messages, orderCode and price.unavailable are message labels; other labels are plain texts', () => {
  const d = withProduct({
    properties: [{ id: 'n', type: 'number', default: 2, label: '{n, plural, one {x} other {y}}' }],
    rules: [{ id: 'r', when: 'true', effect: 'info', message: { en: '{n, plural, one {# sash} other {# sashes}}' } }],
    orderCode: 'S{n, plural, one {1} other {#}}',
    lines: [{ id: 'base', kind: 'base', label: 'Frame {n}', price: { amount: 'null', unavailable: 'no price for {n, plural, one {# sash} other {# sashes}}' } }],
  });
  const r = evaluate(d, { product: 'p' });
  assert.equal(r.messages.find((m) => m.code === 'rule').text, '2 sashes');
  assert.equal(r.orderCode, 'S2');
  assert.equal(r.messages.find((m) => m.code === 'price-unavailable').text, 'no price for 2 sashes');
  assert.equal(r.properties[0].id, 'n'); // the label of a property is a plain text: braces are literal
});
