// Compiled mode: open a tariff once (slowly, with progress), then evaluate it fast.
//
//   const compiled = await compileTariff(tariff, { onProgress });
//   const result = compiled.evaluate(input, options);        // deep-equal to evaluate(tariff, input, options)
//   compiled.listCatalogue('BE', 'fr-BE');                   // ranges and products of a market, with their labels
//
// What is done once, at opening: the tariff is validated, the effective definitions are built, every expression is turned into a
// closure (no `eval`, no `new Function`), the tables get indexes, the dependency graph of the properties is built and the catalogue
// is listed. An evaluation then runs the same algorithm as the interpreter (evaluate.js) on those structures: the results are the same
// objects to the last digit; only the lookups are faster. `serializeCompiled` (compiled-io.js) writes all of this so that a cache can
// reopen the tariff without validating or parsing anything again.

import { noOverflow } from './limits.js';
import { EvaluationError } from './evaluate.js';
import { asTariff, compiledTables, defaultLanguage, DefinitionError, effectiveDefinition, choiceValues, labelResolved, labelText } from './definition.js';
import { assertEvaluable, evaluateIn } from './evaluate.js';
import { recordExpressions, toExpr } from './expr.js';
import { compileNode } from './compile-expr.js';
import { fastGridCell, indexTable } from './fast-tables.js';
import { propertyDependencies } from './deps.js';
import { validateTariff } from './validate.js';
import { listForMarket } from './markets.js';
import { describe as describeItem } from './describe.js';
import { parseMessage } from './icu.js';
import { sha256Hex } from './sha256.js';

/** Version of this reader: a compiled tariff written by another version is refused (it is compiled again). */
export const READER_VERSION = '0.4.0-draft';
/** Version of the layout of a serialised compiled tariff. */
export const COMPILED_FORMAT = 1;

/** The phases of `compileTariff`, in order, with the share of the time each one is expected to take (for a progress bar). */
export const COMPILE_PHASES = [
  { id: 'validate', label: 'Validate the tariff', weight: 40 },
  { id: 'resolve-definitions', label: 'Resolve the definitions of the products', weight: 8 },
  { id: 'index-tables', label: 'Index the tables', weight: 10 },
  { id: 'compile-expressions', label: 'Compile the expressions', weight: 20 },
  { id: 'dependency-graph', label: 'Build the dependency graph', weight: 7 },
  { id: 'precompute-catalogue', label: 'Precompute the catalogue', weight: 15 },
];

const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const UNDEF = '\u0000';

/** The names a definition gives to its items, with the kind each stands for; the first kind wins, in the order of the scope contract (evaluator.js). */
function kindsOf(def) {
  const kinds = new Map();
  const add = (name, kind) => {
    if (!kinds.has(name)) kinds.set(name, kind);
  };
  for (const p of def.properties) add(p.id, 'property');
  for (const c of def.computed) add(c.id, 'computed');
  for (const k of def.constants.keys()) add(k, 'constant');
  add('quantity', 'quantity');
  add('market', 'market');
  for (const c of def.components) add(c.id, 'component');
  for (const k of def.bases.keys()) add(k, 'component');
  return kinds;
}

/** The hooks the evaluation algorithm asks of a compiled tariff (see `evaluateIn` in evaluate.js). */
export class Engine {
  /** @param {import('./definition.js').Tariff} base */
  constructor(base) {
    this.base = base;
    this.env = { tables: {}, gridCell: fastGridCell };
    this.tables = this.env.tables;
    /** Closures of the expression members: texts, numbers and booleans by value, JSON-form objects by identity. */
    this.byValue = new Map();
    this.byObject = new WeakMap();
    /** Trees given at loading for some texts (a compiled tariff that was read back): no parsing. */
    this.seedTrees = new Map();
    this.plans = new WeakMap();
    /** product id -> (property id -> the ids it reads | null) */
    this.dependencies = new Map();
    this.resolvers = new WeakMap();
    this.parsed = new Map();
    this.plain = new Map();
    /** Number of expression closures built so far. */
    this.expressionCount = 0;
  }

