// Timings of opening and using one package, the same code in Node and in the browser bundle.
// measure(zipBytes) -> { unzip, parse, load, validate, compile, compilePhases, firstEvalInterp, firstEvalCompiled, changeInterp, changeCompiled, sizes, counts, cases }
import * as reader from '../../reader/src/browser.js';
import { assemblePackage } from '../src/package.js';
import { summarize, evaluateView, freshInput } from '../src/model.js';
import { runAllCases } from '../src/cases.js';
import { readZip } from '../src/zip.js';

const ms = (t) => Math.round((performance.now() - t) * 10) / 10;
const sorted = (a) => [...a].sort((x, y) => x - y);
const median = (a) => sorted(a)[Math.floor(a.length / 2)];
const p95 = (a) => sorted(a)[Math.min(a.length - 1, Math.ceil(a.length * 0.95) - 1)];
const stat = (a) => ({ median: Math.round(median(a) * 100) / 100, p95: Math.round(p95(a) * 100) / 100 });

/** @param {Uint8Array} zip a package as a zip @param {{ gzipBytes?: (files: Map) => Promise<number> }} [opt] */
export async function measure(zip, opt = {}) {
  const out = {};
  let t = performance.now();
  const files = await readZip(zip); out.unzip = ms(t);
  out.rawKB = Math.round([...files.values()].reduce((n, b) => n + b.length, 0) / 1024);
  if (opt.gzipBytes) out.gzipKB = Math.round((await opt.gzipBytes(files)) / 1024);
  t = performance.now(); for (const [p, b] of files) if (p.endsWith('.json')) JSON.parse(new TextDecoder().decode(b)); out.parse = ms(t);
  t = performance.now(); const pkg = await assemblePackage(files); out.load = ms(t);
  if (!pkg.tariff) { out.loadErrors = pkg.loadErrors.slice(0, 3); return out; }
  t = performance.now(); const v = reader.validateTariff(pkg.tariff); out.validate = ms(t);
  out.valid = v.valid; out.errors = v.errors.length; out.errorSample = v.errors.slice(0, 3).map((e) => `${e.path}: ${e.message}`.slice(0, 150)); out.warnings = v.warnings.length;
  const doc = pkg.tariff.document;
  let props = 0, values = 0, cells = 0;
  try {
    for (const id of Object.keys(doc.products ?? {})) {
      const def = reader.effectiveDefinition(pkg.tariff, id);
      props += def.properties.length;
      for (const p of def.properties) if (p.type === 'choice') values += reader.choiceValues(pkg.tariff, p).length;
    }
  } catch (e) { out.defError = e.message.slice(0, 120); }
  const count = (x) => (Array.isArray(x) ? x.reduce((n, y) => n + (Array.isArray(y) ? count(y) : 1), 0) : 0);
  for (const tb of Object.values(doc.tables ?? {})) cells += tb.rows ? tb.rows.length * (tb.columns?.length ?? 1) : count(tb.values);
  out.products = Object.keys(doc.products ?? {}).length; out.properties = props; out.values = values; out.tableCells = cells;
  if (!v.valid) return out;

  t = performance.now();
  const compiled = await reader.compileTariff(pkg.tariff, { onProgress: () => {} }); out.compile = ms(t); out.compilePhases = compiled.timings;
  const s = summarize(compiled.tariff);
  const hasChoice = (p) => { try { const r = evaluateView(compiled.tariff, freshInput(p.id, {}, s)); return r.form?.properties.some((q) => q.type === 'choice' && (q.allowed?.length ?? 0) > 1); } catch { return false; } };
  const pick = s.products.find(hasChoice) ?? s.products[0];
  const base = freshInput(pick.id, {}, s);
  const fresh = (await assemblePackage(files)).tariff; // an interpreter that has not evaluated yet (the expression text cache is process-wide)
  t = performance.now(); try { reader.evaluate(fresh, base); } catch (e) { out.evalError = e.message.slice(0, 100); } out.firstEvalInterp = ms(t);
  t = performance.now(); try { compiled.evaluate(base); } catch { /* */ } out.firstEvalCompiled = ms(t);
  const form = evaluateView(compiled.tariff, base).form;
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const options = form.properties.filter((q) => q.visible && q.origin !== 'bound' && ((q.type === 'choice' && (q.allowed?.length ?? 0) > 1) || (q.type === 'number' && q.min !== null && q.max !== null)));
  const ti = [], tc = [], tv = [];
  for (let i = 0; i < 20 && options.length; i++) {
    const q = options[Math.floor(rnd() * options.length)];
    const val = q.type === 'choice' ? q.allowed[Math.floor(rnd() * q.allowed.length)] : Math.round(q.min + rnd() * (q.max - q.min));
    const input = { ...base, values: { [q.id]: val } };
    let a = performance.now(); try { reader.evaluate(fresh, input); } catch { /* */ } ti.push(performance.now() - a);
    a = performance.now(); try { compiled.evaluate(input); } catch { /* */ } tc.push(performance.now() - a);
    a = performance.now(); try { evaluateView(compiled.tariff, input, { evaluate: (_t, x) => compiled.evaluate(x) }); } catch { /* */ } tv.push(performance.now() - a);
  }
  out.changes = ti.length; out.changeInterp = stat(ti); out.changeCompiled = stat(tc); out.changeWithForm = stat(tv); out.product = pick.id;
  const rep = runAllCases(compiled.tariff, pkg.cases);
  out.cases = { total: rep.total, pass: rep.passed, fail: rep.failed, firstFail: rep.files.flatMap((f) => f.cases.filter((c) => !c.ok)).slice(0, 2).map((c) => `${c.id}: ${(c.differences[0] ? `${c.differences[0].path} exp ${JSON.stringify(c.differences[0].expected)} got ${JSON.stringify(c.differences[0].actual)}` : c.error ?? '').slice(0, 130)}`) };
  return out;
}
