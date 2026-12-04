#!/usr/bin/env node
// oqf: command line of the OpenQuote Format reference reader.
//   oqf validate <file or directory>
//   oqf eval <tariff> <input.json> [--catalogue file.json ...]   (extra translation layers, later ones win)
//   oqf i18n extract <tariff> --locale <tag>   (every translatable text with its key, as a catalogue to translate)
//   oqf i18n missing <tariff> --locale <tag> [--strict]   (the keys with no text written for that locale)
//   oqf list <tariff> --market <ISO 3166-1 alpha-2> [--json]   (the ranges and products as they appear in a market)
//   oqf test <tariff> [cases.json ...]      (a package without case files runs conformance/*.json)
//   oqf order <tariff> <order.json>         (checks an order against the tariff: specification, Part 2, section 4)
//   oqf verdict <tariff> [cases.json ...] [--json]   (valid + cases pass: ends with one VERDICT line; exit 0 success, 1 failed)
//   oqf bench <tariff> <prices.csv | cases.json> [...] [--tolerance n] [--json]
//                                            (price bench: values in, expected supplier price out; ends with one BENCH line)

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { computeVerdict, checkOrder, coverage, evaluate, extractCatalogue, listForMarket, loadTariff, tagProblem, countryProblem, parseBenchTable, runBench, runCases, validateTariff, LoadError, EvaluationError } from '../src/index.js';
import { formatIssue } from '../src/validate.js';

const USAGE = `usage:
  oqf validate <tariff file or package directory>
  oqf eval <tariff> <input.json> [--catalogue file.json ...]
  oqf i18n extract|missing <tariff> --locale <tag> [--strict]
  oqf list <tariff> --market <country code> [--json]
  oqf test <tariff> [cases.json ...]
  oqf order <tariff> <order.json>
  oqf verdict <tariff> [cases.json ...] [--json]
  oqf bench <tariff> <prices.csv | cases.json> [...] [--tolerance n] [--json]`;

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`${path}: ${e.message}`);
  }
}

function load(path) {
  try {
    return loadTariff(path);
  } catch (e) {
    if (e instanceof LoadError) {
      console.error(`cannot load ${path}: ${e.message}`);
      for (const i of e.errors) if (i.path) console.error(`  ${formatIssue(i)}`);
      process.exit(2);
    }
    throw e;
  }
}

function report(v) {
  for (const w of v.warnings) console.error(`warning: ${formatIssue(w)}`);
  for (const e of v.errors) console.error(`error: ${formatIssue(e)}`);
}

function runCaseFile(tariff, file) {
  const res = runCases(tariff, readJsonFile(file));
  for (const r of res.results) {
    if (r.ok) {
      console.log(`  PASS ${r.id}`);
      continue;
    }
    console.log(`  FAIL ${r.id}`);
    if (r.error) console.log(`    error: ${r.error}`);
    for (const d of r.differences) {
      console.log(`    ${d.path}${d.note ? ` (${d.note})` : ''}`);
      console.log(`      expected: ${JSON.stringify(d.expected)}`);
      console.log(`      obtained: ${d.actual === undefined ? 'undefined' : JSON.stringify(d.actual)}`);
    }
  }
  return res;
}

