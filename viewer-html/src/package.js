// Assembling a tariff from a list of files (a dropped file, a folder, the entries of a zip, or an embedded example).
// Pure: no DOM. A "file set" is a Map of path (with `/`) to Uint8Array.

import { loadTariff, LoadError } from '../../reader/src/browser.js';
import { parseJson, isSince } from '../../reader/src/definition.js';
import { packageEdition } from '../../reader/src/edition.js';
import { entryProblem, folderDepthProblem, isSystemFile, manifestProblems, moduleProblems, normalizePath, pathProblem, sizeProblem } from '../../reader/src/package-rules.js';
import { diagnoseFiles } from './diagnostics.js';

const dec = new TextDecoder('utf-8');
const text = (b) => dec.decode(b);

/** The folder of the package in a file set: that of the shallowest tariff.json ('' at the root, or without tariff.json). */
function rootOf(files) {
  const tariffs = [...files.keys()].filter((p) => !isSystemFile(p) && (p === 'tariff.json' || p.endsWith('/tariff.json'))); // a system folder is never the package
  return tariffs.length ? tariffs.sort((a, b) => a.length - b.length)[0].slice(0, -'tariff.json'.length) : '';
}

/** Drop the folder name every file of a dropped folder or a zip may share (`my-tariff/tariff.json`). */
export function stripRoot(files) {
  const root = rootOf(files);
  if (!root) return files;
  const out = new Map();
  for (const [p, b] of files) if (p.startsWith(root)) out.set(p.slice(root.length), b);
  return out;
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
export const mimeOf = (path) => MIME[path.split('.').pop().toLowerCase()] ?? null;

/** Hex SHA-256 of bytes, or null when the browser has no crypto.subtle (an insecure page). */
async function sha256(bytes) {
  try {
    const h = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

/** What is refused before any file is parsed: paths that leave the package, and the limits of Part 0, section 8. */
function fileSetProblems(files, stripped) {
  const problems = [];
  let bytes = 0;
  for (const [path, b] of files) {
    bytes += b.length;
    const problem = entryProblem(path);
    if (problem) problems.push({ path, message: problem });
  }
  const size = sizeProblem(files.size, bytes);
  if (size) problems.push({ path: '', message: size });
  for (const path of stripped.keys()) {
    const deep = folderDepthProblem(path);
    if (deep) { problems.push({ path, message: deep }); break; }
  }
  return problems;
}

/** The files the manifest lists, or null for a file set that is not a package. A manifest that cannot be read lists nothing. */
function listedFiles(files) {
  if (!files.has('manifest.json')) return null;
  let manifest = null;
  try { manifest = parseJson(text(files.get('manifest.json')), 'manifest.json'); } catch { /* the diagnostics say why */ }
  return new Set((Array.isArray(manifest?.files) ? manifest.files : []).filter((f) => typeof f?.path === 'string').map((f) => normalizePath(f.path)));
}

/**
 * The files that may be read, chosen here and nowhere else: never a file a system adds, and in a package only the manifest and
 * what it lists (Part 1, section 1.1), in every version and also for a folder being written.
 */
function readableFiles(files) {
  const listed = listedFiles(files);
  const readable = new Map(), unlisted = new Set();
  for (const [path, b] of files) {
    if (isSystemFile(path)) continue;
    if (!listed || path === 'manifest.json' || listed.has(path)) readable.set(path, b);
    else unlisted.add(path);
  }
  return { readable, unlisted };
}

/**
 * What the reference reader refuses in a package (Part 1, section 1.1), with its rules. `strict`: the files are a finished
 * package (not a folder being written). A hash that differs or a listed file that is missing refuses it; an unlisted file refuses
 * a 0.3 package and is only reported before 0.3 and while writing (it is not read).
 * @returns {Promise<{ refused: {path:string,message:string}[], warnings: {path:string,message:string}[] }>}
 */
async function checkManifest(manifest, files, unlisted, strict) {
  const refused = [...manifestProblems(manifest)], warnings = [];
  for (const f of Array.isArray(manifest?.files) ? manifest.files : []) {
    if (!f || typeof f.path !== 'string' || typeof f.sha256 !== 'string') {
      if (strict) refused.push({ path: 'manifest.json.files', message: 'an entry is { path, sha256 }' });
      continue;
    }
    const problem = pathProblem(f.path);
    if (problem) { refused.push({ path: f.path, message: problem }); continue; }
    if (!strict) continue;
    const b = files.get(normalizePath(f.path));
    if (!b) { refused.push({ path: f.path, message: 'listed in manifest.json but missing' }); continue; }
    const h = await sha256(b);
    if (h && h !== f.sha256.toLowerCase()) refused.push({ path: f.path, message: 'sha256 differs from manifest.json' });
  }
  const found = unlisted.map((path) => ({ path, message: 'file is not listed in manifest.json: it is not read' }));
  (strict && isSince(manifest?.oqf, '0.3') ? refused : warnings).push(...found);
  const paths = [...files.keys()];
  refused.push(...moduleProblems(manifest, { hasFolder: (name) => paths.some((p) => p.startsWith(`${name}/`)), hasFile: (p) => files.has(p), unlisted: strict ? unlisted : [] }));
  return { refused, warnings };
}

/**
 * Build a tariff from files.
 * @param {Map<string, Uint8Array>} files
 * @returns {Promise<{ tariff: object|null, loadErrors: {path:string,message:string}[], packageWarnings: {path:string,message:string}[], cases: object[], media: Map<string, Uint8Array>, files: Map<string, Uint8Array>, isPackage: boolean }>}
 *  `cases`: parsed case documents, `{ file, doc }`.
 */
export async function assemblePackage(filesIn, { checkHashes = true } = {}) {
  const all = stripRoot(filesIn);
  const { readable: files, unlisted } = readableFiles(all); // nothing below reads `all`, but to check the package
  const packageWarnings = [];
  const loadErrors = [];
  const base = { tariff: null, loadErrors, packageWarnings, problems: [], docs: new Map(), cases: [], media: new Map(), files, isPackage: all.has('manifest.json') };
  const refuse = (list) => {
    for (const e of list) {
      loadErrors.push(e);
      base.problems.push({ severity: 'error', blocking: true, file: e.path || 'manifest.json', path: '', rule: 'Part 0, §8 and Part 1, §1.1', title: 'The package cannot be loaded', message: e.path ? `${e.path}: ${e.message}` : e.message, explanation: 'The reference reader refuses this package: a path, a limit or manifest.json breaks a rule of the format. Nothing is evaluated until this is fixed.', snippet: null, location: null });
    }
    return base;
  };
  const early = fileSetProblems(filesIn, all);
  if (early.length) return refuse(early); // nothing is parsed
  const { problems, docs } = diagnoseFiles(files, unlisted); // the files, their JSON syntax and what the tariff names, before anything is built
  base.problems = problems;
  base.docs = docs;
  if (!all.has('tariff.json')) {
    loadErrors.push({ path: '', message: 'no tariff.json found (a package needs tariff.json at its root)' });
    return base;
  }
  const parse = (path) => {
    const b = files.get(path);
    if (!b) throw new LoadError(`${path}: ${unlisted.has(normalizePath(path)) ? 'the file is not listed in manifest.json, it is not read' : 'file not found in the package'}`);
    if (docs.has(path)) return structuredClone(docs.get(path));
    const bad = problems.find((p) => p.file === path && p.title === 'Invalid JSON');
    throw new LoadError(`${path}: ${bad ? bad.message : 'invalid JSON'}`);
  };
  try {
    let manifest = null;
    if (base.isPackage) {
      manifest = parse('manifest.json');
      const root = rootOf(filesIn);
      const outside = [...filesIn.keys()].filter((p) => !p.startsWith(root) && !isSystemFile(p)); // an archive holds nothing else than its package
      const found = await checkManifest(manifest, all, [...unlisted, ...outside], checkHashes);
      packageWarnings.push(...found.warnings);
      if (found.refused.length) return refuse(found.refused);
      // the edition of a dealer inside the package (Part 5, section 8.2): applied, or the package is refused with the number of the rule
      const given = packageEdition({ manifest, paths: [...all.keys()].filter((p) => !isSystemFile(p)), read: parse });
      if (given.problems.length && checkHashes) return refuse(given.problems.map((p) => ({ path: p.path, message: `${p.message} (rule ${p.rule})` })));
      base.edition = given.problems.length ? null : given.edition;
    }
    const tariff = loadTariff(parse('tariff.json'), { readInclude: parse, readTranslation: parse });
    const named = manifest?.tariff, of = tariff.document.tariff;
    if (checkHashes && of && named && (of.id !== named.id || of.version !== named.version)) {
      return refuse([{ path: 'manifest.json.tariff', message: `manifest names '${named.id}' version '${named.version}', tariff.json is '${of.id}' version '${of.version}'` }]);
    }
    base.tariff = tariff;
  } catch (e) {
    if (!(e instanceof LoadError)) loadErrors.push({ path: '', message: e.message });
    else loadErrors.push(...e.errors);
  }
  // a load error the file checks did not already say (a duplicate id between included files, an unreadable include...)
  for (const e of loadErrors) {
    if (problems.some((p) => p.blocking && (e.message.includes(p.message) || (p.file && e.message.startsWith(`${p.file}:`))))) continue;
    problems.push({ severity: 'error', blocking: true, file: e.message.split(':')[0].endsWith('.json') ? e.message.split(':')[0] : 'tariff.json', path: e.path ?? '', rule: '§1', title: 'The package cannot be loaded', message: e.message, explanation: 'The files do not fit together (an include, a catalogue or the manifest). Nothing is evaluated until this is fixed.', snippet: null, location: null });
  }
  // manifest findings are warnings
  for (const w of packageWarnings) problems.push({ severity: 'warning', blocking: false, file: w.path, path: '', rule: '§1.1', title: 'Manifest', message: w.message, explanation: 'manifest.json lists the files of a package with their SHA-256. A published package must match it exactly; while you edit, this is only a warning.', snippet: null, location: null });
  // conformance cases: conformance/*.json (package), or cases.json beside the tariff (an example)
  for (const [p, b] of [...files].sort(([a], [c]) => a.localeCompare(c))) {
    if (!(/^conformance\/[^/]+\.json$/.test(p) || p === 'cases.json')) continue;
    try { const doc = parseJson(text(b), p); if (Array.isArray(doc?.cases)) base.cases.push({ file: p, doc }); } catch { packageWarnings.push({ path: p, message: 'not valid JSON' }); }
  }
  for (const [p, b] of files) if (mimeOf(p) && p !== 'tariff.json') base.media.set(p, b);
  return base;
}

/** Files dropped or picked (File objects, with `webkitRelativePath` for a folder) to a file set; a zip is opened. */
export async function filesFromList(list, readZip) {
  const files = new Map();
  // before anything is read in memory
  const size = sizeProblem(list.length, [...list].reduce((n, f) => n + (f.size ?? 0), 0));
  if (size) throw new Error(size);
  for (const f of list) {
    const rel = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (/\.(zip|oqf)$/i.test(f.name) && list.length === 1) { for (const [p, b] of await readZip(bytes)) files.set(p, b); return files; }
    files.set(rel, bytes);
  }
  // a lone JSON file that is not called tariff.json is the tariff
  if (files.size === 1) { const [[p, b]] = files; if (p.endsWith('.json') && p !== 'tariff.json') return new Map([['tariff.json', b]]); }
  return files;
}

/** Object URLs for the media of a package: path to URL. */
export function mediaUrls(media, makeUrl) {
  const out = new Map();
  for (const [p, b] of media) out.set(p, makeUrl(b, mimeOf(p)));
  return out;
}
