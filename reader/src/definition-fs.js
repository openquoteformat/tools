// Loading a tariff from the file system (a single JSON file or a package directory). Node only:
// the browser-safe loader is `loadTariffObject` in definition.js.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { LoadError, Tariff, mergeIncludes, parseJson, loadTariffObject, readTranslations } from './definition.js';

/** A relative path that stays inside `base`. */
function safeJoin(base, rel) {
  if (typeof rel !== 'string' || rel === '' || isAbsolute(rel) || rel.includes('\\')) throw new LoadError(`invalid path '${rel}'`);
  const full = resolve(base, rel);
  const root = resolve(base);
  if (full !== root && !full.startsWith(root + sep)) throw new LoadError(`path '${rel}' leaves the package`);
  if (normalize(rel).split(sep).includes('..')) throw new LoadError(`path '${rel}' leaves the package`);
  return full;
}

function readText(file, label) {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    throw new LoadError(`${label}: cannot read file (${e.code ?? e.message})`);
  }
}

/** Reader of the translation files declared by the tariff: a missing file is reported by validation, not thrown here. */
const translationReader = (dir) => (rel) => {
  const full = safeJoin(dir, rel);
  if (!existsSync(full)) throw new Error('the declared file does not exist');
  return parseJson(readText(full, rel), rel);
};

function loadPackage(dir, catalogues) {
  const warnings = [];
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) throw new LoadError(`${dir}: not a package (manifest.json is missing)`);
  const manifest = parseJson(readText(manifestPath, 'manifest.json'), 'manifest.json');
  const bad = [];
  if (typeof manifest.oqf !== 'string') bad.push({ path: 'manifest.json.oqf', message: 'missing specification version' });
  if (typeof manifest.tariff?.id !== 'string') bad.push({ path: 'manifest.json.tariff.id', message: 'missing tariff id' });
  if (typeof manifest.tariff?.version !== 'string') bad.push({ path: 'manifest.json.tariff.version', message: 'missing tariff version' });
  if (!Array.isArray(manifest.files)) bad.push({ path: 'manifest.json.files', message: 'files must be an array of { path, sha256 }' });
  if (bad.length) throw new LoadError('manifest.json is invalid', bad);
  // Integrity: every listed file must exist and match its hash.
  const mismatches = [];
  const listed = new Set();
  manifest.files.forEach((f, i) => {
    if (!f || typeof f.path !== 'string' || typeof f.sha256 !== 'string') {
      mismatches.push({ path: `manifest.json.files[${i}]`, message: 'an entry is { path, sha256 }' });
      return;
    }
    const full = safeJoin(dir, f.path);
    listed.add(normalize(f.path));
    if (!existsSync(full)) {
      mismatches.push({ path: f.path, message: 'listed in manifest.json but missing' });
      return;
    }
    const actual = createHash('sha256').update(readFileSync(full)).digest('hex');
    if (actual !== f.sha256.toLowerCase()) mismatches.push({ path: f.path, message: `sha256 mismatch (manifest ${f.sha256}, file ${actual})` });
  });
  if (mismatches.length) throw new LoadError(`package integrity check failed (${mismatches.length} problem(s))`, mismatches);
  // Files present but not listed: not fatal, reported.
  const walk = (d, rel = '') => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(d, e.name), r);
      else if (r !== 'manifest.json' && !listed.has(normalize(r))) warnings.push({ path: r, message: 'file is not listed in manifest.json' });
    }
  };
  walk(dir);
  // modules and the print/ folder (0.2 §1.1): `modules` lists each module once; `print/` is there if and only if `print` is declared; a file of print/ must be listed in `files`.
  // A 0.1 package is read as before.
  if (/^0\.2(\.|$)/.test(manifest.oqf)) {
    const problems = [], modules = manifest.modules, hasPrint = existsSync(join(dir, 'print'));
    if (modules !== undefined && (!Array.isArray(modules) || modules.some((m) => typeof m !== 'string'))) problems.push({ path: 'manifest.json.modules', message: 'modules must be an array of module names' });
    else if (Array.isArray(modules)) for (const m of new Set(modules)) if (modules.indexOf(m) !== modules.lastIndexOf(m)) problems.push({ path: 'manifest.json.modules', message: `the module "${m}" is listed more than once` });
    const declared = Array.isArray(modules) && modules.includes('print');
    if (hasPrint && !declared) problems.push({ path: 'manifest.json.modules', message: 'the package has a folder print/ and does not list "print" in modules' });
    if (declared && !existsSync(join(dir, 'print', 'manifest.json'))) problems.push({ path: 'print/manifest.json', message: 'the package lists "print" in modules and has no print/manifest.json' });
    for (const w of warnings) if (/^print[\\/]/.test(w.path)) problems.push({ path: w.path, message: 'a file of print/ must be listed in manifest.json files' });
    if (problems.length) throw new LoadError('manifest.json is invalid', problems);
  }
  const rootPath = join(dir, 'tariff.json');
  if (!existsSync(rootPath)) throw new LoadError(`${dir}: tariff.json is missing`);
  const root = parseJson(readText(rootPath, 'tariff.json'), 'tariff.json');
  const document = mergeIncludes(root, (rel) => parseJson(readText(safeJoin(dir, rel), rel), rel));
  if (document.tariff && (document.tariff.id !== manifest.tariff.id || document.tariff.version !== manifest.tariff.version)) {
    throw new LoadError('manifest.json does not describe tariff.json', [
      { path: 'manifest.json.tariff', message: `manifest names '${manifest.tariff.id}' version '${manifest.tariff.version}', tariff.json is '${document.tariff.id}' version '${document.tariff.version}'` },
    ]);
  }
  // the translation catalogues: exactly those that tariff.translations declares; any other file under translations/ is not read
  const translationFiles = readTranslations(document, translationReader(dir));
  const declared = new Set(translationFiles.filter((f) => typeof f.path === 'string').map((f) => normalize(f.path)));
  for (const w of warnings) if (/^translations[\\/]/.test(w.path) && !declared.has(normalize(w.path))) w.message = 'file is not declared in tariff.translations: it is not read (and it is not listed in manifest.json)';
  const confDir = join(dir, 'conformance');
  const conformanceFiles = existsSync(confDir)
    ? readdirSync(confDir).filter((f) => f.endsWith('.json')).sort().map((f) => join(confDir, f))
    : [];
  return new Tariff(document, { manifest, dir, conformanceFiles, warnings, translationFiles }).withCatalogues(catalogues);
}