function main(argv) {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case 'validate': {
      if (args.length !== 1) return usage();
      const t = load(args[0]);
      for (const w of t.warnings) console.error(`warning: ${formatIssue(w)}`);
      const v = validateTariff(t);
      report(v);
      for (const line of v.info ?? []) console.error(`info: ${line}`);
      let failed = v.errors.length > 0;
      if (!failed && t.conformanceFiles.length) {
        // rule 10: every case of the package passes
        for (const f of t.conformanceFiles) {
          const res = runCases(t, readJsonFile(f));
          if (res.failed) {
            failed = true;
            console.error(`error: ${f}: ${res.failed} conformance case(s) fail (run: oqf test ${args[0]})`);
          }
        }
      }
      console.log(failed ? 'INVALID' : `valid (${v.warnings.length} warning(s))`);
      return failed ? 1 : 0;
    }
    case 'eval': {
      const cat = [];
      const rest = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--catalogue') cat.push(readJsonFile(args[++i] ?? ''));
        else rest.push(args[i]);
      }
      if (rest.length !== 2) return usage();
      const t = load(rest[0]);
      try {
        console.log(JSON.stringify(evaluate(t, readJsonFile(rest[1]), { catalogues: cat }), null, 2));
        return 0;
      } catch (e) {
        if (!(e instanceof EvaluationError)) throw e;
        console.error(`error: ${e.message}`);
        for (const i of e.issues) console.error(`  ${formatIssue(i)}`);
        return 1;
      }
    }
    case 'i18n': {
      const [sub, ...a] = args;
      const li = a.indexOf('--locale');
      const strict = a.includes('--strict');
      const rest = a.filter((x, i) => x !== '--strict' && i !== li && i !== li + 1);
      if (!['extract', 'missing'].includes(sub) || li < 0 || rest.length !== 1) return usage();
      const locale = a[li + 1];
      const problem = tagProblem(locale);
      if (problem) { console.error(`error: --locale: ${problem}`); return 2; }
      const t = load(rest[0]);
      const v = validateTariff(t);
      if (!v.valid) { report(v); console.error('the tariff is invalid'); return 1; }
      if (sub === 'extract') {
        console.log(JSON.stringify(extractCatalogue(t, locale), null, 2));
        return 0;
      }
      const cov = coverage(t, locale);
      for (const m of cov.missing) console.log(`${m.key}\t${m.fallbackTag ? `(falls back to ${m.fallbackTag}) ` : ''}${JSON.stringify(m.fallbackText)}`);
      console.log(`i18n ${locale}: ${cov.present.length} of ${cov.total} text(s) written, ${cov.missing.length} missing`);
      return strict && cov.missing.length ? 1 : 0;
    }
    case 'list': {
      const json = args.includes('--json');
      const mi = args.indexOf('--market');
      const rest = args.filter((x, i) => x !== '--json' && i !== mi && i !== mi + 1);
      if (mi < 0 || rest.length !== 1) return usage();
      const problem = countryProblem(args[mi + 1]);
      if (problem) { console.error(`error: --market: ${problem}`); return 2; }
      const t = load(rest[0]);
      const v = validateTariff(t);
      if (!v.valid) { report(v); console.error('the tariff is invalid'); return 1; }
      const list = listForMarket(t, args[mi + 1]);
      if (json) { console.log(JSON.stringify(list, null, 2)); return 0; }
      const note = (e) => (e.mode === 'block' ? '  (not orderable in this market)' : e.mode === 'warn' ? '  (warning in this market)' : '');
      const show = (rs, ind) => {
        for (const r of rs) {
          console.log(`${ind}range ${r.id}${note(r)}`);
          for (const p of r.products ?? []) console.log(`${ind}  ${p.id}${note(p)}`);
          show(r.ranges ?? [], `${ind}  `);
        }
      };
      console.log(`market ${list.market}`);
      show(list.ranges, '');
      for (const p of list.products) console.log(`${p.id}${note(p)}`);
      return 0;
    }
    case 'test': {
      if (args.length < 1) return usage();
      const t = load(args[0]);
      const v = validateTariff(t);
      if (!v.valid) {
        report(v);
        console.error('the tariff is invalid; cases not run');
        return 1;
      }
      const files = args.length > 1 ? args.slice(1) : t.conformanceFiles;
      if (files.length === 0) {
        console.error('no case file given and the tariff has no conformance/*.json');
        return 1;
      }
      let failed = 0;
      let passed = 0;
      for (const f of files) {
        console.log(f);
        const r = runCaseFile(t, f);
        failed += r.failed;
        passed += r.passed;
      }
      console.log(`${passed} passed, ${failed} failed`);
      return failed ? 1 : 0;
    }
    case 'order': {
      if (args.length !== 2) return usage();
      const t = load(args[0]);
      const v = validateTariff(t);
      if (!v.valid) {
        report(v);
        console.error('the tariff is invalid; order not checked');
        return 1;
      }
      // hash of the tariff bytes: manifest.json for a package, the document itself otherwise (Part 2, section 2)
      const source = statSync(args[0]).isDirectory() ? join(args[0], 'manifest.json') : args[0];
      const sha256 = createHash('sha256').update(readFileSync(source)).digest('hex');
      const res = checkOrder(t, readJsonFile(args[1]), { sha256 });
      for (const i of res.issues) console.log(`  ${i.path}: ${i.message}`);
      console.log(res.ok ? `order accepted by the check (${res.items.length} item(s))` : `ORDER REFUSED (${res.issues.length} issue(s))`);
      return res.ok ? 0 : 1;
    }
    case 'verdict': {
      const json = args.includes('--json');
      const rest = args.filter((a) => a !== '--json');
      if (rest.length < 1 || rest.some((a) => a.startsWith('--'))) return usage();
      const r = computeVerdict(rest[0], rest.slice(1));
      if (json) {
        const { details, ...out } = r;
        console.log(JSON.stringify(out, null, 2));
        return r.verdict === 'success' ? 0 : 1;
      }
      for (const d of r.details) console.log(d);
      console.log(`valid: ${r.valid ? 'yes' : 'no'}; errors: ${r.errors}; warnings: ${r.warnings}`);
      console.log(`cases: ${r.cases.files} file(s), ${r.cases.passed} passed, ${r.cases.failed} failed`);
      if (r.verdict === 'success') {
        console.log(`VERDICT: SUCCESS (valid, ${r.cases.passed} case(s) pass, ${r.warnings} warning(s))`);
      } else {
        const more = r.reasons.length > 1 ? ` (+${r.reasons.length - 1} other reason(s))` : '';
        for (const x of r.reasons.slice(1)) console.log(`reason: ${x}`);
        console.log(`VERDICT: FAILED - ${r.reasons[0]}${more}`);
      }
      return r.verdict === 'success' ? 0 : 1;
    }
    case 'bench': {
      const json = args.includes('--json');
      const ti = args.indexOf('--tolerance');
      const tolerance = ti >= 0 ? args[ti + 1] : '0';
      const rest = args.filter((a, i) => a !== '--json' && i !== ti && (ti < 0 || i !== ti + 1));
      if (rest.length < 2 || rest.some((a) => a.startsWith('--')) || !/^\d+(\.\d+)?$/.test(tolerance ?? '')) return usage();
      const t = load(rest[0]);
      const v = validateTariff(t);
      if (!v.valid) {
        report(v);
        console.error('the tariff is invalid; bench not run');
        return 1;
      }
      // a bench file is a table (one row per price) or a conformance document
      const cases = [];
      const errors = [];
      for (const f of rest.slice(1)) {
        const text = readFileSync(f, 'utf8');
        if (text.trimStart().startsWith('{')) {
          const doc = readJsonFile(f);
          if (Array.isArray(doc.cases)) cases.push(...doc.cases);
          else errors.push(`${f}: no 'cases' array`);
        } else {
          const table = parseBenchTable(text, t);
          cases.push(...table.cases);
          errors.push(...table.errors.map((e) => `${f}: ${e}`));
        }
      }
      const res = runBench(t, cases, { tolerance });
      const failed = res.failed + errors.length;
      if (json) {
        console.log(JSON.stringify({ bench: failed ? 'fail' : 'pass', ...res, errors }, null, 2));
        return failed ? 1 : 0;
      }
      const w = (k) => Math.max(8, ...res.rows.map((r) => String(r[k] ?? '').length));
      const [wi, we, wo] = [w('id'), w('expected'), w('obtained')];
      for (const r of res.rows) {
        const price = r.expected === undefined ? (r.status ? `  status ${r.status}` : '') : `  expected ${r.expected.padStart(we)}  obtained ${String(r.obtained).padStart(wo)}`;
        const gap = r.gap === undefined ? '' : `  gap ${r.gap}${r.ratio === undefined ? '' : `  ratio ${r.ratio.toFixed(4)}`}`;
        console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.id.padEnd(wi)}${price}${gap}`);
        if (!r.ok) for (const p of r.problems) console.log(`        ${p}`);
      }
      for (const e of errors) console.log(`  ERROR ${e}`);
      console.log(`${res.passed} passed, ${res.failed} failed, ${errors.length} unreadable (${res.rows.length} price(s) in ${res.ms} ms)`);
      if (res.commonRatio !== null) {
        console.log(`note: every failing price is the expected price x ${res.commonRatio}: this looks like a general price change of ${((res.commonRatio - 1) * 100).toFixed(2)} % between two versions, not like ${res.failed} mistakes`);
      }
      console.log(failed ? `BENCH: FAIL (${failed} of ${res.rows.length + errors.length})` : `BENCH: PASS (${res.passed} of ${res.rows.length})`);
      return failed ? 1 : 0;
    }
    default:
      return usage();
  }
}

function usage() {
  console.error(USAGE);
  return 2;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`oqf: ${e.message}`);
  process.exitCode = 2;
}
