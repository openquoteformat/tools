// package.js: read a package folder (Node): the tariff, the package manifest with its hashes (rule F1), the factory manifest, the forms, the tables, the scripts.
// The planner (`plan.js`) takes the object this returns and reads no file.

import fs from 'node:fs';
import path from 'node:path';
import { loadTariff, tariffContentSha256 } from '@openquoteformat/reader';
import { sha256HexSync } from '@openquoteformat/reader/browser';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { FactoryError } from './errors.js';
import { checkManifestShape } from './shape.js';
import { isOrderPath } from './names.js';

const require = createRequire(import.meta.url);

/** The rule of the reader for the files that an operating system adds (Part 1 section 1.1), taken from its module so that there is one rule. */
export const { isSystemFile, normalizePath } = await import(new URL('package-rules.js', import.meta.resolve('@openquoteformat/reader')));

/** The files of the manifest of a package: the only ones that are read. */
export const listedFiles = (manifest) => new Set((manifest.files ?? []).map((f) => normalizePath(f.path)));

/**
 * The validators of the 0.3 schemas of Part 4. The schemas are the copies bundled in `schemas/` of this package, unless `options.schemas` or the
 * environment variable OQF_SCHEMAS names another folder. A folder that does not exist, or an ajv that cannot be loaded, is an error: nothing is skipped
 * silently. `schemas: false` (explicit) turns the validation off.
 */
function schemaValidators(schemas) {
  if (schemas === false) return null;
  const given = schemas ?? process.env.OQF_SCHEMAS;
  const dir = given ?? fileURLToPath(new URL('../schemas/', import.meta.url));
  if (!fs.existsSync(dir)) throw new FactoryError('package', `the folder of schemas '${dir}' does not exist`);
  let Ajv2020;
  try {
    Ajv2020 = require('ajv/dist/2020.js');
  } catch (e) {
    throw new FactoryError('package', `ajv cannot be loaded, so the schemas cannot be run (${e.message}); pass { schemas: false } to load without them`);
  }
  const ajv = new Ajv2020({ strict: true, allowUnionTypes: true, allErrors: true });
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.schema.json'))) ajv.addSchema(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  return (name, doc, where) => {
    const v = ajv.getSchema(`https://openquoteformat.github.io/spec/schemas/0.3/${name}.schema.json`);
    if (v && !v(doc)) {
      const issues = v.errors.map((e) => `${e.instancePath || '/'} ${e.message}`);
      throw new FactoryError('package', `${where} does not match ${name}.schema.json: ${issues.slice(0, 3).join('; ')}`, { rule: 'F4', issues });
    }
  };
}

const sha256 = (bytes) => sha256HexSync(new Uint8Array(bytes));
const readJson = (file, what) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new FactoryError('package', `${what} cannot be read: ${e.message}`);
  }
};

/** Rule F2: a path of `factory/` is relative, has no `..`, and no address of another place. */
function checkPath(p, where) {
  if (typeof p !== 'string' || p === '' || p.startsWith('/') || p.startsWith('\\') || p.split(/[\\/]/).includes('..') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(p) || p.startsWith('//')) {
    throw new FactoryError('package', `${where}: the path '${p}' is not a path inside the package`, { rule: 'F2' });
  }
  return p;
}

/**
 * A symbolic link can point outside the package: it is refused before any file is read, so that nothing of its target reaches a message or a form (rule F2).
 */
function refuseLinks(root, dir = root) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) throw new FactoryError('package', `'${path.relative(root, full).split(path.sep).join('/')}' is a symbolic link, which is not allowed in a package`, { rule: 'F2' });
    if (e.isDirectory()) refuseLinks(root, full);
  }
}

/** Every file under a folder, as paths relative to `root` with `/`. */
function walk(root, dir = root) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(root, full) : [path.relative(root, full).split(path.sep).join('/')];
  });
}

/**
 * Read a package folder. The hashes of the package manifest are verified (rule F1), the paths are checked (rule F2).
 * @param {string} dir the folder of the package: `manifest.json`, `tariff.json`, `factory/`
 * @param {{ schemas?: string|false }} [options] where the 0.3 schemas are (`false`: do not validate against them; the reserved names and rule F4 are checked anyway)
 * @returns {{ dir: string, manifest: object, tariff: object, tariffSha256: string, tariffJsonSha256: string, contentSha256: string, factory: { manifest: object, forms: Record<string, object>, tables: Record<string, object>, scripts: Record<string, object> } }}
 * @throws {FactoryError} the package is not valid: a hash that does not match, a file that is not listed, a path that leaves the package
 */