/**
 * Load a tariff from a package directory, a single JSON file, or an object.
 * @param {string|object|Tariff} source
 * @param {{ baseDir?: string, catalogues?: object[] }} [options] `baseDir`: base directory for `include` and `tariff.translations` when `source` is an object; `catalogues`: layers of translations the program supplies, which win over those of the package (section 2.8)
 * @returns {Tariff}
 * @throws {LoadError}
 */
export function loadTariff(source, options = {}) {
  if (source instanceof Tariff) return source;
  if (typeof source === 'string') {
    if (!existsSync(source)) throw new LoadError(`${source}: no such file or directory`);
    if (statSync(source).isDirectory()) return loadPackage(source, options.catalogues ?? []);
    const doc = parseJson(readText(source, source), source);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new LoadError(`${source}: a tariff document is a JSON object`);
    const base = dirname(source);
    const document = mergeIncludes(doc, (rel) => parseJson(readText(safeJoin(base, rel), rel), rel));
    return new Tariff(document, { dir: null, translationFiles: readTranslations(document, translationReader(base)) }).withCatalogues(options.catalogues ?? []);
  }
  const base = options.baseDir;
  return loadTariffObject(source, {
    catalogues: options.catalogues,
    readTranslation: base ? translationReader(base) : undefined,
    readInclude: (rel) => {
      if (!base) throw new LoadError(`'include' needs a base directory (${rel})`);
      return parseJson(readText(safeJoin(base, rel), rel), rel);
    },
  });
}
