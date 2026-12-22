// plan.js: the planner of Part 4 (sections 6 and 7.5): plan = f(order, package, request). Pure JavaScript: no DOM, no file system, no clock,
// so that it runs in a browser as well as in Node. The package is read beforehand (`package.js`); scripts are run by an injected `runScript`.
//
// The steps, in the order the contract fixes:
//   1 verify the order against the package (F11, Part 2 section 4)   2 build the units   3 select (serves, level, when; annexes)
//   4 dispatcher   5 one entry for each unit, slots evaluated   6 form scripts   7 group (per-piece, merge-identical)
//   8 totals and pagination, documents   9 write the plan in canonical form (RFC 8785)

import { Decimal, checkOrder, evaluateExpression, effectiveDefinition, choiceValues, labelText } from '@openquoteformat/reader/browser';
import { FactoryError } from './errors.js';
import { canonicalJson, planHash } from './canonical.js';
import { buildUnits, unitScope, orderWithoutAmounts } from './units.js';
import { selectUnits, selectAnnexes } from './select.js';
import { orderCell, valueText } from './cells.js';
import { buildEntries, groupEntries, slotsOfScope } from './entries.js';
import { paginate } from './paginate.js';
import { findRow } from './tables.js';
import { checkManifestShape, paperOf } from './shape.js';

/** Step 1: the order is for the package (rule F11), then it passes Part 2 section 4. Nothing is corrected: a refused order stops the planning. */
function verifyOrder(order, pkg, onNote) {
  const head = pkg.tariff.document.tariff;
  const o = order?.tariff ?? {};
  if (o.id !== head.id) throw new FactoryError('tariff-mismatch', `the order is for tariff '${o.id}', the package carries '${head.id}'`, { rule: 'F11' });
  if (o.version !== head.version) throw new FactoryError('tariff-mismatch', `the order is for version '${o.version}' of the tariff, the package carries '${head.version}'`, { rule: 'F11' });
  checkManifestShape(pkg.factory.manifest, head.version); // rule F4: reserved names, perPage, serves/follows, template/design, target.versions
  const target = pkg.factory.manifest.target ?? {};
  if (target.tariff !== head.id) throw new FactoryError('tariff-mismatch', `the factory module targets tariff '${target.tariff}', the package carries '${head.id}'`, { rule: 'F4' });
  if (target.sha256 && pkg.tariffJsonSha256 && target.sha256.toLowerCase() !== pkg.tariffJsonSha256.toLowerCase()) {
    throw new FactoryError('tariff-mismatch', 'target.sha256 of the factory module is not the hash of the tariff.json that the package carries', { rule: 'F4' });
  }
  // the hashes: `contentSha256` of the order decides when it has one, as `checkOrder` says (F11)
  const checked = checkOrder(pkg.tariff, order, { sha256: pkg.tariffSha256, contentSha256: pkg.contentSha256 });
  const hash = checked.issues.find((i) => i.path === 'tariff.sha256' || i.path === 'tariff.contentSha256');
  if (hash) throw new FactoryError('tariff-mismatch', `the order was made for other bytes of the tariff than the package carries: ${hash.path}: ${hash.message}`, { rule: 'F11' });
  for (const note of checked.notes) onNote?.(note);
  if (!checked.ok) throw new FactoryError('order-refused', `the order is refused by Part 2 section 4 (${checked.issues.length} issue(s), first: ${checked.issues[0].path}: ${checked.issues[0].message})`, { issues: checked.issues });
}

/** The request: the language, the date, the number of documents (section 6.5). Defaults come from the manifest; nothing comes from the clock. */
function normaliseRequest(request, manifest) {
  const locale = request?.locale ?? manifest.defaultLocale;
  const allowed = manifest.locales ?? [manifest.defaultLocale];
  if (!allowed.includes(locale) && locale !== manifest.defaultLocale) throw new FactoryError('bad-request', `the language '${locale}' is not one of the languages of the module (${allowed.join(', ')})`);
  const documents = request?.documents ?? manifest.output?.documents ?? 'one';
  if (documents !== 'one' && documents !== 'per-form') throw new FactoryError('bad-request', `documents is 'one' or 'per-form', not '${documents}'`);
  const out = { locale, documents };
  if (request?.generatedOn !== undefined) {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(request.generatedOn)) throw new FactoryError('bad-request', `generatedOn is an ISO date, not '${request.generatedOn}'`);
    out.generatedOn = request.generatedOn;
  }
  return out;
}

/** The paper token of a form (Part 3 section 8.1). */
function paperToken(formDef, design, manifest) {
  const p = paperOf(formDef, design, manifest);
  return `${p.size}-${p.orientation}`;
}