  /** Tables of the tariff, with indexes. The same objects are the ones `compiledTables` gives to the rest of the reader. */
  buildTables() {
    this.base.tablesCache = null;
    const tables = compiledTables(this.base);
    for (const [id, t] of Object.entries(tables)) this.tables[id] = indexTable(t);
    this.base.tablesCache = this.tables;
  }

  astOf(member) {
    return (typeof member === 'string' ? this.seedTrees.get(member) : undefined) ?? toExpr(member);
  }

  /** Build and remember the closure of an expression member. @param {string|number|boolean|object} member @param {import('./parser.js').Node} [ast] */
  add(member, ast) {
    const f = compileNode(ast ?? this.astOf(member), this.env);
    this.expressionCount++;
    if (isObj(member) || Array.isArray(member)) this.byObject.set(member, f);
    else this.byValue.set(member, f);
    return f;
  }

  closure(member) {
    const t = typeof member;
    if (t === 'string' || t === 'number' || t === 'boolean') return this.byValue.get(member) ?? this.add(member);
    if (member !== null && t === 'object') return this.byObject.get(member) ?? this.add(member);
    toExpr(member); // not an expression: this raises the error the interpreter raises
    return null;
  }

  ev = (member, scope) => this.closure(member)(scope);

  gridCell = fastGridCell;

  /** What an item needs of a product definition, built once: lookups by id, the kind of every name, the dependencies of the properties. */
  plan(def) {
    let plan = this.plans.get(def);
    if (plan) return plan;
    const kinds = kindsOf(def);
    plan = {
      compById: new Map(def.components.map((c) => [c.id, c])),
      computedById: new Map(def.computed.map((c) => [c.id, c])),
      kinds,
      deps: undefined,
    };
    const deps = this.dependencies.get(def.productId);
    const ids = def.properties.map((p) => p.id);
    if (deps && new Set(ids).size === ids.length) {
      const at = new Map(ids.map((id, i) => [id, i]));
      const list = ids.map((id) => {
        const d = deps.get(id);
        if (!Array.isArray(d)) return null; // dynamic, or not analysed: computed in every pass
        return d.every((x) => at.has(x)) ? d.map((x) => at.get(x)) : null;
      });
      plan.deps = list;
    }
    this.plans.set(def, plan);
    return plan;
  }

  /** The dependency graph of every product (a product whose definition cannot be built is left out). */
  buildDependencies(productId) {
    const def = effectiveDefinition(this.base, productId);
    const kinds = kindsOf(def);
    this.dependencies.set(productId, propertyDependencies(this.base, def, (m) => this.astOf(m), kinds));
  }

  /** The text of a label for a language and some catalogues, remembered per label and key. */
  resolver(catalogues, lang, defaultLang, languages) {
    let perLang = this.resolvers.get(catalogues);
    if (!perLang) {
      perLang = new Map();
      this.resolvers.set(catalogues, perLang);
    }
    let fn = perLang.get(lang);
    if (!fn) {
      const byValue = new Map();
      const byObject = new WeakMap();
      fn = (label, key) => {
        const object = label !== null && typeof label === 'object';
        let inner = object ? byObject.get(label) : byValue.get(label);
        if (!inner) {
          inner = new Map();
          if (object) byObject.set(label, inner);
          else byValue.set(label, inner);
        }
        const k = key === undefined ? UNDEF : key;
        let r = inner.get(k);
        if (r === undefined) {
          r = labelResolved(label, lang, defaultLang, 'technical', languages, key === undefined ? undefined : { catalogues, key });
          inner.set(k, r);
        }
        return r;
      };
      fn.tr = new WeakMap(); // item -> member -> text (see `Item.tr`)
      perLang.set(lang, fn);
    }
    return fn;
  }

  /** A message text parsed once. */
  parse(text) {
    let p = this.parsed.get(text);
    if (p === undefined) {
      p = parseMessage(text);
      if (this.parsed.size > 20000) this.parsed.clear();
      this.parsed.set(text, p);
    }
    return p;
  }

  /** The default-language text of a label (the one `p.label` gives), remembered. */
  plainLabel(label, ctx) {
    const object = label !== null && typeof label === 'object';
    const memo = object ? (this.plainObjects ??= new WeakMap()) : this.plain;
    let t = memo.get(label);
    if (t === undefined) {
      t = labelText(label, ctx.defaultLang, ctx.defaultLang, 'technical', ctx.languages);
      memo.set(label, t);
    }
    return t;
  }
}

