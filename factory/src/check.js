// check.js: the check of Part 4 section 11 (steps 1 to 9, the report, the verdict). It composes the planner, the renderer's output and the validator; it does not plan or draw
// anything by itself. Steps 1 to 5 work on the plan; steps 6 to 9 read the HTML and the PDF (pdf-lib for pages and fields, Poppler for the text).
//   1 order (F11, Part 2 section 4)   2 replay of the plan (F9), scripts run twice   3 replay of the origins   4 coverage and conservation   5 signals
//   6 pages   7 fields of the PDF   8 hashes and resources (F1, F2)   9 errors.
// A violation is listed with the number of its rule in `violations`.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Decimal, evaluateExpression, sha256HexSync } from '@openquoteformat/reader/browser';
import { paperFormat } from '@openquoteformat/print';
import { loadPdf } from '@openquoteformat/print/pdfdoc';
import { unmarkedAmounts } from '@openquoteformat/print/validate';
import { remoteResources, blockedByRendering } from '@openquoteformat/print/check';
import { FactoryError } from './errors.js';
import { isSystemFile } from './package.js';
import { canonicalJson, planHash, comparableCell, comparablePlan } from './canonical.js';
import { createPlanner } from './planner.js';
import { buildUnits, unitScope } from './units.js';
import { entryCell, orderCell, valueText } from './cells.js';
import { mergeCells, slotsOfScope } from './entries.js';
import { total } from './paginate.js';
import { validateFactory, remoteReferences, collectSources, drawnSlotIds, AMOUNT } from './rules.js';

/** A list of differences between two JSON values: `[{ path, expected, found }]`, at most `max`. */
function diff(a, b, at = '', out = [], max = 50) {
  if (out.length >= max) return out;
  if (canonicalJson(a) === canonicalJson(b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], `${at}/${k}`, out, max);
    return out;
  }
  out.push({ path: at || '/', expected: a === undefined ? null : a, found: b === undefined ? null : b });
  return out;
}

const sha = (file) => sha256HexSync(new Uint8Array(fs.readFileSync(file)));

/** Step 8, hashes: every file of the package manifest is on disk with its hash, and every file of factory/ is listed (rule F1). */
function checkHashes(pkg, report) {
  if (!pkg.dir) return;
  const manifestFile = path.join(pkg.dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const listed = new Set();
  for (const f of manifest.files ?? []) {
    listed.add(f.path);
    report.hashes.checked++;
    const file = path.join(pkg.dir, f.path);
    if (!fs.existsSync(file)) report.hashes.bad.push({ rule: 'F1', path: f.path, reason: 'missing' });
    else if (sha(file).toLowerCase() !== String(f.sha256).toLowerCase()) report.hashes.bad.push({ rule: 'F1', path: f.path, reason: 'the hash is not the one of the manifest' });
  }
  const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.relative(pkg.dir, path.join(dir, e.name)).split(path.sep).join('/')])) : []);
  for (const f of walk(path.join(pkg.dir, 'factory'))) if (!listed.has(f) && !isSystemFile(f)) report.hashes.bad.push({ rule: 'F1', path: f, reason: 'not listed in the manifest' });
}