/** The forms in the order of the plan: the order of the manifest, an annex right after the form it follows. */
function planOrder(forms) {
  const out = [];
  const visit = (f) => {
    out.push(f);
    for (const a of forms) if (a.follows === f.id) visit(a);
  };
  for (const f of forms) if (f.follows === undefined) visit(f);
  return out;
}

/**
 * Plan the forms of an order.
 * @param {object} order an order document (Part 2)
 * @param {object} pkg a package read by `loadFactoryPackage` (or built by hand): `{ tariff, tariffSha256?, factory: { manifest, forms, tables, scripts } }`
 * @param {{ locale?: string, generatedOn?: string, documents?: 'one'|'per-form' }} [request]
 * @param {{ runScript?: Function, applyOps?: Function, onNote?: (note: { path: string, message: string }) => void }} [options]
 *   onNote: an information of the check of the order that does not refuse it (the package changed, not what computes).
 *   runScript(script, input, api) -> { ops, log?, error? }: runs a script of the package (section 7). None by default: makePlan is synchronous and knows no interpreter (`createPlanner` of `planner.js` injects the QuickJS sandbox).
 *   applyOps(draft, ops, script, context) -> { rejected: [{ op, reason }], plan? }: applies the operations to the draft plan (in place), checking rights and scope.
 *   `ops.js` is the one to use. Giving runScript without applyOps is an error.
 *   The draft is `{ forms: [ { form, layout, units: [path], entries?: [ { units, cells } ], common? } ] }` with every form of the manifest, in its order;
 *   `context` is `{ units: Set of every unit path, slotsOf(formId) -> slots of its mapping }`.
 *   A script that fails, or a package that declares scripts and gets no runScript, leaves the declarative plan as it was and is recorded with `failed` (section 7.4).
 * @returns {object} the plan, as a JSON object in canonical key order, for reading. Its byte form is `canonicalJson(plan)` (RFC 8785) and its hash is
 *   `planHash(plan)`: write, compare and hash THAT, never `JSON.stringify` of a plan that was edited or rebuilt.
 * @throws {FactoryError} F11 and Part 2 section 4 (before anything is planned), a bad request, a broken package
 */
