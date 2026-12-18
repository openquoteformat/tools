// design.js: design.json -> the HTML of one page (Part 4 sections 9.1 to 9.3). The positions and the sizes come from the layout model of 9.3 and from nothing
// else: two programs that read the same description and the same plan draw the same page. Everything is in millimetres, except the font size and the rule
// width (points). The HTML is a pure function of the description and of the plan; every text goes through one escaping (`esc`); the fields and the boxes are
// those of the functions of section 8 (`view`, tags.js).

import { esc } from '@openquoteformat/print';
import { FactoryError } from './errors.js';

/** Defaults of the layout model (9.2, 9.3). */
export const DEFAULTS = { fontSize: 7, ruleWidth: 0.3, gap: 2, titleSize: 10, titleHeight: 5, lineHeight: 1.3, margin: 10, rowHeight: 6, minFont: 4 };
/** Millimetres in a point. */
export const MM_PER_PT = 25.4 / 72;
/** Default heights of a block, by kind (9.3 point 2). */
/** Space (mm) between a rule and the start of a field, so that the text does not touch it. */
const PAD = 0.8;
const BLOCK_HEIGHT = { slot: 8, text: 5, ticks: 6, pick: 6 };
const EPS = 0.005;
const r3 = (x) => Math.round(x * 1000) / 1000;

/** The margin of a paper in mm: `10mm`, `10`, or four values `10mm 8mm` (CSS order). Only the single value is supported by the model: the others are averaged by side. */
export function marginMm(margin) {
  if (margin === undefined || margin === null) return [DEFAULTS.margin, DEFAULTS.margin, DEFAULTS.margin, DEFAULTS.margin];
  const parts = String(margin).trim().split(/\s+/).map((x) => { const m = x.match(/^([0-9.]+)\s*(mm|cm|pt)?$/); if (!m) throw new FactoryError('design', `the margin '${margin}' is not a length in mm, cm or pt`); return Number(m[1]) * (m[2] === 'cm' ? 10 : m[2] === 'pt' ? MM_PER_PT : 1); });
  const [t, r = t, b = t, l = r] = parts;
  return [t, r, b, l];
}

/** The kind of a block. */
export const blockKind = (b) => ('slot' in b ? 'slot' : 'text' in b ? 'text' : 'ticks' in b ? 'ticks' : 'pick' in b ? 'pick' : 'render');

/** The slots a design draws, with where: [{ slot, kind: 'column' | 'slot' | 'ticks' | 'pick' }]. */
export function drawnSlots(design) {
  const out = [];
  for (const c of design.columns ?? []) out.push({ slot: c.slot, kind: 'column' });
  for (const part of ['header', 'body', 'footer']) {
    for (const item of design[part] ?? []) {
      for (const b of Array.isArray(item) ? item : [item]) {
        const k = blockKind(b);
        if (k === 'slot') out.push({ slot: b.slot, kind: 'slot' });
        else if (k === 'ticks') for (const t of b.ticks) out.push({ slot: t.slot, kind: 'ticks' });
        else if (k === 'pick') out.push({ slot: b.pick, kind: 'pick' });
      }
    }
  }
  return out;
}

/**
 * Rule F12 on a design: it matches its form (a `table` has columns, a `sheet` a body), every slot named exists with a type that fits its block, every slot is drawn
 * once or declared `unused`, the groups cover consecutive columns. It needs no rendering.
 * @returns {string[]} the problems found (empty when the design is sound)
 */
