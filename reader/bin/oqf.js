#!/usr/bin/env node
// oqf: command line of the OpenQuote Format reference reader.
//   oqf validate <file or directory>
//   oqf eval <tariff> <input.json> [--catalogue file.json ...] [--conditions f ...] [--date D]
//                                            (extra translation layers, later ones win; the restrictions of dealer conditions, section 13.3)
//   oqf basket <tariff> <basket.json> [--catalogue file.json ...]   (the items of a quote or an order evaluated together, with the basket lines: Part 1 section 9.9)
//   oqf price <tariff> <input.json> [--conditions f ...] [--agreement f ...] [--code C ...] [--date D] [--dealer id] [--group g ...] [--choice id ...] [--market XX]
//                                            (the priced result: dealer conditions of section 13 and supplier agreements of section 13.1; an input with `items` is a basket)
//                                            the restrictions of the conditions (section 13.3) apply to the evaluation
//   oqf agreement <agreement.json> [<tariff>]   (validates a supplier agreement, against the tariff when it is given)
//   oqf conditions <conditions.json> [<tariff>]   (validates dealer conditions and their restrictions, rule 13; against the tariff when it is given)
//   oqf i18n extract <tariff> --locale <tag>   (every translatable text with its key, as a catalogue to translate)
//   oqf i18n missing <tariff> --locale <tag> [--strict]   (the keys with no text written for that locale)
//   oqf list <tariff> [--market <ISO 3166-1 alpha-2>] [--conditions f ...] [--date D] [--language tag] [--json]
//                                            (the ranges and products as they appear in a market and under the restrictions of the conditions)
//   oqf test <tariff> [cases.json ...]      (a package without case files runs conformance/*.json)
//   oqf order <tariff> <order.json>         (checks an order against the tariff: specification, Part 2, section 4; prints its notes)
//   oqf verdict <tariff> [cases.json ...] [--json]   (valid + cases pass: ends with one VERDICT line; exit 0 success, 1 failed)
//   oqf bench <tariff> <prices.csv | cases.json> [...] [--tolerance n] [--json]
//                                            (price bench: values in, expected supplier price out; ends with one BENCH line)
//   oqf print build|pdf|check|preview|fields ...   (print chain: the optional package @openquoteformat/print, loaded only when asked)
//   oqf factory plan|pdf|check|validate ...   (supplier order forms of Part 4: the optional package @openquoteformat/factory, loaded only when asked)

import { parseJson } from '../src/definition.js';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { applyConditions, computeVerdict, validateAgreement, validateConditions, checkOrder, coverage, evaluate, evaluateBasket, extractCatalogue, listForMarket, loadTariff, tagProblem, countryProblem, parseBenchTable, runBench, runCases, validateTariff, LoadError, EvaluationError, tariffContentSha256 } from '../src/index.js';
import { formatIssue } from '../src/validate.js';

const USAGE = `usage:
  oqf validate <tariff file or package directory>
  oqf eval <tariff> <input.json> [--catalogue file.json ...] [--conditions f ...] [--date YYYY-MM-DD]
  oqf basket <tariff> <basket.json> [--catalogue file.json ...]
  oqf price <tariff> <input.json> [--conditions f ...] [--agreement f ...] [--code C ...] [--date YYYY-MM-DD] [--dealer id] [--group g ...] [--choice id ...] [--market XX]
  oqf agreement <agreement.json> [<tariff>]
  oqf conditions <conditions.json> [<tariff>]
  oqf i18n extract|missing <tariff> --locale <tag> [--strict]
  oqf list <tariff> [--market <country code>] [--conditions f ...] [--date YYYY-MM-DD] [--language tag] [--json]
  oqf test <tariff> [cases.json ...]
  oqf order <tariff> <order.json>
  oqf verdict <tariff> [cases.json ...] [--json]
  oqf bench <tariff> <prices.csv | cases.json> [...] [--tolerance n] [--json]
  oqf print build|pdf|check|preview|fields ...   (needs @openquoteformat/print; run \`oqf print\` for its help)
  oqf factory plan|pdf|check|validate ...   (needs @openquoteformat/factory; run \`oqf factory\` for its help)`;

