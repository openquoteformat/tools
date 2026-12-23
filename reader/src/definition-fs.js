// Loading a tariff from the file system (a single JSON file or a package directory). Node only:
// the browser-safe loader is `loadTariffObject` in definition.js.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, normalize, posix, resolve, sep } from 'node:path';
import { LoadError, Tariff, mergeIncludes, parseJson, loadTariffObject, readTranslations, isSince } from './definition.js';
import { LIMITS } from './limits.js';
import { folderDepthProblem, isSystemFile, manifestProblems, moduleProblems, pathProblem, sizeProblem } from './package-rules.js';

/** A relative path that stays inside `base`. */
function safeJoin(base, rel) {
  const problem = pathProblem(rel);
  if (problem) throw new LoadError(problem);
  const full = resolve(base, rel);
  const root = resolve(base);
  if (full !== root && !full.startsWith(root + sep)) throw new LoadError(`path '${rel}' leaves the package`);
  return full;
}

function readText(file, label) {
  try {
    if (statSync(file).size > LIMITS.bytes) throw new LoadError(`${label}: over the limit of ${LIMITS.bytes} bytes`); // before it is read
    return readFileSync(file, 'utf8');
  } catch (e) {
    if (e instanceof LoadError) throw e;
    throw new LoadError(`${label}: cannot read file (${e.code ?? e.message})`);
  }
}

/** Reader of the translation files declared by the tariff: a missing file is reported by validation, not thrown here. */
const translationReader = (dir) => (rel) => {
  const full = safeJoin(dir, rel);
  if (!existsSync(full)) throw new Error('the declared file does not exist');
  return parseJson(readText(full, rel), rel);
};

/**
 * Every file of a package folder, as paths with `/`. A symbolic link is refused: it can point outside the package. The limits of
 * section 8 are checked while the folder is walked, before anything is read.
 */
function packageFiles(dir) {
  const out = [];
  let bytes = 0;
  const refuse = (path, message) => {
    throw new LoadError(`${path}: ${message}`, [{ path, message }]);
  };
  const walk = (d, rel = '') => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) refuse(r, 'a symbolic link is not allowed in a package');
      const deep = folderDepthProblem(e.isDirectory() ? `${r}/` : r);
      if (deep) throw new LoadError(deep);
      if (e.isDirectory()) walk(join(d, e.name), r);
      else {
        out.push(r);
        bytes += statSync(join(d, e.name)).size;
        const over = sizeProblem(out.length, bytes);
        if (over) throw new LoadError(over);
      }
    }
  };
  walk(dir);
  return out;
}

function loadPackage(dir, catalogues) {
  const warnings = [];
  const files = packageFiles(dir); // before anything is read
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) throw new LoadError(`${dir}: not a package (manifest.json is missing)`);
  const manifest = parseJson(readText(manifestPath, 'manifest.json'), 'manifest.json');
  const bad = manifestProblems(manifest);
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
  // Files present but not listed: refused from 0.3, reported in 0.1 and 0.2; in every version they are never read.
  const unlisted = files.filter((r) => r !== 'manifest.json' && !listed.has(normalize(r)) && !isSystemFile(r));
  if (isSince(manifest.oqf, '0.3') && unlisted.length) {
    throw new LoadError(`package integrity check failed: ${unlisted.join(', ')} not listed in manifest.json`, unlisted.map((path) => ({ path, message: 'file is not listed in manifest.json' })));
  }
  warnings.push(...unlisted.map((path) => ({ path, message: 'file is not listed in manifest.json' })));
  const modules = moduleProblems(manifest, { hasFolder: (name) => existsSync(join(dir, name)), hasFile: (path) => existsSync(join(dir, path)), unlisted });
  if (modules.length) throw new LoadError('manifest.json is invalid', modules);
  /** Path of a file of the package that may be read: inside the package, and listed with its hash. */
  const readable = (rel) => {
    const full = safeJoin(dir, rel);
    if (!listed.has(normalize(rel))) throw new LoadError(`${rel}: the file is not listed in manifest.json, it is not read`);
    return full;
  };
  const rootPath = join(dir, 'tariff.json');
  if (!existsSync(rootPath)) throw new LoadError(`${dir}: tariff.json is missing`);
  const root = parseJson(readText(readable('tariff.json'), 'tariff.json'), 'tariff.json');
  const document = mergeIncludes(root, (rel) => parseJson(readText(readable(rel), rel), rel));
  if (document.tariff && (document.tariff.id !== manifest.tariff.id || document.tariff.version !== manifest.tariff.version)) {
    throw new LoadError('manifest.json does not describe tariff.json', [
      { path: 'manifest.json.tariff', message: `manifest names '${manifest.tariff.id}' version '${manifest.tariff.version}', tariff.json is '${document.tariff.id}' version '${document.tariff.version}'` },
    ]);
  }
  // the translation catalogues: exactly those that tariff.translations declares; any other file under translations/ is not read
  const readTranslation = translationReader(dir);
  const translationFiles = readTranslations(document, (rel) => {
    if (existsSync(safeJoin(dir, rel))) readable(rel);
    return readTranslation(rel);
  });
  const declared = new Set(translationFiles.filter((f) => typeof f.path === 'string').map((f) => normalize(f.path)));
  for (const w of warnings) if (/^translations[\\/]/.test(w.path) && !declared.has(normalize(w.path))) w.message = 'file is not declared in tariff.translations: it is not read (and it is not listed in manifest.json)';
  const confDir = join(dir, 'conformance');
  const conformanceFiles = existsSync(confDir)
    ? readdirSync(confDir).filter((f) => f.endsWith('.json') && listed.has(normalize(`conformance/${f}`))).sort().map((f) => join(confDir, f))
    : [];
  return new Tariff(document, { manifest, dir, conformanceFiles, warnings, translationFiles }).withCatalogues(catalogues);
}

/**
 * The hash of what computes (Part 2, section 2: `tariff.contentSha256`). One line `<sha256>  <path>\n` for the tariff document and
 * each file of its `include`, sorted by the UTF-8 bytes of the path, and the SHA-256 of these lines. The paths are relative to the
 * folder of the document: in a package the document is `tariff.json`. A single document without `include`: its own hash.
 * @param {string} source a package directory or a tariff file
 * @returns {string} lower-case hexadecimal
 * @throws {LoadError} as `loadTariff`
 */
export function tariffContentSha256(source) {
  loadTariff(source); // integrity and paths first
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const single = !statSync(source).isDirectory();
  const base = single ? dirname(source) : source;
  const name = single ? basename(source) : 'tariff.json';
  const root = parseJson(readText(join(base, name), name), name);
  const include = root.include ?? [];
  if (single && include.length === 0) return hash(readFileSync(source));
  const paths = [name, ...include.map((p) => posix.normalize(p))];
  paths.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return hash(paths.map((p) => `${hash(readFileSync(join(base, p)))}  ${p}\n`).join(''));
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
