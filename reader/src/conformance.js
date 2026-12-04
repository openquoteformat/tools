// Comparison of an `expect` object with a result (section 14) and the case runner.

import { Decimal } from './decimal.js';
import { evaluate } from './evaluate.js';

/** Numbers compare numerically (JSON numbers and decimal strings); other values structurally. */
function sameValue(expected, actual) {
  if (typeof expected === 'number' && (typeof actual === 'number' || typeof actual === 'string')) {
    const a = Decimal.tryFrom(expected);
    const b = typeof actual === 'number' ? Decimal.tryFrom(actual) : Decimal.isDecimalString(actual) ? Decimal.parse(actual) : null;
    return a !== null && b !== null && a.eq(b);
  }
  if (typeof expected === 'string' && typeof actual === 'number') return false;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.length === actual.length && expected.every((e, i) => sameValue(e, actual[i]));
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
    const ek = Object.keys(expected);
    const ak = Object.keys(actual);
    return ek.length === ak.length && ek.every((k) => Object.hasOwn(actual, k) && sameValue(expected[k], actual[k]));
  }
  return expected === actual;
}

const show = (x) => (x === undefined ? 'undefined' : JSON.stringify(x));

/**
 * Compare an `expect` object with a result.
 * @param {object} expect
 * @param {object} result
 * @param {string} [path] prefix of the reported paths
 * @returns {{ path: string, expected: unknown, actual: unknown, note?: string }[]} the differences
 */