export function makePlan(order, pkg, request = {}, options = {}) {
  const { runScript, applyOps, onNote } = options;
  if (runScript && typeof applyOps !== 'function') throw new TypeError('makePlan: options.applyOps is required with options.runScript');
  const manifest = pkg.factory.manifest;

  // 1 --- verify
  verifyOrder(order, pkg, onNote);
  const req = normaliseRequest(request, manifest);
  const head = pkg.tariff.document.tariff;

  // 2 --- units
  const units = buildUnits(order, pkg.tariff);
  const byPath = new Map(units.map((u) => [u.path, u]));
  const rank = new Map(units.map((u, i) => [u.path, i]));
  const ctx = {
    order, tariff: pkg.tariff, units, scopes: new Map(), locale: req.locale, defaultLocale: manifest.defaultLocale, locales: manifest.locales,
    tables: new Map(Object.entries(pkg.factory.tables ?? {})),
  };
  const formDefs = manifest.forms;
  const formById = new Map(formDefs.map((f) => [f.id, f]));
  const mappingOf = (id) => {
    const m = pkg.factory.forms?.[id]?.mapping;
    if (!m) throw new FactoryError('package', `form '${id}' has no mapping`, { rule: 'F4' });
    return m;
  };

  // 3 --- select
  const selection = selectUnits(formDefs, units, ctx);
  selectAnnexes(formDefs, units, selection, ctx);

  const draft = {
    forms: formDefs.map((f) => ({ form: f.id, layout: f.layout, units: [...selection.get(f.id).units] })),
  };
  const draftOf = (id) => draft.forms.find((f) => f.form === id);
  const scriptLog = [];

  // scripts: the input and the api of section 7.2
  const rightsOf = (s) => s.rights ?? [];
  const scriptInput = (s) => ({
    factory: '0.3',
    role: s.role,
    ...(s.form !== undefined ? { form: s.form } : {}),
    request: structuredClone(req),
    ...(rightsOf(s).includes('order.read') ? { order: orderWithoutAmounts(order) } : {}),
    units: units.map((u) => ({ path: u.path, product: u.product, range: u.range, line: u.line, mark: u.mark, quantity: u.quantity, ...(u.parent !== null ? { parent: u.parent } : {}), values: { ...u.values }, visible: { ...u.visible } })),
    ...(rightsOf(s).includes('tariff.read') ? { tariff: tariffView(pkg.tariff, req.locale) } : {}),
    plan: structuredClone(draft),
  });
  const api = {
    table(id, key, column = 'code') {
      const t = ctx.tables.get(id);
      if (!t) return null;
      const hit = findRow(t, (t.key ?? []).map((k) => (key?.[k] === undefined ? null : key[k])), Decimal);
      const i = t.columns.findIndex((c) => c.id === column);
      return hit && i >= 0 ? (hit.row[i] ?? null) : null;
    },
    expr(text, unitPath) {
      const u = byPath.get(unitPath);
      if (!u) return null;
      try {
        const v = evaluateExpression(text, unitScope(u, units, ctx.scopes));
        return v instanceof Decimal ? v.toJSON() : v;
      } catch {
        return null;
      }
    },
    label(id, locale = req.locale) {
      return labelOf(pkg.tariff, id, locale, manifest.defaultLocale);
    },
  };
  // what the draft does not hold, for the checks of applyOps: every unit path, the slots of each form
  const applyContext = { units: new Set(units.map((u) => u.path)), slotsOf: (id) => pkg.factory.forms?.[id]?.mapping?.slots ?? null };
  /** Run one script and apply its operations; every script leaves an entry in `scripts[]`. */
  const runOne = (s) => {
    const entry = { script: s.id, ops: 0, rejected: [], log: [] };
    scriptLog.push(entry);
    if (!runScript) {
      entry.log = ['no script runner was given: the script did not run'];
      entry.failed = 'script-failed';
      return;
    }
    let res;
    try {
      res = runScript({ ...s, source: pkg.factory.scripts?.[s.id]?.source }, scriptInput(s), api);
    } catch (e) {
      entry.log = [`the script runner failed: ${String(e?.message ?? e).slice(0, 900)}`];
      entry.failed = 'script-failed';
      return;
    }
    entry.log = (res.log ?? []).slice(0, 100).map((l) => String(l).slice(0, 1000));
    if (res.error) {
      entry.failed = res.error; // the declarative plan is kept as it was (section 7.4)
      return;
    }
    const ops = res.ops ?? [];
    entry.ops = ops.length;
    const applied = applyOps(draft, ops, s, applyContext) ?? {};
    entry.rejected = applied.rejected ?? [];
  };

  // 4 --- dispatcher (plan.route): adds and drops forms for units
  const dispatcher = (manifest.scripts ?? []).find((s) => s.role === 'dispatcher');
  if (dispatcher) {
    const before = new Map(draft.forms.map((f) => [f.form, canonicalJson(f.units)]));
    runOne(dispatcher);
    // an annex follows its form unless the dispatcher set its units itself
    const sel = new Map(draft.forms.map((f) => [f.form, { units: [...f.units] }]));
    selectAnnexes(formDefs, units, sel, ctx, (id) => canonicalJson(draftOf(id).units) !== before.get(id));
    for (const f of draft.forms) f.units = sel.get(f.form).units;
  }
  for (const f of draft.forms) f.units = [...new Set(f.units)].sort((a, b) => rank.get(a) - rank.get(b));
  const kept = formDefs.filter((f) => draftOf(f.id).units.length > 0);

  // 5 --- one entry for each unit, slots evaluated
  const commons = new Map();
  for (const f of kept) {
    const mapping = mappingOf(f.id);
    const d = draftOf(f.id);
    d.entries = buildEntries(f, mapping, d.units.map((p) => byPath.get(p)), ctx);
    const common = {};
    for (const [id, slot] of slotsOfScope(mapping, 'order')) common[id] = orderCell(slot, ctx);
    commons.set(f.id, common);
    d.common = common; // a script may flag a header cell (todo with no unit)
  }

  // 6 --- form scripts (plan.fill), in the order of the forms
  for (const f of kept) {
    const s = (manifest.scripts ?? []).find((x) => x.role === 'form' && x.form === f.id);
    if (s) runOne(s);
  }

  // 7, 8 --- group, then totals and pagination
  const formPlans = planOrder(kept).map((f) => {
    const mapping = mappingOf(f.id);
    const d = draftOf(f.id);
    const entries = groupEntries(f, mapping, d.entries, byPath);
    const sheets = paginate(f, mapping, entries);
    const sel = selection.get(f.id);
    const selected = f.follows !== undefined
      ? { follows: f.follows, ...(f.when !== undefined ? { when: f.when } : {}) }
      : { ...(sel.reason !== null ? { serves: sel.reason } : {}), ...(f.when !== undefined ? { when: f.when } : {}) };
    return {
      form: f.id,
      layout: f.layout,
      paper: paperToken(f, pkg.factory.forms?.[f.id]?.design, manifest),
      units: d.units,
      selected,
      slots: Object.fromEntries(Object.entries(mapping.slots).map(([id, s]) => [id, { type: s.type, scope: s.scope, ...(s.label !== undefined ? { label: s.label } : {}) }])),
      common: commons.get(f.id),
      sheets,
    };
  });
  const documents = req.documents === 'per-form'
    ? formPlans.map((f) => ({ id: f.form, forms: [f.form] }))
    : formPlans.length > 0 ? [{ id: 'all', forms: formPlans.map((f) => f.form) }] : [];

  // unserved units: served by no form that was kept
  const served = new Set(formPlans.flatMap((f) => f.units));
  const unserved = units.filter((u) => !served.has(u.path)).map((u) => ({
    unit: u.path,
    product: u.product,
    // not-selected: a form serves the unit by `serves` and its `when` was false (a unit that a dispatcher dropped is simply served by no form)
    reason: formDefs.some((f) => f.follows === undefined && selection.get(f.id).candidates.includes(u.path) && !selection.get(f.id).units.includes(u.path)) ? 'not-selected' : 'no-form',
  }));

  // the flat list of the cells to complete
  const todoList = [];
  for (const f of formPlans) {
    const add = (cells, unit) => {
      for (const [slot, c] of Object.entries(cells)) if (c.state === 'todo') todoList.push({ form: f.form, ...(unit !== undefined ? { unit } : {}), slot, hint: c.hint, reason: c.reason });
    };
    add(f.common);
    for (const sh of f.sheets) {
      for (const e of sh.entries) add(e.cells, e.units[0]);
      add(sh.totals ?? {});
    }
  }
  const countCells = (f) => Object.keys(f.common).length + f.sheets.reduce((n, sh) => n + sh.entries.reduce((m, e) => m + Object.keys(e.cells).length, 0) + Object.keys(sh.totals ?? {}).length, 0);
  const plan = {
    factory: '0.3',
    order: { id: order.order.id, sha256: planHash(order) },
    package: { tariff: { id: head.id, version: head.version, ...(pkg.tariffSha256 ? { sha256: pkg.tariffSha256 } : {}) }, factory: { id: manifest.id, version: manifest.version } },
    request: req,
    forms: formPlans,
    documents,
    unserved,
    todo: todoList,
    scripts: scriptLog,
    summary: {
      forms: formPlans.length,
      sheets: formPlans.reduce((n, f) => n + f.sheets.length, 0),
      entries: formPlans.reduce((n, f) => n + f.sheets.reduce((m, sh) => m + sh.entries.length, 0), 0),
      cells: formPlans.reduce((n, f) => n + countCells(f), 0),
      todo: todoList.length,
      unserved: unserved.length,
    },
  };
  // 9 --- canonical form: the keys in canonical order, nothing undefined
  return JSON.parse(canonicalJson(plan));
}

