// Shared by the tests of the compiled mode and by bench/compile-bench.mjs: where the suites are, a seeded random generator
// and a generator of random valid configurations for a tariff.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { choiceValues, effectiveDefinition } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
export const SPEC = join(here, '..', '..', '..', 'spec');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));

/** The valid conformance fixtures: `{ name, path, cases: [{ id, input, catalogues? }] }` (path: package directory or tariff.json). */
export function conformanceSuites() {
  const root = join(SPEC, 'conformance', '0.1', 'valid');
  return readdirSync(root).sort().map((name) => {
    const dir = join(root, name);
    const isPackage = existsSync(join(dir, 'manifest.json'));
    const files = existsSync(join(dir, 'cases.json'))
      ? [join(dir, 'cases.json')]
      : existsSync(join(dir, 'conformance'))
        ? readdirSync(join(dir, 'conformance')).filter((f) => f.endsWith('.json')).sort().map((f) => join(dir, 'conformance', f))
        : [];
    return { name, path: isPackage ? dir : join(dir, 'tariff.json'), cases: files.flatMap((f) => json(f).cases ?? []) };
  });
}

/** The examples: `{ name, path, cases }`. */
export function exampleSuites() {
  const root = join(SPEC, 'examples');
  return readdirSync(root).filter((n) => existsSync(join(root, n, 'tariff.json'))).sort().map((name) => ({
    name,
    path: join(root, name, 'tariff.json'),
    cases: existsSync(join(root, name, 'cases.json')) ? (json(join(root, name, 'cases.json')).cases ?? []) : [],
  }));
}

/** A small seeded generator (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = (arr) => arr[int(0, arr.length - 1)];
  return { next, int, pick, chance: (p) => next() < p };
}

/** The value a bound of a property gives when it is a plain number (an expression bound is left to chance). */
const literalNumber = (x) => (typeof x === 'number' ? x : null);

/**
 * A random configuration of a product: values of the properties (mostly valid choices and numbers inside the bounds, sometimes not),
 * instances of components, a quantity, a stage, a language and a market.
 */
export function randomInput(tariff, r, productId, depth = 0) {
  const doc = tariff.document;
  const def = effectiveDefinition(tariff, productId);
  const values = {};
  for (const pr of def.properties) {
    if (r.chance(0.25)) continue; // left to the defaults
    switch (pr.type) {
      case 'choice': {
        const ids = choiceValues(tariff, pr).map((v) => v.id);
        if (ids.length === 0) break;
        values[pr.id] = r.chance(0.04) ? 'no-such-value' : r.pick(ids);
        break;
      }
      case 'number': {
        const lo = literalNumber(pr.min) ?? 0;
        const hi = literalNumber(pr.max) ?? lo + 5000;
        const step = typeof pr.step === 'number' && pr.step > 0 ? pr.step : pr.integer === true ? 1 : 0;
        let v = r.int(Math.floor(lo), Math.ceil(hi));
        if (step) v = lo + Math.round((v - lo) / step) * step;
        values[pr.id] = r.chance(0.03) ? hi + 1 + r.int(0, 50) : r.chance(0.03) ? null : v;
        break;
      }
      case 'boolean':
        values[pr.id] = r.chance(0.5);
        break;
      default:
        values[pr.id] = r.chance(0.5) ? `t${r.int(0, 99)}` : 'x'.repeat(r.int(0, 8));
    }
  }
  const input = { product: productId, values };
  if (r.chance(0.2)) input.quantity = r.pick([1, 2, 3, 2.5, '4']);
  if (depth === 0) {
    if (r.chance(0.2)) input.stage = 'order';
    const langs = [...(doc.tariff.languages ?? []), doc.tariff.defaultLanguage ?? 'en'];
    if (r.chance(0.4)) input.language = r.pick(langs);
    if (Array.isArray(doc.tariff.markets) && r.chance(0.4)) input.market = r.pick(doc.tariff.markets);
  }
  const components = {};
  for (const c of def.components) {
    if (depth > 2 || r.chance(0.2)) continue;
    const max = c.max ?? 1;
    const n = r.int(0, Math.min(max + (r.chance(0.1) ? 1 : 0), 4));
    components[c.id] = Array.from({ length: n }, () => {
      const accepts = c.accepts ?? [];
      const product = r.chance(0.05) ? undefined : r.pick(accepts);
      const sub = randomInput(tariff, r, product ?? accepts[0], depth + 1);
      delete sub.product;
      return product === undefined ? sub : { product, ...sub };
    });
  }
  if (Object.keys(components).length) input.components = components;
  return input;
}
