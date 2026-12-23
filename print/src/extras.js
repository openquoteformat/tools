// extras.js: images (media library), text markers, swatches, QR code, form fields and the filters that read tables of the package.
import { OqfError, normalize } from './text.js';
import { readSelection } from './access.js';
import { optionState } from './functions.js';

const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'with', 'for', 'de', 'du', 'la', 'le', 'les', 'des', 'et', 'en', 'au', 'aux', 'un', 'une', 'pour', 'sur', 'avec', 'sans']); // ignored words
/** Significant words of a text (no accent, lower case). */
const wordsOf = (s) => normalize(s).split('_').filter((t) => t.length >= 2 && !STOP.has(t));
/** Fallback picture, deliberately visible: a dashed "image missing" frame. */
export const MISSING_IMAGE = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><rect x="2" y="2" width="116" height="86" fill="#f1f1f1" stroke="#c0392b" stroke-width="2" stroke-dasharray="6 4"/><path d="M2 2L118 88M118 2L2 88" stroke="#c0392b" stroke-width="1" opacity=".5"/><text x="60" y="49" font-size="11" text-anchor="middle" fill="#c0392b" font-family="Arial">image missing</text></svg>');
/** CSS dimension: a number is in millimetres, a text ("30mm", "40%") is kept. */
const cssDim = (x) => (x === undefined || x === null || x === true ? null : /^\d+(\.\d+)?$/.test(String(x)) ? `${x}mm` : String(x));
const listOf = (x) => (x == null || x === '' || x === true ? [] : String(x).split(/[,;]+/).map((s) => s.trim()).filter(Boolean));

/**
 * The media library search. `options.media = { images: [entries], give(entry) -> url }`, `options.localImage(name) -> url|null`,
 * `options.images = { defaults, rules: { product: request } }`. An entry: { id, file, supplier, category, range, product, caption, page_title, confidence, width, height }.
 */