/** The tariff without prices, for a script that has `tariff.read` (the object `tariff` of Part 3 section 5.5, reduced to what a form needs). */
function tariffView(tariff, locale) {
  const doc = tariff.document;
  const lang = doc.tariff.defaultLanguage;
  return {
    id: doc.tariff.id,
    version: doc.tariff.version,
    label: labelText(doc.tariff.label ?? doc.tariff.id, locale, lang, 'technical', doc.tariff.languages ?? []),
    ranges: structuredClone(doc.ranges ?? []),
    products: Object.fromEntries(Object.entries(doc.products ?? {}).map(([id, p]) => [id, { label: labelText(p.label ?? id, locale, lang, 'technical', doc.tariff.languages ?? []) }])),
  };
}

/** The label of a product (`pvc_1`) or of a value of a property (`colour.white`), in a language; null when unknown. */
function labelOf(tariff, id, locale, fallback) {
  const doc = tariff.document;
  const lang = doc.tariff.defaultLanguage ?? fallback;
  const langs = doc.tariff.languages ?? [];
  if (doc.products?.[id]) return labelText(doc.products[id].label ?? id, locale, lang, 'technical', langs);
  const [propId, valueId] = String(id).split('.');
  for (const pid of Object.keys(doc.products ?? {})) {
    const prop = effectiveDefinition(tariff, pid).properties.find((p) => p.id === propId);
    if (!prop) continue;
    if (valueId === undefined) return labelText(prop.label ?? propId, locale, lang, 'technical', langs);
    const v = prop.type === 'choice' ? choiceValues(tariff, prop).find((x) => x.id === valueId) : null;
    if (v) return labelText(v.label, locale, lang, 'technical', langs);
  }
  return null;
}

export { planHash, valueText };
