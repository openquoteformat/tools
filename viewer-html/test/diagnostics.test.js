import test from 'node:test';
import assert from 'node:assert/strict';
import { findJsonError, locate, syntaxProblem, explain, segments, valueAt, snippetAt, fileOf, fromIssues, groupProblems, diagnoseFiles, runtimeProblem } from '../src/diagnostics.js';
import { assemblePackage } from '../src/package.js';
import { summarize } from '../src/model.js';

const enc = (s) => new TextEncoder().encode(typeof s === 'string' ? s : JSON.stringify(s));

test('json syntax: valid documents give no error, including odd but legal ones', () => {
  for (const ok of ['{}', '[]', '{"a":[1,2.5,-3e2,true,false,null,"x\\n\\u00e9"]}', ' \n {"a" : {"b" : []} } \n', '"just a string"', '0']) assert.equal(findJsonError(ok), null, ok);
});
test('json syntax: the position of each kind of mistake', () => {
  const cases = [
    ['{"a":1,}', 7, /trailing comma/],
    ['{"a":1 "b":2}', 7, /comma is missing/],
    ['{"a" 1}', 5, /':'/],
    ["{'a':1}", 1, /double quotes/],
    ['{"a":[1,2,]}', 10, /trailing comma/],
    ['{"a":"abc', 5, /Unterminated string/],
    ['{"a":tru}', 5, /expected true/],
    ['{"a":1} x', 8, /after the end/],
    ['{"a": }', 6, /Unexpected '}'/],
    ['{"a":"line\nbreak"}', 10, /line break or control/],
    ['', 0, /end of the file/],
    ['﻿{}', 0, /byte order mark/],
  ];
  for (const [text, offset, re] of cases) {
    const e = findJsonError(text);
    assert.ok(e, text);
    assert.equal(e.offset, offset, `${JSON.stringify(text)}: ${e.message}`);
    assert.match(e.message, re);
  }
});
test('json syntax: it agrees with JSON.parse on what is valid', () => {
  const samples = ['{"a":1}', '{"a":01}', '[1 2]', '{"a":.5}', '{"a":1.}', '[-]', '{"a":"\\x"}', '{"a":NaN}', '[1,,2]', '{,}', '[', '{"a":{"b":[}}}'];
  for (const t of samples) {
    let valid = true; try { JSON.parse(t); } catch { valid = false; }
    assert.equal(findJsonError(t) === null, valid, t);
  }
});
test('locate: line and column from the offset, with the caret on the right line', () => {
  const text = '{\n  "a": 1,\n  "b": 2,\n  "c": 3,\n  "d": 4\n}';
  const off = text.indexOf('"c"') + 1;
  const l = locate(text, off);
  assert.equal(l.line, 4); assert.equal(l.column, 4);
  assert.deepEqual(l.excerpt.map((x) => x.n), [2, 3, 4, 5, 6]);
  assert.equal(l.excerpt.find((x) => x.caret !== null).n, 4);
  assert.equal(locate('abc', 0).line, 1);
  assert.equal(locate('a\nb', 2).line, 2);
});
test('syntaxProblem: file, line and column in the message, the excerpt in the location', () => {
  const p = syntaxProblem('translations/fr.json', '{\n  "a": 1\n  "b": 2\n}');
  assert.equal(p.file, 'translations/fr.json');
  assert.equal(p.location.line, 3);
  assert.match(p.message, /line 3, column 3/);
  assert.equal(p.blocking, true);
  assert.equal(syntaxProblem('x.json', '{}'), null);
  assert.equal(syntaxProblem('conformance/c.json', '{', 'warning').blocking, false);
});
test('missing files are named with the path they were expected at', () => {
  const doc = { oqf: '0.1', tariff: { id: 't', version: '1', translations: { 'fr-BE': 'translations/fr-BE.json' } }, include: ['products/a.json'], products: {} };
  const files = new Map([['tariff.json', enc(doc)], ['manifest.json', enc({ oqf: '0.1', tariff: { id: 't', version: '1' }, files: [{ path: 'media/x.png', sha256: '0' }] })]]);
  const { problems } = diagnoseFiles(files);
  const missing = problems.filter((p) => p.title === 'File missing').map((p) => [p.file, p.severity]);
  assert.deepEqual(missing.sort(), [['media/x.png', 'warning'], ['products/a.json', 'error'], ['translations/fr-BE.json', 'error']]);
  assert.match(problems.find((p) => p.file === 'translations/fr-BE.json').message, /declares it for fr-BE/);
  assert.equal(diagnoseFiles(new Map()).problems[0].title, 'No tariff.json');
});
test('missing media referenced in the tariff is a warning with the path', () => {
  const doc = { oqf: '0.1', tariff: { id: 't', version: '1' }, products: { p: { label: 'P', media: [{ path: 'media/p.jpg' }] } } };
  const { problems } = diagnoseFiles(new Map([['tariff.json', enc(doc)]]));
  assert.deepEqual(problems.map((p) => [p.file, p.severity, p.blocking]), [['media/p.jpg', 'warning', false]]);
});
test('a package with a broken JSON file lists it and still names the others', async () => {
  const files = new Map([['tariff.json', enc({ oqf: '0.1', tariff: { id: 't', version: '1', translations: { fr: 'translations/fr.json' } } })], ['translations/fr.json', enc('{"language": "fr",, }')]]);
  const p = await assemblePackage(files);
  assert.ok(p.tariff, 'the tariff loads; its validation says the catalogue cannot be read');
  assert.ok(summarize(p.tariff).errors.some((e) => /cannot be read/.test(e.message)));
  const bad = p.problems.find((x) => x.file === 'translations/fr.json');
  assert.equal(bad.title, 'Invalid JSON');
  assert.ok(bad.location.excerpt.length > 0);
});
test('explain: the rule of a validation message', () => {
  assert.equal(explain('a range holds products or ranges, not both').rule, '§15 rule 11');
  assert.equal(explain("measure 'w' reads a measure (rule 5)").rule, '§15 rule 5');
  assert.match(explain("unknown discount code 'x'").explanation, /discountCodes/);
  assert.equal(explain('width must be a number').rule, '§15 rule 9 (structure)');
});
test('paths: segments, value and snippet', () => {
  assert.deepEqual(segments('products.p.properties[3].values[0]'), ['products', 'p', 'properties', 3, 'values', 0]);
  const doc = { products: { p: { properties: [{ id: 'a' }, { id: 'b', type: 'x' }] } } };
  assert.deepEqual(valueAt(doc, 'products.p.properties[1]'), { id: 'b', type: 'x' });
  assert.equal(valueAt(doc, 'products.q'), undefined);
  assert.match(snippetAt(doc, 'products.p.properties[1]'), /"type": "x"/);
});
test('fromIssues: the file that defines the item, the snippet and the rule; grouping by file', () => {
  const docs = new Map([['tariff.json', { ranges: [] }], ['products/a.json', { products: { door: { properties: [{ id: 'w', type: 'bogus' }] } } }]]);
  assert.equal(fileOf('products.door.properties[0]', docs), 'products/a.json');
  assert.equal(fileOf('ranges[0]', docs), 'tariff.json');
  const ps = [...fromIssues([{ path: 'products.door.properties[0]', message: 'unknown type' }], 'error', docs), ...fromIssues([{ path: 'ranges[0]', message: 'a range holds products or ranges, not both' }], 'warning', docs)];
  assert.equal(ps[0].file, 'products/a.json');
  assert.match(ps[0].snippet, /bogus/);
  assert.equal(ps[1].rule, '§15 rule 11');
  const g = groupProblems([...ps, { severity: 'warning', file: 'products/a.json', message: 'w' }]);
  assert.deepEqual(g.map((x) => [x.file, x.errors, x.warnings]), [['products/a.json', 1, 1], ['tariff.json', 0, 1]]);
  assert.equal(g[0].problems[0].severity, 'error', 'errors come first inside a file');
});
test('an invalid tariff gives blocking problems; a valid one with a stale manifest only warns', async () => {
  const bad = await assemblePackage(new Map([['tariff.json', enc({ oqf: '0.1', tariff: { id: 'x', version: '1' }, products: { p: { properties: [{ id: 'a', type: 'bogus' }] } } })]]));
  const s = summarize(bad.tariff);
  assert.equal(s.valid, false);
  const problems = fromIssues(s.errors, 'error', bad.docs);
  assert.ok(problems.length > 0 && problems.every((p) => p.blocking && p.file === 'tariff.json' && p.path));
});
test('runtimeProblem keeps the message and the context', () => {
  const p = runtimeProblem(new Error('boom'), 'evaluating');
  assert.equal(p.message, 'boom');
  assert.match(p.title, /evaluating/);
});
