// What is wrong with a package, said so that a person can fix it: where (file, line and column, JSON path), which rule, why, and the
// text concerned. Pure functions, no DOM. A problem is
//   { severity: 'error' | 'warning', blocking, file, path, rule, title, message, explanation, snippet, location: { line, column, excerpt } }
// `blocking`: the tariff cannot be used until it is fixed.

import { parseJson } from '../../reader/src/definition.js';
import { LIMITS } from '../../reader/src/limits.js';

const STRICT_JSON = 'This JSON is refused by the format: an object has no two members with the same name, and there are limits of size and depth. Every program must read the same values from a package.';

// ---- JSON syntax: find the position of the first error ourselves (the messages of JSON.parse differ in each browser) ----

const WS = ' \t\n\r';

/** The first syntax error of a JSON text: `{ offset, message }`, or null when the text is valid JSON. */
export function findJsonError(text) {
  let i = 0;
  const fail = (message, at = i) => { throw Object.assign(new Error(message), { offset: at }); };
  const skip = () => { while (i < text.length && WS.includes(text[i])) i++; };
  const lit = (word) => { if (text.startsWith(word, i)) i += word.length; else fail(`Unexpected text: expected ${word}`); };
  const string = () => {
    const start = i; i++; // the opening quote
    for (;;) {
      if (i >= text.length) fail('Unterminated string: the closing quote is missing', start);
      const c = text[i];
      if (c === '"') { i++; return; }
      if (c === '\\') {
        const e = text[i + 1];
        if (e === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) fail('Bad \\u escape: four hexadecimal digits are needed', i); i += 6; } else if ('"\\/bfnrt'.includes(e ?? '#')) i += 2; else fail(`Bad escape \\${e ?? ''} in a string`, i);
      } else if (c < ' ') fail('A line break or control character inside a string: write it as \\n or \\t', i);
      else i++;
    }
  };
  const number = () => {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i));
    if (!m) fail('Bad number');
    i += m[0].length;
  };
  const value = (depth) => {
    if (depth > LIMITS.depth) fail('Nested too deeply'); // Part 0, section 8; this scanner is recursive
    skip();
    const c = text[i];
    if (c === undefined) fail('Unexpected end of the file: a value is missing');
    if (c === '{') {
      i++; skip();
      if (text[i] === '}') { i++; return; }
      for (;;) {
        skip();
        if (text[i] !== '"') fail(text[i] === '}' ? 'A trailing comma before }: remove it' : `Expected a property name in double quotes, found ${show(text[i])}`);
        string(); skip();
        if (text[i] !== ':') fail(`Expected ':' after the property name, found ${show(text[i])}`);
        i++; value(depth + 1); skip();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return; }
        fail(`Expected ',' or '}' after a value, found ${show(text[i])}${text[i] === '"' || /\d/.test(text[i] ?? '') ? ': a comma is missing' : ''}`);
      }
    } else if (c === '[') {
      i++; skip();
      if (text[i] === ']') { i++; return; }
      for (;;) {
        value(depth + 1); skip();
        if (text[i] === ',') { i++; skip(); if (text[i] === ']') fail('A trailing comma before ]: remove it'); continue; }
        if (text[i] === ']') { i++; return; }
        fail(`Expected ',' or ']' after a value, found ${show(text[i])}${text[i] === '"' || /\d/.test(text[i] ?? '') ? ': a comma is missing' : ''}`);
      }
    } else if (c === '"') string();
    else if (c === 't') lit('true');
    else if (c === 'f') lit('false');
    else if (c === 'n') lit('null');
    else if (c === '-' || (c >= '0' && c <= '9')) number();
    else fail(c === "'" ? "Single quotes are not JSON: use double quotes" : `Unexpected ${show(c)}`);
  };
  const show = (c) => (c === undefined ? 'the end of the file' : c === '\n' ? 'a line break' : `'${c}'`);
  try {
    if (text.charCodeAt(0) === 0xfeff) fail('A byte order mark at the start of the file is not allowed: save it as UTF-8 without BOM', 0);
    value(0); skip();
    if (i < text.length) fail(`Unexpected ${show(text[i])} after the end of the document`);
    return null;
  } catch (e) {
    if (e.offset === undefined) throw e;
    return { offset: e.offset, message: e.message };
  }
}

/** Line, column (both from 1) and a few lines of the text around an offset, with the caret line for the offending line. */
export function locate(text, offset, context = 2) {
  const before = text.slice(0, Math.max(0, offset));
  const line = before.split('\n').length;
  const column = offset - (before.lastIndexOf('\n') + 1) + 1;
  const lines = text.split('\n');
  const first = Math.max(1, line - context), last = Math.min(lines.length, line + context);
  const excerpt = [];
  for (let n = first; n <= last; n++) excerpt.push({ n, text: lines[n - 1].length > 200 ? `${lines[n - 1].slice(0, 200)}…` : lines[n - 1], caret: n === line ? Math.min(column, 200) : null });
  return { line, column, excerpt };
}

