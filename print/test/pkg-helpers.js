// Helpers of the tests that edit a copy of an example package (hashes re-sealed). Not a test file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EXAMPLES } from './support.js';

const tmp = [];
export const mkdir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-review-')); tmp.push(d); return d; };
export const cleanup = () => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); };
export const copyExample = (name) => { const d = path.join(mkdir(), name); fs.cpSync(path.join(EXAMPLES, name), d, { recursive: true }); return d; };
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
/** Writes again the `files` of the package manifest of a copy (the reader refuses a package whose hashes do not match). */
export const seal = (pkg) => {
  const file = path.join(pkg, 'manifest.json'), m = JSON.parse(fs.readFileSync(file, 'utf8')), sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const keep = (m.files ?? []).filter((f) => !f.path.startsWith('print/')).map((f) => f.path);
  m.files = [...keep.map((p) => ({ path: p, sha256: sha(path.join(pkg, p)) })), ...walk(path.join(pkg, 'print')).map((f) => ({ path: path.relative(pkg, f).split(path.sep).join('/'), sha256: sha(f) }))];
  fs.writeFileSync(file, JSON.stringify(m, null, 2)); return pkg;
};
export const manifestOf = (pkg) => JSON.parse(fs.readFileSync(path.join(pkg, 'print/manifest.json'), 'utf8'));
export const writeManifest = (pkg, m) => fs.writeFileSync(path.join(pkg, 'print/manifest.json'), JSON.stringify(m, null, 2));
export const write = (pkg, rel, text) => { const f = path.join(pkg, 'print', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
/** Adds a flow model `id` (folder models/<id>/, template main.liquid, own rights) to a copy, and seals it. */
export function addModel(pkg, id, { template = '{% layout "layouts/flow" %}{% block body %}{% endblock %}', settings = {}, extra = {}, rights = ['tariff.read', 'price.compute'] } = {}) {
  write(pkg, `models/${id}/settings.json`, JSON.stringify({ id, ...settings })); write(pkg, `models/${id}/main.liquid`, template);
  const m = manifestOf(pkg); m.models.push({ id, label: { en: id }, path: `models/${id}/`, template: 'main.liquid', rights, ...extra }); writeManifest(pkg, m); return seal(pkg);
}