export function compareExpect(expect, result, path = '') {
  const diffs = [];
  const at = (p) => (path ? `${path}.${p}` : p);
  const diff = (p, expected, actual, note) => diffs.push({ path: at(p), expected, actual, ...(note ? { note } : {}) });
  for (const k of ['status', 'unitTotal', 'total', 'orderCode', 'market', 'hidden']) {
    // `market`: the market echoed in the result; `hidden: false` expects the member to be absent
    if (Object.hasOwn(expect, k) && (expect[k] === false && k === 'hidden' ? result[k] !== undefined : expect[k] !== result[k])) diff(k, expect[k], result[k]);
  }
  if (expect.properties) {
    for (const [id, exp] of Object.entries(expect.properties)) {
      const got = result.properties.find((p) => p.id === id);
      if (!got) {
        diff(`properties.${id}`, exp, undefined, 'no such property in the result');
        continue;
      }
      for (const m of ['value', 'visible', 'origin', 'allowed']) {
        if (Object.hasOwn(exp, m) && !sameValue(exp[m], got[m])) diff(`properties.${id}.${m}`, exp[m], got[m]);
      }
    }
  }
  if (expect.lines) {
    if (expect.lines.length !== result.lines.length) {
      diff('lines', expect.lines.map((l) => l.id), result.lines.map((l) => l.id), `expected ${expect.lines.length} line(s), got ${result.lines.length}`);
    } else {
      expect.lines.forEach((exp, i) => {
        for (const [m, e] of Object.entries(exp)) if (!sameValue(e, result.lines[i][m])) diff(`lines[${i}](${result.lines[i].id}).${m}`, e, result.lines[i][m]);
      });
    }
  }
  if (expect.eco) {
    // the eco-contribution per scheme, outside the totals (section 9.7): exactly these entries, in this order
    const got = result.eco ?? [];
    if (expect.eco.length !== got.length) diff('eco', expect.eco.map((e) => e.scheme), got.map((e) => e.scheme), `expected ${expect.eco.length} scheme(s), got ${got.length}`);
    else {
      expect.eco.forEach((exp, i) => {
        for (const [m, e] of Object.entries(exp)) if (!sameValue(e, got[i][m])) diff(`eco[${i}](${got[i].scheme}).${m}`, e, got[i][m]);
      });
    }
  }
  if (expect.measures) {
    // the measures (section 4.4): exactly these entries, in this order; numbers compare numerically
    const got = result.measures ?? [];
    if (expect.measures.length !== got.length) diff('measures', expect.measures.map((e) => e.id), got.map((e) => e.id), `expected ${expect.measures.length} measure(s), got ${got.length}`);
    else {
      expect.measures.forEach((exp, i) => {
        for (const [m, e] of Object.entries(exp)) if (!sameValue(e, got[i][m])) diff(`measures[${i}](${got[i].id}).${m}`, e, got[i][m]);
      });
    }
  }
  for (const [key, idOf] of [['performances', (e) => e.id], ['certifications', (e) => e.id]]) {
    // the performances (section 4.5) and the certifications (section 4.6): exactly these entries, in this order (none when the result has none);
    // the listed members are equal, numbers compared numerically
    if (!expect[key]) continue;
    const got = result[key] ?? [];
    if (expect[key].length !== got.length) diff(key, expect[key].map(idOf), got.map(idOf), `expected ${expect[key].length} ${key} entr${expect[key].length === 1 ? 'y' : 'ies'}, got ${got.length}`);
    else {
      expect[key].forEach((exp, i) => {
        for (const [m, e] of Object.entries(exp)) if (!sameValue(e, got[i][m])) diff(`${key}[${i}](${got[i].id}).${m}`, e, got[i][m]);
      });
    }
  }
  if (expect.messages) {
    const used = new Set();
    const matches = (e, m) => ['code', 'rule', 'severity', 'on', 'text'].every((k) => !Object.hasOwn(e, k) || e[k] === m[k]) && (!Object.hasOwn(e, 'instances') || JSON.stringify(e.instances) === JSON.stringify(m.instances));
    // exact multiset matching, tried with backtracking (cases are small)
    const assign = (i) => {
      if (i === expect.messages.length) return true;
      for (let j = 0; j < result.messages.length; j++) {
        if (used.has(j) || !matches(expect.messages[i], result.messages[j])) continue;
        used.add(j);
        if (assign(i + 1)) return true;
        used.delete(j);
      }
      return false;
    };
    if (expect.messages.length !== result.messages.length || !assign(0)) {
      const brief = (m) => ({ code: m.code, ...(m.rule ? { rule: m.rule } : {}), severity: m.severity, ...(m.on ? { on: m.on } : {}), ...(m.instances ? { instances: m.instances } : {}) });
      diff('messages', expect.messages, result.messages.map(brief), 'the messages of the item must be exactly these, in any order');
    }
  }
  if (expect.components) {
    for (const [cid, exps] of Object.entries(expect.components)) {
      const comp = result.components.find((c) => c.id === cid);
      if (!comp) {
        diff(`components.${cid}`, exps, undefined, 'no such component in the result');
        continue;
      }
      if (comp.instances.length !== exps.length) {
        diff(`components.${cid}`, `${exps.length} instance(s)`, `${comp.instances.length} instance(s)`);
        continue;
      }
      exps.forEach((e, i) => diffs.push(...compareExpect(e, comp.instances[i], at(`components.${cid}[${i}]`))));
    }
  }
  if (Object.hasOwn(expect, 'ignored') && !sameValue(expect.ignored, result.ignored)) diff('ignored', expect.ignored, result.ignored);
  if (Object.hasOwn(expect, 'visual') && !sameValue(expect.visual, result.visual)) diff('visual', expect.visual, result.visual);
  return diffs;
}

/**
 * Run the cases of a conformance document. A case may carry `catalogues`: translation layers supplied for that case only (Part 1 section 2.8).
 * @param {import('./definition.js').Tariff|object} tariff
 * @param {{ cases: any[] }} casesDocument
 * @returns {{ passed: number, failed: number, results: { id: string, ok: boolean, differences: object[], error?: string }[] }}
 */
export function runCases(tariff, casesDocument) {
  const cases = Array.isArray(casesDocument?.cases) ? casesDocument.cases : [];
  const results = cases.map((c, i) => {
    const id = typeof c?.id === 'string' ? c.id : `#${i}`;
    try {
      const result = evaluate(tariff, c.input, { catalogues: c.catalogues });
      const differences = compareExpect(c.expect ?? {}, result);
      return { id, ok: differences.length === 0, differences };
    } catch (e) {
      return { id, ok: false, differences: [], error: e.message };
    }
  });
  const passed = results.filter((r) => r.ok).length;
  return { passed, failed: results.length - passed, results };
}