// ---------------------------------------------------------------------------------------------
// The catalogue of a market and a language

/**
 * The ranges and products of a tariff as they appear in a market (`listForMarket`), each with its label in a language.
 * An entry is `{ id, label, available, mode?, products?, ranges? }`. `market` absent means the default market of the tariff, `null` none.
 * @param {import('./definition.js').Tariff|object} tariffLike
 * @param {string|null} [market]
 * @param {string} [language] a language tag; the default language of the tariff when absent
 */
export function catalogueFor(tariffLike, market, language) {
  const tariff = asTariff(tariffLike);
  const doc = tariff.document;
  const m = market === undefined ? (doc.tariff?.defaultMarket ?? null) : market;
  const defaultLang = defaultLanguage(tariff);
  const lang = language ?? defaultLang;
  const languages = Array.isArray(doc.tariff?.languages) ? doc.tariff.languages : [];
  const owners = tariff.index().owners;
  const label = (obj, id) => {
    const k = owners.get(obj);
    const t = labelText(obj?.label, lang, defaultLang, 'technical', languages, k === undefined ? undefined : { catalogues: tariff.catalogues, key: `${k}.label` });
    return t === '' ? id : t;
  };
  const listing = listForMarket(tariff, m);
  const productEntry = (e) => ({ id: e.id, label: label(doc.products?.[e.id], e.id), available: e.available, ...(e.mode ? { mode: e.mode } : {}) });
  const rangeEntry = (e, raw) => {
    const rangeRaw = (Array.isArray(raw) ? raw : []).find((r) => isObj(r) && r.id === e.id);
    return {
      id: e.id,
      label: label(rangeRaw, e.id),
      available: e.available,
      ...(e.mode ? { mode: e.mode } : {}),
      ...(e.products ? { products: e.products.map(productEntry) } : {}),
      ...(e.ranges ? { ranges: e.ranges.map((x) => rangeEntry(x, rangeRaw?.ranges)) } : {}),
    };
  };
  return { market: listing.market, language: lang, ranges: listing.ranges.map((e) => rangeEntry(e, doc.ranges)), products: listing.products.map(productEntry) };
}