/** Step 3: every cell is rebuilt from its origin. A merged slot is rebuilt by recomputing the cell of each unit of the entry and applying the merge rule of the slot. */
function replayOrigins(plan, order, pkg, report) {
  const manifest = pkg.factory.manifest;
  const units = buildUnits(order, pkg.tariff);
  const byPath = new Map(units.map((u) => [u.path, u]));
  const ctx = {
    order, tariff: pkg.tariff, units, scopes: new Map(), locale: plan.request.locale, defaultLocale: manifest.defaultLocale, locales: manifest.locales,
    tables: new Map(Object.entries(pkg.factory.tables ?? {})),
  };
  const bad = (m) => report.origins.mismatches.push({ rule: 'F9', ...m });
  const scriptOk = (form, cell, where) => {
    const o = cell.origin;
    const decl = (manifest.scripts ?? []).find((s) => s.id === o.script);
    const ran = plan.scripts.find((s) => s.script === o.script);
    if (!decl || !ran || decl.role !== 'form' || decl.form !== form || !(decl.rights ?? []).includes('plan.fill') || !(o.op < ran.ops)) bad({ ...where, reason: 'a script origin that is not an operation within the rights of a script of this form' });
  };
  for (const f of plan.forms) {
    const def = (manifest.forms ?? []).find((x) => x.id === f.form);
    const mapping = pkg.factory.forms?.[f.form]?.mapping;
    if (!def || !mapping) { bad({ form: f.form, reason: 'the plan has a form that the package does not have' }); continue; }
    const check = (cell, expected, where, combined = false) => {
      report.origins.checked++;
      if (cell === undefined) return bad({ ...where, reason: 'missing cell' });
      if (cell.origin?.kind === 'script') return scriptOk(f.form, cell, where);
      if (canonicalJson(comparableCell(cell)) !== canonicalJson(comparableCell(expected))) bad({ ...where, reason: 'the cell is not the one rebuilt from its origin', expected, found: cell });
      // the expression of a calc origin, evaluated again in the scope of its unit, gives the value (`inputs` is not compared). A value joined or
      // added over several units is not the one of an expression: the comparison above has recomputed it.
      if (!combined && cell.state === 'filled' && cell.origin?.kind === 'calc') {
        const unit = byPath.get(cell.origin.unit);
        const view = unit && def.entries?.mode === 'per-piece' ? { ...unit, quantity: 1 } : unit;
        let v = null;
        try { if (view) v = evaluateExpression(cell.origin.expr, unitScope(view, units, new Map())); } catch { /* not replayable */ }
        const want = typeof cell.value === 'boolean' ? v === true : valueText(v);
        if (want !== cell.value) bad({ ...where, reason: 'the expression evaluated again in the scope of the unit does not give the value', expected: want, found: cell.value });
      }
    };
    for (const [id, slot] of slotsOfScope(mapping, 'order')) check(f.common?.[id], orderCell(slot, ctx), { form: f.form, slot: id, scope: 'common' });
    for (const sheet of f.sheets) {
      for (const e of sheet.entries) {
        const list = e.units.map((p) => byPath.get(p));
        if (list.some((u) => u === undefined)) { bad({ form: f.form, sheet: sheet.n, units: e.units, reason: 'an entry names a unit the order does not have' }); continue; }
        for (const [id, slot] of slotsOfScope(mapping, 'entry')) {
          const cells = list.map((u) => entryCell(slot, def.entries?.mode === 'per-piece' ? { ...u, quantity: 1 } : u, ctx));
          const expected = list.length === 1 ? cells[0] : mergeCells(slot.merge ?? 'identity', cells, e.units);
          check(e.cells[id], expected, { form: f.form, sheet: sheet.n, units: e.units, slot: id }, list.length > 1 && ['join', 'sum'].includes(slot.merge));
        }
      }
      // totals: over the form on the last page, over the sheet on each page
      for (const [id, slot] of Object.entries(mapping.slots).filter(([, s]) => s.scope === 'total')) {
        const aggregate = 'sum' in slot.from ? 'sum' : 'count';
        const over = slot.from.over ?? 'form';
        const last = sheet.n === sheet.of;
        const expected = over === 'sheet' ? total(aggregate, slot.from[aggregate], 'sheet', sheet.entries) : last ? total(aggregate, slot.from[aggregate], 'form', f.sheets.flatMap((s) => s.entries)) : undefined;
        if (expected === undefined) { if (sheet.totals?.[id] !== undefined) bad({ form: f.form, sheet: sheet.n, slot: id, reason: 'a total on a page that does not carry it' }); continue; }
        check(sheet.totals?.[id], expected, { form: f.form, sheet: sheet.n, slot: id, scope: 'totals' });
      }
    }
  }
  return units;
}