export function loadFactoryPackage(dir, options = {}) {
  const manifestFile = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestFile)) throw new FactoryError('package', `${manifestFile} does not exist: a package has a manifest.json`);
  refuseLinks(dir);
  const manifestBytes = fs.readFileSync(manifestFile);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (!Array.isArray(manifest.modules) || !manifest.modules.includes('factory')) throw new FactoryError('package', "the package manifest does not list 'factory' in modules", { rule: 'F1' });

  // F1: every file listed has its hash; every file of factory/ is listed
  const listed = new Map((manifest.files ?? []).map((f) => [checkPath(f.path, 'manifest.json files'), f.sha256]));
  for (const [file, hash] of listed) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) throw new FactoryError('package', `the file '${file}' is listed in the manifest and is missing`, { rule: 'F1' });
    if (sha256(fs.readFileSync(full)).toLowerCase() !== String(hash).toLowerCase()) throw new FactoryError('package', `the hash of '${file}' is not the one of the manifest`, { rule: 'F1' });
  }
  const factoryDir = path.join(dir, 'factory');
  if (!fs.existsSync(factoryDir)) throw new FactoryError('package', "the package lists 'factory' in modules and has no factory/ folder", { rule: 'F1' });
  for (const file of walk(dir).filter((f) => f.startsWith('factory/') && !isSystemFile(f))) {
    if (!listed.has(file)) throw new FactoryError('package', `the file '${file}' of factory/ is not listed in the manifest`, { rule: 'F1' });
  }

  const tariffFile = path.join(dir, 'tariff.json');
  const tariff = loadTariff(tariffFile);
  const fm = readJson(path.join(factoryDir, 'manifest.json'), 'factory/manifest.json');
  if (!['0.3', '0.4'].includes(fm.factory)) throw new FactoryError('package', `factory/manifest.json is for version '${fm.factory}', this reader knows '0.3' and '0.4'`);
  if (fm.target?.tariff !== tariff.document.tariff.id) throw new FactoryError('package', `the factory module targets tariff '${fm.target?.tariff}', the package carries '${tariff.document.tariff.id}'`, { rule: 'F4' });

  // F2 first: a path that leaves the package is named as such, not as a schema error
  for (const f of fm.forms ?? []) for (const k of ['path', 'mapping', 'design', 'template', 'settings']) if (f[k] !== undefined) checkPath(f[k], `form '${f.id}' ${k}`);
  for (const t of fm.tables ?? []) checkPath(t.path, `table '${t.id}' path`);
  // F1: `uses.print` names files of print/ that are listed (with their hash) in the manifest, and `print` is a module of the package
  for (const rel of fm.uses?.print ?? []) {
    checkPath(rel, 'uses.print');
    if (!manifest.modules.includes('print')) throw new FactoryError('package', `uses.print names '${rel}' but the package manifest does not list 'print' in modules`, { rule: 'F1' });
    if (!listed.has(`print/${rel}`)) throw new FactoryError('package', `uses.print: 'print/${rel}' is not listed in the manifest of the package`, { rule: 'F1' });
  }
  for (const sc of fm.scripts ?? []) checkPath(sc.path, `script '${sc.id}' path`);
  // the reserved names and rule F4 with clear messages, then the schemas
  checkManifestShape(fm, tariff.document.tariff.version);
  const validate = schemaValidators(options.schemas);
  validate?.('factory-manifest', fm, 'factory/manifest.json');

  /** The path of a file of factory/ that is read: it is listed. A system file is not listed, so naming it does not make it readable. */
  const known = listedFiles(manifest);
  const file = (...parts) => {
    const rel = normalizePath(path.posix.join('factory', ...parts));
    if (!known.has(rel)) throw new FactoryError('package', `the file '${rel}' is not listed in the manifest, it is not read`, { rule: 'F1' });
    return path.join(dir, rel);
  };

  const forms = {};
  for (const f of fm.forms) {
    const base = checkPath(f.path, `form '${f.id}' path`);
    const read = (rel) => file(base, checkPath(rel, `form '${f.id}'`));
    forms[f.id] = {
      mapping: readJson(read(f.mapping), `the mapping of form '${f.id}'`),
      ...(f.design !== undefined ? { design: readJson(read(f.design), `the design of form '${f.id}'`) } : {}),
      ...(f.template !== undefined ? { template: fs.readFileSync(read(f.template), 'utf8') } : {}),
    };
    // F10 before the schema, which would report the same path as a shape error
    for (const [id, slot] of Object.entries(forms[f.id].mapping.slots ?? {})) {
      const p = slot?.from?.order;
      if (p !== undefined && !isOrderPath(p)) throw new FactoryError('package', `the slot '${id}' of form '${f.id}' reads '${p}', which is not one of the order paths a form may read`, { rule: 'F10' });
    }
    validate?.('factory-mapping', forms[f.id].mapping, `the mapping of form '${f.id}'`);
    if (forms[f.id].design) validate?.('factory-design', forms[f.id].design, `the design of form '${f.id}'`);
    const settingsName = f.settings ?? 'settings.json';
    const settings = fs.existsSync(path.join(factoryDir, base, settingsName)) ? file(base, settingsName) : null;
    if (settings) forms[f.id].settings = readJson(settings, `the settings of form '${f.id}'`);
  }
  const tables = {};
  for (const t of fm.tables ?? []) tables[t.id] = readJson(file(checkPath(t.path, `table '${t.id}' path`)), `the table '${t.id}'`);
  for (const [id, t] of Object.entries(tables)) validate?.('factory-table', t, `the table '${id}'`);
  const scripts = {};
  for (const s of fm.scripts ?? []) scripts[s.id] = { source: fs.readFileSync(file(checkPath(s.path, `script '${s.id}' path`)), 'utf8') };

  // the reader refuses the whole package for what Part 1 section 1.1 says (a file that is not listed, a link), and gives the hash of what computes
  let contentSha256;
  try {
    contentSha256 = tariffContentSha256(dir);
  } catch (e) {
    throw new FactoryError('package', [e.message, ...(e.issues ?? []).slice(0, 3).map((i) => `${i.path}: ${i.message}`)].join('; '));
  }
  const tariffJsonSha256 = sha256(fs.readFileSync(tariffFile));

  return { dir, manifest, tariff, tariffSha256: sha256(manifestBytes), tariffJsonSha256, contentSha256, factory: { manifest: fm, forms, tables, scripts } };
}