/** A problem for a file whose text is not valid JSON, or null. */
export function syntaxProblem(file, text, severity = 'error') {
  const e = findJsonError(text);
  if (!e) return null;
  const location = locate(text, e.offset);
  return { severity, blocking: severity === 'error', file, path: '', rule: 'JSON syntax (RFC 8259)', title: 'Invalid JSON', message: `${e.message} (line ${location.line}, column ${location.column})`, explanation: 'The file is not valid JSON, so it cannot be read. Fix the place marked below and save; every file of a package is plain JSON (no comments, no trailing commas, double quotes only).', snippet: null, location };
}

// ---- the rules of the specification, in words ----

const RULES = {
  1: ['Unique names', 'Two items of a product or block have the same id after the blocks are merged.'],
  2: ['Known functions', 'An expression calls a function that does not exist, or with the wrong number of arguments.'],
  3: ['Valid expressions', 'An expression uses a name that does not exist, or is not written correctly.'],
  4: ['No circular presence', 'The presence of a component cannot depend on itself.'],
  5: ['No reading of instances here', 'This definition may not read the instances of a component, a measure or a performance.'],
  6: ['Quote and order stages', 'A quote-stage definition must not depend on an order-stage property, and an order-stage price is for the dealer only.'],
  7: ['One price per property', 'A property has its own price and priced values at once: keep one of them.'],
  8: ['A discount code on every line', 'Every price line needs a known discount code (on the line, the property, the product or tariff.defaultDiscountCode).'],
  11: ['Ranges', 'A range holds either products or sub-ranges, never both.'],
};

const PATTERNS = [
  [/a range holds products or ranges, not both/i, () => ({ rule: '§15 rule 11', ...title(11) })],
  [/unknown discount code/i, () => ({ rule: '§9 and §15 rule 8', title: 'Unknown discount code', explanation: 'A line or value names a discount code that is not in tariff.discountCodes. Add the code there, or correct the name.' })],
  [/declared catalogue|translations?:/i, () => ({ rule: '§2.8', title: 'Translation catalogue', explanation: 'tariff.translations declares one catalogue file per language tag. The file must exist in the package and be named after its tag.' })],
  [/market/i, () => ({ rule: '§3.1', title: 'Markets', explanation: 'A market is a country code (BE, FR…). Restrictions use only, except and mode; a child cannot be looser than its parent.' })],
];
function title(n) { return { title: RULES[n][0], explanation: RULES[n][1] }; }

/** The rule, a short title and an explanation for a message of the reader's validation. */
export function explain(message) {
  const m = /\(rule (\d+)\)/.exec(message);
  if (m && RULES[m[1]]) return { rule: `§15 rule ${m[1]}`, ...title(m[1]) };
  for (const [re, f] of PATTERNS) if (re.test(message)) return f();
  return { rule: '§15 rule 9 (structure)', title: 'Does not match the format', explanation: 'A member has the wrong type, a bad value or a missing required part. The path says where; the specification (Part 1) describes each member.' };
}

// ---- JSON paths ----

/** The segments of a path such as `products.p.properties[3].values[0]`: ['products', 'p', 'properties', 3, 'values', 0]. */
export function segments(path) {
  const out = [];
  for (const m of String(path).matchAll(/([^.[\]]+)|\[(\d+)\]/g)) out.push(m[2] !== undefined ? Number(m[2]) : m[1]);
  return out;
}

/** The value at a path in a document, or undefined. */
export function valueAt(doc, path) {
  let x = doc;
  for (const s of segments(path)) { if (x === null || typeof x !== 'object') return undefined; x = x[s]; }
  return x;
}

/** A readable excerpt of the JSON at a path (pretty-printed, cut). */
export function snippetAt(doc, path, max = 600) {
  const v = valueAt(doc, path);
  if (v === undefined) return null;
  const t = JSON.stringify(v, null, 2);
  return t.length > max ? `${t.slice(0, max)}\n…` : t;
}

/**
 * Which file defines the item a path points into: an included file when it holds `products.<id>`, `blocks.<id>` or `tables.<id>`;
 * a translation catalogue for `catalogues[i]`; else tariff.json.
 * @param {string} path @param {Map<string, object>} docs parsed JSON by file name (tariff.json and the included files)
 */
export function fileOf(path, docs) {
  const [a, b] = segments(path);
  if (['products', 'blocks', 'tables'].includes(a) && typeof b === 'string') {
    for (const [file, doc] of docs) if (file !== 'tariff.json' && doc?.[a] && Object.hasOwn(doc[a], b)) return file;
  }
  return 'tariff.json';
}

// ---- turning the reader's answers into problems ----

/**
 * @param {{ path: string, message: string }[]} issues from validateTariff
 * @param {'error'|'warning'} severity
 * @param {Map<string, object>} docs parsed JSON of tariff.json and the included files (for the file and the snippet)
 */