function createImages(api) {
  const opt = api.options, media = opt.media ?? null;
  const report = api.imageReport = { placed: [], missing: [], distinct: new Set() };
  const bySupplier = new Map(), df = new Map(); // entries per supplier; frequency of each word (rare words weigh more)
  for (const e of media?.images ?? []) {
    if (!bySupplier.has(e.supplier)) { bySupplier.set(e.supplier, []); df.set(e.supplier, new Map()); }
    bySupplier.get(e.supplier).push(e);
    e._w = { product: new Set(wordsOf(e.product)), caption: new Set(wordsOf(e.caption)), title: new Set(wordsOf(e.page_title)), file: new Set(wordsOf(String(e.file).split('/').pop().replace(/\.[a-z]+$/i, ''))) };
    const d = df.get(e.supplier);
    for (const t of new Set([...e._w.product, ...e._w.caption, ...e._w.title])) d.set(t, (d.get(t) ?? 0) + 1);
  }
  const memo = new Map();
  /** Score of an entry for a request; -1 = ruled out. */
  const score = (e, d, N, dfm) => {
    if (d.categories?.length && !d.categories.includes(e.category)) return -1;
    let s = 0, touched = 0;
    for (const t of d.words ?? []) {
      const w = Math.log(1 + N / (1 + (dfm.get(t) ?? 0)));
      if (e._w.product.has(t) || e._w.caption.has(t)) { s += 2 * w; touched += w; } else if (e._w.title.has(t)) { s += 1.2 * w; touched += w * 0.6; } else if (e._w.file.has(t)) { s += 0.5 * w; touched += w * 0.3; }
    }
    if (d.code) { const c = normalize(d.code); if (normalize(e.caption) === c || normalize(e.product).split('_').pop() === c) { s += 8; touched += 8; } }
    if ((d.words?.length || d.code) && touched < (d.minimum ?? Math.min(2.5, 0.4 * Math.log(1 + N)))) return -1; // nothing precise in common: no picture rather than a random one
    if (d.range) { const g = normalize(d.range), eg = normalize(e.range); if (eg === g || (e.ranges_seen ?? []).map(normalize).includes(g)) s += 3; else if (eg.includes(g) || (eg.length > 3 && g.includes(eg))) s += 2; else if (eg === 'common') s += 0.5; else if (!d.range_loose) return -1; else s -= 1.5; }
    if (d.categories?.length) s += (d.categories.length - d.categories.indexOf(e.category)) * 0.3;
    return s * (0.4 + (e.confidence ?? 0.5)) + Math.min(1, ((e.width ?? 0) * (e.height ?? 0)) / 40000) * 0.3;
  };
  const search = (d) => {
    const list = d.supplier ? (bySupplier.get(d.supplier) ?? []) : (media?.images ?? []), dfm = d.supplier ? df.get(d.supplier) : new Map();
    let best = null, bs = 0;
    for (const e of list) { const s = score(e, d, list.length, dfm ?? new Map()); if (s > bs) { bs = s; best = e; } }
    return best ? { entry: best, score: bs } : null;
  };
  /** A picture for a request: a file name or { file | supplier, categories, range, words, code }. Returns { uri, entry, origin, missing }. */
  api.image = (request) => {
    const d = typeof request === 'string' ? { file: request } : { ...request };
    if (typeof d.categories === 'string') d.categories = listOf(d.categories);
    if (typeof d.words === 'string') d.words = wordsOf(d.words);
    const key = JSON.stringify(d);
    let r = memo.get(key);
    if (!r) {
      r = { uri: null, entry: null, origin: null, missing: true, request: d };
      if (d.file) {
        const local = opt.localImage?.(d.file); // image folder of the model or of the package
        if (local) Object.assign(r, { uri: local, origin: 'local', missing: false });
        else { const f = String(d.file); const e = (media?.images ?? []).find((x) => x.file === f || x.id === f || x.file.endsWith('/' + f)); if (e) Object.assign(r, { entry: e, uri: media.give(e), origin: 'media', missing: false }); }
      } else if (media) { const c = search({ ...(opt.images?.defaults ?? {}), ...d }); if (c) Object.assign(r, { entry: c.entry, uri: media.give(c.entry), origin: 'media', missing: false, score: c.score }); }
      memo.set(key, r);
    }
    if (r.missing) { if (!d.quiet) report.missing.push(d); } else { report.placed.push(r.entry?.id ?? d.file); report.distinct.add(r.entry?.id ?? d.file); }
    return r;
  };
  /**
   * The explicit rules of `settings.images.rules` (Part 3 §9.3): an array of `{ product | value, file }`. The object `{ product: { file } }` of the first versions is still read (deprecated alias).
   * @returns {{ product?: string, value?: string, file?: string }[]}
   */
  api.imageRules = () => { const r = opt.images?.rules; return Array.isArray(r) ? r : Object.entries(r ?? {}).map(([product, x]) => ({ product, ...x })); };
  /** Request for a product of the tariff: the supplier rule of that product, else the words of its label, identifier and code. */
  api.productRequest = (pid, extra = {}) => {
    const info = api.tariff.info(pid), { product, value, ...rule } = api.imageRules().find((x) => x.product === pid && !x.value) ?? {};
    return { words: [...new Set([...wordsOf(pid), ...wordsOf(info.label)])], code: info.code, ...rule, ...extra };
  };
  /** The rules that do nothing: an unknown product, or a file that no folder and no index holds (`rules_unresolved` of the report, §13.2). */
  api.unresolvedRules = () => api.imageRules().filter((x) => {
    if (typeof x !== 'object' || x === null || (!x.product && !x.value) || !x.file) return true;
    const pid = x.product ?? String(x.value).split('.')[0];
    try { api.tariff.info(pid); } catch { return true; }
    const n = report.placed.length, had = new Set(report.distinct), miss = !!api.image({ file: x.file, quiet: true }).missing; // looking must not count as placing
    report.placed.length = n; report.distinct.clear(); had.forEach((v) => report.distinct.add(v));
    return miss;
  }).map((x) => ({ ...x }));
}

/** Normalizes the keys of a matrix specification (French keys of the old format stay accepted). */
const SPEC_KEYS = { groupes: 'groups', entete_coin: 'corner', sans_colonnes: 'no_columns', masquer_lignes_vides: 'hide_empty_rows', masquer_colonnes_vides: 'hide_empty_columns', zero_si_vide: 'zero_if_empty', euros_cellule: 'euro_cells', decimales: 'decimals', absolu: 'absolute', unite_cellule: 'cell_suffix', entetes: 'heads', etiquettes: 'labels', cadres: 'frames', fixes: 'fixed', transposer: 'transpose', titre: 'title', paquet: 'package', produit: 'product', saisie: 'input', lignes: 'rows', colonnes: 'columns' };
const renameKeys = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).map(([k, v]) => [SPEC_KEYS[k] ?? k, v])) : o);

