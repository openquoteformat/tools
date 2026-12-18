// tags.js: the functions of the forms of Part 4 section 8 (`slot`, `tick`, `pick`, `rows`, `codes`, with their French aliases), written once.
// `createView` builds the HTML of a field, a box, a legend: the design renderer (design.js) calls it directly and the Liquid tags below are thin
// wrappers around it, so a form written by hand and a form written from a design give the same HTML. The fields are those of the `field` tag of
// the print module (`api.implementations.get('field')`); nothing about PDF fields is written again here.
// What is read is the plan and the tables of the package: no tag reads the order or evaluates a condition (principle 3).

import { OqfError, esc, parseArguments } from '@openquoteformat/print';
import { labelText } from '@openquoteformat/reader/browser';

/** Names of the functions: the official name first, then the French alias (the word `case` is a Liquid tag, so the box is `coche`). */
export const TAG_NAMES = { slot: ['slot', 'zone'], tick: ['tick', 'coche'], pick: ['pick', 'choix'], rows: ['rows', 'lignes'], codes: ['codes'] };
/** Names of the parameters: the official one, then its French alias. */
const PARAM_ALIASES = {
  slot: { nom: 'name' },
  tick: { zone: 'slot', libelle: 'label' },
  pick: { zone: 'slot', valeur: 'value', libelle: 'label' },
  codes: { utilises: 'used', 'utilisés': 'used', portee: 'scope', 'portée': 'scope' },
};
const SLOT_ID = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

/** A text by language (a string, or `{ en, fr }`) in the language of the request. */
export const textOf = (label, locale, defaultLocale) => (label === undefined || label === null ? '' : labelText(label, locale, defaultLocale, 'technical', []));

/** `state` entries: see `createView`. The name of the PDF field of a cell (section 10.2). */
export function fieldName(pc, scope, slotId) {
  const base = `${pc.form.form}__s${pc.sheet.n}__`;
  if (scope === 'order') return `${base}c__${slotId}`;
  if (scope === 'total') return `${base}t__${slotId}`;
  return `${base}r${pc.row.n}__${slotId}`;
}

/**
 * The functions of the forms, bound to a print engine.
 * @param {any} api the print engine (`open(...).api`): its `field` tag writes the fields, its `fail` writes the visible errors
 * @param {{ tables: Record<string, any>, locale: string, defaultLocale: string, image: (path: string) => string, badChar: (text: string) => string | null, errors: any[] }} state
 *   `tables`: the correspondence tables of the package; `image`: the address of a pictogram of the package (copied next to the HTML), throws an OqfError when it is not there;
 *   `badChar`: the first character of a text that the font of the fields cannot draw, or null; `errors`: where the visible errors of the cells are counted
 */
