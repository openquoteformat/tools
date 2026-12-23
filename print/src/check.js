// check.js: `oqf print check` = proof that the printed amounts are the reader's amounts.
//  1. REPLAY: every data-amount of the HTML that names its product and inputs is recomputed by the reader (expected gap: 0).
//  2. PDF: every printed amount is found in the text of each PDF (pdftotext).
//  3. LINKS and PAGES: internal links resolve; page count and size (pdfinfo).
// Amounts typed by hand with the `free` marker are DECLARED: counted and reported, never checked.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { open } from './node.js';
import { dealerOf } from './build.js';
import { namesToFind, namesLeft } from './edition.js';
import { blockedRequests, findChrome } from './pdf.js';
import { pageScripts } from './sandbox.js';
import { currencyProblem } from './currency.js';
import { paperFormat } from './short.js';
import { strings } from './strings.js';
import { unmarkedAmounts, documentedAmounts, validatePrint } from './validate.js';

const dec = (s) => s.replace(/&#34;/g, '"').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** Value of an attribute written in double or single quotes (JSON attributes are written in single quotes). */
const attr = (tag, n) => { const m = tag.match(new RegExp(`\\s${n}=(?:"([^"]*)"|'([^']*)')`)); return m ? dec(m[1] ?? m[2]) : undefined; };
const cents = (x) => Math.round(Number(String(x).replace(',', '.')) * 100); // compared to the cent, no float drift
const money = (c) => (Number(c) / 100).toFixed(2);
const num = (v) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : v);

