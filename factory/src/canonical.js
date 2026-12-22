// canonical.js: canonical JSON (RFC 8785, JCS) and the hash of a plan (Part 4 section 6.6). Pure: no node: import, so it runs in a browser.

import { sha256HexSync } from '@openquoteformat/reader/browser';

/**
 * RFC 8785 serialisation of a JSON value.
 * - object members sorted by the UTF-16 code units of their names (the order of the `<` operator on strings);
 * - numbers as ECMAScript prints them (what RFC 8785 asks for: `1e+30`, `0.002`, `-0` as `0`); NaN and the infinities are refused;
 * - strings with the minimal escapes of JSON (`\b \t \n \f \r \" \\`, other controls as lower-case `\u00xx`);
 * - a member whose value is `undefined` does not exist; an `undefined` in an array is refused.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: ${value} is not a JSON number`);
      return JSON.stringify(value); // ECMAScript Number::toString, as RFC 8785 section 3.2.2.3 asks
    case 'string':
      return JSON.stringify(value); // JSON.stringify escapes exactly the characters RFC 8785 lists, with lower-case \u00xx
    case 'object': {
      if (Array.isArray(value)) {
        return '[' + value.map((v) => {
          if (v === undefined) throw new TypeError('canonicalJson: undefined in an array');
          return canonicalJson(v);
        }).join(',') + ']';
      }
      if (typeof value.toJSON === 'function') return canonicalJson(value.toJSON());
      const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
    }
    default:
      throw new TypeError(`canonicalJson: ${typeof value} is not a JSON value`);
  }
}

/** SHA-256, lower-case hexadecimal, of the UTF-8 bytes of a text. */
export function sha256Text(text) {
  return sha256HexSync(new TextEncoder().encode(text));
}

/** The hash of a plan, or of an order document: SHA-256 of its canonical form (Part 4 section 6.6). */
export function planHash(plan) {
  return sha256Text(canonicalJson(plan));
}

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const without = (obj, names) => (isObject(obj) ? Object.fromEntries(Object.entries(obj).filter(([k]) => !names.includes(k))) : obj);
const each = (list, f) => (Array.isArray(list) ? list.map(f) : list);
const values = (obj, f) => (isObject(obj) ? Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, f(v)])) : obj);
const withMember = (obj, name, f) => (isObject(obj) && obj[name] !== undefined ? { ...obj, [name]: f(obj[name]) } : obj);

/** A cell in its comparable form: without its `hint`, and without `inputs` and `row` of its origin. */
export const comparableCell = (cell) => withMember(without(cell, ['hint']), 'origin', (o) => without(o, ['inputs', 'row']));

/**
 * The comparable form of a plan (Part 4 section 6.6): the plan without the texts for a person and the details of diagnosis, and only those,
 * at those places. Two programs that agree give plans of the same comparable form; the hash of a plan only identifies a file.
 */
export function comparablePlan(plan) {
  const cells = (o) => values(o, comparableCell);
  const sheet = (s) => withMember(withMember(s, 'entries', (l) => each(l, (e) => withMember(e, 'cells', cells))), 'totals', cells);
  const form = (f) => {
    let out = without(f, ['selected']);
    out = withMember(out, 'slots', (s) => values(s, (d) => without(d, ['label'])));
    out = withMember(out, 'common', cells);
    return withMember(out, 'sheets', (l) => each(l, sheet));
  };
  let out = withMember(plan, 'forms', (l) => each(l, form));
  out = withMember(out, 'todo', (l) => each(l, (t) => without(t, ['hint'])));
  return withMember(out, 'scripts', (l) => each(l, (s) => without(s, ['log'])));
}
