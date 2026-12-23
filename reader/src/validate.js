// Validation of a tariff (section 15, rules 1 to 9 and 11; rule 10 is run by the case runner).
// Returns every problem found as { path, message }; it never throws for a malformed document.
//
// The JSON schema of the specification is not shipped with the reader: the structural checks of
// "matches the schema" are written by hand here, member by member.

import { Decimal } from './decimal.js';
import { Tariff, asTariff, effectiveDefinition, DefinitionError, roundingOf, isKnownVersion, isSince, VERSION_NAMES, WHITE_LABEL } from './definition.js';
import { toExpr } from './expr.js';
import { isStackOverflow, isTooDeep, longChain, LIMITS, STACK_MESSAGE } from './limits.js';
import { FUNCTION_ARITY } from './evaluator.js';
import { ExprError, RESERVED } from './lexer.js';
import { checkTableShape, compileTable } from './tables.js';
import { countryProblem, tagProblem } from './i18n.js';
import { MessageSyntaxError, parseMessage } from './icu.js';
import { checkCatalogue, textEntries } from './translations.js';
import { checkMarkets, checkTariffMarkets, checkMarketLiterals } from './markets.js';

const ID = /^[a-z][a-z0-9_]{0,63}$/;
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SEMANTIC = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$/; // section 2.1: segments of lower-case letters, digits and hyphens
const DECIMAL_LIKE = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UNIT = /^[A-Z0-9]{2,3}$/; // UN/ECE Recommendation 20, by shape
const SCHEME = /^[A-Z0-9][A-Z0-9-]{0,63}$/; // scheme of an eco line (section 9.7)
const TAX_CATEGORY = /^[a-z][a-z0-9-]{0,31}$/; // tax category of a line (section 9.8)
const VISUAL_TYPE = /^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)*$/; // type path of a visual (section 12.1)
const VISUAL_LITERALS = ['type', 'supplier', 'model', 'fidelity'];
const VISUAL_FIDELITY = ['realistic', 'similar', 'example']; // what the author guarantees of the visual data (section 12.1) // members of `visual` that are literal texts
const DISPLAY = /^[a-z][a-z0-9-]{0,31}$/; // display hint of a range (section 3)
const KIND_RANK = { base: 0, option: 1, fee: 2, eco: 3 };
const PRICE_KEYS = ['amount', 'rate', 'percent', 'grid', 'onRequest'];

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** What a read of the instances is called in a message (section 15 rule 5): a component value, or a measure. */
const hintOf = (segs) => (segs[0] === 'performance' ? '; the performances are computed after the properties' : '; use count() or present()');
const readOf = (segs) => (segs[0] === 'measure' ? `a measure (${segs.join('.')})` : segs[0] === 'performance' ? `a performance (${segs.join('.')})` : `a component value (${segs.join('.')})`);

/** The level of a price member (section 9.2): 0 unless a price form says otherwise. */
const levelOf = (m) => (isObj(m) && Number.isInteger(m.level) ? m.level : 0);
/** The highest level among the price members a property can produce a line with. */
const propertyLevel = (pr) => Math.max(levelOf(pr.price), ...(Array.isArray(pr.values) ? pr.values : []).map((v) => levelOf(v?.price)), levelOf(pr.valuesFrom?.price));