/** Step 4: coverage and conservation. */
function checkCoverage(plan, units, pkg, report) {
  const manifest = pkg.factory.manifest;
  const served = new Set(plan.forms.flatMap((f) => f.units));
  const listed = new Set(plan.unserved.map((u) => u.unit));
  report.coverage.units = units.length;
  report.coverage.served = units.filter((u) => served.has(u.path)).length;
  report.coverage.unserved = plan.unserved;
  report.coverage.lost = units.filter((u) => !served.has(u.path) && !listed.has(u.path)).map((u) => u.path);
  const byPath = new Map(units.map((u) => [u.path, u]));
  for (const f of plan.forms) {
    const def = (manifest.forms ?? []).find((x) => x.id === f.form);
    const mapping = pkg.factory.forms?.[f.form]?.mapping;
    if (!def || !mapping) continue;
    for (const [id] of slotsOfScope(mapping, 'entry').filter(([, s]) => s.from?.item === 'quantity')) {
      const found = f.sheets.flatMap((s) => s.entries).map((e) => Decimal.tryFrom(e.cells[id]?.value)).filter((d) => d !== null).reduce((a, b) => a.add(b), new Decimal(0n));
      const want = f.units.map((p) => byPath.get(p)).filter(Boolean).reduce((a, u) => a.add(new Decimal(BigInt(def.entries?.mode === 'per-piece' ? Math.max(1, Math.floor(u.quantity)) : Math.round(u.quantity)))), new Decimal(0n));
      if (!found.eq(want)) report.coverage.quantities.mismatches.push({ rule: 'F9', form: f.form, slot: id, expected: want.toString(), found: found.toString() });
    }
    if (f.selected?.follows !== undefined && !plan.forms.some((x) => x.form === f.selected.follows)) report.coverage.lost.push(`annex ${f.form} follows ${f.selected.follows}, which is not in the plan`);
  }
}

/** Reads a PDF: its pages (sizes in mm) and its fields (name, type, value). */
async function readPdf(file) {
  const doc = await loadPdf(fs.readFileSync(file));
  const sizes = doc.getPages().map((p) => { const { width, height } = p.getSize(); return [Math.round((width / 72) * 25.4), Math.round((height / 72) * 25.4)]; });
  const fields = doc.getForm().getFields().map((f) => {
    const type = f.constructor.name.replace('PDF', '');
    return { name: f.getName(), type, ...(type === 'TextField' ? { value: f.getText() ?? '' } : {}), ...(type === 'CheckBox' ? { checked: f.isChecked() } : {}), ...(type === 'RadioGroup' ? { selected: f.getSelected() ?? null } : {}) };
  });
  const attached = doc.getAttachments().find((a) => a.name === 'oqf-plan.json');
  return { sizes, fields, plan: attached ? new TextDecoder().decode(attached.data) : null };
}