export function installExtras(api) {
  const { tariff: T, tools: O } = api;
  createImages(api);
  const requestOf = (p) => {
    const d = {};
    for (const k of ['supplier', 'range', 'code', 'minimum']) if (p[k] !== undefined && p[k] !== true) d[k] = p[k];
    if (p.category !== undefined) d.categories = listOf(p.category);
    if (p.words !== undefined) d.words = wordsOf(p.words);
    if (p.file !== undefined && p.file !== true) d.file = String(p.file);
    return d;
  };
  // ---- filter img: file name or words -> address of the picture; visible fallback
  api.filter('img', (v, p) => {
    const t = String(v ?? '');
    const d = /\.[a-z0-9]{3,4}$/i.test(t) ? { file: t } : { words: wordsOf(t) };
    return api.image({ ...d, ...requestOf(p) }).uri ?? MISSING_IMAGE;
  });
  // ---- tag image
  api.tag('image', { positional: 'file', render(p) {
    let d = p.product && !p.file ? api.productRequest(api.target(p).pid, requestOf(p)) : requestOf(p);
    if (p.value && !p.file) { const r = api.imageRules().find((x) => x.value === String(p.value)); if (r?.file) d = { ...d, file: r.file }; } // a rule of a value (§9.3)
    const r = api.image(d);
    const st = [cssDim(p.width) && `width:${cssDim(p.width)}`, cssDim(p.height) && `height:${cssDim(p.height)}`].filter(Boolean).join(';');
    return `<figure class="${O.classes('oqf-image', r.missing ? 'oqf-image--missing' : '', api.classFor('image', p))}"${st ? ` style="${st}"` : ''}><img src="${O.esc(r.uri ?? MISSING_IMAGE)}" alt="${O.esc(p.alt ?? p.caption ?? '')}">${p.caption ? `<figcaption>${O.esc(p.caption)}</figcaption>` : ''}</figure>`;
  } });

  // ---- text markers (the HTML of functions.json)
  const marker = (name, render) => api.tag(name, { block: false, positional: 'value', render });
  const val = (p, d = '') => (p.value === undefined || p.value === true ? d : p.value);
  api.tag('banner', { positional: 'text', render: (p) => `<div class="${O.classes('oqf-banner', p.color ? `oqf-banner--${normalize(p.color)}` : '', api.classFor('banner', p))}">${O.esc(p.text === undefined || p.text === true ? '' : p.text)}</div>` });
  api.tag('legend', { render: () => `<div class="oqf-legend-cells"><span class="oqf-legend-cells__item"><i class="oqf-legend-cells__sample oqf-grid__cell--empty"></i> ${O.esc(api.S('legend_empty'))}</span><span class="oqf-legend-cells__item"><i class="oqf-legend-cells__sample oqf-grid__cell--hl"></i> ${O.esc(api.S('legend_hl'))}</span></div>` });
  marker('dot', (p) => `<span class="oqf-dot oqf-dot--${O.esc(normalize(val(p, 'grey')))}"></span>`);
  api.tag('new', { block: false, render: () => `<span class="oqf-new">${O.esc(api.S('new'))}</span>` });
  marker('noteref', (p) => `<sup class="oqf-noteref">(${O.esc(val(p, '1'))})</sup>`);
  marker('star', (p) => `<sup class="oqf-star">${'*'.repeat(Math.max(1, Math.min(4, Number(val(p, 1)) || 1)))}</sup>`);
  api.tag('arrow', { block: false, render: () => '<span class="oqf-arrow">→</span>' });
  // an amount written by hand is DECLARED: the check ignores it and says so in its report
  marker('manual', (p) => api.supplierAmount(val(p), `<span class="oqf-manual" data-oqf="manual">${O.esc(val(p))}</span>`));

  // ---- swatch: one cell per value of a choice, with a colour dot (read from the visual the reader evaluates, else a media chart, else neutral)
  /** Colour of each value of a choice: the first `hex` of the evaluated visual that differs from one value to another. */
  const dotColors = (pid, input, prop, values) => {
    const flat = (o, path = '', out = {}) => { for (const [k, x] of Object.entries(o ?? {})) { if (x && typeof x === 'object') flat(x, `${path}${k}.`, out); else out[`${path}${k}`] = x; } return out; };
    const vis = values.map((v) => { try { return flat(api.reader.evaluate(api.pkg, { product: pid, values: { ...input, [prop.id]: v.id }, ...(api.options.language ? { language: api.options.language } : {}) }).visual); } catch { return {}; } });
    const key = Object.keys(vis[0] ?? {}).find((k) => /(^|\.)hex$/.test(k) && new Set(vis.map((x) => x[k])).size > 1);
    const css = (c) => (typeof c === 'string' && /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([^)]*\))$/i.test(c.trim()) ? c.trim() : null);
    // order of §4.4: settings.swatches by the id of the value, then the `color` or `hex` member of the value in the tariff, then the hex of the visual
    return values.map((v, i) => css(api.options.swatches?.[v.id]) ?? css(v.raw?.color ?? v.raw?.hex ?? v.raw?.data?.color ?? v.raw?.data?.hex) ?? (key ? vis[i][key] : null));
  };
  api.tag('swatch', { positional: 'property', render(p) {
    const target = api.target(p), pid = target.pid;
    const prop = T.property(pid, p.property ?? '');
    if (prop.type !== 'choice') throw new OqfError('property-without-values', `${pid}.${prop.id} is not a choice`);
    const given = api.input('swatch', p, target), values = T.valuesOf(prop).filter((v) => !api.omits(pid, prop.id, v.id)).slice(0, p.limit ? Number(p.limit) : undefined), colors = dotColors(pid, given, prop, values);
    const items = values.map((v, i) => {
      let dot;
      if (colors[i]) dot = `<i class="oqf-swatch__dot" style="background:${O.esc(colors[i])}"></i>`;
      else { const r = api.image({ words: wordsOf(v.label + ' ' + v.id), categories: ['colour-chart'], range: api.options.images?.defaults?.range, supplier: api.options.images?.defaults?.supplier, minimum: 4, quiet: true });
        dot = r.missing ? '<i class="oqf-swatch__dot oqf-swatch__dot--neutral"></i>' : `<img class="oqf-swatch__dot" src="${O.esc(r.uri)}" alt="">`; } // neutral dot when the media library has no chart
      const st = optionState(api, { ...p, display: 'price' }, { product: target.info, prop, value: v }, 'span', given);
      return `<li class="oqf-swatch__cell" data-value="${O.esc(v.id)}">${dot}<span class="oqf-swatch__label">${O.esc(v.label)}</span> ${st.tail}</li>`;
    }).join('');
    return `<ul class="${O.classes('oqf-swatch', api.classFor('swatch', p))}" data-oqf="swatch"${O.attrs({ 'data-product': pid, 'data-property': prop.id })} style="--oqf-columns:${Number(p.columns) || 4}">${items}</ul>`;
  } });

  // ---- qrcode (library `qrcode-generator` passed in `options.qrcode`): inline vector SVG, no network
  const qrSvg = (text, o = {}) => {
    const qrc = api.options.qrcode;
    if (!qrc) throw new OqfError('qrcode-missing', 'qrcode: the qrcode-generator library is not provided (options.qrcode).');
    qrc.stringToBytes = qrc.stringToBytesFuncs['UTF-8']; // accents and vCard in UTF-8
    const qr = qrc(0, o.ecc || 'M'); qr.addData(String(text), 'Byte'); qr.make();
    const n = qr.getModuleCount(), margin = o.margin ?? 4, t = n + 2 * margin; // quiet zone: 4 modules
    let d = ''; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
    const size = Number(o.size ?? 30);
    return `<svg class="oqf-qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" width="${size}mm" height="${size}mm" role="img" aria-label="${O.esc(o.label || 'QR code')}" shape-rendering="crispEdges"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  };
  api.tag('qrcode', { positional: 'text', block: false, render: (p) => qrSvg(p.text, { size: p.size, ecc: p.ecc, label: p.label }) });
  api.filter('qrcode', (v, p) => qrSvg(v, { size: p.size }));

  // ---- field: <input> on screen; anchor "oqf-field:name" that `oqf print fields` replaces by a real PDF field
  api.tag('field', { block: false, render(p) {
    const name = String(p.name ?? ''); if (!/^[\w-]+$/.test(name)) throw new OqfError('field-name', 'field: `name` is required (letters, digits, _ and -).');
    const type = p.type ?? 'text', w = Number(p.w ?? 40), h = Number(p.h ?? 7);
    if (!['text', 'textarea', 'select', 'checkbox', 'radio', 'number'].includes(type)) throw new OqfError('field-type', `field: type "${type}" unknown (text, textarea, select, checkbox, radio, number).`);
    const checked = p.checked === true || p.checked === 'true' || p.checked === 1; // the string "false" is not checked
    let el;
    if (type === 'select') {
      const opts = String(p.options ?? '').split('|');
      if (p.selected != null && !opts.includes(String(p.selected))) throw new OqfError('field-selected-unknown', `field-selected-unknown: ${name}: "${p.selected}" is not one of the options.`);
      el = `<select name="${O.esc(name)}">${opts.map((x) => `<option${p.selected != null && String(p.selected) === x ? ' selected' : ''}>${O.esc(x)}</option>`).join('')}</select>`;
    }
    else if (type === 'textarea') el = `<textarea name="${O.esc(name)}"></textarea>`;
    else if (type === 'radio') el = `<input type="radio" name="${O.esc(p.group ?? name)}" value="${O.esc(p.value ?? name)}"${checked ? ' checked' : ''}>`;
    else el = `<input type="${type}" name="${O.esc(name)}" value="${O.esc(p.value ?? '')}"${checked ? ' checked' : ''}${p.readonly ? ' readonly' : ''}${p.calc ? ` data-oqf-calc="${O.esc(p.calc)}"` : ''}>`;
    const spec = { name, type, group: p.group, options: p.options, calc: p.calc, readonly: !!p.readonly, value: p.value, checked: checked ? true : undefined, selected: p.selected, size: p.size !== undefined ? Number(p.size) : undefined };
    return `<span class="oqf-field"${O.attrs({ 'data-oqf-field': spec })} style="width:${w}mm;height:${h}mm">${el}<a class="oqf-anchor" href="oqf-field:${O.esc(name)}${type === 'radio' ? '?v=' + encodeURIComponent(p.value ?? name) : ''}" tabindex="-1" aria-hidden="true"></a></span>`;
  } });

  // ---- direct reading of tables of the package (supplier data pages): cell, price_text, matrix. Nothing is computed: the values of the package are printed.
  const F = api.F;
  const docOf = (key) => { const d = key ? api.options.packages?.[key] : api.pkg.document; if (!d) throw new OqfError('package-unknown', `package "${key}" unknown (options.packages).`); return d.document ?? d; };
  const num = (v) => (v === null || v === undefined ? null : Number(v));
  const axisValue = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? v : Number(v)); // a number when it is one, else the text (choice axes)
  const descend = (v, depth, i) => (depth === 0 ? v[i] : v.map((x) => descend(x, depth - 1, i)));
  /** Matrix of a "grid" table: `fixed` fixes the axes other than the last two; `transpose` swaps rows and columns. */
  const matrixOf = (doc, id, fixed = {}, transpose = false) => {
    const t = doc.tables?.[id]; if (!t || t.type !== 'grid') throw new OqfError('table-unknown', `grid table unknown: ${id}`);
    let values = t.values; const free = [];
    for (const a of t.axes) { if (a.id in fixed) { const i = a.values.map(String).indexOf(String(fixed[a.id])); if (i < 0) throw new OqfError('value-unknown', `axis ${a.id}: value ${fixed[a.id]} not in ${id}`); values = descend(values, free.length, i); } else free.push(a); }
    if (free.length === 1 && transpose) return { axes: [null, free[0]], rows: [''], columns: free[0].values.map(axisValue), values: [values.map(num)] }; // one-axis table laid in a ROW
    if (free.length === 1) return { axes: [free[0], null], rows: free[0].values.map(axisValue), columns: [null], values: values.map((v) => [num(v)]) };
    if (free.length !== 2) throw new OqfError('free-axes', `${id}: two free axes are needed (${free.length} left: ${free.map((a) => a.id)})`);
    let mat = values.map((l) => l.map(num)), [ar, ac] = free;
    if (transpose) { mat = mat[0].map((_, j) => mat.map((l) => l[j])); [ar, ac] = [ac, ar]; }
    return { axes: [ar, ac], rows: ar.values.map(axisValue), columns: ac.values.map(axisValue), values: mat };
  };
  /** Value of a "rows" table: the row by its first column, the column by its id. */
  const cellOf = (s) => {
    if (s.literal !== undefined) return s.literal;
    const doc = docOf(s.package), t = doc.tables?.[s.table]; if (!t || t.type !== 'rows') throw new OqfError('table-unknown', `rows table unknown: ${s.table}`);
    const ci = t.columns.findIndex((c) => c.id === s.column); if (ci < 0) throw new OqfError('column-unknown', `${s.table}: column ${s.column} unknown`);
    const r = t.rows.find((x) => String(x[0]) === String(s.key)); if (!r) throw new OqfError('row-unknown', `${s.table}: row ${s.key} unknown`);
    return num(r[ci]);
  };
  api.filter('cell', (s) => { const v = cellOf(renameKeys(s)); return v === null || v === undefined ? v : api.supplierAmount(v, v); });
  /** "+ 257,00 €", "+ 8 %", "-80,00 €" from a table cell (`format`: euros | pct | euro_lm; `plus`: write "+" before a positive value). */
  api.filter('price_text', (s0) => {
    const s = renameKeys(s0);
    const v = cellOf(s); if (v === null || v === undefined) return '';
    const f = s.format === 'euro' ? 'euros' : (s.format ?? 'euros'), a = String(Math.abs(v));
    let body = f === 'pct' ? F.percent(a) : f === 'euro_lm' || f === 'euro_ml' ? F.per_lm(a) : F.euros(a);
    if (s.unit) body += ` ${s.unit}`;
    const text = `${s.sign === false ? '' : v < 0 ? '− ' : (s.plus ? '+ ' : '')}${body}${s.suffix ? ' ' + s.suffix : ''}`;
    // a currency amount read from a table of hand-written data cannot be replayed by the reader: it is DECLARED (listed by the check), a percentage is not an amount
    return f === 'pct' ? text : api.supplierAmount(text, `<span class="oqf-manual" data-oqf="manual">${api.tools.esc(text)}</span>`);
  });
  /** Frame mark (red rule of paper around a group of cells): one hex digit per cell, bits 1 top, 2 bottom, 4 left, 8 right. */
  const frame = (c) => { const n = parseInt(c ?? '0', 16) || 0; return [[1, 'oqf-fr-t'], [2, 'oqf-fr-b'], [4, 'oqf-fr-l'], [8, 'oqf-fr-r']].filter(([b]) => n & b).map(([, k]) => k).join(' '); };
  /** The line of a product whose price reads this table (default "base"). */
  const lineOf = (pid, table) => { try { return T.def(pid).lines.find((l) => l.price?.grid === table)?.id ?? 'base'; } catch { return 'base'; } };
  const axisLabel = (a, pid) => { try { return T.lib(T.property(pid, a.id).label); } catch { return a.id; } };
  /**
   * Table ready to print, from `{ groups:[{ product, table, fixed, rows, columns, zones, frames, title, labels, transpose }], corner, heads, hide_empty_rows, hide_empty_columns }`.
   * SELECTION: `rows` (spec or group) keeps the rows whose axis value is in a range "1000-1500" or a list "1000,1500"; `columns` (spec or group) does the same on the columns.
   * The tariff is not changed: only part of the table is printed. Zones and frames keep following their cell (original positions).
   * Printed alone it writes the HTML table; its fields (corner, groups, rows[].cells) are readable by a template.
   */
  api.filter('matrix', (raw) => {
    const spec = renameKeys(raw);
    if (!Array.isArray(spec.groups) || !spec.groups.length) throw new OqfError('matrix-groups', 'matrix: `groups` (a list of tables) is required.');
    const gs = spec.groups.map((g0) => { const g = renameKeys(g0); const doc = docOf(g.package); return { g, m: matrixOf(doc, g.table, g.fixed ?? {}, !!g.transpose) }; });
    const rows = gs[0].m.rows;
    const rowSel = readSelection(spec.rows, 'rows');
    const keepRow = rows.map((r, i) => (!rowSel || rowSel(r)) && (!spec.hide_empty_rows || gs.some(({ m }) => m.values[i].some((v) => v !== null))));
    for (const x of gs) {
      const colSel = readSelection(x.g.columns ?? spec.columns, 'columns');
      const rSel = readSelection(x.g.rows, 'rows');
      if (rSel) rows.forEach((r, i) => { if (!rSel(r)) keepRow[i] = false; });
      x.cols = x.m.columns.map((_, j) => j).filter((j) => (!colSel || colSel(x.m.columns[j])) && (!spec.hide_empty_columns || x.m.values.some((l, i) => keepRow[i] && l[j] !== null)));
      if (!x.cols.length) throw new OqfError('matrix-empty', `matrix: no column of ${x.g.table} is in the selection`);
    }
    if (!keepRow.some(Boolean)) throw new OqfError('matrix-empty', 'matrix: no row is in the selection');
    const head = (v) => (typeof v === 'number' ? F.number(v, { decimals: 0 }) : String(v));
    const first = gs[0], corner = spec.corner ?? (first.m.axes[0] && first.m.axes[1] ? `${axisLabel(first.m.axes[0], first.g.product)} × ${axisLabel(first.m.axes[1], first.g.product)}` : '');
    const out = { corner, groups: gs.map(({ g, m, cols }) => ({ title: g.title ?? '', columns: g.labels ?? cols.map((j) => head(m.columns[j])) })), rows: [] };
    const titled = out.groups.some((g) => g.title);
    const rowsHtml = [];
    rows.forEach((l, i) => {
      if (!keepRow[i]) return;
      const cells = [], tds = [];
      gs.forEach(({ g, m, cols }, gi) => cols.forEach((j) => {
        const v = m.values[i][j], z = (g.zones?.[i] ?? '')[j] ?? '', zone = z && z !== '.' ? `oqf-grid__zone-${z}` : '', fr = frame(g.frames?.[i]?.[j]);
        const axes = m.axes.map((a) => a?.id).filter(Boolean), pairs = [[m.axes[0]?.id, l], [m.axes[1]?.id, m.columns[j]]].filter(([k]) => k);
        const input = { ...Object.fromEntries(pairs), ...(g.input ?? {}), ...(g.fixed ?? {}) };
        const text = v === null ? '' : F.number(v, { decimals: 2, short: true });
        cells.push({ text, empty: v === null, group: gi, ...(v !== null ? { amount: v.toFixed(2), product: g.product, input: JSON.stringify(input), axes: axes.join(',') } : {}) });
        tds.push(v === null ? `<td class="${O.classes('oqf-grid__cell oqf-grid__cell--empty', zone, fr)}"></td>`
          : `<td class="${O.classes('oqf-price oqf-grid__cell', zone, fr)}"${O.attrs({ 'data-amount': v.toFixed(2), 'data-product': g.product, 'data-input': input, 'data-axes': axes.join(','), 'data-line': g.line ?? lineOf(g.product, g.table) })}>${O.esc(text)}</td>`);
      }));
      const headText = spec.heads?.[String(l)] ?? head(l);
      out.rows.push({ head: headText, cells });
      rowsHtml.push(`<tr><th class="oqf-grid__row">${O.esc(headText)}</th>${tds.join('')}</tr>`);
    });
    const titleRow = titled ? `<tr><th class="oqf-grid__corner"></th>${out.groups.map((g, gi) => `<th class="oqf-grid__group" colspan="${gs[gi].cols.length}">${O.esc(g.title)}</th>`).join('')}</tr>` : '';
    const headRow = spec.no_columns ? '' : `<tr><th class="oqf-grid__corner">${O.esc(corner)}</th>${out.groups.map((g) => g.columns.map((c) => `<th class="oqf-grid__head">${O.esc(c)}</th>`).join('')).join('')}</tr>`;
    const html = `<table class="oqf-grid oqf-grid--matrix" data-oqf="matrix"><thead>${titleRow}${headRow}</thead><tbody>${rowsHtml.join('')}</tbody></table>`;
    Object.defineProperty(out, 'toString', { value: () => html, enumerable: false });
    Object.defineProperty(out, 'html', { value: html, enumerable: false });
    return out;
  });
}