/** A date of the calendar in the form YYYY-MM-DD (ISO 8601). */
export function calendarDate(s) {
  if (typeof s !== 'string' || !DATE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return m >= 1 && m <= 12 && d >= 1 && d <= days;
}
const isScalar = (x) => x === null || ['string', 'number', 'boolean'].includes(typeof x);

/**
 * @typedef {{ path: string, message: string }} Issue
 */

/**
 * Validate a tariff.
 * @param {Tariff|object} tariffLike
 * @returns {{ valid: boolean, errors: Issue[], warnings: Issue[], info: string[] }} `info`: the translation coverage of each language (section 2.8)
 */
export function validateTariff(tariffLike) {
  const tariff = asTariff(tariffLike);
  if (tariff.validation) return tariff.validation;
  const refused = (path, message) => ({ valid: false, errors: [{ path, message }], warnings: [], info: [] });
  let result;
  try {
    // over a limit (Part 0, section 8), nothing else is checked: the checks walk the tariff by recursion
    const over = overLimit(tariff.document);
    if (over) result = refused(over.path, over.message);
    else {
      const v = new Validator(tariff);
      v.run();
      result = { valid: v.errors.length === 0, errors: v.errors, warnings: v.warnings, info: v.infos };
    }
  } catch (e) {
    if (!isStackOverflow(e)) throw e;
    result = refused('', STACK_MESSAGE);
  }
  tariff.validation = result;
  return result;
}

/** The first limit a document goes over: nested values, a chain of `use`, a chain of computed values. Without recursion. */
function overLimit(doc) {
  if (isTooDeep(doc)) return { path: '', message: `over the limit of ${LIMITS.depth} levels of nested values` };
  const blocks = isObj(doc?.blocks) ? doc.blocks : {};
  const usesOf = (src) => (Array.isArray(src?.use) ? src.use.filter((b) => typeof b === 'string' && Object.hasOwn(blocks, b)) : []);
  const block = longChain(new Map(Object.keys(blocks).map((id) => [id, usesOf(blocks[id])])));
  if (block !== null) return { path: `blocks.${block}.use`, message: `the chain of 'use' from block '${block}' is over the limit of ${LIMITS.depth} levels` };
  for (const [pid, product] of Object.entries(isObj(doc?.products) ? doc.products : {})) {
    // the computed values of the product and of every block it uses
    const sources = [product];
    const seen = new Set();
    for (let i = 0; i < sources.length; i++) {
      for (const b of usesOf(sources[i])) {
        if (!seen.has(b)) sources.push(blocks[b]);
        seen.add(b);
      }
    }
    const next = new Map();
    for (const src of sources) for (const c of Array.isArray(src?.computed) ? src.computed : []) if (typeof c?.id === 'string') next.set(c.id, namesRead(c.expr));
    if (next.size <= LIMITS.depth) continue;
    const id = longChain(next);
    if (id !== null) return { path: `products.${pid}.computed`, message: `the chain of computed values from '${id}' is over the limit of ${LIMITS.depth} levels` };
  }
  return null;
}

/** The first segment of every path an expression reads; none when it cannot be parsed (the validation says so later). */
function namesRead(member) {
  let ast;
  try {
    ast = toExpr(member);
  } catch {
    return [];
  }
  const names = [];
  const stack = [ast];
  while (stack.length) {
    const n = stack.pop();
    if (n === null || typeof n !== 'object') continue;
    if (n.t === 'ref') names.push(n.path[0]);
    else if (n.t !== 'lit') for (const v of Object.values(n)) if (typeof v === 'object') stack.push(v);
  }
  return names;
}

class Validator {
  /** @param {Tariff} tariff */
  constructor(tariff) {
    this.tariff = tariff;
    this.doc = tariff.document;
    /** @type {Issue[]} */ this.errors = [];
    /** @type {Issue[]} */ this.warnings = [];
    /** @type {string[]} */ this.infos = [];
    this.seen = new Set();
    this.tables = {}; // compiled valid tables
    this.codes = new Set();
    this.infoCache = new Map();
    this.problemProducts = new Set();
  }

  err(path, message) {
    const k = `E|${path}|${message}`;
    if (this.seen.has(k)) return;
    this.seen.add(k);
    this.errors.push({ path, message });
  }

  warn(path, message) {
    const k = `W|${path}|${message}`;
    if (this.seen.has(k)) return;
    this.seen.add(k);
    this.warnings.push({ path, message });
  }

  /**
   * `tariff.translations` and the catalogues it declares (section 2.8): the tags, the paths, the files (a declared file that is missing,
   * a tag that differs from the `language` of the file, a key that is not a key), and the languages the tariff lists: each one other than
   * the default language is covered by inline texts or by a declared catalogue. Fills `infos` with the coverage of each language.
   */
  checkTranslations() {
    const t = this.doc.tariff;
    if (!isObj(t)) return;
    const index = this.tariff.index();
    const decl = t.translations;
    const declared = new Set();
    if (decl !== undefined && !isObj(decl)) this.err('tariff.translations', "'translations' is an object: language tag -> path of the catalogue, such as { \"fr-BE\": \"translations/fr-BE.json\" }");
    else if (isObj(decl)) {
      for (const [tag, path] of Object.entries(decl)) {
        const at = `tariff.translations.${tag}`;
        const tp = tagProblem(tag);
        if (tp) { this.err(at, `translations: ${tp}`); continue; }
        declared.add(tag);
        if (typeof path !== 'string' || path === '' || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) { this.err(at, 'the path of a catalogue is relative to the package root: no leading /, no ..'); continue; }
        if (!path.endsWith('.json')) this.err(at, "the path of a catalogue ends with '.json'");
        const file = this.tariff.translationFiles.find((f) => f.tag === tag);
        if (file?.notRead) { this.warn(at, `declared catalogue '${path}' was not loaded: the document was given without a way to read the files of its package; its texts are not used`); continue; }
        if (!file || file.doc === null) { this.err(at, `declared catalogue '${path}' cannot be read: ${file?.error ?? 'not loaded'}`); continue; }
        const base = path.split('/').pop().replace(/\.json$/, '');
        if (base !== tag) this.err(at, `the file name '${base}.json' must be the tag it is declared under ('${tag}.json')`);
        const r = checkCatalogue(file.doc, index, path, tag);
        for (const e of r.errors) this.err(e.path, e.message);
        for (const w of r.warnings) this.warn(w.path, w.message);
      }
    }
    // the languages the tariff lists
    const languages = Array.isArray(t.languages) ? t.languages.filter((l) => typeof l === 'string' && !tagProblem(l)) : [];
    let entries = [];
    try { entries = textEntries(this.tariff); } catch { /* a malformed document is reported elsewhere */ }
    const have = (tag) => entries.some((e) => e.texts.has(tag.toLowerCase()));
    for (const l of languages) {
      if (l === t.defaultLanguage) continue;
      if (!declared.has(l) && !have(l)) this.err('tariff.languages', `language '${l}' is listed but no text is written in it: declare a catalogue in tariff.translations or write inline texts`);
    }
    if (languages.length && isObj(decl)) for (const tag of declared) if (!languages.includes(tag)) this.warn(`tariff.translations.${tag}`, `catalogue '${tag}' is declared but '${tag}' is not in tariff.languages`);
    // coverage of each language other than the default one
    for (const l of new Set([...languages, ...declared])) {
      if (l === t.defaultLanguage) continue;
      const got = entries.filter((e) => e.texts.has(l.toLowerCase())).length;
      this.infos.push(`translation ${l}: ${got} of ${entries.length} text(s) written; ${entries.length - got} fall back`);
    }
  }

  /** Rule 1: identifier syntax and reserved words. */
  id(value, path, what) {
    if (typeof value !== 'string') {
      this.err(path, `${what} must be a string identifier`);
      return false;
    }
    if (!ID.test(value)) {
      this.err(path, `${what} '${value}' is not an identifier (lower-case letter first, then lower-case letters, digits, underscore; at most 64 characters)`);
      return false;
    }
    if (RESERVED.has(value)) {
      this.err(path, `${what} '${value}' is a reserved word`);
      return false;
    }
    return true;
  }

  /** The schema allows no other members (additionalProperties: false), except extensions `x-...` (Part 0, section 4.4). */
  only(obj, allowed, path) {
    if (!isObj(obj)) return;
    for (const k of Object.keys(obj)) {
      if (!allowed.includes(k) && !k.startsWith('x-')) this.err(path ? `${path}.${k}` : k, `unknown member '${k}'`);
    }
  }

  /** A 'key' (section 2.1): ids of tariffs, suppliers, ranges, discount codes, profiles, cases. */
  key(value, path, what) {
    if (typeof value !== 'string' || !KEY.test(value)) {
      this.err(path, `${what} must be a key (letters, digits, '_', '.', '-'; at most 64 characters; not starting with a symbol)`);
      return false;
    }
    return true;
  }

  /** media: an array of { path, role?, label? } (section 2.4). */
  /** A path that is not relative to the package root; 0.3 also refuses `\` and a drive letter (Part 0, section 8). */
  leavesPackage(path) {
    if (path.startsWith('/') || path.split('/').includes('..')) return true;
    return isSince(this.doc.oqf, '0.3') && (path.includes('\\') || /^[A-Za-z]:/.test(path));
  }

  checkMedia(media, path) {
    if (media === undefined) return;
    if (!Array.isArray(media)) return this.err(path, 'media is an array of { path, role?, label? }');
    media.forEach((m, i) => {
      const p = `${path}[${i}]`;
      this.only(m, ['path', 'role', 'fallback', 'label'], p);
      if (!isObj(m) || typeof m.path !== 'string' || m.path === '') return this.err(p, 'a media entry needs a path');
      if (this.leavesPackage(m.path)) this.err(`${p}.path`, 'media path is relative to the package root');
      if (m.role !== undefined && !['photo', 'icon', 'drawing', 'document', 'model'].includes(m.role)) this.err(`${p}.role`, "role is 'photo', 'icon', 'drawing', 'document' or 'model'");
      // a 3D model (glTF) may name an image to use where the program cannot show it (section 2.4)
      if (m.fallback !== undefined) {
        if (typeof m.fallback !== 'string' || m.fallback === '') this.err(`${p}.fallback`, 'fallback is the path of an image');
        else if (this.leavesPackage(m.fallback)) this.err(`${p}.fallback`, 'media path is relative to the package root');
      }
      if (m.role === 'model' && typeof m.path === 'string' && !/\.(glb|gltf)$/i.test(m.path)) this.warn(`${p}.path`, 'a medium of role model is a glTF file (.glb or .gltf)');
      if (m.label !== undefined) this.checkLabel(m.label, `${p}.label`);
    });
  }

  run() {
    const doc = this.doc;
    this.checkTop();
    if (!isObj(doc)) return;
    this.checkTables();
    this.checkTranslations();
    const products = isObj(doc.products) ? doc.products : {};
    const blocks = isObj(doc.blocks) ? doc.blocks : {};
    for (const [k, b] of Object.entries(blocks)) {
      this.id(k, `blocks.${k}`, 'block id');
      this.checkSource(b, `blocks.${k}`, false);
    }
    for (const [k, p] of Object.entries(products)) {
      this.id(k, `products.${k}`, 'product id');
      this.checkSource(p, `products.${k}`, true);
    }
    this.checkUseGraph(products, blocks);
    this.checkRanges(doc.ranges, 'ranges');
    checkMarkets(this, doc);
    this.checkCrossDefinitions([...Object.entries(blocks).map(([k, b]) => [`blocks.${k}`, b]), ...Object.entries(products).map(([k, p]) => [`products.${k}`, p])]);
    // semantic phase, per product with a buildable effective definition
    for (const pid of Object.keys(products)) {
      if (this.problemProducts.has(pid)) continue;
      this.checkProduct(pid);
    }
    this.checkContainmentCycles(products);
    this.checkBasket();
    // blocks used by no product cannot have their names checked
    const used = new Set();
    for (const pid of Object.keys(products)) {
      const walk = (src) => {
        for (const b of Array.isArray(src?.use) ? src.use : []) {
          if (used.has(b)) continue;
          used.add(b);
          walk(blocks[b]);
        }
      };
      walk(products[pid]);
    }
    for (const b of Object.keys(blocks)) {
      if (!used.has(b)) this.warn(`blocks.${b}`, 'block is not used by any product: its names could not be checked');
    }
  }

  /**
   * Rule 11, what holds across the whole tariff: a measure id has the same unit everywhere (section 4.4) and a take-back
   * scheme has one tax category (section 9.7).
   * @param {[string, any][]} sources [path, product or block]
   */
  checkCrossDefinitions(sources) {
    const units = new Map(); // measure id -> { unit, path }
    const perfUnits = new Map(); // performance id -> { unit, unitText, path }
    const taxes = new Map(); // scheme -> { taxCategory, path }
    for (const [path, src] of sources) {
      if (!isObj(src)) continue;
      for (const [id, m] of Object.entries(isObj(src.measures) ? src.measures : {})) {
        if (!isObj(m) || typeof m.unit !== 'string') continue;
        const seen = units.get(id);
        if (!seen) units.set(id, { unit: m.unit, path: `${path}.measures.${id}` });
        else if (seen.unit !== m.unit) this.err(`${path}.measures.${id}.unit`, `measure '${id}' has unit ${m.unit} here and ${seen.unit} at ${seen.path}: a measure id has one unit in the whole tariff`);
      }
      // a performance id has one unit (and one unit text) in the whole tariff (section 4.5): absent equals absent
      for (const [id, x] of Object.entries(isObj(src.performances) ? src.performances : {})) {
        if (!isObj(x)) continue;
        const here = { unit: x.unit ?? null, unitText: x.unitText ?? null, path: `${path}.performances.${id}` };
        const seen = perfUnits.get(id);
        if (!seen) perfUnits.set(id, here);
        else if (seen.unit !== here.unit || seen.unitText !== here.unitText) {
          const show = (u) => (u.unit ?? u.unitText ?? 'none') + (u.unit !== null && u.unitText !== null ? ` / ${u.unitText}` : '');
          this.err(`${here.path}.unit`, `performance '${id}' has unit ${show(here)} here and ${show(seen)} at ${seen.path}: a performance id has one unit in the whole tariff`);
        }
      }
      (Array.isArray(src.lines) ? src.lines : []).forEach((l, i) => {
        if (!isObj(l) || l.kind !== 'eco' || typeof l.scheme !== 'string' || typeof l.taxCategory !== 'string') return;
        const seen = taxes.get(l.scheme);
        if (!seen) taxes.set(l.scheme, { taxCategory: l.taxCategory, path: `${path}.lines[${i}]` });
        else if (seen.taxCategory !== l.taxCategory) this.err(`${path}.lines[${i}].taxCategory`, `scheme ${l.scheme} has tax category '${l.taxCategory}' here and '${seen.taxCategory}' at ${seen.path}: a scheme has one tax category`);
      });
    }
  }

  // -------------------------------------------------------------------------------------------
  // Document level

  checkTop() {
    const doc = this.doc;
    if (!isObj(doc)) {
      this.err('', 'a tariff document is a JSON object');
      return;
    }
    this.only(doc, ['oqf', 'include', 'tariff', 'supplier', 'discountCodes', 'ranges', 'products', 'blocks', 'tables', 'basketLines', 'basketRules'], '');
    if (!isKnownVersion(doc.oqf)) this.err('oqf', `'oqf' must be ${VERSION_NAMES}`);
    // Part 3 rule P4 (0.2 only; a 0.1 tariff keeps its free extensions): a tariff carries nothing for printing, not even in an extension member
    if (isSince(doc.oqf, '0.2')) for (const k of Object.keys(doc)) if (k.startsWith('x-print')) this.err(k, `a tariff carries no information for printing: member '${k}' is refused (rule P4)`);
    // Part 4 rule F3 (0.3): a tariff carries nothing for the workshop either
    if (isSince(doc.oqf, '0.3')) for (const k of Object.keys(doc)) if (k.startsWith('x-factory')) this.err(k, `a tariff carries no information for the workshop: member '${k}' is refused (rule F3)`);
    const t = doc.tariff;
    if (!isObj(t)) this.err('tariff', "'tariff' is required");
    else {
      this.only(t, ['id', 'version', 'label', 'validFrom', 'validTo', 'currency', 'defaultLanguage', 'languages', 'translations', 'markets', 'defaultMarket', 'marketMode', 'rounding', 'defaultDiscountCode'], 'tariff');
      this.key(t.id, 'tariff.id', 'tariff id');
      if (typeof t.version !== 'string' || t.version === '' || t.version.length > 32) this.err('tariff.version', "'version' is a non-empty string of at most 32 characters");
      if (typeof t.defaultLanguage !== 'string') this.err('tariff.defaultLanguage', "'defaultLanguage' is required and is a language tag such as 'de' or 'fr-BE' (section 2.7)");
      else if (tagProblem(t.defaultLanguage)) this.err('tariff.defaultLanguage', `defaultLanguage: ${tagProblem(t.defaultLanguage)}`);
      if (t.label !== undefined) this.checkLabel(t.label, 'tariff.label');
      if (typeof t.currency !== 'string' || !/^[A-Z]{3}$/.test(t.currency)) this.err('tariff.currency', "'currency' must be an ISO 4217 code such as EUR");
      for (const k of ['validFrom', 'validTo']) if (t[k] !== undefined && !calendarDate(t[k])) this.err(`tariff.${k}`, 'must be a date of the calendar in the form YYYY-MM-DD (ISO 8601)');
      if (calendarDate(t.validFrom) && calendarDate(t.validTo) && t.validFrom > t.validTo) this.err('tariff.validFrom', `validFrom (${t.validFrom}) is after validTo (${t.validTo})`);
      if (t.languages !== undefined) {
        if (!(Array.isArray(t.languages) && t.languages.length > 0)) this.err('tariff.languages', 'must be a non-empty array of language tags (section 2.7)');
        else {
          t.languages.forEach((l, i) => { if (tagProblem(l)) this.err(`tariff.languages[${i}]`, `languages: ${tagProblem(l)}`); });
          if (new Set(t.languages).size !== t.languages.length) this.err('tariff.languages', 'a language is listed twice');
          if (typeof t.defaultLanguage === 'string' && !t.languages.includes(t.defaultLanguage)) this.err('tariff.languages', `'languages' must include the default language '${t.defaultLanguage}' (a monolingual tariff omits 'languages')`);
        }
      }
      checkTariffMarkets(this, t);
      if (t.rounding !== undefined) {
        const r = t.rounding;
        if (!isObj(r)) this.err('tariff.rounding', 'must be an object { step, mode }');
        else {
          this.only(r, ['step', 'mode'], 'tariff.rounding');
          const step = r.step === undefined ? Decimal.parse('0.01') : Decimal.isDecimalString(r.step) ? Decimal.parse(r.step) : null; // a decimal string: its decimals give those of the amounts
          if (!step || step.sign <= 0) this.err('tariff.rounding.step', 'step must be a decimal string greater than zero, such as "0.01"');
          if (r.mode !== undefined && !['half-up', 'half-even', 'up', 'down'].includes(r.mode)) this.err('tariff.rounding.mode', "mode is 'half-up', 'half-even', 'up' or 'down'");
        }
      }
    }
    if (!isObj(doc.supplier)) this.err('supplier', "'supplier' is required");
    else {
      this.only(doc.supplier, ['id', 'name', 'address', 'phone', 'email', 'website', 'media', 'certifications', ...(isSince(doc.oqf, '0.4') ? ['whiteLabel'] : [])], 'supplier');
      if (isSince(doc.oqf, '0.4') && doc.supplier.whiteLabel !== undefined && !WHITE_LABEL.includes(doc.supplier.whiteLabel)) this.err('supplier.whiteLabel', `'whiteLabel' is ${WHITE_LABEL.map((x) => `"${x}"`).join(', ')} (Part 5, section 5.2)`);
      this.key(doc.supplier.id, 'supplier.id', 'supplier id');
      if (typeof doc.supplier.name !== 'string' || doc.supplier.name === '') this.err('supplier.name', "'name' is required");
      for (const k of ['address', 'phone', 'email', 'website']) if (doc.supplier[k] !== undefined && typeof doc.supplier[k] !== 'string') this.err(`supplier.${k}`, `'${k}' is a string`);
      this.checkMedia(doc.supplier.media, 'supplier.media');
      this.checkCertifications(doc.supplier.certifications, 'supplier.certifications', false);
    }
    if (!isObj(doc.products)) this.err('products', "'products' is required (an object)");
    if (doc.blocks !== undefined && !isObj(doc.blocks)) this.err('blocks', "'blocks' must be an object");
    if (doc.tables !== undefined && !isObj(doc.tables)) this.err('tables', "'tables' must be an object");
    if (doc.discountCodes !== undefined) {
      if (!Array.isArray(doc.discountCodes)) this.err('discountCodes', 'must be an array');
      else {
        doc.discountCodes.forEach((c, i) => {
          this.only(c, ['id', 'label'], `discountCodes[${i}]`);
          if (!isObj(c) || !this.key(c.id, `discountCodes[${i}].id`, 'discount code')) this.err(`discountCodes[${i}]`, 'a discount code is { id, label }');
          else if (this.codes.has(c.id)) this.err(`discountCodes[${i}].id`, `duplicate discount code '${c.id}'`);
          else this.codes.add(c.id);
        });
      }
    }
    if (isObj(t) && t.defaultDiscountCode !== undefined && !this.codes.has(t.defaultDiscountCode)) {
      this.err('tariff.defaultDiscountCode', `unknown discount code '${t.defaultDiscountCode}'`);
    }
  }

  checkRanges(ranges, path, ids = new Set()) {
    if (ranges === undefined) return;
    if (!Array.isArray(ranges)) {
      this.err(path, 'ranges must be an array');
      return;
    }
    ranges.forEach((r, i) => {
      const p = `${path}[${i}]`;
      if (!isObj(r)) {
        this.err(p, 'a range is { id, label, products?, ranges? }');
        return;
      }
      this.only(r, ['id', 'label', 'description', 'media', 'certifications', 'display', 'markets', 'products', 'ranges'], p);
      this.checkCertifications(r.certifications, `${p}.certifications`, false);
      this.checkDescription(r.description, `${p}.description`);
      if (r.display !== undefined && !(typeof r.display === 'string' && DISPLAY.test(r.display))) this.err(`${p}.display`, "'display' is a hint of lower-case letters, digits and hyphens, such as 'list', 'images' or 'grid'");
      // a range holds products or ranges, never both (section 3)
      if (Array.isArray(r.products) && r.products.length > 0 && Array.isArray(r.ranges) && r.ranges.length > 0) this.err(p, 'a range holds products or ranges, not both');
      if (this.key(r.id, `${p}.id`, 'range id')) {
        if (ids.has(r.id)) this.err(`${p}.id`, `duplicate range id '${r.id}'`);
        ids.add(r.id);
      }
      if (r.label === undefined) this.err(`${p}.label`, "'label' is required");
      else this.checkLabel(r.label, `${p}.label`);
      this.checkMedia(r.media, `${p}.media`);
      for (const [j, pid] of (Array.isArray(r.products) ? r.products : []).entries()) {
        if (!isObj(this.doc.products) || !Object.hasOwn(this.doc.products, pid)) this.err(`${p}.products[${j}]`, `unknown product '${pid}'`);
      }
      this.checkRanges(r.ranges, `${p}.ranges`, ids);
    });
  }

  checkTables() {
    const tables = isObj(this.doc.tables) ? this.doc.tables : {};
    for (const [k, t] of Object.entries(tables)) {
      this.id(k, `tables.${k}`, 'table id');
      const errs = checkTableShape(t, `tables.${k}`);
      for (const e of errs) this.err(e.path, e.message);
      if (errs.length === 0) {
        this.tables[k] = compileTable(t);
        if (t.type === 'rows') {
          t.columns.forEach((c, j) => this.id(c.id, `tables.${k}.columns[${j}].id`, 'column id'));
        }
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Source definitions (products and blocks), one by one

  /** Parse an expression member, reporting a syntax error; returns the AST or null. */
  ex(member, path) {
    if (member === undefined) return null;
    try {
      return toExpr(member);
    } catch (e) {
      if (e instanceof ExprError) {
        this.err(path, `expression: ${e.message}`);
        return null;
      }
      throw e;
    }
  }

  checkLabel(label, path) {
    if (typeof label === 'string') return;
    if (!isObj(label)) {
      this.err(path, 'a label is a string or an object keyed by language tag');
      return;
    }
    if (Object.keys(label).length === 0) this.err(path, 'a label object has at least one language');
    for (const [lang, v] of Object.entries(label)) {
      if (tagProblem(lang)) this.err(`${path}.${lang}`, `label language: ${tagProblem(lang)}`);
      if (typeof v === 'string') continue;
      if (!isObj(v) || Object.entries(v).some(([k, s]) => (!['simple', 'technical'].includes(k) && !k.startsWith('x-')) || (!k.startsWith('x-') && typeof s !== 'string'))) {
        this.err(`${path}.${lang}`, "a language entry is a string or { simple, technical } (strings)");
      }
    }
  }

  /**
   * A description (section 2.6): a text (a string, or an object keyed by language tag), or an object of variants,
   * which is recognised by its member `default`. A variant is a text, `false` or `null`.
   */
  checkDescription(d, path) {
    if (d === undefined) return;
    const text = (t, p) => {
      if (typeof t === 'string') return;
      if (!isObj(t) || Object.keys(t).length === 0) return this.err(p, 'a description text is a string or a non-empty object keyed by language tag');
      for (const [lang, v] of Object.entries(t)) {
        if (tagProblem(lang)) this.err(`${p}.${lang}`, `${tagProblem(lang).includes('is not a language tag') ? tagProblem(lang) : tagProblem(lang)} (a set of variants has a 'default' member)`);
        else if (typeof v !== 'string') this.err(`${p}.${lang}`, 'a description in a language is a string');
      }
    };
    if (!isObj(d) || !Object.hasOwn(d, 'default')) return text(d, path);
    for (const [name, v] of Object.entries(d)) {
      if (!ID.test(name)) this.err(`${path}.${name}`, `variant name '${name}' is not an identifier`);
      else if (v !== false && v !== null) text(v, `${path}.${name}`);
    }
  }

  codeRef(code, path) {
    if (code !== undefined && !this.codes.has(code)) this.err(path, `unknown discount code '${code}'`);
  }

  checkSource(src, path, isProduct) {
    if (!isObj(src)) {
      this.err(path, `a ${isProduct ? 'product' : 'block'} is an object`);
      return;
    }
    this.only(src, isProduct ? ['label', 'description', 'profile', 'use', 'constants', 'measures', 'performances', 'certifications', 'discountCode', 'groups', 'steps', 'properties', 'computed', 'components', 'rules', 'lines', 'orderCode', 'markets', 'visual'] : ['use', 'constants', 'measures', 'performances', 'certifications', 'discountCode', 'groups', 'steps', 'properties', 'computed', 'components', 'rules', 'lines', 'visual'], path);
    if (!isProduct) {
      for (const k of ['label', 'description', 'profile', 'orderCode']) if (src[k] !== undefined) this.err(`${path}.${k}`, `a block cannot have '${k}'`);
    } else {
      this.checkDescription(src.description, `${path}.description`);
      if (src.label !== undefined) this.checkLabel(src.label, `${path}.label`);
      else this.warn(`${path}.label`, 'a product SHOULD have a label');
      if (src.profile !== undefined) this.key(src.profile, `${path}.profile`, 'profile');
    }
    if (src.use !== undefined && !(Array.isArray(src.use) && src.use.every((b) => typeof b === 'string'))) this.err(`${path}.use`, "'use' is an array of block ids");
    if (src.discountCode !== undefined) this.codeRef(src.discountCode, `${path}.discountCode`);
    if (src.constants !== undefined) {
      if (!isObj(src.constants)) this.err(`${path}.constants`, "'constants' is an object");
      else {
        for (const [k, v] of Object.entries(src.constants)) {
          const p = `${path}.constants.${k}`;
          this.id(k, p, 'constant name');
          const okScalar = (x) => {
            if (!isScalar(x)) return false;
            if (typeof x === 'number' && !Decimal.tryFrom(x)) {
              this.err(p, `${x} is not a finite number`);
            }
            return true;
          };
          if (!(Array.isArray(v) ? v.every(okScalar) : okScalar(v))) this.err(p, 'a constant is a scalar or an array of scalars');
          else for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'string' && DECIMAL_LIKE.test(x)) this.warn(p, `constant '${k}' is a text that looks like a number: a number is written as a JSON number (71.67, not "71.67"); a text gives null in arithmetic`);
        }
      }
    }
    for (const key of ['groups', 'steps', 'properties', 'computed', 'components', 'rules', 'lines']) {
      if (src[key] !== undefined && !Array.isArray(src[key])) this.err(`${path}.${key}`, `'${key}' must be an array`);
    }
    (Array.isArray(src.groups) ? src.groups : []).forEach((g, i) => {
      const p = `${path}.groups[${i}]`;
      if (!isObj(g)) return this.err(p, 'a group is { id, label }');
      this.only(g, ['id', 'label', 'description'], p);
      this.id(g.id, `${p}.id`, 'group id');
      if (g.label !== undefined) this.checkLabel(g.label, `${p}.label`);
      this.checkDescription(g.description, `${p}.description`);
    });
    // the entry path of the product (section 5.7): ordered steps, each naming groups
    (Array.isArray(src.steps) ? src.steps : []).forEach((st, i) => {
      const p = `${path}.steps[${i}]`;
      if (!isObj(st)) return this.err(p, 'a step is { id, label?, description?, groups }');
      this.only(st, ['id', 'label', 'description', 'groups'], p);
      this.id(st.id, `${p}.id`, 'step id');
      if (st.label !== undefined) this.checkLabel(st.label, `${p}.label`);
      this.checkDescription(st.description, `${p}.description`);
      if (!Array.isArray(st.groups) || !st.groups.every((g) => typeof g === 'string')) this.err(`${p}.groups`, "'groups' of a step is an array of group ids");
    });
    this.checkMeasuresSource(src.measures, `${path}.measures`);
    this.checkPerformancesSource(src.performances, `${path}.performances`);
    this.checkCertifications(src.certifications, `${path}.certifications`, true);
    (Array.isArray(src.properties) ? src.properties : []).forEach((pr, i) => this.checkPropertySource(pr, `${path}.properties[${i}]`));
    (Array.isArray(src.computed) ? src.computed : []).forEach((c, i) => {
      const p = `${path}.computed[${i}]`;
      if (!isObj(c)) return this.err(p, 'a computed value is { id, expr }');
      this.only(c, ['id', 'expr', 'label', 'semantic'], p);
      this.id(c.id, `${p}.id`, 'computed value id');
      if (c.expr === undefined) this.err(`${p}.expr`, "'expr' is required");
      else this.ex(c.expr, `${p}.expr`);
      this.semanticOk(c.semantic, `${p}.semantic`);
    });
    (Array.isArray(src.components) ? src.components : []).forEach((c, i) => this.checkComponentSource(c, `${path}.components[${i}]`));
    (Array.isArray(src.rules) ? src.rules : []).forEach((r, i) => {
      const p = `${path}.rules[${i}]`;
      if (!isObj(r)) return this.err(p, 'a rule is { id, when or combination, effect, message }');
      this.only(r, ['id', 'when', 'combination', 'effect', 'message', 'on', 'showOnQuote'], p);
      this.id(r.id, `${p}.id`, 'rule id');
      if ((r.when === undefined) === (r.combination === undefined)) this.err(p, "a rule has exactly one of 'when' and 'combination'");
      if (r.when !== undefined) this.ex(r.when, `${p}.when`);
      if (r.combination !== undefined) this.checkCombination(r.combination, `${p}.combination`);
      if (!['forbid', 'warn', 'info', 'request'].includes(r.effect)) this.err(`${p}.effect`, "effect is 'forbid', 'warn', 'info' or 'request'");
      if (r.message === undefined) this.err(`${p}.message`, "'message' is required");
      else this.checkLabel(r.message, `${p}.message`);
      if (r.on !== undefined && typeof r.on !== 'string') this.err(`${p}.on`, "'on' is a property id");
      if (r.showOnQuote !== undefined && typeof r.showOnQuote !== 'boolean') this.err(`${p}.showOnQuote`, 'must be a boolean');
    });
    (Array.isArray(src.lines) ? src.lines : []).forEach((l, i) => this.checkLineSource(l, `${path}.lines[${i}]`));
    if (isProduct && src.orderCode !== undefined) this.checkLabel(src.orderCode, `${path}.orderCode`);
    if (src.visual !== undefined && !isObj(src.visual)) this.err(`${path}.visual`, "'visual' is an object");
    else if (src.visual !== undefined) this.checkVisualSyntax(src.visual, `${path}.visual`);
  }

  /** `measures` (section 4.4): an object, measure id -> { unit, value, label? }. */
  checkMeasuresSource(measures, path) {
    if (measures === undefined) return;
    if (!isObj(measures)) return this.err(path, "'measures' is an object: measure id -> { unit, value, label? }");
    for (const [k, m] of Object.entries(measures)) {
      const p = `${path}.${k}`;
      this.id(k, p, 'measure id');
      if (!isObj(m)) {
        this.err(p, 'a measure is { unit, value, label? }');
        continue;
      }
      this.only(m, ['unit', 'value', 'label'], p);
      if (!(typeof m.unit === 'string' && UNIT.test(m.unit))) this.err(`${p}.unit`, "a measure needs a 'unit': a UN/ECE Recommendation 20 code (2 or 3 capital letters or digits)");
      if (m.value === undefined) this.err(`${p}.value`, "'value' (an expression) is required");
      else this.ex(m.value, `${p}.value`);
      if (m.label !== undefined) this.checkLabel(m.label, `${p}.label`);
    }
  }

  /** `performances` (section 4.5): an object, performance id -> { value, label?, unit?, unitText?, standard?, description? }. */
  checkPerformancesSource(performances, path) {
    if (performances === undefined) return;
    if (!isObj(performances)) return this.err(path, "'performances' is an object: performance id -> { value, unit?, unitText?, standard?, label?, description? }");
    for (const [k, x] of Object.entries(performances)) {
      const p = `${path}.${k}`;
      this.id(k, p, 'performance id');
      if (!isObj(x)) {
        this.err(p, 'a performance is { value, unit?, unitText?, standard?, label?, description? }');
        continue;
      }
      this.only(x, ['label', 'value', 'unit', 'unitText', 'standard', 'description'], p);
      if (x.value === undefined) this.err(`${p}.value`, "'value' (an expression) is required");
      else this.ex(x.value, `${p}.value`);
      if (x.unit !== undefined && !(typeof x.unit === 'string' && UNIT.test(x.unit))) this.err(`${p}.unit`, "'unit' is a UN/ECE Recommendation 20 code (2 or 3 capital letters or digits); write the unit in 'unitText' when there is no code");
      if (x.unitText !== undefined && !(typeof x.unitText === 'string' && x.unitText !== '' && x.unitText.length <= 64)) this.err(`${p}.unitText`, "'unitText' is a non-empty text of at most 64 characters");
      if (x.standard !== undefined && !(typeof x.standard === 'string' && x.standard !== '' && x.standard.length <= 128)) this.err(`${p}.standard`, "'standard' is a non-empty text of at most 128 characters");
      if (x.label !== undefined) this.checkLabel(x.label, `${p}.label`);
      this.checkDescription(x.description, `${p}.description`);
    }
  }

  /**
   * `certifications` (section 4.6): an array of { id, scheme, label?, reference?, level?, validTo?, media?, url?, when? }.
   * @param {boolean} conditional whether `when` is allowed: a product or a block, not the supplier or a range (they are static)
   */
  checkCertifications(list, path, conditional) {
    if (list === undefined) return;
    if (!Array.isArray(list)) return this.err(path, "'certifications' is an array of { id, scheme, … }");
    const ids = new Set();
    list.forEach((c, i) => {
      const p = `${path}[${i}]`;
      if (!isObj(c)) return this.err(p, 'a certification is { id, scheme, label?, reference?, level?, validTo?, media?, url?, when? }');
      this.only(c, ['id', 'scheme', 'label', 'reference', 'level', 'validTo', 'media', 'url', 'when'], p); // `when` is refused below where it makes no sense
      if (!conditional && c.when !== undefined) this.err(`${p}.when`, 'the certifications of the supplier and of a range are static: no \'when\'');
      if (this.id(c.id, `${p}.id`, 'certification id')) {
        if (ids.has(c.id)) this.err(`${p}.id`, `certification id '${c.id}' is defined twice in the same list`);
        ids.add(c.id);
      }
      if (typeof c.scheme !== 'string' || !SCHEME.test(c.scheme)) this.err(`${p}.scheme`, "'scheme' is required: capital letters, digits and hyphens, at most 64 characters (CE, NF, ISO-9001)");
      if (c.label !== undefined) this.checkLabel(c.label, `${p}.label`);
      for (const k of ['reference', 'level', 'url']) if (c[k] !== undefined && !(typeof c[k] === 'string' && c[k] !== '')) this.err(`${p}.${k}`, `'${k}' is a non-empty text`);
      if (c.validTo !== undefined && !calendarDate(c.validTo)) this.err(`${p}.validTo`, 'must be a date of the calendar in the form YYYY-MM-DD (ISO 8601)');
      this.checkMedia(c.media, `${p}.media`);
      if (c.when !== undefined) this.ex(c.when, `${p}.when`);
    });
  }

  /**
   * Syntax of a `visual` object (sections 4 and 12.1): `type`, `supplier` and `model` at its root are literal texts,
   * every other string is an expression.
   */
  checkVisualSyntax(v, path) {
    for (const [k, e] of Object.entries(v)) {
      if (!VISUAL_LITERALS.includes(k)) {
        this.walkVisualSyntax(e, `${path}.${k}`);
        continue;
      }
      if (typeof e !== 'string' || e === '' || e.length > 128) this.err(`${path}.${k}`, `'${k}' of a visual is a non-empty text of at most 128 characters (not an expression)`);
      else if (k === 'fidelity' && !VISUAL_FIDELITY.includes(e)) this.err(`${path}.${k}`, "'fidelity' of a visual is 'realistic', 'similar' or 'example'");
      else if (k === 'type' && !VISUAL_TYPE.test(e)) this.err(`${path}.${k}`, "a visual type is a path of lower-case tokens separated by '/', from general to specific, such as 'pergola/bioclimatic'");
    }
  }

  taxCategoryOk(code, path) {
    if (code !== undefined && !(typeof code === 'string' && TAX_CATEGORY.test(code))) this.err(path, "a tax category is a short code of lower-case letters, digits and hyphens, such as 'standard', 'reduced' or 'exempt'");
  }

  semanticOk(code, path) {
    if (code !== undefined && !(typeof code === 'string' && code.length <= 128 && SEMANTIC.test(code))) this.err(path, 'a semantic code is dot-separated segments of lower-case letters, digits and hyphens (at most 128 characters), such as dimension.width or up-and-over');
  }

  walkVisualSyntax(x, path) {
    if (typeof x === 'string') this.ex(x, path);
    else if (Array.isArray(x)) x.forEach((e, i) => this.walkVisualSyntax(e, `${path}[${i}]`));
    else if (isObj(x)) for (const [k, e] of Object.entries(x)) this.walkVisualSyntax(e, `${path}.${k}`);
  }

  /** Price member: an expression or one of the price forms (section 9.2). */
  checkPriceSyntax(price, path) {
    if (price === undefined) return;
    if (isObj(price) && PRICE_KEYS.some((k) => Object.hasOwn(price, k))) {
      const present = PRICE_KEYS.filter((k) => Object.hasOwn(price, k));
      if (present.length === 1) this.only(price, { amount: ['amount', 'level', 'minAmount', 'unavailable'], rate: ['rate', 'quantity', 'unit', 'quantityStep', 'minQuantity', 'level', 'minAmount', 'unavailable'], percent: ['percent', 'of', 'level', 'minAmount', 'unavailable'], grid: ['grid', 'at', 'level', 'minAmount', 'unavailable'], onRequest: ['onRequest'] }[present[0]] ?? [], path);
      if (price.unavailable !== undefined) this.checkLabel(price.unavailable, `${path}.unavailable`);
      if (Object.hasOwn(price, 'onRequest') && price.onRequest !== true) this.err(`${path}.onRequest`, "'onRequest' is true (the price is on request)");
      if (price.level !== undefined && !(Number.isInteger(price.level) && price.level >= 0 && price.level <= 9)) this.err(`${path}.level`, "'level' is an integer from 0 to 9");
      if (present.length !== 1) this.err(path, `a price form has exactly one of ${PRICE_KEYS.join(', ')}`);
      if (Object.hasOwn(price, 'amount')) this.ex(price.amount, `${path}.amount`);
      if (Object.hasOwn(price, 'rate')) {
        this.ex(price.rate, `${path}.rate`);
        if (price.quantity === undefined) this.err(`${path}.quantity`, "'rate' needs 'quantity'");
        else this.ex(price.quantity, `${path}.quantity`);
        if (price.unit !== undefined && !(typeof price.unit === 'string' && UNIT.test(price.unit))) this.err(`${path}.unit`, 'unit is a UN/ECE Recommendation 20 code (2 or 3 capital letters or digits)');
        if (price.quantityStep !== undefined) this.ex(price.quantityStep, `${path}.quantityStep`);
        if (price.minQuantity !== undefined) this.ex(price.minQuantity, `${path}.minQuantity`);
      }
      if (Object.hasOwn(price, 'percent')) {
        this.ex(price.percent, `${path}.percent`);
        const of = price.of;
        if (of === 'lower' && !(Number.isInteger(price.level) && price.level >= 1)) this.err(`${path}.level`, "a 'percent' of 'lower' needs a 'level' of at least 1");
        if (!(of === 'base' || of === 'previous' || of === 'lower' || (Array.isArray(of) && of.length > 0 && of.every((s) => typeof s === 'string')))) {
          this.err(`${path}.of`, "'of' is 'base', 'previous', 'lower' or an array of line ids");
        }
      }
      if (Object.hasOwn(price, 'grid')) {
        if (typeof price.grid !== 'string') this.err(`${path}.grid`, 'grid is a table id');
        if (!Array.isArray(price.at) || price.at.length < 1 || price.at.length > 8) this.err(`${path}.at`, "'at' is an array of expressions, one per axis of the grid");
        else price.at.forEach((a, i) => this.ex(a, `${path}.at[${i}]`));
      }
      if (price.minAmount !== undefined) this.ex(price.minAmount, `${path}.minAmount`);
    } else {
      this.ex(price, path);
    }
  }

  checkPropertySource(pr, p) {
    if (!isObj(pr)) return this.err(p, 'a property is an object');
    const common = ['id', 'label', 'description', 'group', 'semantic', 'media', 'stage', 'visibleWhen', 'required', 'price', 'discountCode', 'lineVisibility', 'net', 'taxCategory', 'type', 'default', 'prompt'];
    this.checkDescription(pr.description, `${p}.description`);
    this.taxCategoryOk(pr.taxCategory, `${p}.taxCategory`);
    if (pr.net !== undefined && typeof pr.net !== 'boolean') this.err(`${p}.net`, 'net is a boolean');
    this.only(pr, { choice: [...common, 'values', 'valuesFrom'], number: [...common, 'unit', 'min', 'max', 'step', 'integer'], boolean: common, text: [...common, 'maxLength'] }[pr.type] ?? common, p);
    this.id(pr.id, `${p}.id`, 'property id');
    if (!['choice', 'number', 'boolean', 'text'].includes(pr.type)) this.err(`${p}.type`, "type is 'choice', 'number', 'boolean' or 'text'");
    if (pr.label !== undefined) this.checkLabel(pr.label, `${p}.label`);
    this.checkMedia(pr.media, `${p}.media`);
    this.semanticOk(pr.semantic, `${p}.semantic`);
    if (pr.stage !== undefined && !['quote', 'order'].includes(pr.stage)) this.err(`${p}.stage`, "stage is 'quote' or 'order'");
    if (pr.prompt !== undefined && !['recommended', 'optional'].includes(pr.prompt)) this.err(`${p}.prompt`, "prompt is 'recommended' or 'optional'");
    if (pr.lineVisibility !== undefined && !['customer', 'dealer'].includes(pr.lineVisibility)) this.err(`${p}.lineVisibility`, "lineVisibility is 'customer' or 'dealer'");
    if (pr.visibleWhen !== undefined) this.ex(pr.visibleWhen, `${p}.visibleWhen`);
    if (pr.required !== undefined) this.ex(pr.required, `${p}.required`);
    this.checkPriceSyntax(pr.price, `${p}.price`);
    if (pr.discountCode !== undefined) this.codeRef(pr.discountCode, `${p}.discountCode`);
    if (pr.default !== undefined) {
      const cands = Array.isArray(pr.default) ? pr.default : [pr.default];
      if (cands.length === 0) this.err(`${p}.default`, 'a default has at least one candidate');
      cands.forEach((c, i) => {
        const cp = Array.isArray(pr.default) ? `${p}.default[${i}]` : `${p}.default`;
        if (isScalar(c)) {
          if (typeof c === 'number' && !Decimal.tryFrom(c)) this.err(cp, 'not a finite number');
          return;
        }
        if (!isObj(c)) return this.err(cp, 'a default candidate is a scalar or an object');
        this.only(c, ['value', 'expr', 'first', 'when'], cp);
        const kinds = ['value', 'expr', 'first'].filter((k) => Object.hasOwn(c, k));
        if (kinds.length !== 1) this.err(cp, "a candidate has exactly one of 'value', 'expr', 'first'");
        if (Object.hasOwn(c, 'value') && !isScalar(c.value)) this.err(`${cp}.value`, 'value must be a scalar');
        if (Object.hasOwn(c, 'expr')) this.ex(c.expr, `${cp}.expr`);
        if (Object.hasOwn(c, 'first')) {
          if (c.first !== true) this.err(`${cp}.first`, "'first' is true");
          if (pr.type !== 'choice') this.err(`${cp}.first`, "'first' is only for choice properties");
        }
        if (c.when !== undefined) this.ex(c.when, `${cp}.when`);
      });
    }
    switch (pr.type) {
      case 'choice': {
        const has = [pr.values !== undefined, pr.valuesFrom !== undefined];
        if (has[0] === has[1]) this.err(p, "a choice has exactly one of 'values' and 'valuesFrom'");
        if (pr.values !== undefined) this.checkValuesSyntax(pr.values, `${p}.values`);
        if (pr.valuesFrom !== undefined) this.checkValuesFromSyntax(pr.valuesFrom, `${p}.valuesFrom`);
        break;
      }
      case 'number':
        if (pr.unit !== undefined && !(typeof pr.unit === 'string' && UNIT.test(pr.unit))) this.err(`${p}.unit`, 'unit is a UN/ECE Recommendation 20 code (2 or 3 capital letters or digits)');
        for (const k of ['min', 'max']) if (pr[k] !== undefined) this.ex(pr[k], `${p}.${k}`);
        if (pr.step !== undefined) {
          const s = typeof pr.step === 'number' ? Decimal.tryFrom(pr.step) : null;
          if (!s || s.sign <= 0) this.err(`${p}.step`, 'step is a JSON number greater than zero');
        }
        if (pr.integer !== undefined && typeof pr.integer !== 'boolean') this.err(`${p}.integer`, 'integer is a boolean');
        break;
      case 'text':
        if (pr.maxLength !== undefined && !(Number.isInteger(pr.maxLength) && pr.maxLength > 0)) this.err(`${p}.maxLength`, 'maxLength is a positive integer');
        break;
      default:
    }
  }

  checkValuesSyntax(values, p) {
    if (!Array.isArray(values)) return this.err(p, "'values' is an array");
    const ids = new Set();
    values.forEach((v, i) => {
      const vp = `${p}[${i}]`;
      if (!isObj(v)) return this.err(vp, 'a value is an object');
      this.only(v, ['id', 'label', 'description', 'code', 'semantic', 'media', 'allowedWhen', 'data', 'price', 'discountCode', 'net', 'taxCategory', 'markets'], vp);
      this.checkDescription(v.description, `${vp}.description`);
      this.taxCategoryOk(v.taxCategory, `${vp}.taxCategory`);
      if (v.net !== undefined && typeof v.net !== 'boolean') this.err(`${vp}.net`, 'net is a boolean');
      if (typeof v.id !== 'string' || v.id === '' || Array.from(v.id).length > 128) this.err(`${vp}.id`, 'a value id is a non-empty string of at most 128 characters');
      else if (ids.has(v.id)) this.err(`${vp}.id`, `duplicate value id '${v.id}'`);
      else ids.add(v.id);
      if (v.label !== undefined) this.checkLabel(v.label, `${vp}.label`);
      if (v.code !== undefined && typeof v.code !== 'string') this.err(`${vp}.code`, 'code is a string');
      this.semanticOk(v.semantic, `${vp}.semantic`);
      this.checkMedia(v.media, `${vp}.media`);
      if (v.allowedWhen !== undefined) this.ex(v.allowedWhen, `${vp}.allowedWhen`);
      if (v.data !== undefined) {
        if (!isObj(v.data)) this.err(`${vp}.data`, 'data is an object');
        else {
          for (const [k, x] of Object.entries(v.data)) {
            if (k === 'code' || k === 'label') this.err(`${vp}.data.${k}`, `'${k}' is not allowed as a data key (section 5.1)`);
            else this.id(k, `${vp}.data.${k}`, 'data key');
            if (!isScalar(x)) this.err(`${vp}.data.${k}`, 'a data entry is a JSON scalar');
            else if (typeof x === 'string' && DECIMAL_LIKE.test(x)) this.warn(`${vp}.data.${k}`, `data entry '${k}' is a text that looks like a number: write a JSON number`);
          }
        }
      }
      this.checkPriceSyntax(v.price, `${vp}.price`);
      if (v.discountCode !== undefined) this.codeRef(v.discountCode, `${vp}.discountCode`);
    });
  }

  checkValuesFromSyntax(vf, p) {
    if (!isObj(vf)) return this.err(p, "'valuesFrom' is an object");
    this.only(vf, ['table', 'id', 'label', 'code', 'where', 'price'], p);
    if (typeof vf.table !== 'string') return this.err(`${p}.table`, 'table is a table id');
    const doc = this.doc;
    if (!isObj(doc.tables) || !Object.hasOwn(doc.tables, vf.table)) return this.err(`${p}.table`, `unknown table '${vf.table}'`);
    const t = doc.tables[vf.table];
    if (t.type !== 'rows') return this.err(`${p}.table`, `table '${vf.table}' is not a rows table`);
    const cols = new Set((t.columns ?? []).map((c) => c.id));
    for (const k of ['id', 'label', 'code']) {
      if (vf[k] === undefined) {
        if (k === 'id') this.err(`${p}.id`, "'id' (a column) is required");
      } else if (!cols.has(vf[k])) this.err(`${p}.${k}`, `table '${vf.table}' has no column '${vf[k]}'`);
    }
    if (vf.where !== undefined) this.ex(vf.where, `${p}.where`);
    this.checkPriceSyntax(vf.price, `${p}.price`);
    // two rows must not give the same id
    if (cols.has(vf.id) && Array.isArray(t.rows)) {
      const j = t.columns.findIndex((c) => c.id === vf.id);
      const seen = new Set();
      t.rows.forEach((r, i) => {
        if (!Array.isArray(r)) return;
        const key = r[j] === null ? '' : String(r[j]);
        if (seen.has(key)) this.err(`tables.${vf.table}.rows[${i}][${j}]`, `value id '${key}' is given by two rows (valuesFrom at ${p})`);
        seen.add(key);
      });
    }
  }

  checkComponentSource(c, p) {
    if (!isObj(c)) return this.err(p, 'a component is an object');
    this.only(c, ['id', 'label', 'description', 'semantic', 'accepts', 'min', 'max', 'presentWhen', 'visibleWhen', 'bind', 'positions', 'assembly', 'markets'], p);
    this.checkDescription(c.description, `${p}.description`);
    this.id(c.id, `${p}.id`, 'component id');
    if (c.positions !== undefined) {
      if (!Array.isArray(c.positions) || c.positions.length < 2) this.err(`${p}.positions`, "'positions' is an array of at least two distinct identifiers");
      else {
        c.positions.forEach((x, i) => this.id(x, `${p}.positions[${i}]`, 'position'));
        if (new Set(c.positions).size !== c.positions.length) this.err(`${p}.positions`, "'positions' lists a position twice");
      }
    }
    if (c.label !== undefined) this.checkLabel(c.label, `${p}.label`);
    // `assembly` (section 6): how the instance reaches the customer; presentation only, it changes no calculation
    if (c.assembly !== undefined && c.assembly !== 'integrated' && c.assembly !== 'supplied') this.err(`${p}.assembly`, "'assembly' is 'integrated' or 'supplied'");
    this.semanticOk(c.semantic, `${p}.semantic`);
    if (!Array.isArray(c.accepts) || c.accepts.length === 0 || !c.accepts.every((a) => typeof a === 'string')) this.err(`${p}.accepts`, "'accepts' is a non-empty array of product ids");
    else {
      if (new Set(c.accepts).size !== c.accepts.length) this.err(`${p}.accepts`, "'accepts' lists a product twice");
      c.accepts.forEach((a, i) => {
        if (!isObj(this.doc.products) || !Object.hasOwn(this.doc.products, a)) this.err(`${p}.accepts[${i}]`, `unknown product '${a}'`);
      });
    }
    if (c.min !== undefined && !(Number.isInteger(c.min) && c.min >= 0)) this.err(`${p}.min`, 'min is an integer >= 0');
    // `max: null` is "no maximum" (section 6); an absent `max` is 1, so a `min` above 1 needs a `max` (or `null`)
    if (c.max !== undefined && c.max !== null && !(Number.isInteger(c.max) && c.max >= 0)) this.err(`${p}.max`, 'max is an integer >= 0, or null for no maximum');
    if (Number.isInteger(c.min) && c.max !== null) {
      const max = c.max === undefined ? 1 : c.max;
      if (Number.isInteger(max) && c.min > max) this.err(`${p}.min`, c.max === undefined ? 'min is greater than max: max is 1 when it is not written (write "max": null for no maximum)' : 'min is greater than max');
    }
    if (c.presentWhen !== undefined) {
      this.ex(c.presentWhen, `${p}.presentWhen`);
      if (c.max !== undefined && c.max !== 1) this.err(`${p}.max`, "with 'presentWhen', max MUST be 1");
      if (c.min !== undefined && c.min !== 0) this.err(`${p}.min`, "with 'presentWhen', min MUST be 0 or absent");
    }
    if (c.visibleWhen !== undefined) this.ex(c.visibleWhen, `${p}.visibleWhen`);
    if (c.bind !== undefined) {
      if (!isObj(c.bind)) this.err(`${p}.bind`, "'bind' is an object");
      else {
        for (const [k, b] of Object.entries(c.bind)) {
          const bp = `${p}.bind.${k}`;
          this.only(b, ['expr', 'locked'], bp);
          if (!isObj(b) || b.expr === undefined) this.err(bp, 'a binding is { expr, locked? }');
          else {
            this.ex(b.expr, `${bp}.expr`);
            if (b.locked !== undefined && typeof b.locked !== 'boolean') this.err(`${bp}.locked`, 'locked is a boolean');
          }
        }
      }
    }
  }

  /** Structure of the `combination` of a rule (section 10.1). */
  checkCombination(c, path) {
    if (!isObj(c)) return this.err(path, "a combination is { of, allowed } or { of, forbidden }");
    this.only(c, ['of', 'allowed', 'forbidden'], path);
    const of = c.of;
    if (!Array.isArray(of) || of.length < 2 || !of.every((x) => typeof x === 'string') || new Set(of).size !== of.length) {
      this.err(`${path}.of`, "'of' is an array of two or more distinct property ids");
      return;
    }
    if ((c.allowed === undefined) === (c.forbidden === undefined)) {
      this.err(path, "a combination has exactly one of 'allowed' and 'forbidden'");
      return;
    }
    const key = c.allowed !== undefined ? 'allowed' : 'forbidden';
    const tuples = c[key];
    if (!Array.isArray(tuples)) return this.err(`${path}.${key}`, `'${key}' is an array of tuples`);
    tuples.forEach((t, i) => {
      const scalar = (x) => x === null || ['string', 'number', 'boolean'].includes(typeof x);
      if (!Array.isArray(t) || t.length !== of.length || !t.every(scalar)) {
        this.err(`${path}.${key}[${i}]`, `a tuple has ${of.length} scalars, one per property of 'of' (null stands for any value)`);
      }
    });
  }

  checkLineSource(l, p) {
    if (!isObj(l)) return this.err(p, 'a line is an object');
    this.only(l, ['id', 'label', 'description', 'kind', 'when', 'price', 'discountCode', 'visibility', 'showZero', 'net', 'scheme', 'taxCategory', 'markets'], p);
    this.checkDescription(l.description, `${p}.description`);
    this.taxCategoryOk(l.taxCategory, `${p}.taxCategory`);
    // an eco line names its take-back scheme; no other line has one (section 9.7)
    if (l.kind === 'eco') {
      if (l.scheme === undefined) this.err(`${p}.scheme`, "a line of kind 'eco' needs a 'scheme'");
    } else if (l.scheme !== undefined) this.err(`${p}.scheme`, "only a line of kind 'eco' has a 'scheme'");
    if (l.scheme !== undefined && !(typeof l.scheme === 'string' && SCHEME.test(l.scheme))) this.err(`${p}.scheme`, "a scheme is a code of capital letters, digits and hyphens (at most 64 characters), such as FR-DEEE");
    this.id(l.id, `${p}.id`, 'line id');
    if (l.label !== undefined) this.checkLabel(l.label, `${p}.label`);
    if (l.kind !== undefined && !['base', 'fee', 'eco'].includes(l.kind)) this.err(`${p}.kind`, "kind is 'base', 'fee' or 'eco'");
    if (l.when !== undefined) this.ex(l.when, `${p}.when`);
    if (l.price === undefined) this.err(`${p}.price`, "'price' is required");
    else this.checkPriceSyntax(l.price, `${p}.price`);
    if (l.discountCode !== undefined) this.codeRef(l.discountCode, `${p}.discountCode`);
    if (l.visibility !== undefined && !['customer', 'dealer'].includes(l.visibility)) this.err(`${p}.visibility`, "visibility is 'customer' or 'dealer'");
    if (l.showZero !== undefined && typeof l.showZero !== 'boolean') this.err(`${p}.showZero`, 'showZero is a boolean');
    if (l.net !== undefined && typeof l.net !== 'boolean') this.err(`${p}.net`, 'net is a boolean');
  }

  // -------------------------------------------------------------------------------------------
  // `use` chains (rules 2 and 4)

  checkUseGraph(products, blocks) {
    const visit = (id, isProduct, path, stack) => {
      const src = isProduct ? products[id] : blocks[id];
      let ok = true;
      for (const [i, b] of (Array.isArray(src?.use) ? src.use : []).entries()) {
        const up = `${path}.use[${i}]`;
        if (!Object.hasOwn(blocks, b)) {
          this.err(up, `unknown block '${b}'`);
          ok = false;
        } else if (stack.includes(b)) {
          this.err(up, `circular 'use': ${[...stack, b].join(' -> ')}`);
          ok = false;
        } else if (!visit(b, false, `blocks.${b}`, [...stack, b])) ok = false;
      }
      return ok;
    };
    for (const pid of Object.keys(products)) {
      if (!isObj(products[pid])) {
        this.problemProducts.add(pid);
        continue;
      }
      if (!visit(pid, true, `products.${pid}`, [])) this.problemProducts.add(pid);
    }
    for (const bid of Object.keys(blocks)) if (isObj(blocks[bid])) visit(bid, false, `blocks.${bid}`, [bid]);
  }

  // -------------------------------------------------------------------------------------------
  // Product level (effective definition)

  safeEffective(pid) {
    if (this.problemProducts.has(pid)) return null;
    try {
      return effectiveDefinition(this.tariff, pid);
    } catch (e) {
      if (e instanceof DefinitionError) return null;
      throw e;
    }
  }

  /** Static scope information of a product (names it defines). */
  info(pid) {
    if (this.infoCache.has(pid)) return this.infoCache.get(pid);
    const def = this.safeEffective(pid);
    let info = null;
    if (def) {
      info = {
        pid,
        def,
        props: new Map(def.properties.filter(isObj).map((p) => [p.id, p])),
        computed: new Map(def.computed.filter(isObj).map((c) => [c.id, c])),
        consts: def.constants,
        comps: new Map(def.components.filter(isObj).map((c) => [c.id, c])),
        measures: def.measures, // measure id -> raw measure (section 4.4)
        performances: def.performances, // performance id -> raw performance (section 4.5)
        bases: def.bases, // components with `positions`: base id -> { item, ids }
        lineIds: new Set(def.lines.filter(isObj).map((l) => l.id)),
      };
    }
    this.infoCache.set(pid, info);
    return info;
  }

  /**
   * Static resolution of a path in a product's scope (section 8.4). Returns an error text or null.
   * @param {string[]} segs
   * @param {any} info
   * @param {Set<string>|null} rowCols columns available as `row.col`
   */
  resolveStatic(segs, info, rowCols) {
    const head = segs[0];
    if (info.basket) {
      // the lines and the rules of a basket read `market` and the aggregates over `items` (section 9.9), nothing else
      if (head === 'market') return segs.length === 1 ? null : "'market' has no members";
      if (head === 'item') return "'item' is read only inside the expression of an aggregate over 'items' (section 9.9)";
      if (head === 'items') return "'items' is not a value: read the items with count(items), present(items) or an aggregate such as sum_of(items, e) (section 9.9)";
      return `unknown name '${head}' (a basket reads 'market' and the aggregates over 'items', section 9.9)`;
    }
    if (head === 'item') {
      if (!info.allowItem) return "'item' is read only in the expression of an aggregate over 'items' (section 9.9)";
      return segs.length === 2 && (segs[1] === 'product' || segs[1] === 'total') ? null : "'item' is followed by 'product' or 'total' (item.product, item.total)";
    }
    if (head === 'parent') return segs.length === 1 ? "'parent' must be followed by a name" : null; // not checked (8.4)
    if (head === 'row') {
      if (!rowCols) return "'row' can only be used in valuesFrom";
      if (segs.length !== 2) return "'row' is followed by exactly one column name";
      return rowCols.has(segs[1]) ? null : `the table has no column '${segs[1]}'`;
    }
    if (head === 'quantity') return segs.length === 1 ? null : "'quantity' has no members";
    if (head === 'market') return segs.length === 1 ? null : "'market' has no members";
    if (head === 'measure') {
      if (segs.length !== 2) return "'measure' is followed by exactly one measure id (measure.weight)";
      return info.measures.has(segs[1]) ? null : `unknown measure '${segs[1]}' (a measure is read in the product that defines it)`;
    }
    if (head === 'performance') {
      if (segs.length !== 2) return "'performance' is followed by exactly one performance id (performance.uw)";
      return info.performances.has(segs[1]) ? null : `unknown performance '${segs[1]}' (a performance is read in the product that defines it)`;
    }
    if (head === 'position' || head === 'index') return segs.length === 1 ? null : `'${head}' has no members`;
    if (info.bases.has(head) && !info.comps.has(head)) return `'${head}' is a component with positions: read one position (${info.bases.get(head).ids.join(', ')}); count(), present() and the aggregates accept '${head}'`;
    const comp = info.comps.get(head);
    if (comp) {
      if (segs.length === 1) return `'${head}' is a component, not a value (use count(${head}), present(${head}) or ${head}.name)`;
      const rest = segs.slice(1);
      let ok = false;
      for (const acc of Array.isArray(comp.accepts) ? comp.accepts : []) {
        const ci = this.info(acc);
        if (ci && this.resolveStatic(rest, ci, null) === null) ok = true;
      }
      return ok ? null : `'${rest.join('.')}' does not resolve in any product accepted by component '${head}'`;
    }
    const prop = info.props.get(head);
    if (prop) {
      if (segs.length === 1) return null;
      if (prop.type !== 'choice') return `'${head}' is not a choice property and has no members`;
      if (segs.length > 2) return `'${segs.join('.')}': a data entry has no members`;
      const key = segs[1];
      if (key === 'code' || key === 'label') return null;
      const keys = this.dataKeys(prop);
      return keys.has(key) ? null : `no value of '${head}' has a data entry '${key}'`;
    }
    if (info.computed.has(head) || info.consts.has(head)) return segs.length === 1 ? null : `'${head}' has no members`;
    return `unknown name '${head}'`;
  }

  dataKeys(prop) {
    const keys = new Set();
    for (const v of Array.isArray(prop.values) ? prop.values : []) for (const k of Object.keys(isObj(v?.data) ? v.data : {})) keys.add(k);
    if (isObj(prop.valuesFrom)) {
      const t = this.doc.tables?.[prop.valuesFrom.table];
      for (const c of Array.isArray(t?.columns) ? t.columns : []) keys.add(c.id);
    }
    return keys;
  }

  /**
   * Walk an AST: report unknown names / functions / arities (rule 3, rule 2) and collect what it reads.
   * @returns {{ heads: Set<string>, compPaths: string[][], countedComps: Set<string> }}
   */
  checkAst(ast, info, path, rowCols, sink = null) {
    const reads = { heads: new Set(), compPaths: [], countedComps: new Set() };
    const walk = (n) => {
      switch (n.t) {
        case 'lit':
          return;
        case 'ref': {
          const msg = this.resolveStatic(n.path, info, rowCols);
          if (msg && sink) sink.push(n.path.join('.')); // collected by an aggregate: a name must resolve in at least one accepted product
          else if (msg) this.err(path, `${n.path.join('.')}: ${msg}`);
          else if (n.path.length === 1 && Array.isArray(info.consts.get(n.path[0]))) this.err(path, `${n.path[0]}: a list constant is usable only on the right of 'in' (section 4.2)`);
          this.noteRead(n.path, info, reads);
          return;
        }
        case 'op':
          if (n.op === 'in') {
            walk(n.args[0]);
            const r = n.args[1];
            if (r.t === 'list') r.items.forEach(walk);
            else if (r.t === 'range') {
              walk(r.lo);
              walk(r.hi);
            } else {
              if (r.path.length !== 1 || !Array.isArray(info.consts.get(r.path[0]))) this.err(path, `'in' needs a list, a range or the name of a list constant (${r.path.join('.')})`);
              this.noteRead(r.path, info, reads);
            }
            return;
          }
          n.args.forEach(walk);
          return;
        case 'list':
        case 'range':
          return;
        case 'if':
          walk(n.cond);
          walk(n.then);
          walk(n.else);
          return;
        case 'match':
          walk(n.subject);
          n.arms.forEach((a) => walk(a.then));
          if (n.else) walk(n.else);
          return;
        case 'call':
          this.checkCall(n, info, path, rowCols, walk, reads);
          return;
        default:
      }
    };
    walk(ast);
    return reads;
  }

  noteRead(segs, info, reads) {
    const head = segs[0];
    if (head === 'measure') reads.compPaths.push(segs); // like c.<name>: a measure adds up the instances (rule 5)
    else if (head === 'performance') reads.compPaths.push(segs); // computed after the instances and the measures: no definition that comes first reads it (rule 5)
    else if (info.comps.has(head)) {
      if (segs.length > 1) reads.compPaths.push(segs);
    } else if (info.props.has(head) || info.computed.has(head)) reads.heads.add(head);
  }

  checkCall(n, info, path, rowCols, walk, reads) {
    const { name, args } = n;
    const ar = FUNCTION_ARITY[name];
    if (!ar) return this.err(path, `unknown function '${name}'`);
    if (args.length < ar[0] || args.length > ar[1]) {
      this.err(path, `${name}() takes ${ar[0] === ar[1] ? ar[0] : ar[1] === Infinity ? `at least ${ar[0]}` : `${ar[0]} to ${ar[1]}`} argument(s), not ${args.length}`);
    }
    const bare = (a, what) => {
      if (a?.t === 'ref' && a.path.length === 1) return a.path[0];
      this.err(path, `${name}(): the ${what} must be a bare name`);
      return null;
    };
    switch (name) {
      case 'grid': {
        const t = bare(args[0], 'table');
        if (t !== null) {
          const raw = this.doc.tables?.[t];
          if (!raw) this.err(path, `grid(): unknown table '${t}'`);
          else if (raw.type !== 'grid') this.err(path, `grid(): table '${t}' is not a grid`);
          else if (Array.isArray(raw.axes) && args.length - 1 !== raw.axes.length) this.err(path, `grid(): table '${t}' has ${raw.axes.length} axis(es) but ${args.length - 1} argument(s) are given`);
        }
        args.slice(1).forEach(walk);
        return;
      }
      case 'lookup':
      case 'has': {
        const t = bare(args[0], 'table');
        if (t !== null) {
          const raw = this.doc.tables?.[t];
          if (!raw) this.err(path, `${name}(): unknown table '${t}'`);
          else if (raw.type !== 'rows') this.err(path, `${name}(): table '${t}' is not a rows table`);
          else if (raw.key === undefined) this.err(path, `${name}(): table '${t}' has no key column`);
          else if (name === 'lookup' && args[2]) {
            const col = bare(args[2], 'column');
            if (col !== null && !(raw.columns ?? []).some((c) => c.id === col)) this.err(path, `lookup(): table '${t}' has no column '${col}'`);
          }
        }
        if (args[1]) walk(args[1]);
        return;
      }
      case 'count':
      case 'present': {
        const c = bare(args[0], 'component');
        if (c !== null && info.basket) {
          if (c !== 'items') this.err(path, `${name}(): '${c}' is not a component: a basket has 'items'`);
          return;
        }
        if (c !== null) {
          if (!info.comps.has(c) && !info.bases.has(c)) this.err(path, `${name}(): unknown component '${c}'`);
          else for (const id of info.comps.has(c) ? [c] : info.bases.get(c).ids) reads.countedComps.add(id);
        }
        return;
      }
      case 'sum_of':
      case 'min_of':
      case 'max_of':
      case 'count_of':
      case 'any_of':
      case 'all_of': {
        const c = bare(args[0], 'component');
        if (c === null || !args[1]) return;
        if (info.basket) return this.checkBasketAggregate(name, c, args[1], path, reads);
        if (!info.comps.has(c) && !info.bases.has(c)) return this.err(path, `${name}(): unknown component '${c}'`);
        const ids = info.comps.has(c) ? [c] : info.bases.get(c).ids;
        const accepts = [...new Set(ids.flatMap((id) => (Array.isArray(info.comps.get(id)?.accepts) ? info.comps.get(id).accepts : [])))];
        const infos = accepts.map((a) => this.info(a)).filter(Boolean);
        // the expression is evaluated in the scope of each instance: each name resolves in at least one accepted product
        const failing = infos.map((ci) => {
          const sink = [];
          const r = this.checkAst(args[1], ci, path, null, sink);
          for (const h of r.heads) if (ci.props.get(h)?.stage === 'order') for (const id of ids) reads.compPaths.push([id, h]);
          return new Set(sink);
        });
        if (infos.length) for (const ref of failing[0]) if (failing.every((f) => f.has(ref))) this.err(path, `${name}(): '${ref}' does not resolve in any product accepted by component '${c}'`);
        // a read of the instances, like c.<name>: not allowed in a property definition, presentWhen, visibleWhen, bind (rule 5)
        reads.compPaths.push([c, `${name}()`]);
        return;
      }
      default:
        args.forEach(walk);
    }
  }

  /**
   * An aggregate over the items of a basket (section 9.9): `e` is read in the scope of each item, so each of its names resolves in at least one
   * product of the tariff (`item.product` and `item.total` are allowed there). An order-stage property it reads is noted in `reads.basketOrder` (rule 6).
   */
  checkBasketAggregate(name, c, e, path, reads) {
    if (c !== 'items') return this.err(path, `${name}(): '${c}' is not a component: a basket has 'items'`);
    const infos = Object.keys(isObj(this.doc.products) ? this.doc.products : {}).map((pid) => this.info(pid)).filter(Boolean).map((ci) => ({ ...ci, allowItem: true }));
    const failing = infos.map((ci) => {
      const sink = [];
      const r = this.checkAst(e, ci, path, null, sink);
      for (const h of r.heads) if (ci.props.get(h)?.stage === 'order') (reads.basketOrder ??= []).push(h);
      return new Set(sink);
    });
    if (infos.length) for (const ref of failing[0]) if (failing.every((f) => f.has(ref))) this.err(path, `${name}(): '${ref}' does not resolve in any product of the tariff`);
  }

  /**
   * The lines and the rules of a basket, `basketLines` and `basketRules` (section 9.9): their shape, their names (`market` and the aggregates over
   * `items`), the references of the price forms, the discount code (rule 8) and, for a customer line, no order-stage property (rule 6).
   */
  checkBasket() {
    const doc = this.doc;
    for (const key of ['basketLines', 'basketRules']) {
      if (doc[key] !== undefined && !Array.isArray(doc[key])) this.err(key, `'${key}' must be an array`);
    }
    const lines = Array.isArray(doc.basketLines) ? doc.basketLines : [];
    const rules = Array.isArray(doc.basketRules) ? doc.basketRules : [];
    if (!lines.length && !rules.length) return;
    const lineDefs = lines.filter(isObj);
    const info = { pid: null, basket: true, def: { lines: lineDefs, discountCode: undefined }, props: new Map(), computed: new Map(), consts: new Map(), comps: new Map(), measures: new Map(), performances: new Map(), bases: new Map(), lineIds: new Set(lineDefs.map((l) => l.id)) };
    const linePos = new Map(); // id -> [rank, idx, level]
    lines.forEach((l, i) => {
      if (isObj(l) && typeof l.id === 'string') linePos.set(l.id, [KIND_RANK.fee, i, levelOf(l.price)]);
    });
    const seen = new Set();
    lines.forEach((l, i) => {
      const p = `basketLines[${i}]`;
      this.checkLineSource(l, p);
      if (!isObj(l)) return;
      if (l.kind !== undefined && l.kind !== 'fee') this.err(`${p}.kind`, "the kind of a basket line is 'fee' (or absent)");
      for (const k of ['scheme', 'markets']) if (l[k] !== undefined) this.err(`${p}.${k}`, `a basket line has no '${k}' (section 9.9)`);
      if (typeof l.id === 'string') {
        if (seen.has(l.id)) this.err(`${p}.id`, `duplicate basket line id '${l.id}'`);
        seen.add(l.id);
      }
      if (l.price === undefined) return;
      if (isObj(l.price) && l.price.of === 'base') this.err(`${p}.price.of`, "a basket has no base lines: 'of' is 'previous', 'lower' or a list of basket line ids");
      const sites = [this.site(l.when, `${p}.when`, info), ...this.priceSites(l.price, `${p}.price`, info, null, [KIND_RANK.fee, i], linePos, new Set(), 'fee', info.def)].filter(Boolean);
      if ((l.visibility ?? 'customer') !== 'dealer') {
        for (const x of sites) {
          for (const h of x.reads.basketOrder ?? []) this.err(p, `customer-visible basket line reads order-stage property '${h}' (rule 6); make the line "visibility": "dealer"`);
        }
      }
      this.lineCode(l.discountCode, undefined, undefined, info.def, p);
    });
    const ruleIds = new Set();
    rules.forEach((r, i) => {
      const p = `basketRules[${i}]`;
      if (!isObj(r)) return this.err(p, 'a basket rule is { id, when, effect, message }');
      this.only(r, ['id', 'when', 'effect', 'message', 'on', 'showOnQuote'], p);
      this.id(r.id, `${p}.id`, 'rule id');
      if (typeof r.id === 'string') {
        if (ruleIds.has(r.id)) this.err(`${p}.id`, `duplicate basket rule id '${r.id}'`);
        ruleIds.add(r.id);
      }
      if (r.when === undefined) this.err(`${p}.when`, "'when' is required");
      else this.ex(r.when, `${p}.when`);
      if (!['forbid', 'warn', 'info', 'request'].includes(r.effect)) this.err(`${p}.effect`, "effect is 'forbid', 'warn', 'info' or 'request'");
      if (r.message === undefined) this.err(`${p}.message`, "'message' is required");
      else this.checkLabel(r.message, `${p}.message`);
      if (r.on !== undefined && !(typeof r.on === 'string' && info.lineIds.has(r.on))) this.err(`${p}.on`, `'on' of a basket rule names a basket line: '${r.on}' is not one`);
      if (r.showOnQuote !== undefined && typeof r.showOnQuote !== 'boolean') this.err(`${p}.showOnQuote`, 'must be a boolean');
      this.site(r.when, `${p}.when`, info);
      this.placeholders(r.message, `${p}.message`, info, `${this.tariff.index().owners.get(r)}.message`);
    });
  }

  /** Check one expression member of an effective definition; returns what it reads. */
  site(member, path, info, rowCols = null) {
    if (member === undefined) return null;
    let ast;
    try {
      ast = toExpr(member);
    } catch {
      return null; // syntax error already reported
    }
    checkMarketLiterals(this, ast, path);
    return { ast, reads: this.checkAst(ast, info, path, rowCols) };
  }

  /**
   * Message label / orderCode: check the syntax of every text (section 2.9) and that every name it reads resolves (section 2.3).
   * `key` is the translation key of the text: the texts the catalogues give for it are checked for their names too (their syntax is
   * checked with the catalogue).
   */
  placeholders(label, path, info, key) {
    const strings = typeof label === 'string' ? [[path, label, true]] : isObj(label) ? Object.entries(label).flatMap(([lang, v]) => (typeof v === 'string' ? [[`${path}.${lang}`, v, true]] : isObj(v) ? Object.entries(v).filter(([, s]) => typeof s === 'string').map(([k, s]) => [`${path}.${lang}.${k}`, s, true]) : [])) : [];
    if (key !== undefined) {
      for (const tag of this.tariff.catalogues.tags()) {
        for (const suffix of ['', '.technical', '.simple']) {
          const t = this.tariff.catalogues.get(tag, key + suffix);
          if (t !== undefined) strings.push([`catalogue ${tag} ${key}${suffix}`, t, false]);
        }
      }
    }
    for (const [p, s, own] of strings) {
      let parsed;
      try {
        parsed = parseMessage(s);
      } catch (e) {
        if (!(e instanceof MessageSyntaxError)) throw e;
        if (own) this.err(p, `message syntax: ${e.message}`);
        continue;
      }
      for (const arg of parsed.args) {
        const segs = arg.split('.');
        const msg = segs.length === 1 && Array.isArray(info.consts.get(segs[0])) ? 'a list constant has no text' : this.resolveStatic(segs, info, null);
        if (msg) this.err(p, `placeholder {${arg}}: ${msg}`);
      }
    }
  }

  visualSites(x, path, info) {
    if (typeof x === 'string') this.site(x, path, info);
    else if (Array.isArray(x)) x.forEach((e, i) => this.visualSites(e, `${path}[${i}]`, info));
    else if (isObj(x)) for (const [k, e] of Object.entries(x)) this.visualSites(e, `${path}.${k}`, info);
  }

  checkProduct(pid) {
    const info = this.info(pid);
    if (!info) return;
    const { def } = info;
    const P = (item, fallback) => def.paths.get(item) ?? fallback;
    const productPath = `products.${pid}`;

    // rule 1: uniqueness after merging
    const names = new Map();
    const claim = (name, path, what) => {
      if (typeof name !== 'string') return;
      if (names.has(name)) this.err(path, `${what} '${name}' duplicates ${names.get(name)} (identifiers of properties, computed values, constants and components are unique together)`);
      else names.set(name, `${what} at ${path}`);
    };
    def.properties.filter(isObj).forEach((x) => claim(x.id, `${P(x)}.id`, 'property'));
    def.computed.filter(isObj).forEach((x) => claim(x.id, `${P(x)}.id`, 'computed value'));
    def.components.filter(isObj).forEach((x) => claim(x.id, `${P(x)}.id`, 'component'));
    for (const k of def.constants.keys()) claim(k, `${productPath}.constants.${k}`, 'constant');
    for (const [base, { item }] of def.bases) claim(base, `${P(item, productPath)}.id`, 'component with positions');
    const uniq = (items, what) => {
      const s = new Map();
      for (const x of items.filter(isObj)) {
        if (typeof x.id !== 'string') continue;
        if (s.has(x.id)) this.err(`${P(x)}.id`, `${what} id '${x.id}' is defined twice in the effective definition of '${pid}'`);
        else s.set(x.id, true);
      }
    };
    uniq(def.lines, 'line');
    uniq(def.rules, 'rule');
    uniq(def.groups, 'group');
    uniq(def.steps, 'step');
    // steps (section 5.7): every group listed exists, and a group is in one step at most
    {
      const known = new Set(def.groups.filter(isObj).map((g) => g.id));
      const owner = new Map();
      for (const st of def.steps.filter(isObj)) {
        if (!Array.isArray(st.groups)) continue;
        st.groups.forEach((g, i) => {
          if (typeof g !== 'string') return;
          if (!known.has(g)) this.err(`${P(st)}.groups[${i}]`, `step '${st.id}' lists unknown group '${g}'`);
          else if (owner.has(g)) this.err(`${P(st)}.groups[${i}]`, `group '${g}' is in step '${owner.get(g)}' and in step '${st.id}': a group is in one step at most`);
          else owner.set(g, st.id);
        });
      }
    }
    // a line id differs from every property id: the line of a property carries the property id (sections 4.1, 9.1)
    const propIds = new Set(def.properties.filter(isObj).map((x) => x.id));
    for (const l of def.lines.filter(isObj)) {
      if (typeof l.id === 'string' && propIds.has(l.id)) this.err(`${P(l)}.id`, `line id '${l.id}' is also the id of a property of '${pid}' (line ids differ from property ids)`);
    }

    const groupIds = new Set(def.groups.filter(isObj).map((g) => g.id));
    const props = def.properties.filter(isObj);
    const propIndex = new Map(props.map((p, i) => [p.id, i]));

    // computed values: expressions, cycles
    const computedReads = new Map(); // id -> { heads, compPaths }
    for (const c of def.computed.filter(isObj)) {
      const s = this.site(c.expr, `${P(c)}.expr`, info);
      if (s) computedReads.set(c.id, s.reads);
    }
    for (const c of def.computed.filter(isObj)) this.computedCycle(c.id, computedReads, [], P(c));

    /** Close a read set over computed values: all property heads and component paths reachable. */
    const closure = (reads) => {
      const heads = new Set();
      const comp = [...reads.compPaths];
      const counted = new Set(reads.countedComps);
      const seen = new Set();
      const go = (hs) => {
        for (const h of hs) {
          if (info.computed.has(h)) {
            if (seen.has(h)) continue;
            seen.add(h);
            const r = computedReads.get(h);
            if (r) {
              comp.push(...r.compPaths);
              for (const c of r.countedComps) counted.add(c);
              go(r.heads);
            }
          } else heads.add(h);
        }
      };
      go(reads.heads);
      return { heads, comp, counted };
    };

    // measures: the expression may read the instances (c.<name>, aggregates) but no measure, nor an order-stage property (rules 5 and 6)
    for (const [mid, m] of def.measures) {
      if (!isObj(m)) continue;
      const mp = `${P(m, productPath)}.value`;
      const s = this.site(m.value, mp, info);
      if (!s) continue;
      const cl = closure(s.reads);
      if (cl.comp.some((c) => c[0] === 'measure')) this.err(mp, `measure '${mid}' reads a measure: a measure adds up its instances itself and does not depend on another measure (rule 5)`);
      if (cl.comp.some((c) => c[0] === 'performance')) this.err(mp, `measure '${mid}' reads a performance: the performances are computed after the measures (rule 5)`);
      this.noOrderStage([s], mp, info, closure, `measure '${mid}'`);
    }

    // performances: the value may read properties, computed values, constants, measures and the instances, but no performance (rule 5), nor an order-stage property (rule 6)
    for (const [xid, x] of def.performances) {
      if (!isObj(x)) continue;
      const xp = `${P(x, productPath)}.value`;
      const s = this.site(x.value, xp, info);
      if (!s) continue;
      const cl = closure(s.reads);
      if (cl.comp.some((c) => c[0] === 'performance')) this.err(xp, `performance '${xid}' reads a performance: a performance does not depend on another performance (rule 5)`);
      this.noOrderStage([s], xp, info, closure, `performance '${xid}'`);
    }
    // certifications: `when` is read like the `when` of a line, but never an order-stage property (rule 6): the certifications do not change between the stages
    for (const [cid, c] of def.certifications) {
      if (!isObj(c) || c.when === undefined) continue;
      const cp = `${P(c, productPath)}.when`;
      const s = this.site(c.when, cp, info);
      if (s) this.noOrderStage([s], cp, info, closure, `certification '${cid}'`);
    }

    // properties
    props.forEach((pr, idx) => {
      const p = P(pr);
      if (pr.group !== undefined && !groupIds.has(pr.group)) this.err(`${p}.group`, `unknown group '${pr.group}'`);
      const propSites = [];
      const add = (member, path, rowCols) => {
        const s = this.site(member, path, info, rowCols);
        if (s) propSites.push({ path, ...s });
      };
      add(pr.visibleWhen, `${p}.visibleWhen`);
      if (typeof pr.required !== 'boolean') add(pr.required, `${p}.required`);
      if (pr.type === 'number') {
        add(pr.min, `${p}.min`);
        add(pr.max, `${p}.max`);
      }
      if (pr.default !== undefined) {
        (Array.isArray(pr.default) ? pr.default : [pr.default]).forEach((c, i) => {
          if (!isObj(c)) return;
          const cp = Array.isArray(pr.default) ? `${p}.default[${i}]` : `${p}.default`;
          add(c.when, `${cp}.when`);
          add(c.expr, `${cp}.expr`);
        });
      }
      for (const v of Array.isArray(pr.values) ? pr.values : []) if (isObj(v)) add(v.allowedWhen, `${p}.values[${(pr.values).indexOf(v)}].allowedWhen`);
      let rowCols = null;
      if (isObj(pr.valuesFrom)) {
        const t = this.doc.tables?.[pr.valuesFrom.table];
        if (t?.type === 'rows' && Array.isArray(t.columns)) rowCols = new Set(t.columns.map((c) => c.id));
        if (rowCols) add(pr.valuesFrom.where, `${p}.valuesFrom.where`, rowCols);
      }
      for (const s of propSites) {
        const cl = closure(s.reads);
        if (cl.comp.length) this.err(s.path, `a property definition must not read ${readOf(cl.comp[0])}${hintOf(cl.comp[0])}`);
        if (pr.stage !== 'order') {
          for (const h of cl.heads) {
            if (info.props.get(h)?.stage === 'order') this.err(s.path, `quote-stage property '${pr.id}' reads order-stage property '${h}' (rule 6); a quote-stage definition does not depend on an order-stage property`);
          }
        }
        for (const h of cl.heads) {
          if (h !== pr.id && propIndex.get(h) > idx) this.warn(s.path, `property '${pr.id}' reads '${h}', which is declared after it`);
        }
      }
      this.checkPropertyPrices(pr, idx, p, info, closure, rowCols, props);
      if (pr.type === 'choice' && Array.isArray(pr.values)) {
        const priced = pr.values.some((v) => isObj(v) && v.price !== undefined);
        if (pr.price !== undefined && priced) this.err(p, `property '${pr.id}' has its own price and priced values (rule 7)`);
      }
      if (pr.type === 'choice' && isObj(pr.valuesFrom) && pr.price !== undefined && pr.valuesFrom.price !== undefined) {
        this.err(p, `property '${pr.id}' has its own price and priced values (rule 7)`);
      }
    });

    // components
    const presenceReads = new Map(); // component id -> components counted by its presentWhen / visibleWhen
    def.components.filter(isObj).forEach((c) => {
      const p = P(c);
      const counted = new Set();
      for (const member of ['visibleWhen', 'presentWhen']) {
        const s = this.site(c[member], `${p}.${member}`, info);
        if (!s) continue;
        const cl = closure(s.reads);
        if (cl.comp.length) this.err(`${p}.${member}`, `the ${member} of a component must not read ${readOf(cl.comp[0])}${hintOf(cl.comp[0])} (rule 5)`);
        for (const x of cl.counted) counted.add(x);
        for (const h of cl.heads) {
          if (info.props.get(h)?.stage === 'order') this.err(`${p}.${member}`, `the ${member} of a component reads order-stage property '${h}' (rule 6); a quote-stage definition does not depend on an order-stage property`);
        }
      }
      presenceReads.set(c.id, counted);
      const accepted = (Array.isArray(c.accepts) ? c.accepts : []).map((a) => this.info(a)).filter(Boolean);
      for (const [k, b] of Object.entries(isObj(c.bind) ? c.bind : {})) {
        if (!accepted.some((ci) => ci.props.has(k))) this.err(`${p}.bind.${k}`, `no product accepted by '${c.id}' has a property '${k}'`);
        if (isObj(b)) {
          const s = this.site(b.expr, `${p}.bind.${k}.expr`, info);
          const cl = s ? closure(s.reads) : null;
          if (cl?.comp.length) this.err(`${p}.bind.${k}.expr`, `a binding must not read ${readOf(cl.comp[0])}; an instance does not depend on another one (rule 5)`);
          // rule 6: a binding to a quote-stage property of the child does not read an order-stage property of the parent
          if (cl && accepted.some((ci) => ci.props.has(k) && ci.props.get(k).stage !== 'order')) {
            for (const h of cl.heads) {
              if (info.props.get(h)?.stage === 'order') this.err(`${p}.bind.${k}.expr`, `the binding of quote-stage property '${k}' reads order-stage property '${h}' (rule 6); only a binding to an order-stage property of the child may`);
            }
          }
        }
      }
    });
    // rule 4: the presence of a component does not depend on itself through count() and present()
    const visiting = new Set();
    const done = new Set();
    const presenceCycle = (id, stack) => {
      if (visiting.has(id)) {
        const comp = info.comps.get(id);
        this.err(P(comp, productPath), `the presence of component '${id}' depends on itself (${[...stack.slice(stack.indexOf(id)), id].join(' -> ')}) (rule 4)`);
        return;
      }
      if (done.has(id) || !presenceReads.has(id)) return;
      visiting.add(id);
      for (const next of presenceReads.get(id)) presenceCycle(next, [...stack, id]);
      visiting.delete(id);
      done.add(id);
    };
    for (const id of presenceReads.keys()) presenceCycle(id, []);

    // rules
    def.rules.filter(isObj).forEach((r) => {
      const p = P(r);
      if (r.when !== undefined) this.site(r.when, `${p}.when`, info);
      if (isObj(r.combination) && Array.isArray(r.combination.of)) {
        r.combination.of.forEach((id, k) => {
          if (typeof id === 'string' && !info.props.has(id)) this.err(`${p}.combination.of[${k}]`, `unknown property '${id}'`);
        });
        // a scalar of a tuple has the type of its property (a value id or a text, a number, a boolean) or is null
        const key = r.combination.allowed !== undefined ? 'allowed' : 'forbidden';
        (Array.isArray(r.combination[key]) ? r.combination[key] : []).forEach((t, i) => {
          if (!Array.isArray(t) || t.length !== r.combination.of.length) return;
          t.forEach((x, k) => {
            const prop = info.props.get(r.combination.of[k]);
            if (x === null || !prop) return;
            const want = { choice: 'string', text: 'string', number: 'number', boolean: 'boolean' }[prop.type];
            if (typeof x !== want) this.err(`${p}.combination.${key}[${i}][${k}]`, `'${r.combination.of[k]}' is a ${prop.type} property: its scalar is ${want === 'string' ? 'a text' : `a ${want}`} or null, not ${JSON.stringify(x)}`);
          });
        });
      }
      this.placeholders(r.message, `${p}.message`, info, `${this.tariff.index().owners.get(r)}.message`);
      if (typeof r.on === 'string' && !info.props.has(r.on) && !info.comps.has(r.on) && !info.lineIds.has(r.on)) this.err(`${p}.on`, `'on' names an unknown property, component or line '${r.on}'`);
    });

    // lines
    const optionIds = new Set(props.filter((x) => this.hasPrice(x)).map((x) => x.id));
    const position = (kind, idx) => [KIND_RANK[kind], idx];
    const before = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
    const linePos = new Map(); // id -> [rank, idx]
    def.lines.filter(isObj).forEach((l, i) => {
      if (typeof l.id === 'string') linePos.set(l.id, [...position(l.kind ?? 'fee', i), levelOf(l.price)]);
    });
    props.forEach((x, i) => {
      if (this.hasPrice(x)) linePos.set(x.id, [...position('option', i), propertyLevel(x)]);
    });
    def.lines.filter(isObj).forEach((l, i) => {
      const p = P(l);
      const customer = (l.visibility ?? 'customer') !== 'dealer';
      const sites = [this.site(l.when, `${p}.when`, info)];
      const pos = position(l.kind ?? 'fee', i);
      sites.push(...this.priceSites(l.price, `${p}.price`, info, null, pos, linePos, optionIds, l.kind ?? 'fee', def));
      if (customer) this.noOrderStage(sites.filter(Boolean), `${p}`, info, closure);
      this.lineCode(l.discountCode, undefined, undefined, def, p);
    });

    // orderCode, visual
    const prod = def.product;
    if (prod.orderCode !== undefined) this.placeholders(prod.orderCode, `${productPath}.orderCode`, info, `${productPath}.orderCode`);
    if (def.visual !== undefined) {
      for (const [k, e] of Object.entries(def.visual)) if (!VISUAL_LITERALS.includes(k)) this.visualSites(e, `${productPath}.visual.${k}`, info);
    }
  }

  hasPrice(pr) {
    if (pr.price !== undefined) return true;
    if (Array.isArray(pr.values) && pr.values.some((v) => isObj(v) && v.price !== undefined)) return true;
    return isObj(pr.valuesFrom) && pr.valuesFrom.price !== undefined;
  }

  computedCycle(id, reads, stack, path) {
    if (stack.includes(id)) {
      this.err(path, `computed value '${id}' depends on itself (${[...stack, id].join(' -> ')})`);
      return;
    }
    const r = reads.get(id);
    if (!r) return;
    for (const h of r.heads) if (reads.has(h)) this.computedCycle(h, reads, [...stack, id], path);
  }

  /** Price sites of a price member; also checks references of the price forms. */
  priceSites(price, path, info, rowCols, ownPos, linePos, optionIds, kind, def) {
    if (price === undefined) return [];
    const out = [];
    const s = (m, p) => {
      const r = this.site(m, p, info, rowCols);
      if (r) out.push(r);
    };
    if (isObj(price) && PRICE_KEYS.some((k) => Object.hasOwn(price, k))) {
      if (price.unavailable !== undefined) this.placeholders(price.unavailable, `${path}.unavailable`, info);
      if (Object.hasOwn(price, 'amount')) s(price.amount, `${path}.amount`);
      if (Object.hasOwn(price, 'rate')) {
        s(price.rate, `${path}.rate`);
        s(price.quantity, `${path}.quantity`);
        s(price.quantityStep, `${path}.quantityStep`);
        s(price.minQuantity, `${path}.minQuantity`);
      }
      if (Object.hasOwn(price, 'percent')) {
        s(price.percent, `${path}.percent`);
        if (price.of === 'base' && kind === 'base') this.err(`${path}.of`, "a 'base' line cannot be a percentage of the base lines");
        if (Array.isArray(price.of)) {
          price.of.forEach((id, i) => {
            const pos = linePos.get(id);
            if (typeof id !== 'string' || !(info.lineIds.has(id) || optionIds.has(id))) this.err(`${path}.of[${i}]`, `unknown line '${id}'`);
            else if (!ownPos || !(pos[0] < ownPos[0] || (pos[0] === ownPos[0] && pos[1] < ownPos[1]))) this.err(`${path}.of[${i}]`, `line '${id}' does not come before this line in result order`);
            else if (pos[2] > levelOf(price)) this.err(`${path}.of[${i}]`, `line '${id}' has a higher level than this line: it is computed after it`);
            else if (info.def.lines.some((x) => isObj(x) && x.id === id && x.kind === 'eco')) this.err(`${path}.of[${i}]`, `line '${id}' is an eco line: an eco line is never part of a percent base`);
          });
        }
      }
      if (Object.hasOwn(price, 'grid')) {
        const t = typeof price.grid === 'string' ? this.doc.tables?.[price.grid] : undefined;
        if (!t) this.err(`${path}.grid`, `unknown table '${price.grid}'`);
        else if (t.type !== 'grid') this.err(`${path}.grid`, `table '${price.grid}' is not a grid`);
        else if (Array.isArray(price.at) && Array.isArray(t.axes) && price.at.length !== t.axes.length) this.err(`${path}.at`, `table '${price.grid}' has ${t.axes.length} axis(es) but 'at' has ${price.at.length} element(s)`);
        (Array.isArray(price.at) ? price.at : []).forEach((a, i) => s(a, `${path}.at[${i}]`));
      }
      s(price.minAmount, `${path}.minAmount`);
    } else s(price, path);
    void def;
    return out;
  }

  checkPropertyPrices(pr, idx, p, info, closure, rowCols, props) {
    if (!this.hasPrice(pr)) return;
    const customer = (pr.lineVisibility ?? 'customer') !== 'dealer';
    const optionIds = new Set(props.filter((x) => this.hasPrice(x)).map((x) => x.id));
    const linePos = new Map();
    info.def.lines.filter(isObj).forEach((l, i) => linePos.set(l.id, [KIND_RANK[l.kind ?? 'fee'], i, levelOf(l.price)]));
    props.forEach((x, i) => {
      if (this.hasPrice(x)) linePos.set(x.id, [KIND_RANK.option, i, propertyLevel(x)]);
    });
    const own = [KIND_RANK.option, idx];
    const sites = [];
    sites.push(...this.priceSites(pr.price, `${p}.price`, info, null, own, linePos, optionIds, 'option', info.def));
    // a number property priced without reading its own value: almost always a forgotten multiplication (section 9.1)
    if (pr.type === 'number' && pr.price !== undefined) {
      const reads = new Set(sites.flatMap((s) => [...closure(s.reads).heads]));
      if (!reads.has(pr.id)) this.warn(`${p}.price`, `the price of number property '${pr.id}' does not read '${pr.id}': it is a lump sum whatever the value (write '${pr.id} * rate' if the price is per unit)`);
    }
    (Array.isArray(pr.values) ? pr.values : []).forEach((v, i) => {
      if (isObj(v)) sites.push(...this.priceSites(v.price, `${p}.values[${i}].price`, info, null, own, linePos, optionIds, 'option', info.def));
    });
    if (isObj(pr.valuesFrom)) sites.push(...this.priceSites(pr.valuesFrom.price, `${p}.valuesFrom.price`, info, rowCols, own, linePos, optionIds, 'option', info.def));
    if (pr.stage !== 'order') {
      // rule 6 (a): the price of a quote-stage property, or of its values, does not read an order-stage property
      this.noOrderStage(sites, p, info, closure, `quote-stage property '${pr.id}'`);
    } else if (customer) {
      this.err(p, `order-stage property '${pr.id}' produces a customer-visible price line; set "lineVisibility": "dealer" (rule 6)`);
      this.noOrderStage(sites, p, info, closure);
    }
    // discount codes of the lines this property produces (rule 8)
    if (pr.price !== undefined) this.lineCode(undefined, undefined, pr, info.def, p);
    (Array.isArray(pr.values) ? pr.values : []).forEach((v, i) => {
      if (isObj(v) && v.price !== undefined) this.lineCode(undefined, v, pr, info.def, `${p}.values[${i}]`);
    });
    if (isObj(pr.valuesFrom) && pr.valuesFrom.price !== undefined) this.lineCode(undefined, undefined, pr, info.def, `${p}.valuesFrom`);
  }

  /**
   * Rule 6: dependencies go from the order stage to the quote stage, never the other way.
   * (a) a quote-stage property (its price, or that of its values) and (b) a customer-visible line do not read an order-stage property.
   * @param {string} who the reader, for the message
   */
  noOrderStage(sites, path, info, closure, who = 'customer-visible line') {
    for (const s of sites) {
      const cl = closure(s.reads);
      for (const h of cl.heads) {
        if (info.props.get(h)?.stage === 'order') this.err(path, `${who} reads order-stage property '${h}' (rule 6)${who === 'customer-visible line' ? '; make the line "visibility": "dealer"' : ''}`);
      }
      for (const cp of cl.comp) {
        const comp = info.comps.get(cp[0]);
        for (const acc of Array.isArray(comp?.accepts) ? comp.accepts : []) {
          const ci = this.info(acc);
          if (ci?.props.get(cp[1])?.stage === 'order') this.err(path, `${who} reads order-stage property '${cp.join('.')}' (rule 6)`);
        }
      }
    }
  }

  /** Rule 8: the discount code chain of a line must end on a declared code. */
  lineCode(lineCode, value, property, def, path) {
    const code = lineCode ?? value?.discountCode ?? property?.discountCode ?? def.discountCode ?? this.doc.tariff?.defaultDiscountCode;
    if (code === undefined) this.err(path, 'this line can have no discount code (none on the line, property, product or tariff.defaultDiscountCode) (rule 8)');
  }

  /** Rule 4: a product does not contain itself, directly or indirectly. */
  checkContainmentCycles(products) {
    const children = (pid) => {
      const info = this.info(pid);
      if (!info) return [];
      return [...info.comps.values()].flatMap((c) => (Array.isArray(c.accepts) ? c.accepts.filter((a) => Object.hasOwn(products, a)).map((a) => ({ to: a, comp: c })) : []));
    };
    const state = new Map();
    const dfs = (pid, stack) => {
      state.set(pid, 1);
      for (const { to, comp } of children(pid)) {
        if (state.get(to) === 1) {
          const info = this.info(pid);
          const path = info.def.paths.get(comp) ?? `products.${pid}`;
          this.err(`${path}.accepts`, `circular containment: ${[...stack, pid, to].join(' -> ')}`);
        } else if (!state.get(to)) dfs(to, [...stack, pid]);
      }
      state.set(pid, 2);
    };
    for (const pid of Object.keys(products)) if (!state.get(pid)) dfs(pid, []);
  }
}

/** Convenience: format issues for display. */
export function formatIssue(i) {
  return i.path ? `${i.path}: ${i.message}` : i.message;
}

export { roundingOf };