export function checkDesign(design, mapping, layout) {
  const problems = [];
  if (layout === 'table' && !(design.columns?.length > 0)) problems.push('a form that is a table has `columns`');
  if (layout === 'table' && design.body) problems.push('a form that is a table has no `body`');
  if (layout === 'sheet' && !(design.body?.length > 0)) problems.push('a form that is a sheet has a `body`');
  if (layout === 'sheet' && design.columns) problems.push('a form that is a sheet has no `columns`');
  const slots = mapping.slots ?? {};
  const seen = new Map();
  for (const d of drawnSlots(design)) {
    const s = slots[d.slot];
    if (!s) { problems.push(`'${d.slot}' is not a slot of mapping.json`); continue; }
    seen.set(d.slot, (seen.get(d.slot) ?? 0) + 1);
    if (d.kind === 'ticks' && s.type !== 'check') problems.push(`'${d.slot}' is in a group of ticks and is a ${s.type}, not a check`);
    if (d.kind === 'pick' && s.type !== 'choice') problems.push(`'${d.slot}' is in a group of choices and is a ${s.type}, not a choice`);
    if (d.kind === 'slot' && s.type === 'check') problems.push(`'${d.slot}' is a check: it is drawn in a group of ticks`);
    if (d.kind === 'column' && s.scope !== 'entry') problems.push(`'${d.slot}' is a column and its scope is ${s.scope}, not entry`);
    if (d.kind !== 'column' && layout === 'table' && s.scope === 'entry') problems.push(`'${d.slot}' is a slot of an entry, which a form that is a table draws in its columns, not in a block`);
  }
  for (const [id, n] of seen) if (n > 1) problems.push(`'${id}' is drawn ${n} times`);
  for (const [id, s] of Object.entries(slots)) if (!seen.has(id) && s.unused !== true) problems.push(`the slot '${id}' is not drawn and not declared unused`);
  const cols = (design.columns ?? []).map((c) => c.slot);
  const covered = [];
  for (const g of design.groups ?? []) {
    const a = cols.indexOf(g.from), b = cols.indexOf(g.to);
    if (a < 0 || b < 0 || b < a) { problems.push(`the group '${g.title}' goes from '${g.from}' to '${g.to}', which are not columns in that order`); continue; }
    for (let i = a; i <= b; i++) { if (covered.includes(i)) problems.push(`the group '${g.title}' overlaps another group on '${cols[i]}'`); covered.push(i); }
  }
  for (const c of design.columns ?? []) {
    const s = slots[c.slot];
    if (c.values && s && s.type !== 'choice') problems.push(`the column '${c.slot}' has values and its slot is a ${s.type}, not a choice`);
  }
  return problems;
}

/**
 * The page of a design.
 * @param {any} design design.json
 * @param {{ paper: { w: number, h: number, margin: number[] }, view: any, pc: any, form: any, perPage?: number, worst?: boolean, locale: string,
 *   measure?: (text: string, pt: number) => number, component?: (name: string, w: number, h: number) => string }} io
 *   `worst`: measurement for the validation only (every code of a legend, no HTML); `measure`: the width in mm of a text, for the lines of `notes`
 * @returns {{ html: string, height: number, usable: { w: number, h: number }, issues: string[] }}
 */