export function createView(api, state) {
  const fieldTag = api.implementations.get('field');
  const text = (label) => textOf(label, state.locale, state.defaultLocale);

  /** Where the cell of a slot is, and the name of its field. `pc`: { form, sheet, entry, row } (the page being written). */
  function locate(pc, slotId) {
    if (typeof slotId !== 'string' || !SLOT_ID.test(slotId)) throw new OqfError('slot-name', `the slot name is required (a lower-case word with single _), not ${JSON.stringify(slotId)}`);
    const decl = pc.form.slots[slotId];
    if (!decl) throw new OqfError('slot-unknown', `'${slotId}' is not a slot of the form '${pc.form.form}'`);
    if (decl.scope === 'order') return { decl, cell: pc.form.common?.[slotId], name: fieldName(pc, 'order', slotId) };
    if (decl.scope === 'total') return { decl, cell: pc.sheet.totals?.[slotId], name: fieldName(pc, 'total', slotId), total: true };
    if (!pc.row) throw new OqfError('slot-no-entry', `the slot '${slotId}' is the slot of an entry: it is written inside {% rows %}, or in a form that is a sheet`);
    return { decl, cell: pc.row.blank ? undefined : pc.entry?.cells?.[slotId], name: fieldName(pc, 'entry', slotId), blank: pc.row.blank === true };
  }

  /** An error of a cell that is visible and counted: a cell the planner flagged, or a character the font cannot draw. */
  function cellErrors(pc, slotId, cell, valueText) {
    const found = [];
    if (cell?.error) found.push({ code: cell.error, message: `${pc.form.form} page ${pc.sheet.n}, slot '${slotId}': ${cell.error}${cell.hint ? ` (${cell.hint})` : ''}` });
    const bad = valueText ? state.badChar(valueText) : null;
    if (bad) found.push({ code: 'glyph-missing', message: `${pc.form.form} page ${pc.sheet.n}, slot '${slotId}': the font of the fields cannot draw '${bad}' (U+${bad.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}); the field is left empty` });
    for (const e of found) state.errors.push({ function: 'slot', form: pc.form.form, sheet: pc.sheet.n, slot: slotId, ...e });
    return found;
  }

  /** The state of a cell for its markers: `data-state` and the classes of a cell to complete or in error. */
  const stateOf = (cell, blank) => (blank ? 'blank' : cell?.state ?? 'empty');
  const markers = (slotId, cell, blank, errors) => {
    const st = stateOf(cell, blank);
    return {
      cls: `${st === 'todo' ? ' oqf-slot--todo' : ''}${errors.length ? ' oqf-slot--error' : ''}`,
      attrs: ` data-slot="${esc(slotId)}" data-state="${esc(st)}"${st === 'todo' && cell.hint ? ` title="${esc(cell.hint)}"` : ''}${errors.length ? ` title="${esc(errors.map((e) => e.message).join(' / '))}" data-oqf-error="${esc(errors[0].code)}"` : ''}`,
    };
  };
  /** The `span` of `field`, given the markers of a slot. */
  const dress = (html, m, flag) => html.replace('<span class="oqf-field"', () => `<span class="oqf-field oqf-slot${m.cls}"${m.attrs}`).replace(/<\/span>$/, () => `${flag ? '<b class="oqf-slot__flag" aria-hidden="true">!</b>' : ''}</span>`);

  /** `slot`: the value of a slot as a field (text, number or textarea), editable unless `readonly`. */
  function slot(pc, p) {
    const slotId = p.name;
    const at = locate(pc, slotId);
    if (at.decl.type === 'check') throw new OqfError('slot-type', `the slot '${slotId}' is a check: it is written with {% tick %}`);
    if (at.total && !at.cell) return ''; // a total of the last page, on another page: nothing to write
    const value = at.cell?.state === 'filled' ? String(at.cell.value) : '';
    const errors = cellErrors(pc, slotId, at.cell, value);
    const type = p.type ?? (at.decl.type === 'number' ? 'number' : 'text');
    if (!['text', 'number', 'textarea'].includes(type)) throw new OqfError('slot-param', `slot: type '${type}' unknown (text, number, textarea)`);
    const shown = errors.length ? '' : value; // a character that cannot be drawn is never replaced by a "?": the field stays empty and the error is shown
    const w = Number(p.w ?? 20), h = Number(p.h ?? 7);
    let html = fieldTag.render({ name: at.name, type, w, h, value: shown, readonly: p.readonly === true || p.readonly === 'true', size: p.size }, api);
    if (type === 'textarea' && shown) html = html.replace('></textarea>', () => `>${esc(shown)}</textarea>`);
    return dress(html, markers(slotId, at.cell, at.blank, errors), errors.length > 0);
  }

  /** A pictogram of the package and a label, as they stand beside a box. */
  function beside(p) {
    const image = p.image ? `<img class="oqf-box__image" src="${esc(state.image(String(p.image)))}" alt="">` : '';
    const label = p.label !== undefined && p.label !== '' ? `<span class="oqf-box__label">${esc(text(p.label))}</span>` : '';
    return image + label;
  }

  /** `tick`: a box for a slot of type check, ticked when the plan says true. */
  function tick(pc, p) {
    const slotId = p.slot;
    const at = locate(pc, slotId);
    if (at.decl.type !== 'check') throw new OqfError('tick-type', `the slot '${slotId}' is not a check: {% tick %} is for a slot of type check`);
    if (at.total && !at.cell) return '';
    const on = at.cell?.state === 'filled' && at.cell.value === true;
    const errors = cellErrors(pc, slotId, at.cell, '');
    const side = Number(p.w ?? 5);
    const field = fieldTag.render({ name: at.name, type: 'checkbox', w: side, h: side, checked: on }, api);
    const m = markers(slotId, at.cell, at.blank, errors);
    return `<span class="oqf-tick${on ? ' oqf-tick--on' : ''}${m.cls}"${m.attrs}>${field}${beside(p)}</span>`;
  }

  /** `pick`: one box of a group for a slot of type choice, ticked when the plan holds this value. */
  function pick(pc, p) {
    const slotId = p.slot;
    const at = locate(pc, slotId);
    if (at.decl.type !== 'choice') throw new OqfError('pick-type', `the slot '${slotId}' is not a choice: {% pick %} is for a slot of type choice`);
    if (p.value === undefined || p.value === null || p.value === '') throw new OqfError('pick-value', `pick: the parameter value is required (slot '${slotId}')`);
    if (at.total && !at.cell) return '';
    const value = String(p.value);
    const chosen = at.cell?.state === 'filled' ? String(at.cell.value) : null;
    const on = chosen === value;
    const errors = cellErrors(pc, slotId, at.cell, '');
    const side = Number(p.w ?? 5);
    // `selected` (the value of the plan) travels with every box of the group; `checked` would tick the last box of the group in the PDF
    let field = fieldTag.render({ name: at.name, type: 'radio', group: at.name, value, w: side, h: side, ...(chosen !== null ? { selected: chosen } : {}) }, api);
    if (on) field = field.replace('<input type="radio"', () => '<input type="radio" checked');
    const m = markers(slotId, at.cell, at.blank, errors);
    return `<span class="oqf-pick${on ? ' oqf-pick--on' : ''}${m.cls}"${m.attrs} data-value="${esc(value)}">${field}${beside(p)}</span>`;
  }

  /** The codes of a table: [{ code, label }], all of them, or those the cells of the page (or of the form) took from this table. */
  function codesItems(pc, p, { all = false } = {}) {
    const table = state.tables[p.table];
    if (!table || table.type !== 'rows') throw new OqfError('codes-table', `codes: '${p.table}' is not a table of the package (a table of type rows)`);
    const col = p.column ?? 'code', lab = p.label ?? 'label';
    const ci = table.columns.findIndex((c) => c.id === col), li = table.columns.findIndex((c) => c.id === lab);
    if (ci < 0) throw new OqfError('codes-column', `codes: the table '${p.table}' has no column '${col}'`);
    const rows = table.rows.map((r) => ({ code: r[ci] === null ? '' : String(r[ci]), label: li < 0 || r[li] === null ? '' : String(r[li]) })).filter((r) => r.code !== '' && r.code !== '*');
    const used = p.used === undefined ? true : !(p.used === false || p.used === 'false');
    if (all || !used) return dedupe(rows);
    const sheets = (p.scope ?? 'page') === 'form' ? pc.form.sheets : [pc.sheet];
    const seen = new Set();
    for (const sh of sheets) {
      const cells = [...Object.values(pc.form.common ?? {}), ...Object.values(sh.totals ?? {}), ...sh.entries.flatMap((e) => Object.values(e.cells))];
      for (const c of cells) if (c.state === 'filled' && c.origin?.kind === 'table' && c.origin.table === p.table) seen.add(String(c.value));
    }
    return dedupe(rows.filter((r) => seen.has(r.code)));
  }
  const dedupe = (rows) => rows.filter((r, i) => rows.findIndex((x) => x.code === r.code) === i);

  /** `codes`: the legend of the codes of a table. */
  function codes(pc, p) {
    const items = codesItems(pc, p);
    return `<div class="oqf-codes">${items.map((i) => `<div class="oqf-codes__item"><b>${esc(i.code)}</b> – ${esc(i.label)}</div>`).join('')}</div>`;
  }

  return { text, slot, tick, pick, codes, codesItems, locate, image: state.image };
}

