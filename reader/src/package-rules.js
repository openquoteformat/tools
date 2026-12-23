// The rules about the files of a package (Part 1 section 1.1, Part 0 section 8), without a file system: the Node loader reads
// them from a folder, a viewer from the entries of an archive. Browser-safe.

import { isKnownVersion, VERSION_NAMES } from './definition.js';
import { LIMITS } from './limits.js';

/** Why a path written in a package is not allowed, or null. It is relative, with `/`, and never leaves the package. */
export function pathProblem(rel) {
  if (typeof rel !== 'string' || rel === '' || rel.startsWith('/') || rel.includes('\\') || /^[A-Za-z]:/.test(rel)) return `invalid path '${rel}'`;
  if (rel.split('/').includes('..')) return `path '${rel}' leaves the package`;
  return null;
}

/** A listed path in the form the files of a package have: `./a//b` is `a/b`. */
export const normalizePath = (path) => path.split('/').filter((s) => s !== '' && s !== '.').join('/');

/** A file an operating system adds by itself: a package may hold it without listing it, and it is never read. `.` and `..` are not hidden names. */
export const isSystemFile = (path) => path.split('/').some((s) => s.startsWith('.') && s !== '.' && s !== '..') || ['Thumbs.db', 'desktop.ini'].includes(path.split('/').pop());

/** A name a system would read as another one (Windows drops dots and spaces at the end of a name). */
const bare = (segment) => segment.replace(/[. ]+$/, '');

/** Why the name of a file of an archive or of a file set is not allowed, or null: no empty, `.` or `..` segment. */
export function entryProblem(path) {
  return pathProblem(path) ?? (path.split('/').some((s) => bare(s) === '') ? `invalid path '${path}': a segment is empty, or only dots and spaces` : null);
}

/** Two entries with the same key are written to the same file by some systems: case, Unicode form, dots and spaces at the end. */
export const fileKey = (path) => path.normalize('NFC').toLowerCase().split('/').map(bare).join('/');

/** Why a file of a package is over a limit of depth, or null: `a/b/c` is two nested folders. */
export const folderDepthProblem = (path) => (path.split('/').length - 1 > LIMITS.depth ? `a path is over the limit of ${LIMITS.depth} nested folders: ${path.slice(0, 80)}...` : null);

/** Why a number of files or of bytes is over a limit, or null. */
export function sizeProblem(files, bytes) {
  if (files > LIMITS.files) return `the package is over the limit of ${LIMITS.files} files`;
  if (bytes > LIMITS.bytes) return `the package is over the limit of ${LIMITS.bytes} bytes`;
  return null;
}

/** The members a manifest needs, and its version. @returns {{path: string, message: string}[]} */
export function manifestProblems(manifest) {
  const bad = [];
  if (typeof manifest?.oqf !== 'string') bad.push({ path: 'manifest.json.oqf', message: 'missing specification version' });
  else if (!isKnownVersion(manifest.oqf)) bad.push({ path: 'manifest.json.oqf', message: `unknown specification version '${manifest.oqf}': this reader reads ${VERSION_NAMES}` });
  if (typeof manifest?.tariff?.id !== 'string') bad.push({ path: 'manifest.json.tariff.id', message: 'missing tariff id' });
  if (typeof manifest?.tariff?.version !== 'string') bad.push({ path: 'manifest.json.tariff.version', message: 'missing tariff version' });
  if (!Array.isArray(manifest?.files)) bad.push({ path: 'manifest.json.files', message: 'files must be an array of { path, sha256 }' });
  return bad;
}

/**
 * Modules and their folders (section 1.1): `modules` lists each module once; the folder is there if and only if the module is
 * declared; its files are listed. A 0.1 package is read as before.
 * @param {{ hasFolder: (name: string) => boolean, hasFile: (path: string) => boolean, unlisted: string[] }} files
 * @returns {{path: string, message: string}[]}
 */
export function moduleProblems(manifest, { hasFolder, hasFile, unlisted }) {
  if (manifest.oqf === '0.1') return [];
  const problems = [], modules = manifest.modules;
  if (modules !== undefined && (!Array.isArray(modules) || modules.some((m) => typeof m !== 'string'))) problems.push({ path: 'manifest.json.modules', message: 'modules must be an array of module names' });
  else if (Array.isArray(modules)) for (const m of new Set(modules)) if (modules.indexOf(m) !== modules.lastIndexOf(m)) problems.push({ path: 'manifest.json.modules', message: `the module "${m}" is listed more than once` });
  // `edition` (Part 5) is the module of a dealer: it may be added to a package of any version that has `modules`
  for (const [name, file] of [['print', 'print/manifest.json'], ...(manifest.oqf === '0.2' ? [] : [['factory', 'factory/manifest.json']]), ['edition', 'edition/edition.json']]) {
    const declared = Array.isArray(modules) && modules.includes(name);
    if (hasFolder(name) && !declared) problems.push({ path: 'manifest.json.modules', message: `the package has a folder ${name}/ and does not list "${name}" in modules` });
    if (declared && !hasFile(file)) problems.push({ path: file, message: `the package lists "${name}" in modules and has no ${file}` });
    for (const path of unlisted) if (path.startsWith(`${name}/`)) problems.push({ path, message: `a file of ${name}/ must be listed in manifest.json files` });
  }
  return problems;
}