function readJsonFile(path) {
  try {
    return parseJson(readFileSync(path, 'utf8'), path);
  } catch (e) {
    throw e instanceof LoadError ? e : new Error(`${path}: ${e.message}`);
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
      const conditions = [];
      let date;
      const rest = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--catalogue') cat.push(readJsonFile(args[++i] ?? ''));
        else if (args[i] === '--conditions') conditions.push(readJsonFile(args[++i] ?? '')); // their restrictions apply (section 13.3)
        else if (args[i] === '--date') date = args[++i];
        else rest.push(args[i]);
      }
      if (rest.length !== 2) return usage();
      const t = load(rest[0]);
      try {
        console.log(JSON.stringify(evaluate(t, readJsonFile(rest[1]), { catalogues: cat, ...(conditions.length ? { conditions, date } : {}) }), null, 2));
        return 0;
      } catch (e) {
        if (!(e instanceof EvaluationError)) throw e;
        console.error(`error: ${e.message}`);
        for (const i of e.issues) console.error(`  ${formatIssue(i)}`);
        return 1;
      }
    }
    case 'basket': {
      const cat = [];
      const rest = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--catalogue') cat.push(readJsonFile(args[++i] ?? ''));
        else rest.push(args[i]);
      }
      if (rest.length !== 2) return usage();
      const t = load(rest[0]);
      try {
        console.log(JSON.stringify(evaluateBasket(t, readJsonFile(rest[1]), { catalogues: cat }), null, 2));
        return 0;
      } catch (e) {
        if (!(e instanceof EvaluationError)) throw e;
        console.error(`error: ${e.message}`);
        for (const i of e.issues) console.error(`  ${formatIssue(i)}`);
        return 1;
      }
    }
    case 'price': {
      // the options that take a value; --conditions (several: layers, section 13.4), --agreement, --code, --group and --choice may be repeated
      const one = { '--date': 'date', '--dealer': 'dealer', '--market': 'market' };
      const many = { '--conditions': 'conditions', '--agreement': 'agreements', '--code': 'codes', '--group': 'groups', '--choice': 'choices' };
      const opt = { conditions: [], agreements: [], codes: [], groups: [], choices: [] };
      const rest = [];
      for (let i = 0; i < args.length; i++) {
        if (one[args[i]]) opt[one[args[i]]] = args[++i];
        else if (many[args[i]]) opt[many[args[i]]].push(args[++i]);
        else rest.push(args[i]);
      }
      if (rest.length !== 2 || rest.some((a) => a === undefined || a.startsWith('--')) || (opt.conditions.length === 0 && opt.agreements.length === 0)) return usage();
      const t = load(rest[0]);
      const input = readJsonFile(rest[1]);
      try {
        const { conditions, agreements, ...context } = opt;
        // one document as it is; several are layers applied in cascade, with the trace per layer (section 13.4)
        const docs = conditions.map(readJsonFile);
        const cond = docs.length === 0 ? null : docs.length === 1 ? docs[0] : docs;
        // the restrictions of the conditions act during the evaluation (section 13.3), their discounts on the result (section 13)
        const evalOptions = cond ? { conditions: cond, date: context.date } : {};
        const result = Array.isArray(input.items) ? evaluateBasket(t, input, evalOptions) : evaluate(t, input, evalOptions);
        const priced = applyConditions(t, result, cond, { ...context, agreements: agreements.map(readJsonFile) });
        console.log(JSON.stringify(priced, null, 2));
        return 0;
      } catch (e) {
        if (e instanceof EvaluationError) {
          console.error(`error: ${e.message}`);
          return 1;
        }
        console.error(`error: ${e.message}`); // an invalid agreement, the wrong supplier, a date that is missing...
        return 1;
      }
    }
    case 'agreement': {
      if (args.length < 1 || args.length > 2) return usage();
      const v = validateAgreement(readJsonFile(args[0]), args[1] === undefined ? undefined : load(args[1]));
      for (const w of v.warnings) console.error(`warning: ${formatIssue(w)}`);
      for (const e of v.errors) console.error(`error: ${formatIssue(e)}`);
      console.log(v.valid ? `valid (${v.warnings.length} warning(s))` : 'INVALID');
      return v.valid ? 0 : 1;
    }
    case 'conditions': {
      if (args.length < 1 || args.length > 2) return usage();
      const v = validateConditions(readJsonFile(args[0]), args[1] === undefined ? undefined : load(args[1]));
      for (const w of v.warnings) console.error(`warning: ${formatIssue(w)}`);
      for (const e of v.errors) console.error(`error: ${formatIssue(e)}`);
      console.log(v.valid ? `valid (${v.warnings.length} warning(s))` : 'INVALID');
      return v.valid ? 0 : 1;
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
      const opt = { market: null, conditions: [], date: undefined, language: undefined };
      const rest = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--json') continue;
        if (args[i] === '--market') opt.market = args[++i];
        else if (args[i] === '--conditions') opt.conditions.push(readJsonFile(args[++i] ?? ''));
        else if (args[i] === '--date') opt.date = args[++i];
        else if (args[i] === '--language') opt.language = args[++i];
        else rest.push(args[i]);
      }
      // a market, conditions, or both: without either there is nothing to restrict
      if (rest.length !== 1 || (opt.market === null && opt.conditions.length === 0)) return usage();
      if (opt.market !== null) {
        const problem = countryProblem(opt.market);
        if (problem) { console.error(`error: --market: ${problem}`); return 2; }
      }
      const t = load(rest[0]);
      const v = validateTariff(t);
      if (!v.valid) { report(v); console.error('the tariff is invalid'); return 1; }
      let list;
      try {
        list = listForMarket(t, opt.market, { conditions: opt.conditions, date: opt.date, language: opt.language });
      } catch (e) {
        console.error(`error: ${e.message}`); // conditions of another supplier, invalid, or a period without a date
        return 1;
      }
      if (json) { console.log(JSON.stringify(list, null, 2)); return 0; }
      const why = (r) => `  (${r.mode === 'warn' ? 'warning' : 'not orderable'}: restriction ${r.restriction}${r.text ? `, ${r.text}` : ''})`;
      const note = (e) => (e.restriction && e.restriction.mode !== 'warn' ? why(e.restriction) : e.mode === 'block' ? '  (not orderable in this market)' : e.mode === 'warn' ? '  (warning in this market)' : e.restriction ? why(e.restriction) : '');
      const show = (rs, ind) => {
        for (const r of rs) {
          console.log(`${ind}range ${r.id}${note(r)}`);
          for (const p of r.products ?? []) console.log(`${ind}  ${p.id}${note(p)}`);
          show(r.ranges ?? [], `${ind}  `);
        }
      };
      console.log(list.market === null ? 'no market' : `market ${list.market}`);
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
      // the two hashes of Part 2, section 2: `sha256` of manifest.json (of the document for a single file), `contentSha256` of what computes
      const source = statSync(args[0]).isDirectory() ? join(args[0], 'manifest.json') : args[0];
      const sha256 = createHash('sha256').update(readFileSync(source)).digest('hex');
      const res = checkOrder(t, readJsonFile(args[1]), { sha256, contentSha256: tariffContentSha256(args[0]) });
      for (const n of res.notes) console.log(`  note: ${n.path}: ${n.message}`);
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
  if (process.argv[2] === 'print' || process.argv[2] === 'factory') {
    // lazy import: the reader stays free of dependencies; the print package is loaded only for this command
    const which = process.argv[2];
    let cli;
    try { cli = await import(`@openquoteformat/${which}/cli`); } catch (e) {
      if (e.code !== 'ERR_MODULE_NOT_FOUND' && e.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw e;
      try { cli = await import(new URL(`../../${which}/src/cli.js`, import.meta.url).href); } catch (e2) {
        if (e2.code !== 'ERR_MODULE_NOT_FOUND') throw e2;
        console.error(`oqf: the ${which} commands need the package @openquoteformat/${which} (npm install @openquoteformat/${which})`);
        process.exit(2);
      }
    }
    const code = await cli.run(process.argv.slice(3));
    if (code >= 0) process.exitCode = code;
  } else process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`oqf: ${e.message}`);
  process.exitCode = 2;
}
