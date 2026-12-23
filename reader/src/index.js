// Public API of the OpenQuote Format 0.3 reference reader.

import { readFileSync } from 'node:fs';
import { loadTariff as load } from './definition-fs.js';
import { parseJson } from './definition.js';

export { tariffContentSha256 } from './definition-fs.js'; // Part 2: the hash of what computes

export { LoadError, Tariff } from './definition.js';
export { LIMITS } from './limits.js'; // Part 0, section 8
export { Decimal } from './decimal.js';
export { EvaluationError } from './evaluate.js';
export { compareExpect } from './conformance.js';

/**
 * Load a tariff: a package directory, a single JSON file, or an object.
 * @param {string|object} pathOrObject
 * @param {{ baseDir?: string }} [options]
 */
export function loadTariff(pathOrObject, options) {
  return load(pathOrObject, options);
}

export { validateTariff } from './validate.js';
export { evaluate } from './evaluate.js';
export { evaluateBasket } from './basket.js';
export { applyConditions } from './conditions.js';
export { validateConditions, prepareRestrictions } from './restrictions.js'; // section 13.3: the restrictions of the dealer conditions
export { validateAgreement, matchCodes, codeDigest, normalizeCode } from './agreements.js';
export { runCases } from './conformance.js';
export { computeVerdict } from './verdict.js';
export { parseBenchTable, runBench } from './bench.js';
export { checkOrder, compareResults, compareBasket, orderItem, OrderError } from './order.js';
export { OQF_VERSIONS } from './definition.js';
export { validateEdition, validateDealerSettings, packageEdition, signatureOf, whiteLabelOf, dealerName, markedBy, EDITION_VERSION, EDITION_FILE } from './edition.js'; // Part 5: the edition of a dealer
export { describe } from './describe.js';
export { effectiveDefinition, choiceValues, labelText, labelResolved } from './definition.js';
export { tagProblem, isLocaleTag, countryProblem, fallbackChain, truncateTag, Catalogues } from './i18n.js';
export { checkCatalogue, textEntries, coverage, extractCatalogue } from './translations.js';
export { parseMessage, formatMessage, MessageSyntaxError } from './icu.js';
export { listForMarket, productEffect } from './markets.js'; // definition helpers (labels, choice values) for UIs
export { diffVisual, visualTree } from './visual-diff.js';
export { evaluateExpression, expressionReferences } from './plain-expression.js'; // an expression in a plain scope, with no tariff (Part 4 planner)
export { sha256HexSync } from './sha256.js';

/** Read a JSON file. */
export function readJson(path) {
  return parseJson(readFileSync(path, 'utf8'), path);
}

// Compiled mode: open once, evaluate fast (see README, "Compiled mode")
export { compileTariff, CompiledTariff, COMPILE_PHASES, READER_VERSION, COMPILED_FORMAT, catalogueFor, packageHash } from './compile.js';
export { serializeCompiled, loadCompiled, peekCompiled, isCompiledCurrent } from './compiled-io.js';
