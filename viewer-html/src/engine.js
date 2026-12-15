// Opening a tariff: read the files, validate and compile it (the reader's `compileTariff`), index it. Opening can take a moment on a
// big tariff and reports its phases; after that every evaluation is fast.

import { compileTariff, evaluate as interpret } from '../../reader/src/browser.js';
import { assemblePackage } from './package.js';
import { buildSearchIndex } from './search.js';
import { summarize } from './model.js';

export const PHASES = [['reading', 'Reading files'], ['validating', 'Checking the price list'], ['compiling', 'Compiling expressions and tables'], ['indexing', 'Indexing the catalogue'], ['ready', 'Ready']];

const tick = () => new Promise((ok) => setTimeout(ok, 0)); // let the page paint between phases

/**
 * @param {Map<string, Uint8Array>} files
 * @param {{ onProgress?: (phase: string, fraction: number, detail?: string) => void }} [options]
 * @returns {Promise<{ pkg: object, summary: object|null, engine: { tariff: object, evaluate: Function }|null, searchIndex: Function|null, timings: object }>}
 */
export async function openPackage(files, { onProgress = () => {}, checkHashes = true } = {}) {
  const t0 = performance.now();
  onProgress('reading', 0.02);
  await tick();
  onProgress('validating', 0.04, 'Files, JSON syntax, manifest');
  await tick();
  const pkg = await assemblePackage(files, { checkHashes });
  const timings = { reading: Math.round(performance.now() - t0) };
  if (!pkg.tariff) return { pkg, summary: null, engine: null, searchIndex: null, timings };

  let tariff = pkg.tariff;
  let compiled = null;
  try {
    compiled = await compileTariff(tariff, { onProgress: (p) => onProgress(p.phase === 'validate' ? 'validating' : 'compiling', 0.05 + 0.85 * p.fraction, p.label) });
    tariff = compiled.tariff;
  } catch (e) { timings.compileError = e.message; } // the interpreter evaluates the same tariff
  timings.open = Math.round(performance.now() - t0);
  onProgress('indexing', 0.93);
  await tick();
  const summary = summarize(tariff);
  const byLanguage = new Map(); // built on the first search of a language
  const searchIndex = (language) => { if (!byLanguage.has(language)) byLanguage.set(language, buildSearchIndex(tariff, language)); return byLanguage.get(language); };
  onProgress('ready', 1);
  const evaluate = compiled ? (_t, input, o) => compiled.evaluate(input, o) : (t, input, o) => interpret(t, input, o); // `o`: catalogues, and the conditions with the date (restrictions, section 13.3)
  return { pkg, summary, engine: { tariff, compiled: !!compiled, evaluate }, searchIndex, timings };
}
