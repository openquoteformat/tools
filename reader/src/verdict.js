// One-shot verdict on a tariff: is it valid, and do its conformance cases prove its prices?
// Used by `oqf verdict`. Not part of the specification: a convenience for people and tools that need one answer.

import { parseJson } from './definition.js';
import { readFileSync } from 'node:fs';
import { LoadError } from './definition.js';
import { loadTariff } from './definition-fs.js';
import { validateTariff, formatIssue } from './validate.js';
import { runCases } from './conformance.js';

const MAX_LISTED = 20;

/**
 * Compute the verdict.
 * @param {string|object} source package directory, tariff file, or tariff object
 * @param {string[]} [caseFiles] case files; when empty, the conformance/*.json of the package
 * @returns {{ verdict: 'success'|'failed', valid: boolean, errors: number, warnings: number,
 *   cases: { files: number, passed: number, failed: number }, reasons: string[], details: string[] }}
 */
export function computeVerdict(source, caseFiles = []) {
  const reasons = [];
  const details = [];
  const cases = { files: 0, passed: 0, failed: 0 };
  const done = (valid, errors, warnings) => ({
    verdict: reasons.length === 0 ? 'success' : 'failed',
    valid, errors, warnings, cases, reasons, details,
  });

  let tariff;
  try {
    tariff = loadTariff(source);
  } catch (e) {
    const issues = e instanceof LoadError && e.errors?.length ? e.errors.filter((i) => i.path) : [];
    reasons.push(`cannot load the tariff: ${e.message}`);
    for (const i of issues) details.push(`error: ${formatIssue(i)}`);
    return done(false, Math.max(1, issues.length), 0);
  }

  const v = validateTariff(tariff);
  const warnings = tariff.warnings.length + v.warnings.length;
  for (const w of [...tariff.warnings, ...v.warnings]) details.push(`warning: ${formatIssue(w)}`);
  for (const e of v.errors) details.push(`error: ${formatIssue(e)}`);
  const shown = v.errors.slice(0, MAX_LISTED);
  for (const e of shown) reasons.push(`validation error: ${formatIssue(e)}`);
  if (v.errors.length > shown.length) reasons.push(`${v.errors.length - shown.length} more validation error(s)`);

  const files = caseFiles.length ? caseFiles : tariff.conformanceFiles;
  cases.files = files.length;
  if (v.errors.length) {
    if (files.length) reasons.push('the tariff is invalid: cases not run');
    return done(false, v.errors.length, warnings);
  }

  for (const f of files) {
    let doc;
    try {
      doc = parseJson(readFileSync(f, 'utf8'), f);
    } catch (e) {
      reasons.push(`cannot read case file ${f}: ${e.message}`);
      continue;
    }
    const res = runCases(tariff, doc);
    cases.passed += res.passed;
    cases.failed += res.failed;
    for (const r of res.results) {
      if (r.ok) continue;
      details.push(`FAIL ${r.id} (${f})`);
      if (r.error) details.push(`  error: ${r.error}`);
      for (const d of r.differences) {
        details.push(`  ${d.path}${d.note ? ` (${d.note})` : ''}`);
        details.push(`    expected: ${JSON.stringify(d.expected)}`);
        details.push(`    obtained: ${d.actual === undefined ? 'undefined' : JSON.stringify(d.actual)}`);
      }
      const first = r.error ? `error: ${r.error}` : r.differences[0] ? `${r.differences[0].path} differs` : 'differs';
      if (reasons.length < MAX_LISTED) reasons.push(`case ${r.id} fails (${first})`);
    }
  }

  if (cases.passed + cases.failed === 0 && !reasons.length) reasons.push('no conformance case: nothing proves the prices');
  else if (cases.passed + cases.failed === 0) reasons.push('no conformance case could be run: nothing proves the prices');
  return done(true, 0, warnings);
}