export function fromIssues(issues, severity, docs) {
  return issues.map((it) => {
    const file = fileOf(it.path ?? '', docs);
    const doc = docs.get(file) ?? docs.get('tariff.json');
    return { severity, blocking: severity === 'error', file, path: it.path ?? '', ...explain(it.message), message: it.message, snippet: it.path ? snippetAt(doc, it.path) : null, location: null };
  });
}

/** A problem for an exception caught while loading or evaluating, with the context it happened in. */
export function runtimeProblem(error, context) {
  return { severity: 'error', blocking: false, file: '', path: '', rule: 'Viewer', title: `Unexpected problem while ${context}`, message: error?.message ?? String(error), explanation: 'The viewer caught an unexpected error and carried on. The rest of the page still works; if this looks like a bug, copy the message and report it.', snippet: error?.stack ? String(error.stack).split('\n').slice(0, 4).join('\n') : null, location: null };
}

/** Problems grouped by file, files with errors first; inside a file errors before warnings. */
export function groupProblems(problems) {
  const by = new Map();
  for (const p of problems) { const f = p.file || '(general)'; if (!by.has(f)) by.set(f, []); by.get(f).push(p); }
  const rank = (s) => (s === 'error' ? 0 : 1);
  return [...by].map(([file, list]) => ({ file, errors: list.filter((p) => p.severity === 'error').length, warnings: list.filter((p) => p.severity === 'warning').length, problems: [...list].sort((a, b) => rank(a.severity) - rank(b.severity)) }))
    .sort((a, b) => (b.errors > 0) - (a.errors > 0) || a.file.localeCompare(b.file));
}

// ---- the files of a package ----

/**
 * Check the files before the tariff is built: JSON syntax of every JSON file, then what the tariff names and the files lack.
 * @param {Map<string, Uint8Array>} files
 * @returns {{ problems: object[], docs: Map<string, object> }} `docs`: the files that parse
 */
export function diagnoseFiles(files, unlisted = new Set()) {
  const problems = [];
  const docs = new Map();
  const td = new TextDecoder('utf-8', { ignoreBOM: true }); // the mark stays, for parseJson to refuse it
  for (const [file, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!file.endsWith('.json')) continue;
    const text = td.decode(bytes).replace(/^\uFEFF/, '');
    // tariff, manifest, included and translation files are needed; a case file or another JSON file only warns
    const needed = file === 'tariff.json' || file === 'manifest.json' || !/^conformance\//.test(file);
    const p = syntaxProblem(file, text, needed ? 'error' : 'warning');
    if (p) { problems.push(p); continue; }
    // valid JSON that the reference reader refuses: duplicate members, the limits, a byte order mark
    try { docs.set(file, parseJson(td.decode(bytes), file)); } catch (e) {
      problems.push({ severity: needed ? 'error' : 'warning', blocking: needed, file, path: e.errors?.[0]?.path ?? '', rule: 'Part 0, §8', title: 'Invalid JSON', message: e.message.replace(`${file}: `, ''), explanation: STRICT_JSON, snippet: null, location: null });
    }
  }
  if (!files.has('tariff.json')) problems.push({ severity: 'error', blocking: true, file: 'tariff.json', path: '', rule: '§1.1', title: 'No tariff.json', message: 'The package has no tariff.json at its root.', explanation: 'A tariff is a tariff.json (alone, or at the root of a package folder or zip). Open the folder that contains it, or drop the file itself.', snippet: null, location: null });
  const root = docs.get('tariff.json');
  const need = (rel, why, severity = 'error') => { if (typeof rel === 'string' && !files.has(rel)) problems.push({ severity, blocking: severity === 'error', file: rel, path: '', rule: '§1', title: 'File missing', message: unlisted.has(rel) ? `${rel} is not listed in manifest.json, it is not read: ${why}.` : `${rel} is missing: ${why}.`, explanation: `The package should contain ${rel} at that exact path (paths are relative to the package root, with /).`, snippet: null, location: null }); };
  for (const rel of Array.isArray(root?.include) ? root.include : []) need(rel, 'tariff.json lists it in "include"');
  for (const [tag, rel] of Object.entries(root?.tariff?.translations ?? {})) need(rel, `tariff.translations declares it for ${tag}`);
  const manifest = docs.get('manifest.json');
  for (const f of Array.isArray(manifest?.files) ? manifest.files : []) if (typeof f?.path === 'string' && !files.has(f.path)) need(f.path, 'manifest.json lists it', 'warning');
  // media paths written anywhere in the documents
  const seen = new Set();
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (x && typeof x === 'object') {
      if (Array.isArray(x.media)) for (const m of x.media) if (typeof m?.path === 'string' && !seen.has(m.path)) { seen.add(m.path); need(m.path, 'a media entry points to it', 'warning'); }
      Object.values(x).forEach(walk);
    }
  };
  for (const [f, d] of docs) if (f !== 'manifest.json' && !/^conformance\//.test(f)) walk(d);
  return { problems, docs };
}
