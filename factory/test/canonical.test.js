import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, planHash, sha256Text } from '../src/index.js';

test('RFC 8785 section 3.2.4: keys sorted, numbers and strings as ECMAScript prints them', () => {
  const input = JSON.parse('{"numbers":[333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001],"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"/","literals":[null, true, false]}');
  assert.equal(canonicalJson(input), '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}');
});

test('RFC 8785 section 3.2.3: names are sorted by UTF-16 code units, not by code points', () => {
  const o = { '\u20ac': 'Euro', '\r': 'CR', '\ufb33': 'Hebrew', '1': 'One', '\ud83d\ude00': 'Emoji', '\u0080': 'Control', '\u00f6': 'o' };
  const names = [...canonicalJson(o).matchAll(/"((?:[^"\\]|\\.)*)":/g)].map((m) => JSON.parse(`"${m[1]}"`));
  assert.deepEqual(names, ['\r', '1', '\u0080', '\u00f6', '\u20ac', '\ud83d\ude00', '\ufb33']);
});

test('numbers: integers, decimals, exponents, negative zero', () => {
  assert.equal(canonicalJson([0, -0, 1, -1, 1200, 0.5, 1.5e-7, 1e21, 123456789012345680000, 5e-324, 1.7976931348623157e308]), '[0,0,1,-1,1200,0.5,1.5e-7,1e+21,123456789012345680000,5e-324,1.7976931348623157e+308]');
  assert.throws(() => canonicalJson(NaN), TypeError);
  assert.throws(() => canonicalJson(Infinity), TypeError);
});

test('strings: only the minimal escapes, controls in lower-case hexadecimal, no escape for non-ASCII', () => {
  assert.equal(canonicalJson('\b\t\n\f\r"\\\u0001\u001f\u007fé '), '"\\b\\t\\n\\f\\r\\"\\\\\\u0001\\u001f\u007fé "');
});

test('undefined members do not exist; an undefined in an array is refused; nesting is sorted too', () => {
  assert.equal(canonicalJson({ b: undefined, a: { z: 1, y: [{ d: 1, c: 2 }] } }), '{"a":{"y":[{"c":2,"d":1}],"z":1}}');
  assert.throws(() => canonicalJson([undefined]), TypeError);
  assert.throws(() => canonicalJson(() => 1), TypeError);
});

test('the hash of a plan is the SHA-256 of its canonical form as UTF-8; key order does not matter', () => {
  assert.equal(sha256Text('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(planHash({ b: 1, a: 'é' }), sha256Text('{"a":"é","b":1}'));
  assert.equal(planHash({ b: 1, a: 'é' }), planHash({ a: 'é', b: 1 }));
});