/** The fields that the plan expects in the PDF of one document: a name, a type and an initial value for every cell drawn (a slot `unused` has no field), and the blank lines. */
function expectedFields(plan, pkg, docForms) {
  const out = new Map();
  const sources = collectSources(pkg);
  for (const id of docForms) {
    const shown = drawnSlotIds(pkg, id, sources); // a slot declared and not drawn is a warning (F12) and has no field
    const f = plan.forms.find((x) => x.form === id);
    const slots = pkg.factory.forms?.[id]?.mapping?.slots ?? {};
    const drawn = (s) => slots[s] && slots[s].unused !== true && shown.has(s);
    const put = (name, slot, cell) => {
      const type = slots[slot].type;
      const filled = cell?.state === 'filled';
      out.set(name, type === 'check' ? { type: 'CheckBox', checked: filled && cell.value === true } : type === 'choice' ? { type: 'RadioGroup', selected: filled ? String(cell.value) : null } : { type: 'TextField', value: filled ? String(cell.value) : '' });
    };
    for (const sh of f.sheets) {
      const base = `${id}__s${sh.n}__`;
      for (const [s, c] of Object.entries(f.common ?? {})) if (drawn(s)) put(`${base}c__${s}`, s, c);
      sh.entries.forEach((e, i) => { for (const [s, c] of Object.entries(e.cells)) if (drawn(s)) put(`${base}r${i + 1}__${s}`, s, c); });
      for (let i = sh.entries.length; i < sh.entries.length + (sh.blank ?? 0); i++) for (const [s, d] of Object.entries(slots)) if (d.scope === 'entry' && drawn(s)) put(`${base}r${i + 1}__${s}`, s, undefined);
      for (const [s, c] of Object.entries(sh.totals ?? {})) if (drawn(s)) put(`${base}t__${s}`, s, c);
    }
  }
  return out;
}

/** Which PDF is the one of which document: a path for the only document, a list named `<id>.pdf`, or an object `{ id: path }`. */
function pdfByDocument(pdf, documents) {
  if (typeof pdf === 'string') pdf = [pdf];
  let map;
  if (Array.isArray(pdf)) map = pdf.length === 1 && documents.length === 1 ? { [documents[0].id]: pdf[0] } : Object.fromEntries(pdf.map((f) => [path.basename(f, '.pdf'), f]));
  else map = pdf;
  const ids = new Set(documents.map((d) => d.id));
  return { map, unmatched: Object.entries(map).filter(([id]) => !ids.has(id)).map(([id, file]) => ({ name: id, file })) };
}

/** True when Poppler is installed (its text reader is optional). */
function pdftotext(file) {
  try { return execFileSync('pdftotext', ['-enc', 'UTF-8', file, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }); } catch { return null; }
}

/** Steps 6 and 7 (and the amounts of rule F10 in the text of the PDF). */
async function checkPdfs(plan, pkg, { map: pdfs, unmatched }, report) {
  const comparable = canonicalJson(comparablePlan(plan));
  // a PDF given that is the PDF of no document, and a document whose PDF was not given, are reported and fail the step
  report.pdf.unmatched = unmatched;
  report.pdf.absent = [];
  for (const doc of plan.documents) {
    const file = pdfs[doc.id];
    if (!file) { report.pdf.absent.push(doc.id); continue; }
    report.pdf.checked = true;
    const read = await readPdf(file);
    const want = doc.forms.flatMap((id) => plan.forms.find((f) => f.form === id).sheets.map((sh) => ({ form: id, token: plan.forms.find((f) => f.form === id).paper })));
    report.pages.count += read.sizes.length;
    report.pages.sizes.push(...read.sizes.map(([w, h]) => `${w}x${h}`));
    if (read.sizes.length !== want.length) report.pages.mismatch.push({ doc: doc.id, expected: want.length, found: read.sizes.length });
    else want.forEach((w, i) => {
      const p = paperFormat(w.token.replace('-', ' '));
      if (Math.abs(p.w - read.sizes[i][0]) > 2 || Math.abs(p.h - read.sizes[i][1]) > 2) report.pages.mismatch.push({ doc: doc.id, page: i + 1, expected: `${Math.round(p.w)}x${Math.round(p.h)}`, found: `${read.sizes[i][0]}x${read.sizes[i][1]}` });
    });
    const expected = expectedFields(plan, pkg, doc.forms);
    report.pdf.fields_expected += expected.size;
    const found = new Map(read.fields.map((f) => [f.name, f]));
    for (const [name, e] of expected) {
      const f = found.get(name);
      if (!f) { report.pdf.missing.push({ doc: doc.id, name }); continue; }
      const same = f.type === e.type && (e.type === 'TextField' ? f.value === e.value : e.type === 'CheckBox' ? f.checked === e.checked : f.selected === e.selected);
      if (!same) report.pdf.different.push({ doc: doc.id, name, expected: e, found: f });
    }
    const forms = new RegExp(`^(?:${doc.forms.map((x) => x.replace(/[-]/g, '\\-')).join('|')})__s\\d+__`);
    for (const name of found.keys()) if (!expected.has(name)) { if (forms.test(name)) report.pdf.orphans.push({ doc: doc.id, name }); else report.pdf.free_fields++; }
    // the plan attached to the PDF, when there is one, is equivalent to the plan under check
    if (read.plan !== null) {
      let same = false;
      try { same = canonicalJson(comparablePlan(JSON.parse(read.plan))) === comparable; } catch { /* a text that is not a plan */ }
      if (!same) report.plan.differences.push({ rule: 'F9', path: `(${path.basename(file)} oqf-plan.json)`, expected: 'the plan under check', found: 'another plan' });
    }
    const text = pdftotext(file);
    if (text !== null) for (const m of text.matchAll(AMOUNT)) report.errors.push({ rule: 'F10', code: 'amount-in-pdf', message: `the text of ${path.basename(file)} holds an amount ("${m[0].trim()}")` });
  }
}

