// Restrictions of the dealer conditions (Part 1 section 13.3): products, ranges, properties and values that a supplier, a program
// or the dealer itself withdraws from what a dealer may quote. A restriction never changes an amount: it greys out (`block`), removes
// (`hide`) or flags (`warn`) a part of the tariff, during the evaluation (section 11) and in the listing of the products.
//
// `prepareRestrictions` reads the documents once and answers three questions for the evaluation: is this product restricted, is this
// property restricted, is this value restricted? `validateConditions` checks a conditions document (rule 13 of section 15).

import { asTariff, choiceValues, effectiveDefinition, labelText, defaultLanguage, isKnownVersion, isSince, VERSION_NAMES, WHITE_LABEL } from './definition.js';
import { Decimal, HUNDRED } from './decimal.js';
import { countryProblem } from './i18n.js';
import { calendarDate } from './validate.js';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
/** The modes of a restriction, from the strictest. */
export const RESTRICTION_MODES = ['hide', 'block', 'warn'];
const RANK = { hide: 3, block: 2, warn: 1 };
const BY = ['supplier', 'program', 'dealer'];
const TARGET = ['range', 'product', 'property', 'value'];
const CODE_MEMBERS = ['discounts', 'coefficient'];
/** The bounds of section 13: a discount from 0 to 100, both included; a coefficient strictly positive. */
export const isDiscount = (d) => d.sign >= 0 && !d.gt(HUNDRED);
export const isCoefficient = (c) => c.sign > 0;

/** A member of a target as a list of texts (a text alone is a list of one), or null when absent. */
const listOf = (x) => (x === undefined ? null : Array.isArray(x) ? x : [x]);

/** The conditions documents given to a reader: one document, an array of them, or nothing. */
export const conditionsList = (c) => (c === undefined || c === null ? [] : Array.isArray(c) ? c : [c]);

// ---------------------------------------------------------------------------------------------
// validation (rule 13)

/**
 * Validate a dealer conditions document (rule 13 of Part 1 section 15): its shape, its codes, its dates and its restrictions.
 * With the tariff it is also checked against it: the supplier, and, for a restriction that names this tariff in `tariff`, every
 * range, product, property and value that its target names.
 * @param {object} conditions
 * @param {import('./definition.js').Tariff|object} [tariffLike]
 * @returns {{ valid: boolean, errors: {path: string, message: string}[], warnings: {path: string, message: string}[] }}
 */