/** Freeze a plain JSON-like value, deeply. */
function deepFreeze(x) {
  if (x !== null && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

// ---------------------------------------------------------------------------------------------
// The compiled tariff

export class CompiledTariff {
  /**
   * @param {Engine} engine
   * @param {object} info `{ packageHash, valid, timings, stats }`
   */
  constructor(engine, info) {
    this.engine = engine;
    /** The loaded tariff this was made from (the interpreter can evaluate it too). */
    this.tariff = engine.base;
    this.packageHash = info.packageHash;
    this.readerVersion = READER_VERSION;
    this.valid = info.valid;
    /** Time spent in each phase of `compileTariff`, in milliseconds (empty for a tariff read back with `loadCompiled`). */
    this.timings = info.timings ?? {};
    this.stats = info.stats ?? {};
    this.layers = new WeakMap(); // catalogue layers -> derived tariffs
    this.catalogues = new Map();
    this.descriptions = new WeakMap();
  }

  /** The result of `validateTariff` (computed once, when the tariff was opened). */
  get validation() {
    return this.tariff.validation;
  }

  /** The tariff with extra catalogue layers, remembered per layer (a layer is a catalogue document); same checks as the interpreter. */
  withLayers(layers) {
    if (!layers || layers.length === 0) return this.tariff;
    if (!layers.every((l) => l !== null && typeof l === 'object')) return this.tariff.withCatalogues(layers); // refused there
    let node = this.layers;
    for (let i = 0; i < layers.length - 1; i++) {
      let next = node.get(layers[i]);
      if (!next) {
        next = new WeakMap();
        node.set(layers[i], next);
      }
      node = next;
    }
    const last = layers[layers.length - 1];
    let t = node.get(last);
    if (!t) {
      t = this.tariff.withCatalogues(layers);
      node.set(last, t);
    }
    return t;
  }

  /**
   * Evaluate a configuration: the same result as `evaluate(tariff, input, options)`.
   * @param {object} input section 11.1
   * @param {{ catalogues?: object[], conditions?: object|object[], date?: string }} [options]
   * @throws {EvaluationError}
   */
  evaluate(input, options = {}) {
    assertEvaluable(this.tariff, input);
    return noOverflow(() => evaluateIn(this.withLayers(options.catalogues), input, this.engine, options), (m) => new EvaluationError(m)); // `conditions` and `date`: the restrictions of section 13.3
  }

  /**
   * The ranges and products of a market with their labels in a language (see `catalogueFor`). The answer is remembered and frozen: do not modify it.
   * @param {string|null} [market]
   * @param {string} [language]
   */
  listCatalogue(market, language) {
    const key = `${market === undefined ? UNDEF : market}|${language ?? ''}`;
    let c = this.catalogues.get(key);
    if (!c) {
      c = deepFreeze(catalogueFor(this.tariff, market, language));
      this.catalogues.set(key, c);
    }
    return c;
  }

  /** The description of an item (`describe`, section 2.6); remembered when no extra catalogue is given. */
  describe(item, variant = 'default', language, options = {}) {
    if (options.catalogues?.length || item === null || typeof item !== 'object') return describeItem(item, variant, language, this.withLayers(options.catalogues), {});
    let m = this.descriptions.get(item);
    if (!m) {
      m = new Map();
      this.descriptions.set(item, m);
    }
    const k = `${variant}|${language ?? ''}`;
    if (!m.has(k)) m.set(k, describeItem(item, variant, language, this.tariff, {}));
    return m.get(k);
  }

  /** The properties each property of a product reads: `{ propertyId: [ids] | null }`; null means the property also reads components. */
  dependencies(productId) {
    const d = this.engine.dependencies.get(productId);
    return d ? Object.fromEntries(d) : null;
  }
}

/** The text a package hash is computed from: the document and the translation catalogues of the tariff, in the order they were read. */
export function hashText(tariff) {
  return JSON.stringify({ document: tariff.document, catalogues: tariff.catalogues.layers });
}

/** SHA-256 (hexadecimal) of the content of a tariff: what a cache compares to know that a compiled tariff is still the one of this package. */
export async function packageHash(tariffLike) {
  return sha256Hex(hashText(asTariff(tariffLike)));
}

/** Markets and languages for which the catalogue is listed at opening. */
function catalogueTargets(doc) {
  const markets = new Set([doc.tariff?.defaultMarket ?? null]);
  if (Array.isArray(doc.tariff?.markets)) for (const m of doc.tariff.markets.slice(0, 40)) markets.add(m);
  const languages = new Set([doc.tariff?.defaultLanguage ?? 'en']);
  if (Array.isArray(doc.tariff?.languages)) for (const l of doc.tariff.languages.slice(0, 20)) if (typeof l === 'string') languages.add(l);
  return [...markets].flatMap((m) => [...languages].map((l) => [m, l]));
}

/**
 * Open a tariff for fast evaluation. Slow on purpose (it may take seconds for a large tariff), and it gives the event loop back
 * between phases and at least every ~15 ms inside them, so a page stays alive and can show a progress bar.
 * @param {import('./definition.js').Tariff|object} tariffLike a loaded tariff (or a document)
 * @param {{ onProgress?: (p: { phase: string, label: string, phaseIndex: number, phaseCount: number, done: number, total: number, fraction: number }) => void }} [options]
 * `fraction` goes from 0 to 1 over the whole opening; `done` and `total` count the steps of the phase.
 * @returns {Promise<CompiledTariff>}
 */
export async function compileTariff(tariffLike, options = {}) {
  const base = asTariff(tariffLike);
  const onProgress = options.onProgress ?? (() => {});
  const totalWeight = COMPILE_PHASES.reduce((n, p) => n + p.weight, 0);
  const timings = {};
  let phaseIndex = -1;
  let before = 0;
  let last = now();
  const yieldNow = () => new Promise((r) => setTimeout(r, 0));
  const tick = async () => {
    if (now() - last > 15) {
      await yieldNow();
      last = now();
    }
  };
  const report = (done, total) => {
    const p = COMPILE_PHASES[phaseIndex];
    onProgress({ phase: p.id, label: p.label, phaseIndex, phaseCount: COMPILE_PHASES.length, done, total, fraction: (before + p.weight * (total === 0 ? 1 : done / total)) / totalWeight });
  };
  const begin = async (i) => {
    if (phaseIndex >= 0) {
      report(1, 1);
      before += COMPILE_PHASES[phaseIndex].weight;
    }
    phaseIndex = i;
    timings[COMPILE_PHASES[i].id] = now();
    report(0, 1);
    await yieldNow(); // the page can paint the new phase
    last = now();
  };
  const end = () => {
    for (let i = 0; i < COMPILE_PHASES.length; i++) {
      const id = COMPILE_PHASES[i].id;
      const next = COMPILE_PHASES[i + 1] ? timings[COMPILE_PHASES[i + 1].id] : now();
      timings[id] = Math.round((next - timings[id]) * 100) / 100;
    }
    onProgress({ phase: 'done', label: 'Done', phaseIndex: COMPILE_PHASES.length, phaseCount: COMPILE_PHASES.length, done: 1, total: 1, fraction: 1 });
  };
  const t0 = now();

  // 1. validate (one synchronous call: the expressions it parses are the ones to compile)
  await begin(0);
  const probe = Object.create(base);
  probe.validation = null;
  let recorded;
  recorded = recordExpressions(() => validateTariff(probe));
  base.validation = probe.validation;
  const valid = base.validation.valid;
  const hash = await packageHash(base);

  const engine = new Engine(base);
  const stats = { products: Object.keys(base.document.products ?? {}).length, expressions: 0, tables: 0, gridCells: 0, rowsTables: 0, rows: 0, catalogues: 0 };
  if (valid) {
    base.index(); // the keys of the translatable texts, once for every derived tariff
    base.marketCache ??= new Map();

    // 2. resolve definitions
    await begin(1);
    const ids = Object.keys(base.document.products ?? {});
    for (let i = 0; i < ids.length; i++) {
      try {
        const def = effectiveDefinition(base, ids[i]);
        for (const pr of def.properties) if (pr.type === 'choice') choiceValues(base, pr);
      } catch (e) {
        if (!(e instanceof DefinitionError)) throw e;
      }
      report(i + 1, ids.length);
      await tick();
    }

    // 3. index the tables (the closures of the next phase name the tables they read)
    engine.buildTables();
    await begin(2);
    const tableIds = Object.keys(engine.tables);
    for (let i = 0; i < tableIds.length; i++) {
      const t = engine.tables[tableIds[i]];
      stats.tables++;
      if (t.type === 'grid') stats.gridCells += t.cells.length;
      else {
        stats.rowsTables++;
        stats.rows += t.rows.length;
      }
      report(i + 1, tableIds.length);
      await tick();
    }

    // 4. compile the expressions
    await begin(3);
    const entries = [...recorded];
    for (let i = 0; i < entries.length; i++) {
      const [member, ast] = entries[i];
      try {
        engine.add(member, ast);
      } catch {
        // left to the first use, which raises the error the interpreter raises
      }
      if (i % 64 === 0) {
        report(i, entries.length);
        await tick();
      }
    }
    stats.expressions = engine.expressionCount;
    stats.textExpressions = entries.filter(([m]) => typeof m === 'string').length;

    // 5. the dependency graph
    await begin(4);
    for (let i = 0; i < ids.length; i++) {
      try {
        engine.buildDependencies(ids[i]);
      } catch (e) {
        if (!(e instanceof DefinitionError)) throw e;
      }
      report(i + 1, ids.length);
      await tick();
    }

    // 6. the catalogue of the markets and languages the tariff names
    await begin(5);
  } else {
    // an invalid tariff is never evaluated (evaluate refuses it): nothing more to prepare
    for (let i = 1; i < COMPILE_PHASES.length; i++) await begin(i);
  }
  const compiled = new CompiledTariff(engine, { packageHash: hash, valid, timings, stats });
  if (valid) {
    const targets = catalogueTargets(base.document);
    for (let i = 0; i < targets.length; i++) {
      compiled.listCatalogue(targets[i][0], targets[i][1]);
      stats.catalogues++;
      report(i + 1, targets.length);
      await tick();
    }
  }
  report(1, 1);
  end();
  timings.total = Math.round((now() - t0) * 100) / 100;
  return compiled;
}
