// Benchmark of the compiled mode against the interpreter.
//
//   node bench/compile-bench.mjs <package dir | tariff.json> [...] [--changes 400] [--products 6] [--seed 1] [--json]
//
// For each tariff it prints the time of every phase of opening (`compileTariff`), the size and the reload time of the serialised
// form, the first evaluation (interpreter: includes the validation it does once; compiled: after opening), then, over `--changes`
// single-property changes from a random base configuration of each of the first `--products` products, the median and the 95th
// percentile of one evaluation by the interpreter, by the compiled tariff and by the compiled tariff read back from its bytes.
// Every result is also compared (the bench says so if one differs).

import { performance } from 'node:perf_hooks';
import { loadTariff, evaluate, compileTariff, serializeCompiled, loadCompiled, effectiveDefinition } from '../src/index.js';
import { randomInput, rng } from '../test/compiled-helpers.js';

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = args[i + 1];
  args.splice(i, 2);
  return Number(v);
};
const asJson = args.includes('--json') && args.splice(args.indexOf('--json'), 1).length === 1;
const CHANGES = flag('changes', 400);
const PRODUCTS = flag('products', 6);
const SEED = flag('seed', 1);
if (args.length === 0) {
  console.error('usage: node bench/compile-bench.mjs <package dir | tariff.json> [...] [--changes n] [--products n] [--seed n] [--json]');
  process.exit(2);
}

const ms = (x) => Math.round(x * 1000) / 1000;
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const stat = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return { median: ms(pct(s, 0.5)), p95: ms(pct(s, 0.95)), mean: ms(xs.reduce((a, b) => a + b, 0) / xs.length) };
};

/** One timed call. */
function time(fn) {
  const t = performance.now();
  let out;
  try {
    out = fn();
  } catch (e) {
    out = { error: e.message };
  }
  return [performance.now() - t, out];
}

/** A sequence of inputs, each one a single change of the previous base: `[base, ...changes]`. */
function changes(tariff, productId, r, n) {
  const base = randomInput(tariff, r, productId);
  const ids = effectiveDefinition(tariff, productId).properties.map((p) => p.id);
  const list = [base];
  for (let i = 0; i < n; i++) {
    const other = randomInput(tariff, r, productId);
    const next = structuredClone(base);
    const id = ids.length ? r.pick(ids) : null;
    if (id !== null) {
      if (Object.hasOwn(other.values, id)) next.values[id] = other.values[id];
      else delete next.values[id];
    }
    list.push(next);
  }
  return list;
}

const report = [];
for (const path of args) {
  const row = { path: path.split('/').slice(-3).join('/') };
  let t0 = performance.now();
  const fresh = () => loadTariff(path);
  const tariff = fresh();
  row.load = ms(performance.now() - t0);
  const products = Object.keys(tariff.document.products);
  row.products = products.length;
  row.documentKB = Math.round(JSON.stringify(tariff.document).length / 1024);
  const first = { product: products[0] };

  // the interpreter, cold: the first evaluation validates the tariff and builds what it needs
  const cold = fresh();
  row.interpreterFirst = ms(time(() => evaluate(cold, first))[0]);

  // opening
  const phases = {};
  t0 = performance.now();
  const compiled = await compileTariff(fresh(), { onProgress: () => {} });
  row.openTotal = ms(performance.now() - t0);
  for (const [k, v] of Object.entries(compiled.timings)) if (k !== 'total') phases[k] = ms(v);
  row.phases = phases;
  row.stats = compiled.stats;
  row.compiledFirst = ms(time(() => compiled.evaluate(first))[0]);

  // serialised form
  t0 = performance.now();
  const bytes = serializeCompiled(compiled);
  row.serializeMs = ms(performance.now() - t0);
  row.serializedKB = Math.round(bytes.length / 1024);
  t0 = performance.now();
  const reloaded = loadCompiled(bytes);
  row.reloadMs = ms(performance.now() - t0);
  row.reloadedFirst = ms(time(() => reloaded.evaluate(first))[0]);

  // single changes
  const r = rng(SEED);
  const chosen = products.slice(0, PRODUCTS);
  const sample = { interpreter: [], compiled: [], reloaded: [] };
  let differences = 0;
  let errors = 0;
  for (const p of chosen) {
    const inputs = changes(tariff, p, r, CHANGES);
    for (const i of inputs.slice(0, 40)) {
      // warm up the three engines on the same inputs
      time(() => evaluate(tariff, i));
      time(() => compiled.evaluate(i));
      time(() => reloaded.evaluate(i));
    }
    for (const i of inputs) {
      const [a, ra] = time(() => evaluate(tariff, i));
      const [b, rb] = time(() => compiled.evaluate(i));
      const [c, rc] = time(() => reloaded.evaluate(i));
      sample.interpreter.push(a);
      sample.compiled.push(b);
      sample.reloaded.push(c);
      const ja = JSON.stringify(ra);
      if (ra.error) errors++;
      if (ja !== JSON.stringify(rb) || ja !== JSON.stringify(rc)) differences++;
    }
  }
  row.evaluations = sample.interpreter.length;
  row.interpreter = stat(sample.interpreter);
  row.compiled = stat(sample.compiled);
  row.reloaded = stat(sample.reloaded);
  row.speedupMedian = ms(row.interpreter.median / row.compiled.median);
  row.speedupP95 = ms(row.interpreter.p95 / row.compiled.p95);
  row.refused = errors;
  row.differences = differences;
  report.push(row);
}

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const row of report) {
    console.log(`\n== ${row.path}  (${row.products} product(s), document ${row.documentKB} KB, load ${row.load} ms)`);
    console.log(`open: ${row.openTotal} ms  [${Object.entries(row.phases).map(([k, v]) => `${k} ${v}`).join(', ')}]`);
    console.log(`      ${Object.entries(row.stats).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    console.log(`serialised: ${row.serializedKB} KB, written in ${row.serializeMs} ms, read back in ${row.reloadMs} ms`);
    console.log(`first evaluation: interpreter ${row.interpreterFirst} ms (cold), compiled ${row.compiledFirst} ms, reloaded ${row.reloadedFirst} ms`);
    console.log(`one change (${row.evaluations} evaluations): median / p95 / mean in ms`);
    for (const k of ['interpreter', 'compiled', 'reloaded']) console.log(`  ${k.padEnd(12)} ${String(row[k].median).padStart(8)} ${String(row[k].p95).padStart(8)} ${String(row[k].mean).padStart(8)}`);
    console.log(`speed-up compiled/interpreter: x${row.speedupMedian} (median), x${row.speedupP95} (p95); ${row.refused} refused inputs; ${row.differences} result(s) different${row.differences ? '  <== PROBLEM' : ''}`);
  }
}
if (report.some((r) => r.differences)) process.exit(1);