/** Collects every entry that carries a `rule` into `violations`. */
function gather(report) {
  const where = { 'plan.differences': report.plan.differences, 'origins.mismatches': report.origins.mismatches, 'coverage.quantities.mismatches': report.coverage.quantities.mismatches, 'hashes.bad': report.hashes.bad, 'resources.remote': report.resources.remote, errors: report.errors };
  const out = [];
  for (const [w, list] of Object.entries(where)) for (const e of list) if (e.rule) out.push({ rule: e.rule, where: w, message: e.message ?? e.reason ?? e.address ?? (e.path !== undefined ? `${e.path}: expected ${JSON.stringify(e.expected)?.slice(0, 80)}, found ${JSON.stringify(e.found)?.slice(0, 80)}` : '') });
  for (const id of report.pdf.absent) out.push({ rule: null, where: 'pdf.absent', message: `the document '${id}' has no PDF to check` });
  for (const u of report.pdf.unmatched) out.push({ rule: null, where: 'pdf.unmatched', message: `the PDF '${u.name}' is the PDF of no document of the plan` });
  for (const s of report.scripts) { for (const r of s.rejected) out.push({ rule: 'F8', where: `scripts.${s.script}`, message: `operation ${r.op} rejected (${r.reason})` }); }
  for (const v of report.validation.violations) out.push({ rule: v.rule, where: v.where, message: v.message });
  return out;
}

/**
 * The check of section 11.
 * @param {{ order: object, pkg: any, request?: object, plan?: object|string, pdf?: string|string[]|Record<string,string>, html?: string|Record<string,string>,
 *   limits?: object, validate?: boolean, renderErrors?: any[] }} input
 *   `plan`: a plan to check (an object or its text); without it, the plan replayed is the plan checked. `pdf`: the PDF of each document (a path, a list, or `{ documentId: path }`);
 *   `html`: the HTML written for a document (a path or `{ documentId: path }`), for the amounts and the addresses of its text, and the errors it shows;
 *   `planner`: replaces the planner (`{ makePlan }`), for a test; `validate: false` leaves out the static rules F1 to F14 of the package; `renderErrors`: the errors the renderer counted.
 * @returns {Promise<object>} the report of section 11.2, with `violations` (every failure, with its rule) and `validation` (the static rules); `ok` is the verdict
 */
