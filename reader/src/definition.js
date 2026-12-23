// Loading tariff documents (section 1), effective definition of a product (section 4.1),
// choice values including `valuesFrom` (section 5.2), labels (section 2.3) and rounding (section 3).

import { LIMITS } from './limits.js';
import { jsonProblem } from './strict-json.js';
import { scalarToValue } from './ast-json.js';
import { Decimal } from './decimal.js';
import { compileTable, rowObject } from './tables.js';
import { Catalogues, NO_CATALOGUES, resolveLabel, tagProblem } from './i18n.js';
import { checkCatalogue } from './translations.js';
import { buildIndex } from './keys.js';

/** The specification versions this reader reads, for every document (Part 0, section 5); any other is refused. */
export const OQF_VERSIONS = ['0.1', '0.2', '0.3', '0.4'];
/** The decisions of a supplier on the use of its name by a dealer (Part 5, section 5.2). */
export const WHITE_LABEL = ['forbidden', 'allowed', 'required'];
export const isKnownVersion = (v) => OQF_VERSIONS.includes(v);
/** True when a known version is `since` or later: what a version brought holds in the next ones. */
export const isSince = (v, since) => isKnownVersion(v) && OQF_VERSIONS.indexOf(v) >= OQF_VERSIONS.indexOf(since);
/** For the messages: "0.1", "0.2" or "0.3". */
export const VERSION_NAMES = OQF_VERSIONS.map((v) => `"${v}"`).join(', ').replace(/, ([^,]*)$/, ' or $1');

/** Raised when a document or package cannot be read at all (bad JSON, hash mismatch, bad include...). */
export class LoadError extends Error {
  /** @param {string} message @param {{path: string, message: string}[]} [errors] */
  constructor(message, errors = []) {
    super(message);
    this.name = 'LoadError';
    this.errors = errors.length ? errors : [{ path: '', message }];
  }
}

/** Raised when an effective definition cannot be built (unknown or circular `use`). */
export class DefinitionError extends Error {
  /** @param {string} message @param {string} path */
  constructor(message, path) {
    super(message);
    this.name = 'DefinitionError';
    this.path = path;
  }
}

/**
 * A loaded tariff: the merged document plus package information.
 */
export class Tariff {
  /**
   * @param {any} document merged root document (includes resolved, `include` removed)
   * @param {{ manifest?: any, dir?: string|null, conformanceFiles?: string[], warnings?: {path: string, message: string}[] }} [info]
   */
  constructor(document, info = {}) {
    this.document = document;
    this.manifest = info.manifest ?? null;
    this.dir = info.dir ?? null;
    this.conformanceFiles = info.conformanceFiles ?? [];
    this.warnings = info.warnings ?? [];
    /** @type {Map<string, any>} */
    this.effectiveCache = new Map();
    /** @type {any} */ this.tablesCache = null;
    /** @type {WeakMap<object, any[]>} */ this.valuesCache = new WeakMap();
    /** @type {any} */ this.validation = null;
    /** Files declared by `tariff.translations` (section 2.8): `{ tag, path, doc }`, `doc` null with `error` when it could not be read. */
    this.translationFiles = info.translationFiles ?? [];
    /** Translation catalogues in force: those of the package first, then those the program supplied; a later layer wins. */
    this.catalogues = this.translationFiles.length ? new Catalogues(this.translationFiles.map((f) => f.doc).filter(usableCatalogue)) : NO_CATALOGUES;
    /** Warnings about the catalogues the program supplied (unknown keys). */
    this.catalogueWarnings = [];
  }

  /** The translatable texts of the document and the items they belong to (section 2.8). Memoised. */
  index() {
    this.keyIndex ??= buildIndex(this.document);
    return this.keyIndex;
  }