export function validateConditions(conditions, tariffLike) {
  const errors = [];
  const warnings = [];
  const err = (path, message) => errors.push({ path, message });
  const warn = (path, message) => warnings.push({ path, message });
  const tariff = tariffLike === undefined ? null : asTariff(tariffLike);
  if (!isObj(conditions)) {
    err('', 'conditions must be an object');
    return { valid: false, errors, warnings };
  }
  const only = (obj, allowed, path) => {
    for (const k of Object.keys(obj)) if (!allowed.includes(k) && !k.startsWith('x-')) err(path ? `${path}.${k}` : k, `unknown member '${k}'`);
  };
  const date = (v, path) => {
    if (v !== undefined && !calendarDate(v)) { err(path, 'must be a date of the calendar in the form YYYY-MM-DD (ISO 8601)'); return false; }
    return v !== undefined;
  };
  const number = (v, path) => {
    const ok = (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(v));
    if (!ok) err(path, 'must be a number (a decimal string such as "2.5" or a JSON number)');
    return ok ? Decimal.tryFrom(v) : null;
  };
  const label = (l, path) => {
    if (typeof l === 'string') return;
    if (!isObj(l) || Object.keys(l).length === 0 || Object.values(l).some((t) => typeof t !== 'string')) err(path, 'a label is a text or an object of texts by language');
  };

  only(conditions, ['oqf', 'id', 'layer', 'supplier', 'validFrom', 'validTo', 'codes', 'restrictions', ...(isSince(conditions.oqf, '0.4') ? ['whiteLabel'] : [])], '');
  if (isSince(conditions.oqf, '0.4') && conditions.whiteLabel !== undefined) { // the right to sell without the name of the supplier (Part 5, section 5.2): only the supplier gives it
    if (!WHITE_LABEL.includes(conditions.whiteLabel)) err('whiteLabel', `must be ${WHITE_LABEL.map((x) => `"${x}"`).join(', ')}`);
    if ((conditions.layer ?? 'supplier') !== 'supplier') err('whiteLabel', 'only a document of the layer "supplier" may carry it');
  }
  // a layer (section 13.4): who holds these conditions; several documents are applied in cascade, supplier then program then dealer
  if (conditions.id !== undefined && (typeof conditions.id !== 'string' || !KEY.test(conditions.id))) err('id', 'must be a key, such as "dealer-2027"');
  if (conditions.layer !== undefined && !BY.includes(conditions.layer)) err('layer', "'layer' is \"supplier\", \"program\" or \"dealer\" (default \"supplier\")");
  if (!isKnownVersion(conditions.oqf)) err('oqf', `must be ${VERSION_NAMES}`);
  if (typeof conditions.supplier !== 'string' || !KEY.test(conditions.supplier)) err('supplier', 'must be the key of a supplier');
  else if (tariff && conditions.supplier !== tariff.document.supplier?.id) err('supplier', `these conditions are from supplier '${conditions.supplier}', the tariff is from '${tariff.document.supplier?.id}'`);
  date(conditions.validFrom, 'validFrom');
  date(conditions.validTo, 'validTo');
  if (calendarDate(conditions.validFrom) && calendarDate(conditions.validTo) && conditions.validFrom > conditions.validTo) err('validFrom', `validFrom (${conditions.validFrom}) is after validTo (${conditions.validTo})`);
  if (!isObj(conditions.codes)) err('codes', "'codes' must be an object: discount code -> { discounts, coefficient }");
  else {
    for (const [code, r] of Object.entries(conditions.codes)) {
      const p = `codes.${code}`;
      if (code !== '*' && !KEY.test(code)) err(p, 'a discount code is a key, or "*" for the codes not listed');
      if (!isObj(r)) { err(p, 'must be an object { discounts, coefficient }'); continue; }
      only(r, CODE_MEMBERS, p);
      if (!Array.isArray(r.discounts)) err(`${p}.discounts`, 'must be an array of percentages');
      else r.discounts.forEach((d, i) => {
        const x = number(d, `${p}.discounts[${i}]`);
        if (x && !isDiscount(x)) err(`${p}.discounts[${i}]`, 'a discount is a percentage from 0 to 100');
      });
      // `coefficient` MAY be absent (section 13.4): the line keeps the coefficient of an earlier layer, 1 when no layer gives one
      if (r.coefficient !== undefined) {
        const x = number(r.coefficient, `${p}.coefficient`);
        if (x && !isCoefficient(x)) err(`${p}.coefficient`, 'a coefficient is greater than 0');
      }
    }
  }
  if (conditions.restrictions !== undefined) {
    if (!Array.isArray(conditions.restrictions)) err('restrictions', "'restrictions' must be an array");
    else {
      const ids = new Set();
      conditions.restrictions.forEach((r, i) => {
        const p = `restrictions[${i}]`;
        if (!isObj(r)) return err(p, 'a restriction is an object { id, target, mode?, … }');
        only(r, ['id', 'target', 'mode', 'by', 'reason', 'message', 'tariff', 'markets', 'exceptMarkets', 'period'], p);
        if (typeof r.id !== 'string' || !KEY.test(r.id)) err(`${p}.id`, 'must be a key (letters, digits, . _ -, at most 64 characters)');
        else if (ids.has(r.id)) err(`${p}.id`, `the restriction id '${r.id}' is used twice`);
        else ids.add(r.id);
        if (r.mode !== undefined && !RESTRICTION_MODES.includes(r.mode)) err(`${p}.mode`, "'mode' is \"hide\", \"block\" or \"warn\" (default \"block\")");
        if (r.by !== undefined && !BY.includes(r.by)) err(`${p}.by`, "'by' is \"supplier\", \"program\" or \"dealer\" (default: the layer of the conditions, else \"supplier\")");
        if (r.reason !== undefined && (typeof r.reason !== 'string' || !KEY.test(r.reason))) err(`${p}.reason`, 'must be a key, such as "market" or "not-offered"');
        if (r.message !== undefined) label(r.message, `${p}.message`);
        if (r.tariff !== undefined && (typeof r.tariff !== 'string' || !KEY.test(r.tariff))) err(`${p}.tariff`, 'must be the key of a tariff');
        if (r.markets !== undefined && r.exceptMarkets !== undefined) err(p, "a restriction has at most one of 'markets' and 'exceptMarkets'");
        for (const k of ['markets', 'exceptMarkets']) {
          if (r[k] === undefined) continue;
          if (!Array.isArray(r[k]) || r[k].length === 0) { err(`${p}.${k}`, `'${k}' is a non-empty array of country codes (ISO 3166-1 alpha-2, upper case)`); continue; }
          r[k].forEach((c, j) => { const q = countryProblem(c); if (q) err(`${p}.${k}[${j}]`, `${k}: ${q}`); });
          if (new Set(r[k]).size !== r[k].length) err(`${p}.${k}`, 'a country is listed twice');
        }
        if (r.period !== undefined) {
          if (!isObj(r.period)) err(`${p}.period`, 'a period is an object { from?, to? }');
          else {
            only(r.period, ['from', 'to'], `${p}.period`);
            const a = date(r.period.from, `${p}.period.from`);
            const b = date(r.period.to, `${p}.period.to`);
            if (r.period.from === undefined && r.period.to === undefined) err(`${p}.period`, "a period has 'from', 'to' or both");
            if (a && b && calendarDate(r.period.from) && calendarDate(r.period.to) && r.period.from > r.period.to) err(`${p}.period.from`, `from (${r.period.from}) is after to (${r.period.to})`);
          }
        }
        const t = r.target;
        if (!isObj(t)) return err(`${p}.target`, "'target' is an object with at least one of 'range', 'product', 'property', 'value'");
        only(t, TARGET, `${p}.target`);
        const given = TARGET.filter((k) => t[k] !== undefined);
        if (!given.length) err(`${p}.target`, "a target has at least one of 'range', 'product', 'property', 'value'");
        for (const k of given) {
          const l = listOf(t[k]);
          if (l.length === 0 || l.some((x) => typeof x !== 'string' || x === '')) err(`${p}.target.${k}`, `'${k}' is a text or a non-empty array of texts`);
        }
        if (t.value !== undefined && t.property === undefined) err(`${p}.target.value`, "'value' needs 'property'");
        if (tariff && r.tariff !== undefined && r.tariff === tariff.document.tariff?.id) checkNames(tariff, t, `${p}.target`, err);
      });
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

/** The names of a target exist in the tariff (a restriction that names the tariff, rule 13). */
function checkNames(tariff, t, path, err) {
  const doc = tariff.document;
  const rangeIds = new Set();
  const walk = (rs) => { for (const r of Array.isArray(rs) ? rs : []) { if (isObj(r)) { rangeIds.add(r.id); walk(r.ranges); } } };
  walk(doc.ranges);
  for (const id of listOf(t.range) ?? []) if (!rangeIds.has(id)) err(`${path}.range`, `no range '${id}' in the tariff`);
  for (const id of listOf(t.product) ?? []) if (!Object.hasOwn(doc.products ?? {}, id)) err(`${path}.product`, `no product '${id}' in the tariff`);
  const props = listOf(t.property);
  if (!props) return;
  const products = productsOf(tariff, t);
  for (const id of props) {
    const defs = products.map((pid) => effectiveDefinition(tariff, pid).properties.find((x) => x.id === id)).filter(Boolean);
    if (!defs.length) { err(`${path}.property`, `no product of the target has a property '${id}'`); continue; }
    for (const v of listOf(t.value) ?? []) {
      if (!defs.some((pr) => pr.type === 'choice' && choiceValues(tariff, pr).some((cv) => cv.id === v))) err(`${path}.value`, `the property '${id}' has no value '${v}'`);
    }
  }
}

/** The products a target reaches through `product` and `range` (every product when neither is given). */
export function productsOf(tariff, t) {
  const held = rangesOfProducts(tariff);
  const prods = listOf(t.product);
  const ranges = listOf(t.range);
  return Object.keys(tariff.document.products ?? {}).filter((pid) => (!prods || prods.includes(pid)) && (!ranges || ranges.some((r) => held.get(pid)?.has(r))));
}

/** product id -> the ids of the ranges that hold it, directly or through a sub-range (memoised on the tariff). */
function rangesOfProducts(tariff) {
  if (tariff.restrictionRanges) return tariff.restrictionRanges;
  const map = new Map();
  const walk = (rs, above) => {
    for (const r of Array.isArray(rs) ? rs : []) {
      if (!isObj(r)) continue;
      const chain = [...above, r.id];
      for (const pid of Array.isArray(r.products) ? r.products : []) {
        const s = map.get(pid) ?? new Set();
        for (const id of chain) s.add(id);
        map.set(pid, s);
      }
      walk(r.ranges, chain);
    }
  };
  walk(tariff.document.ranges, []);
  tariff.restrictionRanges = map;
  return map;
}

// ---------------------------------------------------------------------------------------------
// application

/**
 * Read the restrictions of the conditions documents for one evaluation.
 * @param {import('./definition.js').Tariff} tariff
 * @param {object|object[]|undefined} conditions one conditions document, several (their restrictions add up), or none
 * @param {{ date?: string, market?: string|null, language?: string }} context the date of the order at the supplier (section 13.2),
 *   needed as soon as a restriction has a period; the market of the evaluation; the language of the messages
 * @returns {Restrictions|null} null when no document has restrictions
 * @throws {Error} a document from another supplier, an invalid document, a period without a date
 */
export function prepareRestrictions(tariff, conditions, context = {}) {
  const docs = conditionsList(conditions);
  if (!docs.some((d) => Array.isArray(d?.restrictions) && d.restrictions.length)) {
    for (const d of docs) checkDocument(tariff, d);
    return null;
  }
  const active = [];
  for (const d of docs) {
    checkDocument(tariff, d);
    // `by` defaults to the layer of the document (section 13.4): a restriction of the dealer's own conditions is the dealer's
    for (const r of d.restrictions ?? []) if (inForce(tariff, r, context)) active.push(r.by === undefined ? { ...r, by: d.layer ?? 'supplier' } : r);
  }
  return new Restrictions(tariff, active, context);
}

/** A conditions document a reader is given: valid (rule 13) and from the supplier of the tariff. */
function checkDocument(tariff, d) {
  const v = validateConditions(d, tariff);
  if (!v.valid) throw new Error(`invalid conditions: ${v.errors[0].path ? `${v.errors[0].path}: ` : ''}${v.errors[0].message}`);
}

/** Does a restriction hold for this tariff, this market and this date? */
function inForce(tariff, r, { date, market }) {
  if (r.tariff !== undefined && r.tariff !== tariff.document.tariff?.id) return false;
  // with no market, a restriction that depends on the market does not apply: the evaluation is market-agnostic (section 3.1)
  if (r.markets !== undefined && (market === null || market === undefined || !r.markets.includes(market))) return false;
  if (r.exceptMarkets !== undefined && (market === null || market === undefined || r.exceptMarkets.includes(market))) return false;
  if (r.period !== undefined) {
    if (date === undefined || date === null) throw new Error(`the restriction '${r.id}' has a period: the program must give the date (section 13.2)`);
    if (!calendarDate(date)) throw new Error(`date must be a date of the calendar in the form YYYY-MM-DD, got ${JSON.stringify(date)}`);
    if ((r.period.from !== undefined && date < r.period.from) || (r.period.to !== undefined && date > r.period.to)) return false;
  }
  return true;
}

/**
 * The restrictions in force for one evaluation. Each answer is `null` or the strictest restriction that applies:
 * `{ id, mode, by, reason?, text, label? }`, the first one in order among those of the same mode.
 */
export class Restrictions {
  constructor(tariff, list, context) {
    this.tariff = tariff;
    this.list = list;
    this.lang = context.language ?? defaultLanguage(tariff);
    this.defaultLang = defaultLanguage(tariff);
    this.held = rangesOfProducts(tariff);
  }

  /** Does the `product` and `range` part of a target reach this product? */
  reaches(t, pid) {
    const prods = listOf(t.product);
    const ranges = listOf(t.range);
    if (prods && !prods.includes(pid)) return false;
    if (ranges && !ranges.some((r) => this.held.get(pid)?.has(r))) return false;
    return true;
  }

  /** The strictest of the restrictions that `match` accepts. */
  pick(match) {
    let best = null;
    for (const r of this.list) {
      if (!match(r.target)) continue;
      const mode = r.mode ?? 'block';
      if (best === null || RANK[mode] > RANK[best.mode]) best = { r, mode };
    }
    return best ? this.entry(best.r, best.mode) : null;
  }

  /** The public form of a restriction: what a result and a listing carry. */
  entry(r, mode) {
    const text = r.message === undefined ? null : labelText(r.message, this.lang, this.defaultLang);
    return { restriction: r.id, mode, by: r.by ?? 'supplier', ...(r.reason !== undefined ? { reason: r.reason } : {}), ...(text ? { text } : {}) };
  }

  /** A restriction of the product itself (a target without `property`). */
  product(pid) {
    return this.pick((t) => t.property === undefined && this.reaches(t, pid));
  }

  /** A restriction of a property of a product (a target with `property` and without `value`). */
  property(pid, prop) {
    return this.pick((t) => t.property !== undefined && t.value === undefined && listOf(t.property).includes(prop) && this.reaches(t, pid));
  }

  /** A restriction of a value of a property of a product (a target with `property` and `value`). */
  value(pid, prop, value) {
    return this.pick((t) => t.value !== undefined && listOf(t.property).includes(prop) && listOf(t.value).includes(value) && this.reaches(t, pid));
  }

  /** A restriction of a range in a listing: one whose target is only this range, or a range above it. */
  range(rangeIds) {
    return this.pick((t) => t.property === undefined && t.product === undefined && listOf(t.range).some((r) => rangeIds.includes(r)));
  }
}
