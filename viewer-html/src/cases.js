// Running the conformance cases of a package with the reader, one list for the page.

import { runCases } from '../../reader/src/browser.js';

/**
 * @param {object} tariff
 * @param {{ file: string, doc: object }[]} caseFiles
 * @returns {{ passed: number, failed: number, total: number, files: { file: string, passed: number, failed: number, cases: { id: string, ok: boolean, description: string|null, input: object|null, differences: object[], error: string|null }[] }[] }}
 */
export function runAllCases(tariff, caseFiles) {
  const files = caseFiles.map(({ file, doc }) => {
    const report = runCases(tariff, doc);
    const cases = report.results.map((r, i) => ({
      id: r.id, ok: r.ok, description: typeof doc.cases[i]?.description === 'string' ? doc.cases[i].description : null,
      input: doc.cases[i]?.input ?? null, differences: r.differences ?? [], error: r.error ?? null,
    }));
    return { file, passed: report.passed, failed: report.failed, cases };
  });
  const passed = files.reduce((a, f) => a + f.passed, 0);
  const failed = files.reduce((a, f) => a + f.failed, 0);
  return { passed, failed, total: passed + failed, files };
}
