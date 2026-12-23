// Browser entry of the reference reader: the same API as index.js minus everything that needs
// the file system (loading from a path, verdict, readJson). Import this module in a web page.
//
//   import { loadTariff, evaluate, describe, diffVisual } from '@openquoteformat/reader/browser';
//
// `loadTariff` takes an already parsed object; for a package, pass the parsed `tariff.json` and
// `{ readInclude }` (a function returning the parsed JSON of an included file).

import { loadTariffObject } from './definition.js';

export { LoadError, Tariff } from './definition.js';
export { LIMITS } from './limits.js'; // Part 0, section 8
export { Decimal } from './decimal.js';
export { EvaluationError } from './evaluate.js';
export { compareExpect } from './conformance.js';
export { validateTariff } from './validate.js';
export { evaluate } from './evaluate.js';
export { evaluateBasket } from './basket.js';
export { applyConditions } from './conditions.js';
export { validateConditions, prepareRestrictions } from './restrictions.js'; // section 13.3: the restrictions of the dealer conditions
export { validateAgreement, matchCodes, codeDigest, normalizeCode } from './agreements.js';
export { runCases } from './conformance.js';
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

/** Loads a tariff from a parsed JSON object. @param {object} doc @param {{readInclude?: (rel: string) => any}} [options] */
export function loadTariff(doc, options) {
  return loadTariffObject(doc, options);
}

// Compiled mode: open once, evaluate fast (see README, "Compiled mode")
export { compileTariff, CompiledTariff, COMPILE_PHASES, READER_VERSION, COMPILED_FORMAT, catalogueFor, packageHash } from './compile.js';
export { serializeCompiled, loadCompiled, peekCompiled, isCompiledCurrent } from './compiled-io.js';