export async function checkFactory({ order, pkg, request = {}, plan: given, pdf, html, limits, validate = true, renderErrors = [], planner: injected }) {
  const head = pkg.tariff.document.tariff;
  const report = {
    ok: false,
    order: { id: order?.order?.id ?? null, sha256: order && typeof order === 'object' ? planHash(order) : null },
    package: { tariff: { id: head.id, version: head.version }, factory: { id: pkg.factory.manifest.id, version: pkg.factory.manifest.version } },
    plan: { sha256: null, replayed: false, differences: [] },
    origins: { checked: 0, mismatches: [] },
    coverage: { units: 0, served: 0, unserved: [], lost: [], quantities: { mismatches: [] } },
    signals: { todo: [], empty_expr_null: 0 },
    scripts: [],
    pages: { count: 0, sizes: [], mismatch: [] },
    pdf: { checked: false, absent: [], unmatched: [], fields_expected: 0, missing: [], different: [], orphans: [], free_fields: 0 },
    hashes: { checked: 0, bad: [] },
    resources: { remote: [], rendered: false },
    errors: [],
    validation: { violations: [], warnings: [], uncovered: [], stale: [] },
    violations: [],
  };

  // static rules of the package (F1 to F14 that a package shows), then step 8
  if (validate) {
    const v = await validateFactory(pkg, { overflow: Boolean(pkg.dir) });
    report.validation = { violations: v.violations, warnings: v.warnings, uncovered: v.uncovered, stale: v.stale };
  }
  checkHashes(pkg, report);
  for (const r of remoteReferences(pkg, collectSources(pkg))) report.resources.remote.push({ rule: 'F2', where: r.where, address: r.address });

  // 1 and 2: the order is for the package; the plan is recomputed, each script run twice
  const orderBefore = canonicalJson(order);
  const tariffBefore = canonicalJson(pkg.tariff.document);
  const { runScript } = await import('./sandbox.js');
  const unstable = new Set();
  const twice = (s, input, api) => {
    const a = runScript(s, input, api, limits ? { limits } : {});
    const b = runScript(s, input, api, limits ? { limits } : {});
    if (canonicalJson(a) !== canonicalJson(b)) unstable.add(s.id);
    return a;
  };
  const planner = injected ?? await createPlanner({ runScript: twice });
  const notes = [];
  let recomputed;
  try {
    recomputed = planner.makePlan(order, pkg, request, { onNote: (note) => notes.push(note) });
    if (notes.length) report.order.notes = notes;
  } catch (e) {
    if (!(e instanceof FactoryError)) throw e;
    report.errors.push({ ...(e.rule ? { rule: e.rule } : {}), code: e.code, message: e.message, ...(e.issues ? { issues: e.issues } : {}) });
    report.violations = gather(report);
    return report;
  }
  if (canonicalJson(order) !== orderBefore || canonicalJson(pkg.tariff.document) !== tariffBefore) report.errors.push({ rule: 'F13', code: 'order-modified', message: 'planning changed the order or the tariff' });
  let plan = recomputed;
  if (given !== undefined) {
    let parsed = null;
    try { parsed = typeof given === 'string' ? JSON.parse(given) : given; } catch { /* reported below */ }
    if (parsed === null) report.plan.differences.push({ rule: 'F9', path: '/', expected: 'a plan', found: 'a text that is not JSON' });
    else {
      plan = parsed;
      // two programs need not give the same bytes: the comparable forms are compared (section 6.6)
      for (const d of diff(comparablePlan(recomputed), comparablePlan(parsed))) report.plan.differences.push({ rule: 'F9', ...d });
    }
  }
  report.plan.sha256 = planHash(plan);
  for (const id of unstable) report.errors.push({ rule: 'F9', code: 'script-unstable', script: id, message: `the script '${id}' gave two different outputs for the same input` });
  report.scripts = (plan.scripts ?? []).map((s) => ({ ...s, ...(unstable.has(s.script) ? { stable: false } : { stable: true }) }));
  report.plan.replayed = report.plan.differences.length === 0;

  // 3, 4, 5
  const units = replayOrigins(plan, order, pkg, report);
  checkCoverage(plan, units, pkg, report);
  report.signals.todo = plan.todo ?? [];
  report.signals.empty_expr_null = plan.forms.flatMap((f) => [...Object.values(f.common ?? {}), ...f.sheets.flatMap((s) => s.entries.flatMap((e) => Object.values(e.cells)))]).filter((c) => c.state === 'empty' && c.reason === 'expr-null').length;

  // 6 and 7
  if (pdf !== undefined) await checkPdfs(plan, pkg, pdfByDocument(pdf, plan.documents), report);

  // 8: the text of the HTML, when it is given, and what it asks for once its scripts have run
  const htmls = html === undefined ? {} : typeof html === 'string' ? { [plan.documents[0]?.id ?? 'all']: html } : html;
  for (const [id, file] of Object.entries(htmls)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const a of remoteResources(text)) report.resources.remote.push({ rule: 'F2', where: `${id}.html`, address: a });
    // the document is loaded in Chrome with the network cut; without Chrome, a document that holds a script cannot be verified and fails
    let asked;
    try { asked = await blockedByRendering(file); } catch (e) { asked = [{ url: '', type: `not verified: ${e.message}` }]; }
    for (const { url, type } of asked) report.resources.remote.push({ rule: 'F2', where: `${id}.html`, address: url || null, message: url ? `blocked request (${type}): ${url}` : type });
    for (const a of unmarkedAmounts(text)) report.errors.push({ rule: 'F10', code: 'amount-in-output', message: `the HTML of '${id}' writes an amount ("${a}")` });
    for (const m of text.matchAll(/data-oqf-error="([^"]+)"/g)) if (!['table-miss', 'expr-error'].includes(m[1])) report.errors.push({ code: m[1], message: `a visible error in ${id}.html (${m[1]})` });
  }

  // the network is checked by a rendering only when every document of the plan has its HTML
  report.resources.rendered = plan.documents.every((d) => Object.hasOwn(htmls, d.id));

  // 9: the visible errors
  for (const f of plan.forms) {
    const cells = [...Object.entries(f.common ?? {}).map(([slot, c]) => ({ slot, c })), ...f.sheets.flatMap((s) => s.entries.flatMap((e) => Object.entries(e.cells).map(([slot, c]) => ({ slot, c, unit: e.units[0] }))))];
    for (const { slot, c, unit } of cells) if (c.error) report.errors.push({ code: c.error, form: f.form, slot, ...(unit ? { unit } : {}), message: `${f.form}${unit ? ` unit ${unit}` : ''}, slot '${slot}': ${c.error}` });
  }
  for (const s of plan.scripts ?? []) {
    if (s.failed) report.errors.push({ rule: 'F8', code: s.failed, script: s.script, message: `the script '${s.script}' failed (${s.failed})` });
    // a write to the frozen input (the order, the tariff, the units) is an attempt to modify what planning must leave as it is (F13)
    if (s.failed && (s.log ?? []).some((l) => /read-only|not extensible|frozen/i.test(l))) report.errors.push({ rule: 'F13', code: 'order-write-attempt', script: s.script, message: `the script '${s.script}' tried to write to its input (the order, the tariff or the units are read only)` });
    for (const r of s.rejected ?? []) report.errors.push({ rule: 'F8', code: 'operation-rejected', script: s.script, message: `operation ${r.op} of '${s.script}' rejected (${r.reason})` });
  }
  report.errors.push(...renderErrors);

  report.violations = gather(report);
  // the verdict (section 11.3), with the static rules of the package and the units lost
  report.ok = [report.plan.differences, report.origins.mismatches, report.coverage.quantities.mismatches, report.coverage.lost, report.scripts.flatMap((s) => s.rejected ?? []), report.pages.mismatch, report.pdf.absent, report.pdf.unmatched, report.pdf.missing, report.pdf.different, report.pdf.orphans, report.hashes.bad, report.resources.remote, report.errors, report.validation.violations].every((l) => l.length === 0);
  return report;
}