/**
 * Registers the tags of the forms on the Liquid engine of the print module. A tag reads the page being written in the variables of the template
 * (`form`, `sheet`, `entry`, `row`), which the renderer sets; `view` comes from `createView`.
 */
export function registerTags(api, view) {
  const liquid = api.liquid;
  const canon = (tag, k) => { const key = k.replace(/-/g, '_'); return PARAM_ALIASES[tag]?.[key] ?? key; };
  const scopeOf = (ctx) => ({ form: ctx.get(['form']), sheet: ctx.get(['sheet']), entry: ctx.get(['entry']), row: ctx.get(['row']) });

  /** One inline tag: `fn(pc, params)` gives the HTML; an OqfError is a visible, counted error (api.fail). */
  const inline = (tag, positional, fn) => {
    for (const name of TAG_NAMES[tag]) {
      liquid.registerTag(name, {
        parse(token) { this.parsed = parseArguments(token.args); },
        *render(ctx, emitter) {
          const p = {};
          for (const [k, expr] of this.parsed.named) p[canon(tag, k)] = expr === undefined ? true : yield this.liquid._evalValue(expr, ctx);
          const pos = [];
          for (const expr of this.parsed.positional) pos.push(yield this.liquid._evalValue(expr, ctx));
          if (pos[0] !== undefined) p[positional] = pos[0];
          else if (p[positional] === undefined) { // a lone word is read as a flag by the parser: {% slot mark %}
            const first = this.parsed.named.find(([, e]) => e === undefined);
            if (first) { const v = yield this.liquid._evalValue(first[0], ctx); delete p[canon(tag, first[0])]; if (v !== undefined && v !== null) p[positional] = v; }
          }
          let html;
          try { html = fn(scopeOf(ctx), p); } catch (e) { html = api.fail(e, name, false); }
          emitter.write(html);
        },
      });
    }
  };
  inline('slot', 'name', (pc, p) => view.slot(pc, p));
  inline('tick', 'slot', (pc, p) => view.tick(pc, p));
  inline('pick', 'slot', (pc, p) => view.pick(pc, p));
  inline('codes', 'table', (pc, p) => view.codes(pc, p));

  // rows: the paginated grid of lines, a block tag. It repeats its content for each entry of the page, then for each blank line.
  for (const name of TAG_NAMES.rows) {
    liquid.registerTag(name, {
      parse(token, remaining) {
        this.tpls = [];
        const stream = this.liquid.parser.parseStream(remaining)
          .on('template', (tpl) => this.tpls.push(tpl))
          .on(`tag:end${name}`, () => stream.stop())
          .on('end', () => { throw new Error(`tag {% ${name} %} is not closed`); });
        stream.start();
      },
      *render(ctx, emitter) {
        const form = ctx.get(['form']), sheet = ctx.get(['sheet']);
        if (form?.layout !== 'table') {
          emitter.write(api.fail(new OqfError('rows-not-table', `{% ${name} %} is for a form that is a table, and '${form?.form}' is a ${form?.layout}`), name, true));
          return;
        }
        const lines = [...sheet.entries.map((e) => ({ entry: e, blank: false })), ...Array.from({ length: sheet.blank ?? 0 }, () => ({ entry: null, blank: true }))];
        for (const [i, line] of lines.entries()) {
          const row = { n: i + 1, blank: line.blank, units: line.entry?.units ?? [], class: `oqf-row${line.blank ? ' oqf-row--blank' : ''}` };
          ctx.push({ row, entry: line.entry });
          try { yield this.liquid.renderer.renderTemplates(this.tpls, ctx, emitter); } finally { ctx.pop(); }
        }
      },
    });
  }
}