  /**
   * The same tariff with more catalogues, which win over the ones it has (section 2.8): a distributor, then a dealer.
   * Nothing but texts changes: amounts, rules, results other than texts and hashes are the same. The layers are checked.
   * @param {object[]} layers catalogue documents `{ oqf, language, messages }`
   * @throws {LoadError} a layer is not a valid catalogue
   */
  withCatalogues(layers) {
    if (!layers || layers.length === 0) return this;
    const t = Object.create(this);
    const problems = [];
    const warnings = [];
    layers.forEach((doc, i) => {
      const r = checkCatalogue(doc, this.index(), `catalogues[${i}]`);
      problems.push(...r.errors);
      warnings.push(...r.warnings);
    });
    if (problems.length) throw new LoadError(`invalid translation catalogue (${problems.length} problem(s))`, problems);
    t.catalogues = this.catalogues.with(layers);
    t.catalogueWarnings = [...this.catalogueWarnings, ...warnings];
    t.validation = null;
    return t;
  }
}

/** A catalogue document that can be indexed: an object with a valid language tag and a `messages` object. Anything else is reported by validation. */
function usableCatalogue(doc) {
  return doc !== null && typeof doc === 'object' && !Array.isArray(doc) && tagProblem(doc.language) === null && doc.messages !== null && typeof doc.messages === 'object' && !Array.isArray(doc.messages);
}

/** Accept a Tariff or a raw document. */
export function asTariff(x) {
  return x instanceof Tariff ? x : new Tariff(x);
}

// ---------------------------------------------------------------------------------------------
// Loading

export function parseJson(text, label) {
  if (text.charCodeAt(0) === 0xfeff) throw new LoadError(`${label}: a byte order mark is not allowed`);
  if (text.length > LIMITS.bytes) throw new LoadError(`${label}: over the limit of ${LIMITS.bytes} bytes`);
  let value;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new LoadError(`${label}: invalid JSON (${e.message})`);
  }
  // Part 0, section 8: JSON.parse keeps one of two members with the same name and takes any depth
  const problem = jsonProblem(text, value);
  if (problem) throw new LoadError(`${label}: ${problem.message}`, [{ path: problem.path, message: `${label}: ${problem.message}` }]);
  return value;
}

const INCLUDE_ARRAYS = ['ranges', 'discountCodes'];
const INCLUDE_MAPS = ['products', 'blocks', 'tables'];

/**
 * Merge the `include` files into the root document (section 1.2).
 * @param {any} doc
 * @param {(rel: string) => any} readJson
 */
export function mergeIncludes(doc, readJson) {
  const { include, ...rest } = doc;
  const merged = { ...rest };
  for (const k of INCLUDE_MAPS) if (merged[k] !== undefined) merged[k] = { ...merged[k] };
  for (const k of INCLUDE_ARRAYS) if (merged[k] !== undefined) merged[k] = [...merged[k]];
  if (include === undefined) return merged;
  if (!Array.isArray(include) || !include.every((p) => typeof p === 'string')) {
    throw new LoadError("tariff.json: 'include' must be an array of file paths");
  }
  const origin = {}; // `${map}.${key}` -> file
  for (const m of INCLUDE_MAPS) for (const k of Object.keys(merged[m] ?? {})) origin[`${m}.${k}`] = 'the root document';
  for (const rel of include) {
    const inc = readJson(rel);
    if (!inc || typeof inc !== 'object' || Array.isArray(inc)) throw new LoadError(`${rel}: an included file must be a JSON object`);
    if (Object.hasOwn(inc, 'include')) throw new LoadError(`${rel}: an included file must not contain 'include'`);
    for (const k of Object.keys(inc)) {
      if (!INCLUDE_MAPS.includes(k) && !INCLUDE_ARRAYS.includes(k) && !k.startsWith('x-')) throw new LoadError(`${rel}: unexpected member '${k}' in an included file`);
    }
    for (const m of INCLUDE_MAPS) {
      if (inc[m] === undefined) continue;
      merged[m] ??= {};
      for (const [k, v] of Object.entries(inc[m])) {
        const key = `${m}.${k}`;
        if (origin[key]) throw new LoadError(`${rel}: '${key}' is already defined in ${origin[key]}`, [{ path: key, message: `defined twice (${origin[key]} and ${rel})` }]);
        origin[key] = rel;
        merged[m][k] = v;
      }
    }
    for (const a of INCLUDE_ARRAYS) {
      if (inc[a] === undefined) continue;
      if (!Array.isArray(inc[a])) throw new LoadError(`${rel}: '${a}' must be an array`);
      merged[a] = [...(merged[a] ?? []), ...inc[a]];
    }
  }
  return merged;
}

