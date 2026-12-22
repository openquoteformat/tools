// Supplier agreements (Part 1 section 13.1): validation of the document and its application, line by line, to the purchase price.
//
// An agreement never changes a list amount: it acts on the purchase of a line, in the same pass as the dealer conditions
// (section 13): purchase = round(amount x prod(1 - d/100) over the discounts of the conditions, then of the agreements), one rounding.
// `conditions.js` calls `prepareAgreements` and then `plan.applyLine` for every line; nothing here rounds.

import { asTariff, choiceValues, effectiveDefinition, defaultLanguage, isKnownVersion, VERSION_NAMES } from './definition.js';
import { Decimal, HUNDRED } from './decimal.js';
import { checkTableShape, compileTable } from './tables.js';
import { toExpr } from './expr.js';
import { isTrue } from './evaluator.js';
import { BasketScope, makeCtx, priceAmount } from './evaluate.js';
import { countryProblem } from './i18n.js';
import { sha256HexSync } from './sha256.js';
import { calendarDate } from './validate.js';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const IDENT = /^[a-z][a-z0-9_]{0,63}$/;
const SEMANTIC = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$/;
const HEX64 = /^[0-9a-fA-F]{64}$/;
const TARGET_MEMBERS = ['all', 'product', 'range', 'property', 'value', 'semantic', 'discountCode', 'line', 'kind', 'basketLine'];
const ITEM_ONLY = ['product', 'range', 'property', 'value', 'semantic', 'line', 'kind']; // members that read an item line
const EFFECTS = ['discount', 'netPrice', 'waive', 'amountOff', 'message'];
const MODES = ['automatic', 'code', 'dealer-choice'];

// ---------------------------------------------------------------------------------------------
// codes

/** The form of a code before it is hashed: no space around it, upper case. */
export const normalizeCode = (code) => String(code).trim().toUpperCase();

/** The SHA-256 (hexadecimal) that `activation.codeSha256` holds for a code: of the text `<agreement id>:<CODE>`. */
export const codeDigest = (agreementId, code) => sha256HexSync(new TextEncoder().encode(`${agreementId}:${normalizeCode(code)}`));

/** The activation of an agreement or of one of its advantages: the member, else automatic. */
const activationOf = (obj) => (isObj(obj?.activation) ? obj.activation.mode ?? 'automatic' : 'automatic');

/**
 * Which agreements (and advantages) a typed code unlocks.
 * @param {object[]} agreements agreement documents
 * @param {string} code
 * @returns {{ agreement: string, advantage?: string }[]} empty when the code matches nothing
 */