export function layoutPage(design, io) {
  const st = { ...DEFAULTS, ...design.style };
  const text = (l) => io.view.text(l);
  const [mt, mr, mb, ml] = io.paper.margin;
  const usable = { w: r3(io.paper.w - ml - mr), h: r3(io.paper.h - mt - mb) };
  const rule = r3(st.ruleWidth * MM_PER_PT);
  const gap = st.gap;
  const lineH = (pt) => r3(pt * st.lineHeight * MM_PER_PT);
  const issues = [];
  const fontOf = (...sizes) => { const f = sizes.find((x) => x !== undefined) ?? st.fontSize; if (f < st.minFont) issues.push(`a font size of ${f} pt is under ${st.minFont} pt`); return f; };
  const emit = io.worst !== true;
  const sections = []; // { h, html }

  // ---- 1. title ---------------------------------------------------------------------------------------------------------
  const title = text(design.title);
  if (title) sections.push({ h: st.titleHeight, html: `<div class="oqf-title" style="height:${st.titleHeight}mm;line-height:${st.titleHeight}mm;font-size:${st.titleSize}pt">${esc(title)}</div>` });

  // ---- blocks and rows of blocks (9.3 point 2) -------------------------------------------------------------------------------
  /** A block of width `w` and height `h`: a rectangle with a border of the rule width. */
  function block(b, w, h) {
    const kind = blockKind(b), pt = fontOf(b.fontSize);
    const inW = r3(w - 2 * rule), inH = r3(h - 2 * rule);
    let inner = '';
    if (kind === 'slot') {
      const cap = text(b.caption), capH = cap ? lineH(pt) : 0;
      if (emit) {
        inner = (cap ? `<div class="oqf-caption" style="height:${capH}mm;line-height:${capH}mm">${esc(cap)}</div>` : '')
          + `<div class="oqf-block__body" style="height:${r3(inH - capH)}mm">${io.view.slot(io.pc, { name: b.slot, w: r3(inW - PAD), h: r3(inH - capH), size: pt })}</div>`;
      }
    } else if (kind === 'text') {
      if (emit) inner = `<div class="oqf-text">${esc(text(b.text)).replace(/\n/g, '<br>')}</div>`;
    } else if (kind === 'ticks' || kind === 'pick') {
      const head = text(b.title), headH = head ? lineH(pt) : 0;
      const items = kind === 'ticks' ? b.ticks : b.values;
      const fixed = items.reduce((s, i) => s + (i.w ?? 0), 0), free = items.filter((i) => i.w === undefined).length;
      const share = free ? Math.max(0, r3((inW - fixed) / free)) : 0;
      if (emit) {
        const cells = items.map((i) => {
          const cw = i.w ?? share;
          const call = kind === 'ticks' ? io.view.tick(io.pc, { slot: i.slot, label: i.label, image: i.image, w: 4 }) : io.view.pick(io.pc, { slot: b.pick, value: i.value, label: i.label, image: i.image, w: 4 });
          return `<div class="oqf-box" style="width:${cw}mm">${call}</div>`;
        }).join('');
        inner = (head ? `<div class="oqf-caption" style="height:${headH}mm;line-height:${headH}mm">${esc(head)}</div>` : '')
          + `<div class="oqf-boxes" style="height:${r3(inH - headH)}mm">${cells}</div>`;
      }
    } else if (kind === 'render') {
      if (emit) inner = io.component ? io.component(b.render, inW, inH) : '';
    }
    return `<div class="oqf-block oqf-block--${kind}" style="width:${w}mm;height:${h}mm;font-size:${pt}pt;line-height:${st.lineHeight}">${inner}</div>`;
  }

  /** A row of blocks: side by side, the blocks without `w` share the width that is left. */
  function row(item, where) {
    const blocks = Array.isArray(item) ? item : [item];
    const fixed = blocks.reduce((s, b) => s + (b.w ?? 0), 0), free = blocks.filter((b) => b.w === undefined).length, gaps = gap * (blocks.length - 1);
    const rest = usable.w - fixed - gaps;
    if (rest < -EPS || (free > 0 && rest < 1)) issues.push(`${where}: a row of blocks is ${r3(fixed + gaps)} mm wide before its free blocks, the usable width is ${usable.w} mm`);
    const share = free ? Math.max(0, r3(rest / free)) : 0;
    const h = Math.max(...blocks.map((b) => b.h ?? BLOCK_HEIGHT[blockKind(b)] ?? 0));
    for (const b of blocks) if (blockKind(b) === 'render' && b.h === undefined) issues.push(`${where}: a render block has no h`);
    const html = emit ? `<div class="oqf-row-of-blocks" style="height:${h}mm;gap:${gap}mm">${blocks.map((b) => block(b, b.w ?? share, h)).join('')}</div>` : '';
    return { h, html };
  }
  /** The rows of a part (header, body, footer), separated by the gap: one section. */
  function rowsSection(items, where) {
    if (!items?.length) return;
    const rows = items.map((it, i) => row(it, `${where}[${i}]`));
    const h = r3(rows.reduce((s, r) => s + r.h, 0) + gap * (rows.length - 1));
    sections.push({ h, html: emit ? `<div class="oqf-rows-of-blocks" style="height:${h}mm;gap:${gap}mm">${rows.map((r) => r.html).join('')}</div>` : '' });
  }

  // ---- 2. header ----------------------------------------------------------------------------------------------------------
  rowsSection(design.header, 'header');

  // ---- 3. the table (9.3 point 4) or the body -------------------------------------------------------------------------------
  if (design.columns) sections.push(table());
  else rowsSection(design.body, 'body');

  function table() {
    const cols = design.columns;
    const widths = cols.map((c) => c.w);
    const W = r3(widths.reduce((a, b) => a + b, 0));
    if (W > usable.w + EPS) issues.push(`the columns are ${W} mm wide, the usable width is ${usable.w} mm`);
    const groups = design.groups ?? [];
    const anyVertical = cols.some((c) => c.vertical);
    const anyN = cols.some((c) => c.n !== undefined);
    const groupH = groups.length ? 5 : 0, nH = anyN ? 4 : 0;
    const headH = design.headerHeight ?? (anyVertical ? 26 : 7) + nH + groupH;
    const rowH = design.rowHeight ?? st.rowHeight;
    const lines = io.perPage ?? io.pc.sheet.entries.length + (io.pc.sheet.blank ?? 0);
    const count = io.worst ? lines : io.pc.sheet.entries.length + (io.pc.sheet.blank ?? 0);
    const H = r3(headH + lines * rowH);
    if (!emit) return { h: H, html: '' };
    const xs = []; let acc = 0;
    for (const w of widths) { xs.push(acc); acc = r3(acc + w); }
    const groupOf = (i) => groups.find((g) => { const a = cols.findIndex((c) => c.slot === g.from), b = cols.findIndex((c) => c.slot === g.to); return i >= a && i <= b; });
    // heading: each cell is placed at its place, in millimetres
    const cells = [];
    const box = (x, y, w, h, inner, cls = '') => `<div class="oqf-th ${cls}" style="left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm">${inner}</div>`;
    for (const g of groups) {
      const a = cols.findIndex((c) => c.slot === g.from), b = cols.findIndex((c) => c.slot === g.to);
      if (a < 0 || b < a) continue;
      cells.push(box(xs[a], 0, r3(xs[b] + widths[b] - xs[a]), groupH, `<span>${esc(text(g.title))}</span>`, 'oqf-th--group'));
    }
    cols.forEach((c, i) => {
      const grouped = groupOf(i) !== undefined, top = grouped ? groupH : 0, avail = r3(headH - top);
      const pt = fontOf(c.fontSize);
      const hasN = c.n !== undefined, zone = r3(avail - (hasN ? nH : 0));
      const ttl = text(c.title);
      const img = c.image ? `<img class="oqf-th__image" src="${esc(io.view.image(c.image))}" alt="">` : '';
      let body;
      if (c.values) {
        const subW = r3(c.w / c.values.length), tH = ttl ? lineH(pt) : 0;
        const subs = c.values.map((v) => {
          const vi = v.image ? `<img class="oqf-th__image" src="${esc(io.view.image(v.image))}" alt="">` : '';
          const vl = text(v.label);
          return `<div class="oqf-th__sub" style="width:${subW}mm;height:${r3(zone - tH)}mm">${vi}<span class="oqf-th__title${c.vertical ? ' oqf-th__title--vertical' : ''}">${esc(vl)}</span></div>`;
        }).join('');
        body = `${ttl ? `<div class="oqf-th__line" style="height:${tH}mm">${esc(ttl)}</div>` : ''}<div class="oqf-th__subs" style="height:${r3(zone - tH)}mm">${subs}</div>`;
      } else {
        body = `${img}<span class="oqf-th__title${c.vertical ? ' oqf-th__title--vertical' : ''}">${esc(ttl)}</span>`;
      }
      cells.push(box(xs[i], top, c.w, zone, body, `oqf-th--col${c.values ? ' oqf-th--values' : ''}`));
      if (hasN) cells.push(box(xs[i], r3(top + zone), c.w, nH, `<span>${esc(String(c.n))}</span>`, 'oqf-th--n'));
      // the rule at the right of the column, over the whole height of the heading (a column of no group takes the whole height)
    });
    const lastOfGroup = (i) => { const g = groupOf(i); return g === undefined || cols.findIndex((c) => c.slot === g.to) === i; };
    // a rule between two columns of a group starts under the group line; the right edge of a group and of a column of no group go all the way up
    const rules = cols.map((c, i) => { const top = lastOfGroup(i) ? 0 : groupH; return `<div class="oqf-vr" style="left:${r3(xs[i] + c.w)}mm;top:${top}mm;height:${r3(headH - top)}mm"></div>`; }).join('');
    const hline = (x, y, w) => `<div class="oqf-hr" style="left:${x}mm;top:${y}mm;width:${w}mm"></div>`;
    const hr = hline(0, headH, W)
      + groups.map((g) => { const a = cols.findIndex((c) => c.slot === g.from), b = cols.findIndex((c) => c.slot === g.to); return a < 0 || b < a ? '' : hline(xs[a], groupH, r3(xs[b] + widths[b] - xs[a])); }).join('')
      + cols.map((c, i) => (c.n !== undefined ? hline(xs[i], r3(headH - nH), c.w) : '')).join('')
      + cols.map((c, i) => (c.values && text(c.title) ? hline(xs[i], r3((groupOf(i) ? groupH : 0) + lineH(fontOf(c.fontSize))), c.w) : '')).join('');
    // lines
    const rowsHtml = [];
    for (let m = 1; m <= count; m++) {
      const entry = io.pc.sheet.entries[m - 1] ?? null, blank = entry === null;
      const pcRow = { ...io.pc, entry, row: { n: m, blank } };
      const tds = cols.map((c, i) => {
        const pt = fontOf(c.fontSize), fw = r3(c.w - rule - PAD), fh = r3(rowH - rule);
        let inner, cls = '';
        const decl = io.pc.form.slots[c.slot];
        if (c.values) {
          const subW = r3(c.w / c.values.length);
          inner = c.values.map((v) => `<div class="oqf-td__sub" style="width:${subW}mm">${io.view.pick(pcRow, { slot: c.slot, value: v.value, w: Math.min(4, r3(rowH - 1.2), r3(subW - 1.2)) })}</div>`).join('');
        } else if (decl?.type === 'check') {
          inner = `<div class="oqf-td__center">${io.view.tick(pcRow, { slot: c.slot, w: Math.min(4, r3(rowH - 1.2), r3(c.w - 1.2)) })}</div>`;
        } else {
          inner = io.view.slot(pcRow, { name: c.slot, w: fw, h: fh, size: pt }); cls = ' oqf-td--field';
        }
        return `<div class="oqf-td${cls}" style="left:${xs[i]}mm;width:${c.w}mm;height:${rowH}mm;font-size:${pt}pt">${inner}</div>`;
      }).join('');
      rowsHtml.push(`<div class="oqf-tr oqf-row${blank ? ' oqf-row--blank' : ''}" data-row="${m}" style="top:${r3(headH + (m - 1) * rowH)}mm;height:${rowH}mm;width:${W}mm">${tds}${cols.map((c, i) => `<div class="oqf-vr" style="left:${r3(xs[i] + c.w)}mm;top:0;height:${rowH}mm"></div>`).join('')}<div class="oqf-hr" style="left:0;top:${r3(rowH - rule)}mm;width:${W}mm"></div></div>`);
    }
    const html = `<div class="oqf-table oqf-rows" style="width:${W}mm;height:${H}mm;font-size:${st.fontSize}pt;line-height:${st.lineHeight}"><div class="oqf-thead" style="width:${W}mm;height:${headH}mm">${cells.join('')}${rules}${hr}</div>${rowsHtml.join('')}`
      + `<div class="oqf-frame" style="width:${W}mm;height:${H}mm"></div></div>`;
    return { h: H, html };
  }

  // ---- 4. the legends (9.3 point 5) ----------------------------------------------------------------------------------------
  for (const [i, lg] of (design.legend ?? []).entries()) {
    const p = { table: lg.codes, column: lg.column, label: lg.label, used: lg.used, scope: lg.scope };
    const items = io.view.codesItems(io.pc, p, { all: io.worst === true });
    if (!items.length) continue;
    const n = Math.max(1, lg.columns ?? 1), pt = fontOf(lg.fontSize), lh = lineH(pt);
    const perCol = Math.ceil(items.length / n), head = text(lg.title);
    const h = r3(((head ? 1 : 0) + perCol) * lh);
    const colW = r3((usable.w - (n - 1) * 2 * gap) / n);
    let html = '';
    if (emit) {
      const base = Math.floor(items.length / n), extra = items.length % n;
      const cols = []; let at = 0;
      for (let k = 0; k < n; k++) { const take = base + (k < extra ? 1 : 0); cols.push(items.slice(at, at + take)); at += take; }
      html = `<div class="oqf-codes oqf-legend" data-legend="${i}" style="height:${h}mm;font-size:${pt}pt">`
        + (head ? `<div class="oqf-codes__title" style="height:${lh}mm;line-height:${lh}mm">${esc(head)}</div>` : '')
        + `<div class="oqf-codes__columns" style="gap:${2 * gap}mm">${cols.map((col) => `<div class="oqf-codes__column" style="width:${colW}mm">${col.map((it) => `<div class="oqf-codes__item" style="height:${lh}mm;line-height:${lh}mm"><b>${esc(it.code)}</b> – ${esc(it.label)}</div>`).join('')}</div>`).join('')}</div></div>`;
    }
    sections.push({ h, html });
  }

  // ---- 5. footer, 6. notes ------------------------------------------------------------------------------------------------
  rowsSection(design.footer, 'footer');
  const notes = text(design.notes);
  if (notes) {
    const lines = notes.split('\n'), pt = fontOf(), lh = lineH(pt);
    if (io.measure) for (const l of lines) if (io.measure(l, pt) > usable.w + EPS) issues.push(`a line of notes is wider than the usable width (${usable.w} mm): ${JSON.stringify(l.slice(0, 40))}`);
    const h = r3(lines.length * lh);
    sections.push({ h, html: emit ? `<div class="oqf-notes" style="height:${h}mm;font-size:${pt}pt">${lines.map((l) => `<div style="height:${lh}mm;line-height:${lh}mm">${esc(l)}</div>`).join('')}</div>` : '' });
  }

  // ---- the page: the sections follow each other, separated by the gap (9.3 point 2) ---------------------------------------
  const height = r3(sections.reduce((s, x) => s + x.h, 0) + gap * Math.max(0, sections.length - 1));
  if (height > usable.h + EPS) issues.push(`the page is ${height} mm high, the usable height is ${usable.h} mm`);
  const html = emit ? sections.map((s, i) => `<div class="oqf-section" style="${i ? `margin-top:${gap}mm;` : ''}height:${s.h}mm">${s.html}</div>`).join('') : '';
  return { html, height, usable, issues };
}