/**
 * Load a tariff from an object (browser-safe: no file system).
 * `options.readInclude(rel)` may return the parsed JSON of an included file; without it, `include` is an error.
 * Loading from a path (file or package directory) is in `definition-fs.js` (Node only).
 * @param {object|Tariff} source
 * @param {{ baseDir?: string, readInclude?: (rel: string) => any }} [options]
 * @returns {Tariff}
 * @throws {LoadError}
 */
export function loadTariffObject(source, options = {}) {
  if (source instanceof Tariff) return source;
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new LoadError('a tariff document is a JSON object');
  const document = mergeIncludes(source, (rel) => {
    if (options.readInclude) return options.readInclude(rel);
    throw new LoadError(`'include' needs a base directory (${rel})`);
  });
  const t = new Tariff(document, { translationFiles: readTranslations(document, options.readTranslation) });
  return t.withCatalogues(options.catalogues ?? []);
}

/**
 * The files declared by `tariff.translations` (section 2.8), read with `read(rel)` (which returns the parsed JSON or throws).
 * Exactly the declared files are read; a file that cannot be read is kept with its `error`, and validation refuses the tariff.
 * @param {any} document
 * @param {((rel: string) => any)|undefined} read
 */
export function readTranslations(document, read) {
  const decl = document?.tariff?.translations;
  if (decl === null || typeof decl !== 'object' || Array.isArray(decl)) return [];
  return Object.entries(decl).map(([tag, path]) => {
    if (typeof path !== 'string') return { tag, path, doc: null, error: 'the path is a text' };
    if (!read) return { tag, path, doc: null, notRead: true }; // a document given without a way to read files: its catalogues are not used
    try {
      return { tag, path, doc: read(path) };
    } catch (e) {
      return { tag, path, doc: null, error: e.message };
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Rounding and labels

/**
 * The tariff rounding rule (section 3): default step 0.01, mode half-up.
 * `decimals` is the number of decimals of the step as written.
 * @param {Tariff} tariff
 */
export function roundingOf(tariff) {
  const r = tariff.document.tariff?.rounding ?? {};
  const raw = r.step ?? '0.01';
  const step = Decimal.tryFrom(raw) ?? Decimal.parse('0.01');
  const written = typeof raw === 'string' && raw.includes('.') ? raw.length - raw.indexOf('.') - 1 : step.s;
  return { step, mode: r.mode ?? 'half-up', decimals: Math.max(written, step.s) };
}

/**
 * Text of a label (section 2.3): the requested language and its truncations (`fr-BE`, then `fr`), the default language and its
 * truncations, the first of `languages` the label has, then the smallest tag. `technical` is preferred, `simple` is the fallback.
 * With `i18n` the catalogue entries of the key are merged in (a catalogue entry wins over the inline text of the same tag, section 2.8).
 * @param {unknown} label
 * @param {string|undefined} lang
 * @param {string} defaultLang
 * @param {'technical'|'simple'} [audience]
 * @param {string[]} [languages] the `languages` member of the tariff
 * @param {{ catalogues: Catalogues, key: string, exact?: boolean }} [i18n]
 * @returns {string}
 */
export function labelText(label, lang, defaultLang, audience = 'technical', languages = [], i18n) {
  return labelResolved(label, lang, defaultLang, audience, languages, i18n).text;
}

/** Like `labelText`, and says which tag the text was found under (lower case) and whether it came from a catalogue: `{ text, tag, source }`. */
export function labelResolved(label, lang, defaultLang, audience = 'technical', languages = [], i18n) {
  return resolveLabel(label, { lang, defaultLang, audience, languages, catalogues: i18n?.catalogues, key: i18n?.key, exact: i18n?.exact === true });
}

// ---------------------------------------------------------------------------------------------
// Effective definition

/** JSON constant -> runtime value (lists become arrays); invalid constants become null. */
function constantValue(x) {
  try {
    if (Array.isArray(x)) return x.map(scalarToValue);
    return scalarToValue(x);
  } catch {
    return null;
  }
}

/**
 * @typedef {object} EffectiveDefinition
 * @property {string} productId
 * @property {any} product raw product
 * @property {any[]} groups
 * @property {any[]} steps entry path (section 5.7), blocks first, then the product
 * @property {any[]} properties
 * @property {any[]} computed
 * @property {any[]} components
 * @property {any[]} rules
 * @property {any[]} lines
 * @property {Map<string, unknown>} constants runtime values
 * @property {Map<string, any>} measures measure id -> raw measure `{ unit, value, label? }` (section 4.4); a later definition replaces an earlier one
 * @property {Map<string, any>} performances performance id -> raw performance `{ value, unit?, unitText?, standard?, label?, description? }` (section 4.5); a later definition replaces an earlier one
 * @property {Map<string, any>} certifications certification id -> raw certification (section 4.6); a later definition replaces an earlier one
 * @property {object|undefined} visual the `visual` members of the blocks and of the product, merged member by member (section 4)
 * @property {string|undefined} discountCode
 * @property {Map<object, string>} paths location of every item in the source document
 */

/**
 * Effective definition of a product (section 4.1). Memoised.
 * @param {Tariff} tariff
 * @param {string} productId
 * @returns {EffectiveDefinition}
 * @throws {DefinitionError} unknown product or block, circular `use`
 */
export function effectiveDefinition(tariff, productId) {
  const cached = tariff.effectiveCache.get(productId);
  if (cached) return cached;
  const doc = tariff.document;
  const product = doc.products?.[productId];
  if (!product) throw new DefinitionError(`unknown product '${productId}'`, `products.${productId}`);
  /** @type {EffectiveDefinition} */
  const def = {
    productId,
    product,
    groups: [],
    steps: [],
    properties: [],
    computed: [],
    components: [],
    rules: [],
    lines: [],
    constants: new Map(),
    measures: new Map(),
    performances: new Map(),
    certifications: new Map(),
    visual: undefined,
    discountCode: undefined,
    paths: new Map(),
    /** components with `positions`: base id -> { item, ids } (the expanded components are in `components`) */
    bases: new Map(),
  };
  const taken = new Set(); // a block reached several times is taken once, at its first position
  const apply = (src, path, stack) => {
    for (const b of Array.isArray(src.use) ? src.use : []) {
      const block = doc.blocks?.[b];
      if (!block) throw new DefinitionError(`unknown block '${b}'`, `${path}.use`);
      if (stack.includes(b)) throw new DefinitionError(`circular 'use': ${[...stack, b].join(' -> ')}`, `${path}.use`);
      if (taken.has(b)) continue;
      taken.add(b);
      apply(block, `blocks.${b}`, [...stack, b]);
    }
    for (const key of ['groups', 'steps', 'properties', 'computed', 'components', 'rules', 'lines']) {
      if (!Array.isArray(src[key])) continue;
      src[key].forEach((item, i) => {
        const where = `${path}.${key}[${i}]`;
        if (key === 'components' && item && typeof item === 'object' && Array.isArray(item.positions) && typeof item.id === 'string') {
          // section 6: a component with `positions` is one component per position, `<id>_<position>`, with the same members
          const { positions, ...rest } = item;
          const ids = [];
          for (const pos of positions) {
            const expanded = { ...rest, id: `${item.id}_${pos}`, of: item.id, position: String(pos) };
            ids.push(expanded.id);
            def.components.push(expanded);
            def.paths.set(expanded, where);
          }
          def.bases.set(item.id, { item, ids });
          def.paths.set(item, where);
          return;
        }
        def[key].push(item);
        if (item && typeof item === 'object') def.paths.set(item, where);
      });
    }
    if (src.constants && typeof src.constants === 'object') {
      for (const [k, v] of Object.entries(src.constants)) def.constants.set(k, constantValue(v));
    }
    if (src.measures && typeof src.measures === 'object' && !Array.isArray(src.measures)) {
      for (const [k, m] of Object.entries(src.measures)) {
        def.measures.set(k, m);
        if (m && typeof m === 'object') def.paths.set(m, `${path}.measures.${k}`);
      }
    }
    // performances (an object keyed by id) and certifications (an array of items with an id): merged by id, a later definition replaces an earlier one
    if (src.performances && typeof src.performances === 'object' && !Array.isArray(src.performances)) {
      for (const [k, x] of Object.entries(src.performances)) {
        def.performances.set(k, x);
        if (x && typeof x === 'object') def.paths.set(x, `${path}.performances.${k}`);
      }
    }
    if (Array.isArray(src.certifications)) {
      src.certifications.forEach((x, i) => {
        if (!x || typeof x !== 'object' || typeof x.id !== 'string') return;
        def.certifications.set(x.id, x);
        def.paths.set(x, `${path}.certifications[${i}]`);
      });
    }
    // `visual`: member by member, a later definition (the product comes last) replaces an earlier one
    if (src.visual && typeof src.visual === 'object' && !Array.isArray(src.visual)) def.visual = { ...(def.visual ?? {}), ...src.visual };
    if (typeof src.discountCode === 'string') def.discountCode = src.discountCode;
  };
  apply(product, `products.${productId}`, []);
  tariff.effectiveCache.set(productId, def);
  return def;
}

/** Compiled tables of a tariff (shapes must have been validated). */
export function compiledTables(tariff) {
  if (!tariff.tablesCache) {
    const out = {};
    for (const [id, t] of Object.entries(tariff.document.tables ?? {})) out[id] = compileTable(t);
    tariff.tablesCache = out;
  }
  return tariff.tablesCache;
}

/**
 * @typedef {object} ChoiceValue
 * @property {string} id
 * @property {unknown} label raw label
 * @property {string|null} code
 * @property {Record<string, unknown>} data
 * @property {unknown} allowedWhen raw expression member (true when absent)
 * @property {unknown} price raw price member, or undefined
 * @property {string|undefined} discountCode
 * @property {Record<string, unknown>|null} row row of a `valuesFrom` table
 */

/**
 * The values of a choice property, in declared order (section 5.1, 5.2).
 * @param {Tariff} tariff
 * @param {any} prop raw property
 * @returns {ChoiceValue[]}
 */
export function choiceValues(tariff, prop) {
  const cached = tariff.valuesCache.get(prop);
  if (cached) return cached;
  /** @type {ChoiceValue[]} */
  let out = [];
  if (Array.isArray(prop.values)) {
    out = prop.values.map((v) => ({
      id: v.id,
      label: v.label ?? v.id,
      code: v.code ?? null,
      data: Object.fromEntries(Object.entries(v.data ?? {}).map(([k, x]) => [k, constantValue(x)])),
      allowedWhen: v.allowedWhen ?? true,
      price: v.price,
      net: v.net,
      taxCategory: v.taxCategory,
      discountCode: v.discountCode,
      markets: v.markets,
      raw: v, // the value as written in the document (the key of its texts, section 2.8)
      row: null,
    }));
  } else if (prop.valuesFrom) {
    const vf = prop.valuesFrom;
    const table = compiledTables(tariff)[vf.table];
    if (table?.type === 'rows') {
      const col = (name, row) => (name === undefined ? undefined : row[name]);
      out = table.rows.map((r) => {
        const row = rowObject(table, r);
        const asText = (v) => (v === null || v === undefined ? null : v instanceof Decimal ? v.toString() : String(v));
        const id = asText(col(vf.id, row)) ?? '';
        const label = asText(col(vf.label, row));
        return {
          id,
          label: label ?? id,
          code: asText(col(vf.code, row)),
          data: Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'code' && k !== 'label')),
          allowedWhen: vf.where ?? true,
          price: vf.price,
          discountCode: undefined,
          row,
        };
      });
    }
  }
  tariff.valuesCache.set(prop, out);
  return out;
}

/** Document-wide default language. */
export function defaultLanguage(tariff) {
  return tariff.document.tariff?.defaultLanguage ?? 'en';
}