export function matchCodes(agreements, code) {
  const out = [];
  for (const a of agreements) {
    const id = a?.agreement?.id;
    if (typeof id !== 'string') continue;
    const digest = codeDigest(id, code);
    const same = (act) => isObj(act) && act.mode === 'code' && typeof act.codeSha256 === 'string' && act.codeSha256.toLowerCase() === digest;
    if (same(a.activation)) out.push({ agreement: id });
    for (const adv of Array.isArray(a.advantages) ? a.advantages : []) if (same(adv?.activation)) out.push({ agreement: id, advantage: adv.id });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// validation

const cache = new WeakMap(); // document -> structural validation (no tariff)

/** The members of a target that are lists, as arrays. */
const listOf = (x) => (x === undefined ? null : Array.isArray(x) ? x : [x]);

/**
 * Validate an agreement document (rule 12 of Part 1 section 15). With the tariff it is also checked against it: the supplier,
 * the tariff id and every identifier a target names.
 * @param {object} agreement
 * @param {import('./definition.js').Tariff|object} [tariffLike]
 * @returns {{ valid: boolean, errors: {path: string, message: string}[], warnings: {path: string, message: string}[] }}
 */
export function validateAgreement(agreement, tariffLike) {
  const errors = [];
  const warnings = [];
  const err = (path, message) => errors.push({ path, message });
  const warn = (path, message) => warnings.push({ path, message });
  const tariff = tariffLike === undefined ? null : asTariff(tariffLike);
  if (!isObj(agreement)) {
    err('', 'an agreement must be an object');
    return { valid: false, errors, warnings };
  }
  const only = (obj, allowed, path) => {
    for (const k of Object.keys(obj)) if (!allowed.includes(k) && !k.startsWith('x-')) err(path ? `${path}.${k}` : k, `unknown member '${k}'`);
  };
  const date = (v, path) => {
    if (v !== undefined && !calendarDate(v)) { err(path, 'must be a date of the calendar in the form YYYY-MM-DD (ISO 8601)'); return false; }
    return v !== undefined;
  };
  const period = (p, path) => {
    if (p === undefined) return;
    if (!isObj(p)) return err(path, 'a period is an object { from?, to? }');
    only(p, ['from', 'to'], path);
    const a = date(p.from, `${path}.from`);
    const b = date(p.to, `${path}.to`);
    if (a && b && calendarDate(p.from) && calendarDate(p.to) && p.from > p.to) err(`${path}.from`, `from (${p.from}) is after to (${p.to})`);
  };
  const stringList = (v, path, what) => {
    if (!Array.isArray(v) || v.length === 0) return err(path, `${what} must be a non-empty array of texts`);
    v.forEach((x, i) => { if (typeof x !== 'string' || x === '') err(`${path}[${i}]`, `${what} must be non-empty texts`); });
  };
  const activation = (act, path) => {
    if (act === undefined) return;
    if (!isObj(act)) return err(path, 'activation must be an object');
    only(act, ['mode', 'codeSha256', 'hint'], path);
    const mode = act.mode ?? 'automatic';
    if (!MODES.includes(mode)) err(`${path}.mode`, `mode must be 'automatic', 'code' or 'dealer-choice'`);
    if (mode === 'code' && !(typeof act.codeSha256 === 'string' && HEX64.test(act.codeSha256))) err(`${path}.codeSha256`, "a 'code' activation needs 'codeSha256': 64 hexadecimal digits (the SHA-256 of '<agreement id>:<CODE>')");
    if (mode !== 'code' && act.codeSha256 !== undefined) err(`${path}.codeSha256`, "'codeSha256' belongs to the mode 'code'");
  };

  only(agreement, ['oqf', 'currency', 'agreement', 'supplier', 'tariff', 'for', 'activation', 'tables', 'advantages'], '');
  if (!isKnownVersion(agreement.oqf)) err('oqf', `must be ${VERSION_NAMES}`);
  if (agreement.currency !== undefined && !(typeof agreement.currency === 'string' && /^[A-Z]{3}$/.test(agreement.currency))) err('currency', "'currency' must be an ISO 4217 code such as EUR");
  const head = agreement.agreement;
  if (!isObj(head)) err('agreement', "'agreement' must be an object { id, version, … }");
  else {
    only(head, ['id', 'version', 'label', 'validFrom', 'validTo'], 'agreement');
    if (typeof head.id !== 'string' || !KEY.test(head.id)) err('agreement.id', 'must be a key (letters, digits, . _ -, at most 64 characters)');
    if (typeof head.version !== 'string' || head.version === '' || head.version.length > 32) err('agreement.version', 'must be a non-empty text of at most 32 characters');
    date(head.validFrom, 'agreement.validFrom');
    date(head.validTo, 'agreement.validTo');
    if (calendarDate(head.validFrom) && calendarDate(head.validTo) && head.validFrom > head.validTo) err('agreement.validFrom', `validFrom (${head.validFrom}) is after validTo (${head.validTo})`);
  }
  if (typeof agreement.supplier !== 'string' || !KEY.test(agreement.supplier)) err('supplier', 'must be the key of a supplier');
  if (!isObj(agreement.tariff)) err('tariff', "'tariff' must be an object { id, versions? }");
  else {
    only(agreement.tariff, ['id', 'versions'], 'tariff');
    if (typeof agreement.tariff.id !== 'string' || !KEY.test(agreement.tariff.id)) err('tariff.id', 'must be the key of a tariff');
    if (agreement.tariff.versions !== undefined) stringList(agreement.tariff.versions, 'tariff.versions', 'versions');
  }
  if (agreement.for !== undefined) {
    if (!isObj(agreement.for)) err('for', "'for' must be an object { dealers?, groups?, markets? }");
    else {
      only(agreement.for, ['dealers', 'groups', 'markets'], 'for');
      for (const k of ['dealers', 'groups', 'markets']) if (agreement.for[k] !== undefined) stringList(agreement.for[k], `for.${k}`, k);
      if (Array.isArray(agreement.for.markets)) agreement.for.markets.forEach((m, i) => { const p = typeof m === 'string' ? countryProblem(m) : null; if (p) err(`for.markets[${i}]`, p); });
    }
  }
  activation(agreement.activation, 'activation');

  // the tables of the agreement (for a net price)
  const tables = {};
  if (agreement.tables !== undefined) {
    if (!isObj(agreement.tables)) err('tables', "'tables' must be an object");
    else {
      for (const [k, t] of Object.entries(agreement.tables)) {
        if (!IDENT.test(k)) err(`tables.${k}`, 'a table id is an identifier');
        const errs = checkTableShape(t, `tables.${k}`);
        if (errs.length) errs.forEach((e) => err(e.path, e.message));
        else if (t.type !== 'grid') err(`tables.${k}.type`, 'the tables of an agreement are grids');
        else tables[k] = compileTable(t);
      }
    }
  }

  // what the tariff defines, to check the targets against
  const known = tariff ? definitions(tariff) : null;
  if (tariff && isObj(head) && !tariffMismatch(agreement, tariff, err)) {
    const v = agreement.tariff?.versions;
    if (Array.isArray(v) && !v.includes(tariff.document.tariff?.version)) warn('tariff.versions', `the version '${tariff.document.tariff?.version}' of the tariff is not in the list: the agreement will not apply to it`);
  }

  if (!Array.isArray(agreement.advantages) || agreement.advantages.length === 0) err('advantages', "'advantages' must be a non-empty array");
  else {
    const seen = new Set();
    agreement.advantages.forEach((adv, i) => {
      const p = `advantages[${i}]`;
      if (!isObj(adv)) return err(p, 'an advantage must be an object');
      only(adv, ['id', 'label', 'period', 'target', 'when', 'effect', 'visibility', 'combine', 'priority', 'activation'], p);
      if (typeof adv.id !== 'string' || !KEY.test(adv.id)) err(`${p}.id`, 'must be a key');
      else if (seen.has(adv.id)) err(`${p}.id`, `duplicate advantage id '${adv.id}'`);
      else seen.add(adv.id);
      period(adv.period, `${p}.period`);
      if (isObj(adv.period) && isObj(head)) {
        const from = adv.period.from ?? head.validFrom;
        const to = adv.period.to ?? head.validTo;
        if (calendarDate(from) && calendarDate(to) && from > to) warn(`${p}.period`, 'the period of the advantage does not meet the period of the agreement: it never applies');
      }
      if (adv.visibility !== undefined && !['dealer', 'customer'].includes(adv.visibility)) err(`${p}.visibility`, "must be 'dealer' or 'customer'");
      if (adv.priority !== undefined && !Number.isInteger(adv.priority)) err(`${p}.priority`, 'must be an integer');
      activation(adv.activation, `${p}.activation`);
      if (adv.when !== undefined) {
        try { toExpr(adv.when); } catch (e) { err(`${p}.when`, `expression: ${e.message}`); }
      }
      target(adv.target, `${p}.target`, known, err, warn);
      effect(adv.effect, `${p}.effect`, tables, err);
      const c = adv.combine;
      if (c !== undefined) {
        if (!isObj(c)) err(`${p}.combine`, "'combine' must be an object { mode, group? }");
        else {
          only(c, ['mode', 'group'], `${p}.combine`);
          if (!['stack', 'best', 'exclusive'].includes(c.mode ?? 'stack')) err(`${p}.combine.mode`, "must be 'stack', 'best' or 'exclusive'");
          if (c.mode === 'best' && !(typeof c.group === 'string' && c.group !== '')) err(`${p}.combine.group`, "the mode 'best' needs a 'group'");
          if (c.mode !== 'best' && c.group !== undefined) err(`${p}.combine.group`, "a 'group' belongs to the mode 'best'");
        }
      }
    });
  }
  return { valid: errors.length === 0, errors, warnings };
}

/** The amounts of an agreement are in its `currency`: when it names one, it is that of the tariff. */
function currencyProblem(agreement, doc) {
  if (typeof agreement.currency !== 'string' || agreement.currency === doc.tariff?.currency) return null;
  return `this agreement is in ${agreement.currency}, the tariff is in ${doc.tariff?.currency}`;
}

/** Supplier and tariff id against the tariff; true when one of them differs (reported as an error). */
function tariffMismatch(agreement, tariff, err) {
  const doc = tariff.document;
  let bad = false;
  if (typeof agreement.supplier === 'string' && agreement.supplier !== doc.supplier?.id) { err('supplier', `this agreement is from supplier '${agreement.supplier}', the tariff is from '${doc.supplier?.id}'`); bad = true; }
  const currency = currencyProblem(agreement, doc);
  if (currency) { err('currency', currency); bad = true; }
  if (isObj(agreement.tariff) && typeof agreement.tariff.id === 'string' && agreement.tariff.id !== doc.tariff?.id) { err('tariff.id', `this agreement is for the tariff '${agreement.tariff.id}', not '${doc.tariff?.id}'`); bad = true; }
  return bad;
}

/** What a tariff defines that a target can name. */
function definitions(tariff) {
  const doc = tariff.document;
  const products = new Set(Object.keys(doc.products ?? {}));
  const ranges = new Set();
  const walk = (rs) => { for (const r of Array.isArray(rs) ? rs : []) { if (r?.id) ranges.add(r.id); walk(r?.ranges); } };
  walk(doc.ranges);
  const lines = new Set();
  const properties = new Map(); // property id -> Set of value ids
  const semantics = [];
  for (const id of products) {
    let def;
    try { def = effectiveDefinition(tariff, id); } catch { continue; }
    for (const l of def.lines) lines.add(l.id);
    for (const pr of def.properties) {
      lines.add(pr.id);
      const vals = properties.get(pr.id) ?? new Set();
      properties.set(pr.id, vals);
      if (pr.semantic) semantics.push(pr.semantic);
      if (pr.type === 'choice') for (const v of choiceValues(tariff, pr)) { vals.add(v.id); if (v.raw?.semantic) semantics.push(v.raw.semantic); }
    }
  }
  return {
    products, ranges, lines, properties, semantics,
    discountCodes: new Set((doc.discountCodes ?? []).map((c) => c.id)),
    basketLines: new Set((doc.basketLines ?? []).map((l) => l.id)),
  };
}

function target(t, path, known, err, warn) {
  if (!isObj(t)) return err(path, "a target is an object with at least one member (all, product, range, property, value, semantic, discountCode, line, kind, basketLine)");
  for (const k of Object.keys(t)) if (!TARGET_MEMBERS.includes(k) && !k.startsWith('x-')) err(`${path}.${k}`, `unknown member '${k}'`);
  const given = TARGET_MEMBERS.filter((k) => t[k] !== undefined);
  if (given.length === 0) return err(path, 'a target needs at least one member');
  if (t.all !== undefined) {
    if (t.all !== true) err(`${path}.all`, "'all' is true when written");
    if (given.length > 1) err(path, "'all' stands alone");
    return;
  }
  for (const k of given) {
    const v = t[k];
    if (!(typeof v === 'string' && v !== '') && !(Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x !== ''))) err(`${path}.${k}`, `'${k}' is a text or a non-empty list of texts`);
  }
  if (t.value !== undefined && t.property === undefined) err(`${path}.value`, "'value' needs 'property'");
  if (t.basketLine !== undefined && given.some((k) => ITEM_ONLY.includes(k))) err(`${path}.basketLine`, "a basket line cannot be combined with members that read an item line");
  const kinds = listOf(t.kind) ?? [];
  for (const k of kinds) if (k === 'eco') err(`${path}.kind`, 'an agreement never touches an eco line (Part 1 section 9.7)'); else if (!['base', 'option', 'fee'].includes(k)) err(`${path}.kind`, `unknown kind '${k}' (base, option or fee)`);
  for (const s of listOf(t.semantic) ?? []) if (typeof s === 'string' && !SEMANTIC.test(s)) err(`${path}.semantic`, `'${s}' is not a semantic code`);
  if (!known) return;
  const must = (set, name, list, what) => { for (const x of list ?? []) if (!set.has(x)) err(`${path}.${name}`, `unknown ${what} '${x}' in this tariff`); };
  must(known.products, 'product', listOf(t.product), 'product');
  must(known.ranges, 'range', listOf(t.range), 'range');
  must(known.discountCodes, 'discountCode', listOf(t.discountCode), 'discount code');
  must(known.basketLines, 'basketLine', listOf(t.basketLine), 'basket line');
  must(known.lines, 'line', listOf(t.line), 'line');
  must(new Set(known.properties.keys()), 'property', listOf(t.property), 'property');
  if (t.value !== undefined && t.property !== undefined) {
    const vals = new Set((listOf(t.property)).flatMap((p) => [...(known.properties.get(p) ?? [])]));
    for (const v of listOf(t.value)) if (!vals.has(v)) err(`${path}.value`, `unknown value '${v}' of the property`);
  }
  for (const s of listOf(t.semantic) ?? []) if (!known.semantics.some((c) => semanticMatches(c, s))) warn(`${path}.semantic`, `no property or value of this tariff has the semantic code '${s}'`);
}

function effect(e, path, tables, err) {
  if (!isObj(e)) return err(path, `an effect is an object with one of: ${EFFECTS.join(', ')}`);
  for (const k of Object.keys(e)) if (!EFFECTS.includes(k) && !k.startsWith('x-')) err(`${path}.${k}`, `unknown member '${k}'`);
  const given = EFFECTS.filter((k) => e[k] !== undefined);
  if (given.length !== 1) return err(path, `an effect has exactly one of ${EFFECTS.join(', ')}`);
  const [k] = given;
  const v = e[k];
  if (k === 'discount') {
    if (!Array.isArray(v) || v.length === 0) return err(`${path}.discount`, 'a list of percentages');
    v.forEach((d, i) => { const x = Decimal.tryFrom(d); if (!x || x.sign <= 0 || x.gt(HUNDRED)) err(`${path}.discount[${i}]`, 'a percentage above 0 and at most 100'); });
  } else if (k === 'amountOff') {
    const x = Decimal.tryFrom(v);
    if (!x || x.sign <= 0) err(`${path}.amountOff`, 'an amount above 0 (a decimal string)');
  } else if (k === 'waive') {
    if (v !== true) err(`${path}.waive`, "'waive' is true when written");
  } else if (k === 'message') {
    if (!(typeof v === 'string' && v !== '') && !isObj(v)) err(`${path}.message`, 'a label (a text, or texts by language)');
  } else {
    // netPrice: an amount, an expression or a grid of the agreement
    if (isObj(v)) {
      const keys = Object.keys(v);
      if (keys.some((x) => !['grid', 'at'].includes(x) && !x.startsWith('x-')) || typeof v.grid !== 'string' || !Array.isArray(v.at)) return err(`${path}.netPrice`, "a net price is an amount, or { grid, at }");
      const t = tables[v.grid];
      if (!t) return err(`${path}.netPrice.grid`, `unknown table '${v.grid}' (the tables of the agreement)`);
      if (t.type !== 'grid') return err(`${path}.netPrice.grid`, `'${v.grid}' is not a grid`);
      if (v.at.length !== t.axes.length) err(`${path}.netPrice.at`, `the grid has ${t.axes.length} axis(es) but 'at' has ${v.at.length}`);
      v.at.forEach((a, i) => { try { toExpr(a); } catch (x) { err(`${path}.netPrice.at[${i}]`, `expression: ${x.message}`); } });
    } else {
      try { toExpr(v); } catch (x) { err(`${path}.netPrice`, `expression: ${x.message}`); }
      if (v === undefined || v === null) err(`${path}.netPrice`, 'a net price');
    }
  }
}

/** A semantic code covers another when it is equal or a prefix of whole segments (`operation.motor` covers `operation.motor.radio`). */
function semanticMatches(code, wanted) {
  return typeof code === 'string' && (code === wanted || code.startsWith(`${wanted}.`));
}

// ---------------------------------------------------------------------------------------------
// application

/** Text of a label (section 2.3) for a language: a text, or the texts by language tag. */
function textOf(label, lang) {
  if (typeof label === 'string' || label === undefined) return label;
  if (!isObj(label)) return undefined;
  const pick = (v) => (typeof v === 'string' ? v : isObj(v) ? v.simple ?? v.technical : undefined);
  const base = typeof lang === 'string' ? lang.split('-')[0] : undefined;
  return pick(label[lang]) ?? pick(label[base]) ?? pick(label.en) ?? pick(Object.values(label)[0]);
}

/** A value of a result in the form the evaluator reads: numbers become decimals, the rest is kept. */
function evalValue(def, v) {
  if (v === undefined || v === null) return null;
  if (def?.type === 'number') return Decimal.tryFrom(v);
  return v;
}

/** The scope of an item that is already evaluated: it answers the reads of an expression from the result alone (section 8.4). */
class ResultScope {
  constructor(plan, node, parent) {
    this.plan = plan;
    this.ctx = plan.ctx;
    this.tables = plan.ctx.tables;
    this.node = node;
    this.parent = parent ?? null;
    this.row = null;
    this.def = effectiveDefinition(plan.tariff, node.product);
    this.props = new Map((node.properties ?? []).map((p) => [p.id, p]));
    this.propDefs = new Map(this.def.properties.map((p) => [p.id, p]));
    this.computedById = new Map(this.def.computed.map((c) => [c.id, c]));
    this.market = node.market ?? parent?.market ?? null;
  }

  kindOf(name) {
    if (this.props.has(name)) return 'property';
    if (this.computedById.has(name)) return 'computed';
    if (this.def.constants.has(name)) return 'constant';
    if (name === 'quantity') return 'quantity';
    if (name === 'market') return 'market';
    if ((this.node.components ?? []).some((c) => c.id === name || c.of === name)) return 'component';
    return null;
  }

  get(name) {
    if (this.props.has(name)) return evalValue(this.propDefs.get(name), this.props.get(name).value);
    const c = this.computedById.get(name);
    if (c) return this.ctx.ev(c.expr, this);
    if (this.def.constants.has(name)) return this.def.constants.get(name);
    if (name === 'quantity') return Decimal.tryFrom(this.node.quantity ?? 1);
    if (name === 'market') return this.market;
    return null;
  }

  selectedValue(name) {
    const pd = this.propDefs.get(name);
    const value = this.props.get(name)?.value;
    if (!pd || pd.type !== 'choice' || value === null || value === undefined) return null;
    const cv = choiceValues(this.plan.tariff, pd).find((v) => v.id === value);
    if (!cv) return null;
    return { code: cv.code, label: textOf(cv.label, this.plan.lang) ?? cv.id, data: cv.data };
  }

  measureValue(id) {
    const m = (this.node.measures ?? []).find((x) => x.id === id);
    return m ? Decimal.tryFrom(m.value) : null;
  }

  performanceValue(id) {
    const p = (this.node.performances ?? []).find((x) => x.id === id);
    if (!p || p.value === null || p.value === undefined) return null;
    return typeof p.value === 'string' && !Decimal.isDecimalString(p.value) ? p.value : Decimal.tryFrom(p.value);
  }

  itemValue(member) {
    if (member === 'product') return this.node.product;
    if (member === 'total') return this.node.total === null || this.node.total === undefined ? null : Decimal.tryFrom(this.node.total);
    return null;
  }

  instances(cid) {
    return (this.node.components ?? []).filter((c) => c.id === cid).flatMap((c) => c.instances.map((i) => this.plan.scopeFor(i, this)));
  }

  allInstances(name) {
    return (this.node.components ?? []).filter((c) => c.id === name || c.of === name).flatMap((c) => c.instances.map((i) => this.plan.scopeFor(i, this)));
  }

  countOf(name) {
    return this.allInstances(name).length;
  }
}

/** Does an item line match a target? (`line` is a line of `node`.) */
function lineMatches(plan, t, node, line, scope) {
  const has = (k) => t[k] !== undefined;
  if (has('basketLine')) return false; // that is a line of the basket, not of an item
  const inList = (k, x) => listOf(t[k]).includes(x);
  if (has('product') && !inList('product', node.product)) return false;
  if (has('range') && !listOf(t.range).some((r) => plan.rangeProducts(r).has(node.product))) return false;
  if (has('line') && !inList('line', line.id)) return false;
  if (has('kind') && !inList('kind', line.kind)) return false;
  if (has('discountCode') && !inList('discountCode', line.discountCode)) return false;
  if (has('property')) {
    if (line.kind !== 'option' || !inList('property', line.id)) return false;
    if (has('value')) {
      const v = scope.props.get(line.id)?.value;
      if (v === null || v === undefined || !inList('value', String(v))) return false;
    }
  }
  if (has('semantic')) {
    if (line.kind !== 'option') return false;
    const pd = scope.propDefs.get(line.id);
    if (!pd) return false;
    const codes = [pd.semantic];
    const v = scope.props.get(line.id)?.value;
    if (pd.type === 'choice' && v !== null && v !== undefined) codes.push(choiceValues(plan.tariff, pd).find((x) => x.id === v)?.raw?.semantic);
    if (!codes.some((c) => listOf(t.semantic).some((s) => semanticMatches(c, s)))) return false;
  }
  return true;
}

/** Does a basket line match a target? */
function basketLineMatches(t, line) {
  if (ITEM_ONLY.some((k) => t[k] !== undefined)) return false;
  if (t.basketLine !== undefined && !listOf(t.basketLine).includes(line.id)) return false;
  if (t.discountCode !== undefined && !listOf(t.discountCode).includes(line.discountCode)) return false;
  return t.basketLine !== undefined || t.discountCode !== undefined;
}

/**
 * The agreements in force for one result, ready to be applied line by line.
 * @param {import('./definition.js').Tariff} tariff
 * @param {object} result an item or a basket result
 * @param {object[]} agreements agreement documents, in the order the program chose
 * @param {{ date?: string, codes?: string[], dealer?: string, groups?: string[], market?: string|null, choices?: string[], language?: string }} [context]
 */
export function prepareAgreements(tariff, result, agreements, context = {}) {
  return new Plan(tariff, result, agreements, context);
}

class Plan {
  constructor(tariff, result, agreements, context) {
    this.tariff = tariff;
    const { date, codes = [], dealer, groups = [], choices = [] } = context;
    if (date !== undefined && !calendarDate(date)) throw new Error(`date must be a date of the calendar in the form YYYY-MM-DD, got ${JSON.stringify(date)}`);
    if (![codes, groups, choices].every((l) => Array.isArray(l) && l.every((x) => typeof x === 'string'))) throw new Error('codes, groups and choices are lists of texts');
    this.date = date;
    this.codes = codes;
    this.dealer = dealer;
    this.groups = groups;
    this.choices = choices;
    this.market = context.market === undefined ? result.market ?? null : context.market;
    this.lang = context.language ?? defaultLanguage(tariff);
    this.ctx = makeCtx(tariff, null, this.lang, this.market, 'quote');
    this.scopes = new Map();
    this.rangeIndex = null;
    this.whenMemo = new Map();
    const supplier = tariff.document.supplier?.id;
    const tariffInfo = result.tariff ?? { id: tariff.document.tariff?.id, version: tariff.document.tariff?.version };

    /** One entry per agreement: its state and its advantages. */
    this.entries = agreements.map((a, ai) => {
      let v = cache.get(a);
      if (!v) { v = validateAgreement(a); if (isObj(a)) cache.set(a, v); }
      if (!v.valid) throw new Error(`invalid agreement${isObj(a?.agreement) ? ` '${a.agreement.id}'` : ''}: ${v.errors[0].path}: ${v.errors[0].message}`);
      if (a.supplier !== supplier) throw new Error(`this agreement is from supplier '${a.supplier}', the tariff is from '${supplier}'`);
      const currency = currencyProblem(a, tariff.document);
      if (currency) throw new Error(currency);
      const entry = { doc: a, ai, id: a.agreement.id, version: a.agreement.version, reason: this.agreementReason(a, tariffInfo), advs: [] };
      a.advantages.forEach((adv, i) => {
        const reason = entry.reason ? null : this.advantageReason(a, adv);
        const compiled = {};
        if (adv.effect.netPrice !== undefined) for (const [k, t] of Object.entries(a.tables ?? {})) compiled[k] = compileTable(t);
        entry.advs.push({
          entry, adv, i, reason, tables: compiled, kind: EFFECTS.find((k) => adv.effect[k] !== undefined),
          priority: adv.priority ?? 0, mode: adv.combine?.mode ?? 'stack', group: adv.combine?.group,
          explicit: adv.target.line !== undefined || adv.target.basketLine !== undefined,
          stats: { matched: 0, whenTrue: 0, noPrice: 0, applied: 0, refused: null },
        });
      });
      return entry;
    });
    this.sorted = this.entries.flatMap((e) => e.advs).filter((x) => !x.entry.reason && x.reason === null)
      .sort((x, y) => x.priority - y.priority || x.entry.ai - y.entry.ai || x.i - y.i);
  }

  /** Why the whole agreement does not apply, or null. */
  agreementReason(a, tariffInfo) {
    const act = this.activationReason(a.agreement.id, a.agreement.id, a.activation);
    if (act) return act;
    const f = a.for;
    if (f?.dealers && !(this.dealer !== undefined && f.dealers.includes(this.dealer))) return 'not-for-dealer';
    if (f?.groups && !f.groups.some((g) => this.groups.includes(g))) return 'not-for-group';
    if (f?.markets && !(this.market !== null && f.markets.includes(this.market))) return 'not-for-market';
    if (a.tariff.id !== tariffInfo.id || (a.tariff.versions && !a.tariff.versions.includes(tariffInfo.version))) return 'wrong-tariff';
    return this.periodReason(a.agreement.validFrom, a.agreement.validTo);
  }

  /** Why one advantage does not apply (its own activation and period), or null. */
  advantageReason(a, adv) {
    const act = this.activationReason(a.agreement.id, adv.id, adv.activation);
    if (act) return act;
    return this.periodReason(adv.period?.from, adv.period?.to);
  }

  activationReason(agreementId, ownId, act) {
    const mode = activationOf({ activation: act });
    if (mode === 'code') return this.codes.some((c) => codeDigest(agreementId, c) === act.codeSha256.toLowerCase()) ? null : 'code-missing';
    if (mode === 'dealer-choice') return this.choices.includes(ownId) ? null : 'not-chosen';
    return null;
  }

  periodReason(from, to) {
    if (from === undefined && to === undefined) return null;
    if (this.date === undefined) throw new Error('a date is needed: an agreement or an advantage has a period (Part 1 section 13.1)');
    return (from !== undefined && this.date < from) || (to !== undefined && this.date > to) ? 'out-of-period' : null;
  }

  /** The products held by a range and by the ranges below it. */
  rangeProducts(id) {
    if (!this.rangeIndex) {
      this.rangeIndex = new Map();
      const walk = (r) => {
        const set = new Set(Array.isArray(r.products) ? r.products : []);
        for (const c of Array.isArray(r.ranges) ? r.ranges : []) for (const p of walk(c)) set.add(p);
        if (r.id) this.rangeIndex.set(r.id, set);
        return set;
      };
      for (const r of Array.isArray(this.tariff.document.ranges) ? this.tariff.document.ranges : []) walk(r);
    }
    return this.rangeIndex.get(id) ?? new Set();
  }

  /** The scope of an evaluated item (one per result object). */
  scopeFor(node, parent) {
    let s = this.scopes.get(node);
    if (!s) { s = new ResultScope(this, node, parent); this.scopes.set(node, s); }
    return s;
  }

  /** The scope of the basket lines: `market` and the aggregates over the items. */
  basketScope(items) {
    this.bscope ??= new BasketScope(this.ctx, items.map((i) => this.scopeFor(i, null)));
    return this.bscope;
  }

  /** `when` of an advantage in a scope: true when absent. Memoised per scope. */
  whenHolds(x, scope) {
    if (x.adv.when === undefined) return true;
    let m = this.whenMemo.get(scope);
    if (!m) { m = new Map(); this.whenMemo.set(scope, m); }
    if (!m.has(x)) m.set(x, isTrue(this.ctx.ev(x.adv.when, scope)));
    return m.get(x);
  }

  /**
   * Apply the agreements to one line.
   * @param {object} scope ResultScope of the item the line belongs to, or the basket scope
   * @param {object|null} node the item result (null for a basket line)
   * @param {object} line the line (`id`, `kind`, `discountCode`, `net`)
   * @param {Decimal} base the purchase before the agreements: the amount after the discounts of the conditions, not rounded
   * @param {{ step: Decimal, mode: string, decimals: number }} rounding to write the amounts of the trace
   * @returns {{ value: Decimal, changed: boolean, benefits: object[] }}
   */
  applyLine(scope, node, line, base, rounding) {
    const money = (d) => d.round(rounding.step, rounding.mode).toFixed(rounding.decimals);
    // 1. the advantages that reach the line and whose condition holds
    const cands = [];
    const messages = [];
    for (const x of this.sorted) {
      const t = x.adv.target;
      const hit = t.all === true || (node ? lineMatches(this, t, node, line, scope) : basketLineMatches(t, line));
      if (!hit) continue;
      x.stats.matched++;
      if (!this.whenHolds(x, scope)) continue;
      x.stats.whenTrue++;
      const c = { x, amount: null };
      if (x.kind === 'netPrice') {
        const v = x.adv.effect.netPrice;
        const a = priceAmount(this.ctx, x.tables, v, scope, null, []);
        if (a === null || a === undefined) { x.stats.noPrice++; continue; } // a cell that is not priced: the advantage does not apply
        c.amount = a.round(rounding.step, rounding.mode);
      }
      (x.kind === 'message' ? messages : cands).push(c);
    }
    // 2. the refusals, then the effects in order
    const refused = new Map(); // candidate -> { reason, by }
    let live = cands;
    const refuse = (c, reason, by) => { if (!refused.has(c)) refused.set(c, { reason, by }); };
    if (line.net === true) {
      // a net line is touched by no discount (section 9.6); only an advantage that names the line can cancel or replace it
      live = live.filter((c) => { const ok = (c.x.kind === 'waive' || c.x.kind === 'netPrice') && c.x.explicit; if (!ok) refuse(c, 'net-line'); return ok; });
    }
    const ex = live.find((c) => c.x.mode === 'exclusive');
    if (ex) { for (const c of live) if (c !== ex) refuse(c, 'exclusive', ex); live = [ex]; }
    const groups = [...new Set(live.filter((c) => c.x.mode === 'best').map((c) => c.x.group))];
    for (const g of groups) {
      const members = live.filter((c) => c.x.mode === 'best' && c.x.group === g);
      if (members.length < 2) continue;
      const win = members.reduce((best, c) => (this.alone(c, base).lt(this.alone(best, base)) ? c : best));
      for (const c of members) if (c !== win) refuse(c, `best-of:${g}`, win);
      live = live.filter((c) => c === win || !members.includes(c));
    }
    const term = live.find((c) => c.x.kind === 'netPrice' || c.x.kind === 'waive');
    if (term) { for (const c of live) if (c !== term) refuse(c, term.x.kind === 'waive' ? 'waived' : 'net-price', term); live = [term]; }

    let v = base;
    const done = new Map();
    for (const c of live) {
      const before = v;
      v = this.step(c, v);
      done.set(c, { before: money(before), after: money(v) });
    }
    // 3. the trace, in the order of processing
    const benefits = [];
    for (const c of [...cands, ...messages].sort((p, q) => this.sorted.indexOf(p.x) - this.sorted.indexOf(q.x))) {
      const { x } = c;
      const b = { agreement: x.entry.id, advantage: x.adv.id };
      const label = textOf(x.adv.label, this.lang);
      if (label !== undefined) b.label = label;
      b.effect = x.kind;
      b.value = x.kind === 'message' ? textOf(x.adv.effect.message, this.lang) : x.kind === 'netPrice' ? c.amount.toFixed(rounding.decimals) : x.adv.effect[x.kind];
      b.visibility = x.adv.visibility ?? 'dealer';
      const r = refused.get(c);
      if (r) {
        b.status = 'refused';
        b.reason = r.reason;
        if (r.by) b.by = { agreement: r.by.x.entry.id, advantage: r.by.x.adv.id };
        x.stats.refused ??= r.reason;
      } else {
        b.status = 'applied';
        x.stats.applied++;
        const d = done.get(c);
        if (d) { b.purchaseBefore = d.before; b.purchaseAfter = d.after; }
      }
      benefits.push(b);
    }
    return { value: v, changed: live.length > 0, benefits };
  }

  /** What one advantage gives, alone, from a purchase (to find the best of a group). */
  alone(c, base) {
    return this.step(c, base);
  }

  step(c, v) {
    const e = c.x.adv.effect;
    switch (c.x.kind) {
      case 'discount': for (const d of e.discount) v = v.mul(HUNDRED.sub(Decimal.tryFrom(d))).shift(-2); return v;
      case 'amountOff': { const r = v.sub(Decimal.tryFrom(e.amountOff)); return r.sign < 0 ? new Decimal(0n) : r; }
      case 'waive': return new Decimal(0n);
      case 'netPrice': return c.amount;
      default: return v;
    }
  }

  /** The trace of the whole result: what applied, what was refused and what did not apply, per agreement. */
  summary() {
    return this.entries.map((e) => {
      const out = { id: e.id, version: e.version };
      if (this.date !== undefined) out.appliedOn = this.date;
      if (e.reason) return { ...out, status: 'inactive', reason: e.reason, applied: [], refused: [], inactive: [] };
      const applied = [];
      const refused = [];
      const inactive = [];
      for (const x of e.advs) {
        const id = x.adv.id;
        if (x.reason) inactive.push({ advantage: id, reason: x.reason });
        else if (x.stats.applied > 0) applied.push(id);
        else if (x.stats.refused) refused.push({ advantage: id, reason: x.stats.refused });
        else if (x.stats.noPrice > 0) inactive.push({ advantage: id, reason: 'no-price' });
        else inactive.push({ advantage: id, reason: x.stats.matched > 0 ? 'condition-false' : 'no-target' });
      }
      return { ...out, status: 'active', applied, refused, inactive };
    });
  }
}