/** Grid tables of the HTML (tag `grid`): [{ product, input, axes:{x,y,row,column}, cells:[{ amount, x, y, row, column, text }] }]. */
export function readGrids(html) {
  const out = [];
  for (const seg of html.split(/<table class="oqf-grid\b[^"]*"/).slice(1)) {
    const head = seg.slice(0, seg.indexOf('>'));
    if (attr(head, 'data-product') === undefined) continue; // a matrix table: its cells name their own product
    const t = { product: attr(head, 'data-product'), price: attr(head, 'data-price'), includes: attr(head, 'data-includes')?.split(' ') ?? [], input: JSON.parse(attr(head, 'data-input') ?? '{}'), axes: { x: attr(head, 'data-axis-x'), y: attr(head, 'data-axis-y'), row: attr(head, 'data-axis-row'), column: attr(head, 'data-axis-column') }, cells: [] };
    for (const m of seg.slice(0, seg.indexOf('</table>')).matchAll(/<td ([^>]*(?:data-amount=|oqf-grid__cell--empty)[^>]*)>([^<]*)<\/td>/g)) {
      const a = ' ' + m[1]; t.cells.push({ amount: attr(a, 'data-amount'), with: JSON.parse(attr(a, 'data-with') ?? '{}'), x: attr(a, 'data-x'), y: attr(a, 'data-y'), row: attr(a, 'data-row'), column: attr(a, 'data-column'), text: dec(m[2]) });
    }
    out.push(t);
  }
  return out;
}
/** What a grid cell must print, in cents, from the reader: the base price and the choices that the table says it holds, or the unit total when it says so. */
export function gridCell(T, g, c) {
  const v = { ...g.input, ...(c.row !== undefined && g.axes.row ? { [g.axes.row]: c.row } : {}), ...(c.column !== undefined && g.axes.column ? { [g.axes.column]: c.column } : {}), ...(c.x !== undefined && g.axes.x ? { [g.axes.x]: num(c.x) } : {}), ...(c.y !== undefined && g.axes.y ? { [g.axes.y]: num(c.y) } : {}) };
  const input = { ...v, ...c.with }, evaluation = T.evaluate(g.product, input);
  const amount = !evaluation.ok ? null : g.price === 'total' ? cents(evaluation.amount) : T.basePart(evaluation.res, g.includes);
  return { values: v, input, evaluation, expected: amount === null ? null : Number(amount) };
}
/** Total of a component instance of a reader result: the path is "front_wheel" or "front_wheel[1].tyre" (component ids, instance index 0 when absent). */
function componentTotal(res, pathText) {
  let node = res;
  for (const seg of pathText.split('.')) {
    const m = seg.match(/^([^\[]+)(?:\[(\d+)\])?$/), inst = node?.components?.find((c) => c.id === m?.[1])?.instances?.[Number(m?.[2] ?? 0)];
    if (!inst) return undefined; node = inst;
  }
  return node.total;
}
/** Words of a PDF text (pdftotext), no-break spaces normalised. */
const pdfWords = (pdf) => execFileSync('pdftotext', ['-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }).replace(/[  ]/g, ' ').split(/\s+/).filter(Boolean);
/** Number of pages and size of every page in millimetres ("210x297"), from pdfinfo. */
const pdfInfo = (pdf) => {
  const t = execFileSync('pdfinfo', ['-f', '1', '-l', '100000', pdf], { encoding: 'utf8' }), count = Number(t.match(/Pages:\s+(\d+)/)[1]);
  const sizes = [...t.matchAll(/Page\s+\d+ size:\s+([\d.]+) x ([\d.]+) pts/g)].map((m) => `${Math.round(m[1] / 72 * 25.4)}x${Math.round(m[2] / 72 * 25.4)}`);
  return { count, sizes };
};
/** The properties of a PDF (title, author, subject, keywords), as text. */
const pdfProperties = (pdf) => [...execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }).matchAll(/^(?:Title|Subject|Keywords|Author|Creator):\s*(.*)$/gm)].map((m) => m[1]).join(' ');
/** Text of each page of a PDF (normalised spaces). */
const pdfPageTexts = (pdf) => execFileSync('pdftotext', ['-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\f').map((t) => t.replace(/[  ]/g, ' ').replace(/\s+/g, ' '));
/** Size in millimetres of a CSS `size` ("A4 portrait", "A3 landscape", "210mm 297mm"): [w, h] or null. */
function cssSize(text) {
  try { const p = paperFormat(String(text).trim().replace(/\s+/g, ' ')); return [p.w, p.h]; } catch { /* not a named paper */ }
  const m = String(text).match(/^([\d.]+)mm\s+([\d.]+)mm$/); return m ? [Number(m[1]), Number(m[2])] : null;
}
/** The papers that a document asks for: the `@page { size }` rule and the named pages (`@page grid { size }`), as "WxH" in millimetres. */
export function documentPapers(html) {
  const out = new Set();
  for (const m of html.matchAll(/@page\s*[\w-]*\s*\{\s*([^}]*?)(?=\}|@(?:top|bottom|left|right))/g)) { const sz = m[1].match(/(?:^|;|\s)size\s*:\s*([^;]+)/); const c = sz && cssSize(sz[1]); if (c) out.add(`${c[0]}x${c[1]}`); }
  return out;
}
/** Remote addresses that the document would load (rule §2.3): `src`, `<link href>`, `url()` and `@import` that are not inside the package. */
export function remoteResources(html) {
  const h = html.replace(/<!--[\s\S]*?-->/g, ''), out = [], remote = (u) => /^([a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(u.trim()) && !/^(data:|#|about:blank)/i.test(u.trim());
  for (const m of h.matchAll(/<[a-z][^>]*?\s(?:src|poster|data)=(?:"([^"]*)"|'([^']*)')/gi)) { const u = m[1] ?? m[2]; if (remote(u)) out.push(u); }
  for (const m of h.matchAll(/<link\b[^>]*?\shref=(?:"([^"]*)"|'([^']*)')/gi)) { const u = m[1] ?? m[2]; if (remote(u)) out.push(u); }
  for (const m of h.matchAll(/\ssrcset=(?:"([^"]*)"|'([^']*)')/gi)) for (const part of (m[1] ?? m[2]).split(',')) { const u = part.trim().split(/\s+/)[0]; if (u && remote(u)) out.push(u); }
  for (const m of h.matchAll(/url\(\s*(["']?)([^)"']+)\1\s*\)/gi)) if (remote(m[2])) out.push(m[2]);
  for (const m of h.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/gi)) if (remote(m[1])) out.push(m[1]);
  return [...new Set(out)];
}
/**
 * What the document really asks for, once its scripts have run (§2.3, rule P2): it is loaded in Chrome, which refuses everything outside it.
 * Without Chrome nothing can be observed, so a document that holds a script fails.
 */
export async function blockedByRendering(htmlFile) {
  if (findChrome()) return (await blockedRequests(htmlFile)).map((b) => ({ rule: 'P2', ...b }));
  const scripts = pageScripts(fs.readFileSync(htmlFile, 'utf8'));
  return scripts.length ? [{ rule: 'P2', url: '', type: `not verified: the document holds ${scripts[0]} and Chrome was not found` }] : [];
}
/** The text that a reader of the document sees (code is documentation). */
const visibleText = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|code|pre)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ');
/** What a value that was never filled in leaves in a text: `undefined`, `NaN`, `[object Object]` (also inside a word: `per_undefined`). */
export function brokenText(html) {
  const found = visibleText(html).match(/\S{0,20}(?:(?<![A-Za-z])(?:undefined|NaN)(?![A-Za-z])|\[object [A-Z]\w*\])\S{0,20}/g);
  return [...new Set(found ?? [])];
}
/** Sentences that give a customer no price ("computed by a formula", "variable supplement"): reported, for the author to replace. */
export function vagueText(html, language) {
  const S = strings(language), text = visibleText(html);
  return ['computed', 'formula', 'formula_amount', 'formula_rate', 'formula_percent', 'variable']
    .map((k) => S(k, { of: '', per: '' }).split('(')[0].trim()).filter((s, i, all) => s && all.indexOf(s) === i && text.includes(s)).map((s) => `no price given: "${s}"`);
}
/** Raw identifiers of the tariff (an id with `_` or `-`: a property, a value, a product) that appear in the visible text where a label should be. */
export function rawIdentifiers(html, T) {
  const ids = new Set(), labels = new Set();
  const note = (id, label) => { if (/[_-]/.test(id)) ids.add(id); labels.add(String(label ?? '').toLowerCase()); };
  for (const pid of T.ids()) { note(pid, T.info(pid).label); labels.add(String(T.info(pid).code ?? '').toLowerCase()); for (const pr of T.def(pid).properties) { note(pr.id, T.lib(pr.label)); if (pr.type === 'choice') for (const v of T.valuesOf(pr)) { note(v.id, v.label); labels.add(String(v.code ?? '').toLowerCase()); } } }
  // an identifier inside an address (example.org/bicycle/city_bike) is part of the address, not a label that is missing
  const text = visibleText(html).replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|\bmailto:|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/)[^\s<>"']*/gi, ' ');
  return [...ids].filter((id) => !labels.has(id.toLowerCase()) && new RegExp(`(?<![\\w-])${id.replace(/[-_]/g, '\\$&')}(?![\\w-])`).test(text));
}
const countFiles = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? countFiles(path.join(d, e.name)) : 1), 0);
/** True when a command exists (pdftotext, pdfinfo come with poppler). */
export const hasPoppler = () => { try { execFileSync('pdfinfo', ['-v'], { stdio: 'ignore' }); return true; } catch { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } } };

/**
 * @param {object} o { package, html (file), pdfs: { name: path }, language, papers (the "WxH" sizes that the pages of the PDFs may have; default: those of the @page rules of the document) }
 * @returns {Promise<{ ok: boolean, report: object }>} also written next to the HTML as check.json
 */
export async function check({ package: pkgPath, html: htmlFile, pdfs = {}, language, papers, edition, settings, conditions, company, date = new Date().toLocaleDateString('sv-SE') }) {
  const html = fs.readFileSync(htmlFile, 'utf8');
  // a document of sale prices says so on its root, and is replayed with the conditions of the dealer (Part 5 §10.1); they are never written in the report
  const prices = html.match(/<html\b[^>]*\sdata-oqf-prices="(\w+)"/i)?.[1] ?? null, dealer = await dealerOf({ pkgPath, edition, settings, conditions, company, date });
  const { api } = await open(pkgPath, { language, ...(dealer ? { pkg: dealer.pkg, names: dealer.names, ...(prices === 'sale' && dealer.prices === 'sale' ? { evaluator: dealer.reader } : {}) } : {}) }), T = api.tariff;
  const report = { tariff: { id: api.pkg.document.tariff.id, version: api.pkg.document.tariff.version }, model: null, replay: {}, pdf: { expected: 0, missing: [] }, unmarked: [], manual: [], filters: { amounts: 0 }, links: {}, pages: { count: 0, sizes: [], mismatch: [] }, images: {}, hashes: { checked: 0, bad: [] }, conditions: null, errors: [] };
  const rj = path.join(path.dirname(htmlFile), 'report.json'); if (fs.existsSync(rj)) report.model = JSON.parse(fs.readFileSync(rj, 'utf8')).model ?? null;
  // 1. replay: grid cells, then every amount that carries its own product and input (prices, matrix cells)
  let n = 0; const gaps = [];
  const grids = readGrids(html);
  const compare = (product, input, printed, where) => { const e = T.evaluate(product, input); n++; if (!e.ok || cents(e.amount) !== cents(printed)) gaps.push({ product, input, printed, reader: e.ok ? e.amount : null, where }); };
  for (const g of grids) for (const c of g.cells) {
    if (c.amount === undefined) { // an empty cell: no choice may be able to make the article
      const v = gridCell(T, g, c).values, m = T.makeable(g.product, v); n++;
      if (m) gaps.push({ product: g.product, input: v, printed: null, reader: money(g.price === 'total' ? cents(m.r.amount) : T.basePart(m.r.res, g.includes)), where: 'grid-empty' });
      continue;
    }
    const { input, evaluation: e, expected } = gridCell(T, g, c); n++;
    if (expected === null || expected !== cents(c.amount)) gaps.push({ product: g.product, input, printed: c.amount, reader: expected === null ? null : money(expected), ...(e.ok && cents(e.amount) === cents(c.amount) ? { unsaid: 'the amount holds options that the table does not say' } : {}), where: 'grid' });
  }
  // every other amount names its product and its input: it is replayed in full (the line `data-line` when it has one, else the total)
  for (const m of html.matchAll(/<(?:span|td)\b([^>]*data-amount="[^"]*"[^>]*)>/g)) {
    const a = ' ' + m[1], pid = attr(a, 'data-product'), raw = attr(a, 'data-input');
    if (pid === undefined || raw === undefined) continue;
    let r; try { r = T.price(pid, JSON.parse(raw)); } catch { r = null; }
    n++;
    const line = attr(a, 'data-line'), printed = attr(a, 'data-amount'), component = attr(a, 'data-component');
    let reader = r ? (component !== undefined ? componentTotal(r.res, component) : line === undefined ? r.amount : r.res.lines.find((l) => l.id === line)?.amount) : undefined;
    const versus = attr(a, 'data-versus'); // a difference of two totals: the input with the option minus the input `data-versus`, without its line `data-versus-line`
    if (versus !== undefined && r) { let o; try { o = T.price(pid, JSON.parse(versus)); } catch { o = null; } const off = o?.res.lines.find((l) => l.id === attr(a, 'data-versus-line'))?.amount; reader = o ? money(cents(r.amount) - cents(o.amount) + (off != null ? cents(off) : 0)) : undefined; }
    if (attr(a, 'data-part') === 'base') { const m = T.makeable(pid, JSON.parse(raw)), base = m ? T.basePart(m.r.res, attr(a, 'data-includes')?.split(' ') ?? []) : null; reader = base === null ? undefined : money(base); r = m ? m.r : r; }
    if (reader === undefined || reader === null || cents(reader) !== cents(printed)) gaps.push({ product: pid, input: JSON.parse(raw), line, printed, reader: reader ?? null, where: 'amount' });
  }
  // "included" is a price too: the reader must still offer the value in that configuration, and add nothing for it
  for (const m of html.matchAll(/<(?:span|td)\b([^>]*class="oqf-option__included"[^>]*)>/g)) {
    const a = ' ' + m[1], pid = attr(a, 'data-product'), raw = attr(a, 'data-input'), id = attr(a, 'data-property');
    if (pid === undefined || raw === undefined) continue; // written by hand or by a template of its own
    let s, value; try { const { [id]: v, ...rest } = JSON.parse(raw); value = v; s = T.supplement(pid, T.property(pid, id), value, rest); } catch { s = null; }
    n++;
    // a value without a price of its own that is cheaper than the default is the cheapest article itself: nothing to pay for it
    const free = s?.available && (cents(s.amount) === 0 || (cents(s.amount) < 0 && T.valuesOf(T.property(pid, id)).find((v) => v.id === value)?.price === undefined));
    if (!free) gaps.push({ product: pid, input: JSON.parse(raw), printed: 'included', reader: s?.available ? s.amount : null, where: 'included' });
  }
  report.replay = { amounts: n, tables: grids.length, mismatches: gaps };
  // 2. amounts found in each PDF text: every printed word must be there at least as many times
  const expected = new Map();
  for (const m of html.matchAll(/<(?:td|span)[^>]*data-amount="[^"]*"[^>]*>([^<]*)</g)) for (const w of dec(m[1]).replace(/[  ]/g, ' ').split(/\s+/).filter((x) => /\d/.test(x))) expected.set(w, (expected.get(w) ?? 0) + 1);
  report.pdf.expected = [...expected.values()].reduce((a, b) => a + b, 0);
  for (const [name, pdf] of Object.entries(pdfs)) {
    const seen = new Map(); for (const w of pdfWords(pdf)) seen.set(w, (seen.get(w) ?? 0) + 1);
    for (const [w, k] of expected) if ((seen.get(w) ?? 0) < k) report.pdf.missing.push({ pdf: name, text: w, printed: k, found: seen.get(w) ?? 0 });
    const info = pdfInfo(pdf); report.pages.count += info.count; report.pages.sizes.push(...info.sizes);
    // 5. the size of every page agrees with the paper of the document and its named pages (a tolerance of 2 mm)
    const want = [...(papers ? new Set(papers) : documentPapers(html))].map((x) => x.split('x').map(Number));
    if (want.length) info.sizes.forEach((sz, i) => { const [w, h] = sz.split('x').map(Number); if (!want.some(([a, b]) => Math.abs(a - w) <= 2 && Math.abs(b - h) <= 2)) report.pages.mismatch.push({ pdf: name, page: i + 1, size: sz, expected: want.map((x) => x.join('x')) }); });
  }
  // 3. internal links
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])), links = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  const external = [...html.matchAll(/href="((?:https?:|mailto:)[^"]*)"/g)].length;
  report.links = { internal: links.length, broken: links.filter((l) => !ids.has(l)), external };
  // 4. rule P9: no amount outside a mark; the declared (manual) amounts are listed
  report.unmarked = unmarkedAmounts(html);
  report.filters = { amounts: (html.match(/data-via="filter"/g) ?? []).length }; // amounts printed through filters: marked, replayed above
  report.manual = [...html.matchAll(/<span class="oqf-manual"[^>]*>([^<]*)<\/span>/g)].map((m) => ({ text: dec(m[1]) })).concat(documentedAmounts(html).map((t) => ({ text: t, kind: 'documentation' })));
  // the page of each declared amount: the first page of the first PDF whose text holds it
  const firstPdf = Object.values(pdfs)[0], texts = firstPdf ? pdfPageTexts(firstPdf) : null;
  if (texts) for (const m of report.manual) { const needle = m.text.replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim(), i = texts.findIndex((t) => t.includes(needle)); if (i >= 0) m.page = i + 1; }
  // 6. raw identifiers of the tariff in the visible text, and anything loaded from outside the package (§2.3)
  report.raw_ids = rawIdentifiers(html, T);
  report.broken_text = brokenText(html);
  report.warnings = vagueText(html, language ?? api.pkg.document.tariff?.defaultLanguage);
  const blocked = await blockedByRendering(htmlFile); // their addresses are also listed in resources.remote (§2.3)
  const written = remoteResources(html), same = new Set(written.map((u) => { try { return new URL(u, 'file:///').href; } catch { return u; } })); // as Chrome writes them
  report.resources = { remote: [...new Set([...written, ...blocked.map((b) => b.url).filter((u) => u && !same.has(u))])], blocked };
  // 5. hashes (rules P3, P5) when the package is a folder with a print module
  if (fs.existsSync(pkgPath) && fs.statSync(pkgPath).isDirectory() && fs.existsSync(path.join(pkgPath, 'print', 'manifest.json'))) {
    const v = validatePrint(path.resolve(pkgPath)), bad = v.violations.filter((x) => x.rule === 'P3' || x.rule === 'P5');
    report.hashes = { checked: countFiles(path.join(pkgPath, 'print')), /* the files of print/ compared to the package manifest (§2.2) */ bad: bad.map((x) => ({ path: x.path, message: x.message })) };
  }
  // 6. visible errors (§5.6) and images
  report.errors = [...html.matchAll(/data-oqf-error="([^"]*)"/g)].map((m) => m[1]);
  if (currencyProblem(api.pkg.document)) report.errors.push('currency-not-eur'); // rule P7: whatever made this document
  if (prices === 'sale' && dealer?.prices !== 'sale') report.errors.push('conditions-missing'); // the sale prices cannot be proved without the conditions of the dealer
  if (dealer) {
    const files = Object.values(pdfs).map((f) => `${path.basename(f)} ${pdfProperties(f)}`), names = namesToFind({ supplier: api.pkg.document.supplier, signature: dealer.signature, company: dealer.hidden, network: dealer.network });
    report.names_left = namesLeft([visibleText(html), dec(html.match(/<title>([^<]*)/)?.[1] ?? ''), path.basename(htmlFile), ...files].join(' '), names); // Part 5 §10.2
  }
  report.images = { placed: (html.match(/<img\b/g) ?? []).length, distinct: new Set([...html.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"/g)].map((m) => m[1])).size, missing: (html.match(/class="[^"]*oqf-image--missing/g) ?? []).length };
  report.ok = !report.replay.mismatches.length && !report.pdf.missing.length && !report.unmarked.length && !report.links.broken.length && !report.hashes.bad.length && !report.errors.length && !report.resources.remote.length && !report.resources.blocked.length && !report.pages.mismatch.length && !report.raw_ids.length && !report.broken_text.length && !(report.names_left?.length);
  fs.writeFileSync(path.join(path.dirname(htmlFile), 'check.json'), JSON.stringify(report, null, 1));
  return { ok: report.ok, report };
}
