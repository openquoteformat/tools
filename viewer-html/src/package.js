// Assembling a tariff from a list of files (a dropped file, a folder, the entries of a zip, or an embedded example).
// Pure: no DOM. A "file set" is a Map of path (with `/`) to Uint8Array.

import { loadTariff, LoadError } from '../../reader/src/browser.js';
import { diagnoseFiles } from './diagnostics.js';

const dec = new TextDecoder('utf-8');
const text = (b) => dec.decode(b);

/** Drop the folder name every file of a dropped folder or a zip may share (`my-tariff/tariff.json`). */
export function stripRoot(files) {
  const paths = [...files.keys()];
  const tariffs = paths.filter((p) => p === 'tariff.json' || p.endsWith('/tariff.json'));
  if (!tariffs.length) return files;
  const root = tariffs.sort((a, b) => a.length - b.length)[0].slice(0, -'tariff.json'.length); // the shallowest tariff.json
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

/**
 * Build a tariff from files.
 * @param {Map<string, Uint8Array>} files
 * @returns {Promise<{ tariff: object|null, loadErrors: {path:string,message:string}[], packageWarnings: {path:string,message:string}[], cases: object[], media: Map<string, Uint8Array>, files: Map<string, Uint8Array>, isPackage: boolean }>}
 *  `cases`: parsed case documents, `{ file, doc }`.
 */
export async function assemblePackage(filesIn, { checkHashes = true } = {}) {
  const files = stripRoot(filesIn);
  const packageWarnings = [];
  const loadErrors = [];
  const { problems, docs } = diagnoseFiles(files); // the files, their JSON syntax and what the tariff names, before anything is built
  const base = { tariff: null, loadErrors, packageWarnings, problems, docs, cases: [], media: new Map(), files, isPackage: files.has('manifest.json') };
  const rootBytes = files.get('tariff.json');
  if (!rootBytes) {
    loadErrors.push({ path: '', message: 'no tariff.json found (a package needs tariff.json at its root)' });
    return base;
  }
  const parse = (path) => {
    const b = files.get(path);
    if (!b) throw new LoadError(`${path}: file not found in the package`);
    if (docs.has(path)) return structuredClone(docs.get(path));
    const bad = problems.find((p) => p.file === path && p.title === 'Invalid JSON');
    throw new LoadError(`${path}: ${bad ? bad.message : 'invalid JSON'}`);
  };
  try {
    // integrity of a package: every file listed in manifest.json must match its hash
    if (base.isPackage && checkHashes) {
      const manifest = parse('manifest.json');
      const listed = new Set();
      for (const f of Array.isArray(manifest.files) ? manifest.files : []) {
        if (!f || typeof f.path !== 'string') continue;
        listed.add(f.path);
        const b = files.get(f.path);
        if (!b) { packageWarnings.push({ path: f.path, message: 'listed in manifest.json but missing' }); continue; }
        const h = await sha256(b);
        if (h && typeof f.sha256 === 'string' && h !== f.sha256.toLowerCase()) packageWarnings.push({ path: f.path, message: 'sha256 differs from manifest.json' });
      }
      for (const p of files.keys()) if (p !== 'manifest.json' && !listed.has(p)) packageWarnings.push({ path: p, message: 'file is not listed in manifest.json' });
    }
    base.tariff = loadTariff(parse('tariff.json'), { readInclude: parse, readTranslation: parse });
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
    try { const doc = JSON.parse(text(b)); if (Array.isArray(doc?.cases)) base.cases.push({ file: p, doc }); } catch { packageWarnings.push({ path: p, message: 'not valid JSON' }); }
  }
  for (const [p, b] of files) if (mimeOf(p) && p !== 'tariff.json') base.media.set(p, b);
  return base;
}

/** Files dropped or picked (File objects, with `webkitRelativePath` for a folder) to a file set; a zip is opened. */
export async function filesFromList(list, readZip) {
  const files = new Map();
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
