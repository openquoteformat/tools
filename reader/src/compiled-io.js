// Writing a compiled tariff to bytes and reading it back (a cache, for example IndexedDB, keeps the bytes and reopens the tariff
// without validating, parsing or listing anything again).
//
// Layout: one JSON line, the header `{ format, formatVersion, readerVersion, packageHash }`, a line feed, then the body, one JSON
// document: the tariff document and its catalogues, the result of the validation, the trees of the expressions in the JSON form of
// section 8.7 (a text whose tree the JSON form cannot carry exactly is kept as text), the dependency graph and the precomputed
// catalogue. Indexes of tables are cheap to rebuild and are rebuilt when the bytes are read.

import { Tariff, LoadError } from './definition.js';
import { Catalogues } from './i18n.js';
import { fromJson } from './ast-json.js';
import { exactJson } from './ast-serialize.js';
import { toExpr } from './expr.js';
import { CompiledTariff, COMPILED_FORMAT, Engine, READER_VERSION } from './compile.js';

const FORMAT = 'oqf-compiled';

/** The header of serialised bytes, without reading the body: `{ format, formatVersion, readerVersion, packageHash }`. */
export function peekCompiled(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const header = JSON.parse(text.slice(0, text.indexOf('\n')));
  if (header?.format !== FORMAT) throw new LoadError('not a compiled tariff');
  return header;
}

/**
 * Does a compiled tariff written earlier still stand for this package and this reader?
 * @param {Uint8Array|string} bytes
 * @param {string} packageHash the hash of the package now (`packageHash(tariff)`)
 */
export function isCompiledCurrent(bytes, packageHash) {
  try {
    const h = peekCompiled(bytes);
    return h.formatVersion === COMPILED_FORMAT && h.readerVersion === READER_VERSION && h.packageHash === packageHash;
  } catch {
    return false;
  }
}

/**
 * @param {CompiledTariff} compiled
 * @returns {Uint8Array}
 */
export function serializeCompiled(compiled) {
  const { tariff, engine } = compiled;
  const probe = new Tariff(tariff.document, { translationFiles: tariff.translationFiles });
  const expressions = {};
  for (const [member] of engine.byValue) {
    if (typeof member !== 'string') continue; // numbers and booleans are literals
    expressions[member] = exactJson(engine.astOf(member));
  }
  const dependencies = {};
  for (const [pid, d] of engine.dependencies) dependencies[pid] = Object.fromEntries(d);
  const header = { format: FORMAT, formatVersion: COMPILED_FORMAT, readerVersion: READER_VERSION, packageHash: compiled.packageHash };
  const body = {
    document: tariff.document,
    manifest: tariff.manifest,
    warnings: tariff.warnings,
    translationFiles: tariff.translationFiles,
    extraCatalogues: tariff.catalogues.layers.slice(probe.catalogues.layers.length), // layers a program supplied
    catalogueWarnings: tariff.catalogueWarnings,
    validation: tariff.validation,
    expressions,
    dependencies,
    listings: [...compiled.catalogues],
    stats: compiled.stats,
  };
  return new TextEncoder().encode(`${JSON.stringify(header)}\n${JSON.stringify(body)}`);
}

/**
 * Read bytes written by `serializeCompiled`. The tariff is not validated again: the result of the validation is in the bytes.
 * @param {Uint8Array|string} bytes
 * @returns {CompiledTariff}
 * @throws {LoadError} the bytes are not a compiled tariff, or were written by another version of the reader
 */
export function loadCompiled(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);
  const cut = text.indexOf('\n');
  if (cut < 0) throw new LoadError('not a compiled tariff');
  const header = peekCompiled(text.slice(0, cut + 1));
  if (header.formatVersion !== COMPILED_FORMAT || header.readerVersion !== READER_VERSION) {
    throw new LoadError(`compiled by reader ${header.readerVersion} (format ${header.formatVersion}); this is ${READER_VERSION} (format ${COMPILED_FORMAT}): compile the tariff again`);
  }
  const body = JSON.parse(text.slice(cut + 1));
  const t = new Tariff(body.document, { manifest: body.manifest, warnings: body.warnings, translationFiles: body.translationFiles });
  if (body.extraCatalogues.length) t.catalogues = t.catalogues.with(body.extraCatalogues);
  t.catalogueWarnings = body.catalogueWarnings ?? [];
  t.validation = body.validation;
  const engine = new Engine(t);
  const valid = body.validation.valid;
  if (valid) {
    t.index();
    t.marketCache = new Map();
    engine.buildTables();
    for (const [src, json] of Object.entries(body.expressions)) {
      const ast = json === null ? toExpr(src) : fromJson(json);
      engine.seedTrees.set(src, ast);
      engine.add(src, ast);
    }
    for (const [pid, d] of Object.entries(body.dependencies)) engine.dependencies.set(pid, new Map(Object.entries(d)));
  }
  const compiled = new CompiledTariff(engine, { packageHash: header.packageHash, valid, stats: body.stats });
  for (const [key, listing] of body.listings) compiled.catalogues.set(key, deepFreezeListing(listing));
  return compiled;
}

function deepFreezeListing(x) {
  if (x !== null && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreezeListing(v);
  }
  return x;
}
