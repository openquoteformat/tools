// shape.js: what the planner needs of a factory manifest before it plans (rule F4 of Part 4 section 12), and the names that 0.3 reserves (section 13).
// Pure: no node: import. The full shape of every file is the business of the schemas (`loadFactoryPackage` runs them when it finds them).

import { FactoryError } from './errors.js';

const bad = (message) => new FactoryError('package', message, { rule: 'F4' });

/** Compares dotted numeric versions ("2026.1" < "2026.10" < "2027"). */
const cmp = (a, b) => {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
};

/** Is `version` in a range such as `>=2026.1 <2027` (comparators >=, >, <=, <, =, separated by spaces)? The same range as Part 3 section 3.1. */
export function inRange(version, range) {
  return String(range).trim().split(/\s+/).every((c) => {
    const m = c.match(/^(>=|<=|>|<|=)?(.+)$/);
    const r = cmp(version, m[2]);
    return { '>=': r >= 0, '<=': r <= 0, '>': r > 0, '<': r < 0, '=': r === 0, undefined: r === 0 }[m[1]];
  });
}

/**
 * Refuse a factory manifest that breaks rule F4 or uses a name that 0.3 reserves: `writers` and `send` in the manifest, `group` on a form,
 * the script role `item`; a table without `perPage` or a sheet with one; both or neither of `serves` and `follows`, of `template` and `design`;
 * an unknown layout, entries mode or script role; a tariff version outside `target.versions`.
 * @param {any} manifest the factory manifest
 * @param {string} [tariffVersion] the version of the tariff of the package
 * @throws {FactoryError} rule F4
 */
export function checkManifestShape(manifest, tariffVersion) {
  for (const k of ['writers', 'send']) if (k in manifest) throw bad(`the member '${k}' is reserved in 0.3 and is refused (Part 4 section 13)`);
  const ids = new Set();
  for (const f of manifest.forms ?? []) {
    const at = `form '${f.id}'`;
    if ('group' in f) throw bad(`${at}: the member 'group' is reserved in 0.3 and is refused (Part 4 section 13)`);
    if (ids.has(f.id)) throw bad(`${at}: the id is used twice`);
    ids.add(f.id);
    if (f.layout !== 'table' && f.layout !== 'sheet') throw bad(`${at}: the layout is 'table' or 'sheet', not '${f.layout}'`);
    const mode = f.entries?.mode ?? 'per-unit';
    if (!['per-unit', 'per-piece', 'merge-identical'].includes(mode)) throw bad(`${at}: unknown entries mode '${mode}'`);
    const perPage = f.entries?.perPage;
    if (f.layout === 'table' && !(Number.isInteger(perPage) && perPage >= 1)) throw bad(`${at}: a table form has entries.perPage, an integer of at least 1`);
    if (f.layout === 'sheet' && perPage !== undefined) throw bad(`${at}: a sheet form has no entries.perPage`);
    if ((f.serves === undefined) === (f.follows === undefined)) throw bad(`${at}: it has exactly one of 'serves' and 'follows'`);
    if ((f.design === undefined) === (f.template === undefined)) throw bad(`${at}: it has exactly one of 'design' and 'template'`);
  }
  const roles = new Map();
  for (const s of manifest.scripts ?? []) {
    if (s.role === 'item') throw bad(`script '${s.id}': the role 'item' is reserved in 0.3 and is refused (Part 4 section 13)`);
    if (s.role !== 'dispatcher' && s.role !== 'form') throw bad(`script '${s.id}': unknown role '${s.role}'`);
    const key = s.role === 'dispatcher' ? 'dispatcher' : `form ${s.form}`;
    if (roles.has(key)) throw bad(`there is more than one script for '${key}'`);
    roles.set(key, s.id);
  }
  const versions = manifest.target?.versions;
  if (versions !== undefined && tariffVersion !== undefined && !inRange(tariffVersion, versions)) {
    throw bad(`the version ${tariffVersion} of the tariff is not in target.versions '${versions}'`);
  }
}

/**
 * The paper of a form (section 3.5): each member from the first of the form's `page`, the `paper` of its design and the `page` of the module
 * that gives it, then A4 portrait (the margin of 10 mm is that of the layout model).
 */
export function paperOf(formDef, design, manifest) {
  const sources = [formDef.page, design?.paper, manifest.page];
  const first = (member) => sources.map((p) => p?.[member]).find((v) => v !== undefined);
  return { size: first('size') ?? 'A4', orientation: first('orientation') ?? 'portrait', margin: first('margin') };
}
