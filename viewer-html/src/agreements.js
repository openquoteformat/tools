// Supplier agreements in the viewer (Part 1 section 13.1): finding them in a package, typing a code, the planned order date and the
// warning when a promotion ends before it. Pure: no DOM, no clock (the caller gives "today"). Everything that prices goes through the reader.

import { parseJson } from '../../reader/src/definition.js';
import { applyConditions, matchCodes, normalizeCode, validateAgreement, validateConditions } from '../../reader/src/browser.js';

const dec = new TextDecoder('utf-8');
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** A label (a text, or texts by language) in a language: that one, its base, English, then the first. */
export function pickLabel(label, lang, fallback = '') {
  if (typeof label === 'string') return label;
  if (!isObj(label)) return fallback;
  const pick = (v) => (typeof v === 'string' ? v : isObj(v) ? v.simple ?? v.technical : undefined);
  return pick(label[lang]) ?? pick(label[String(lang).split('-')[0]]) ?? pick(label.en) ?? pick(Object.values(label)[0]) ?? fallback;
}

/** The agreement documents of a file set: every JSON file with `agreement` and `advantages` (under `agreements/` or at the root). */
export function agreementDocs(files) {
  const out = [];
  for (const [path, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!path.endsWith('.json') || path === 'tariff.json' || path === 'manifest.json') continue;
    let doc;
    try { doc = parseJson(dec.decode(bytes), 'document'); } catch { continue; }
    if (isObj(doc) && isObj(doc.agreement) && Array.isArray(doc.advantages)) out.push({ file: path, doc });
  }
  return out;
}

/** A file the visitor loads: the entry to add to the list, or the reason it cannot be used. */
export function readAgreement(file, text, tariff) {
  let doc;
  try { doc = parseJson(text, 'file'); } catch (e) { return { error: e.message.replace(/^file: invalid JSON/, 'not JSON').replace(/^file: /, '') }; }
  const v = validateAgreement(doc, tariff);
  if (!v.valid) return { error: `${v.errors[0].path}: ${v.errors[0].message}` };
  return { entry: { file, doc, on: true } };
}

/** The rows of the dealer conditions form from a `conditions.json` document (several discounts are written "38.5 + 5"). */
export function rowsFromConditions(doc) {
  const rows = {};
  if (!isObj(doc) || !isObj(doc.codes)) return rows;
  for (const [code, c] of Object.entries(doc.codes)) {
    if (!isObj(c)) continue;
    rows[code] = { discount: (Array.isArray(c.discounts) ? c.discounts : []).join(' + '), coefficient: c.coefficient === undefined ? '' : String(c.coefficient) };
  }
  return rows;
}

/** The `conditions.json` of a file set, as a form, or null. */
export function conditionRowsOf(files) {
  const b = files.get('conditions.json');
  if (!b) return null;
  try { return rowsFromConditions(parseJson(dec.decode(b), 'conditions')); } catch { return null; }
}

// ---- dates ----

/** Today as YYYY-MM-DD in the visitor's calendar. */
export const todayIso = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/** A date plus a number of days (UTC arithmetic: no daylight saving). */
export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** The planned order date: the date the visitor chose, else today plus the delay (30 days by default). */
export function plannedDate({ today, delay = 30, date = '' }) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const n = Number.isFinite(Number(delay)) ? Math.max(0, Math.trunc(Number(delay))) : 30;
  return addDays(today, n);
}

/** A date for reading, in a language ("31 Oct 2026"). */
export function showDate(iso, lang = 'en') {
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  try { return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(lang === 'en' ? 'en-GB' : lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); } catch { return iso; }
}

// ---- context ----

const list = (text) => String(text ?? '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean);

/** What the program gives the reader: the date, the codes, the dealer, the groups and the advantages the dealer chose. */
export function contextOf(agr, { date, market } = {}) {
  const ctx = { date, codes: agr.codes ?? [], choices: [...(agr.choices ?? []), ...agr.docs.filter((d) => d.on).map((d) => d.doc.agreement.id)] };
  if (agr.dealer?.trim()) ctx.dealer = agr.dealer.trim();
  const groups = list(agr.groups);
  if (groups.length) ctx.groups = groups;
  if (market !== undefined && market !== '') ctx.market = market;
  return ctx;
}

/** The documents that are switched on. */
export const enabledDocs = (agr) => agr.docs.filter((d) => d.on).map((d) => d.doc);

// ---- a code typed by the visitor ----

/**
 * Try a code on the item that is open.
 * @returns {{ status: 'empty'|'refused'|'accepted', reason?: string, names?: string[], note?: string, code?: string }}
 *   `reason` is a reason of the reader (`unknown` when the code matches no agreement); `note` an advantage that the code unlocks but that
 *   the combination refuses here.
 */
export function tryCode(tariff, result, agr, code, ctx, lang = 'en') {
  const norm = normalizeCode(code ?? '');
  if (!norm) return { status: 'empty' };
  const docs = enabledDocs(agr);
  const hits = matchCodes(docs, norm);
  if (!hits.length) return { status: 'refused', reason: 'unknown', code: norm };
  const names = [];
  let bad = null;
  let note;
  for (const h of hits) {
    const d = docs.find((x) => x.agreement.id === h.agreement);
    const probe = applyConditions(tariff, result, null, { ...ctx, codes: [norm], agreements: [d] }).agreements[0];
    if (probe.status === 'inactive') { bad ??= probe.reason; continue; }
    const mine = h.advantage ? [h.advantage] : d.advantages.map((a) => a.id);
    const applied = probe.applied.filter((id) => mine.includes(id));
    const refused = probe.refused.filter((r) => mine.includes(r.advantage));
    if (applied.length || refused.length) {
      names.push(pickLabel(d.agreement.label, lang, d.agreement.id));
      if (!applied.length) note ??= refused[0].reason;
      continue;
    }
    // active, but nothing of it reaches this item: the reasons of the advantages the code unlocks
    const why = probe.inactive.filter((r) => mine.includes(r.advantage)).map((r) => r.reason);
    bad ??= ['out-of-period', 'no-target', 'condition-false', 'no-price'].find((r) => why.includes(r)) ?? why[0] ?? 'no-target';
  }
  if (!names.length) return { status: 'refused', reason: bad ?? 'no-target', code: norm };
  return { status: 'accepted', names: [...new Set(names)], note, code: norm };
}

// ---- promotions that end before the planned order date ----

/**
 * The advantages in force today that end before the planned order date.
 * @returns {{ agreement: string, advantage: string, name: string, end: string }[]}
 */
export function endingBefore(tariff, result, agr, { today, planned, market }, lang = 'en') {
  if (!(today < planned)) return [];
  const docs = enabledDocs(agr);
  if (!docs.length) return [];
  const trace = applyConditions(tariff, result, null, { ...contextOf(agr, { date: today, market }), agreements: docs }).agreements;
  const out = [];
  for (const row of trace) {
    const d = docs.find((x) => x.agreement.id === row.id);
    if (!d || row.status !== 'active') continue;
    for (const id of [...row.applied, ...row.refused.map((r) => r.advantage)]) {
      const a = d.advantages.find((x) => x.id === id);
      const end = a.period?.to ?? d.agreement.validTo;
      if (end && end >= today && end < planned) out.push({ agreement: row.id, advantage: id, name: pickLabel(a.label, lang, id), end });
    }
  }
  return out;
}

// ---- reading a benefit ----

/** "−5 %", "−50.00", "free", "net 740.00", or the message: the value of a benefit of the trace for a reader. */
export function benefitValue(b) {
  switch (b.effect) {
    case 'discount': return `−${b.value.join(' − ')} %`;
    case 'amountOff': return `−${b.value}`;
    case 'netPrice': return `= ${b.value}`;
    case 'message': return String(b.value ?? '');
    default: return '';
  }
}

// ---- dealer conditions in layers (Part 1 sections 13.3 and 13.4) ----

/** Is this JSON document a conditions document (section 13)? `supplier` and `codes`, and neither a tariff nor an agreement. */
const isConditions = (doc) => isObj(doc) && typeof doc.supplier === 'string' && isObj(doc.codes) && !isObj(doc.agreement) && !isObj(doc.tariff);

/**
 * The conditions documents of a file set given as layers (section 13.4): every conditions document under `conditions/`, in path order.
 * (A `conditions.json` at the root fills the simple form of the summary instead, as before.)
 */
export function conditionLayers(files) {
  const out = [];
  for (const [path, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!path.startsWith('conditions/') || !path.endsWith('.json')) continue;
    let doc;
    try { doc = parseJson(dec.decode(bytes), 'document'); } catch { continue; }
    if (isConditions(doc)) out.push({ file: path, doc });
  }
  return out;
}

/** A conditions file the visitor loads: the entry to add to the layers, or the reason it cannot be used (rule 13, against the tariff). */
export function readConditions(file, text, tariff) {
  let doc;
  try { doc = parseJson(text, 'file'); } catch (e) { return { error: e.message.replace(/^file: invalid JSON/, 'not JSON').replace(/^file: /, '') }; }
  if (!isConditions(doc)) return { error: 'not a conditions document (it needs "supplier" and "codes")' };
  const v = validateConditions(doc, tariff);
  if (!v.valid) return { error: `${v.errors[0].path ? `${v.errors[0].path}: ` : ''}${v.errors[0].message}` };
  return { entry: { file, doc, on: true } };
}

/** The layers that are switched on, in the order of application (supplier, program, dealer; the reader sorts them the same way). */
export const LAYER_ORDER = ['supplier', 'program', 'dealer'];
export const layerOf = (doc) => doc.layer ?? 'supplier';
export const enabledLayers = (layers) => (layers ?? []).filter((l) => l.on).map((l) => l.doc).sort((a, b) => LAYER_ORDER.indexOf(layerOf(a)) - LAYER_ORDER.indexOf(layerOf(b)));

/** Is a layer in force on a date (its validFrom and validTo, both ends included)? */
export const inForce = (doc, date) => !date || ((doc.validFrom === undefined || date >= doc.validFrom) && (doc.validTo === undefined || date <= doc.validTo));
