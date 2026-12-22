// cells.js: the value of one slot for one entry: a state, a value and an origin (Part 4 sections 4 and 6.3). Pure: no node: import.

import { Decimal, evaluateExpression, expressionReferences, effectiveDefinition, choiceValues, labelText } from '@openquoteformat/reader/browser';
import { FactoryError } from './errors.js';
import { sourceProblem } from './names.js';
import { findRow } from './tables.js';
import { scalarText, unitScope, readScopePath } from './units.js';

const NONE = { kind: 'none' };

export const filled = (value, origin) => ({ state: 'filled', value, origin });
export const empty = (reason, origin = NONE) => ({ state: 'empty', value: null, reason, origin });
export const todo = (reason, hint, origin = NONE) => ({ state: 'todo', value: null, reason, hint, origin });

/** The text a plan writes for a value of the language: a Decimal or a number as a decimal string, a boolean as `true`/`false`. */
export function valueText(v) {
  return scalarText(v, Decimal);
}

/** A text by language (a string, or `{ en: ..., fr: ... }`) in the language of the request, else the default language of the module. */
export function localText(label, ctx) {
  if (label === undefined || label === null) return '';
  return labelText(label, ctx.locale, ctx.defaultLocale, 'technical', ctx.locales ?? []);
}

/** A member of the order by its dotted path: a scalar as text, a list of scalars joined with `, `; anything else has no value. */
function orderValue(order, path) {
  let cur = order;
  for (const seg of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, seg)) return null;
    cur = cur[seg];
  }
  if (Array.isArray(cur)) return cur.every((x) => ['string', 'number', 'boolean'].includes(typeof x)) && cur.length > 0 ? cur.map(valueText).join(', ') : null;
  return valueText(cur);
}

/** Evaluate an expression in the scope of a unit; a text that is not an expression gives `{ error }`. */
function evalIn(text, scope) {
  try {
    return { value: evaluateExpression(text, scope) };
  } catch (e) {
    return { error: e };
  }
}

/** The values an expression read, by their path, as they are in the scope (JSON numbers stay numbers). */
function readInputs(text, scope) {
  const inputs = {};
  let refs = [];
  try {
    refs = expressionReferences(text);
  } catch {
    // a text that is not an expression reads nothing
  }
  for (const ref of refs) inputs[ref] = readScopePath(scope, ref);
  return inputs;
}

/** The label of the value `id` of a choice property of a product, in the language of the request; the id itself when there is none. */
function valueLabel(ctx, product, property, id) {
  try {
    const prop = effectiveDefinition(ctx.tariff, product).properties.find((p) => p.id === property);
    if (!prop || prop.type !== 'choice') return id;
    const v = choiceValues(ctx.tariff, prop).find((x) => x.id === id);
    if (!v) return id;
    return labelText(v.label, ctx.locale, ctx.tariff.document.tariff.defaultLanguage ?? ctx.defaultLocale, 'technical', ctx.tariff.document.tariff.languages ?? []);
  } catch {
    return id;
  }
}

/** The source `table` for a unit: the cell, following `onMiss` (Part 4 section 5.2). */
function tableCell(src, slot, unit, ctx) {
  const table = ctx.tables.get(src.table);
  if (!table) throw new FactoryError('package', `the table '${src.table}' is not in the package`, { rule: 'F6' });
  const names = Array.isArray(src.key) ? src.key : [src.key];
  const values = names.map((n) => (unit.values[n] === undefined ? null : unit.values[n]));
  const key = Object.fromEntries(names.map((n, i) => [n, values[i]]));
  const column = src.column ?? 'code';
  const hit = findRow(table, values, Decimal);
  const origin = { kind: 'table', table: src.table, key, column, unit: unit.path };
  if (hit) {
    const colIndex = table.columns.findIndex((c) => c.id === column);
    const v = colIndex < 0 ? null : hit.row[colIndex];
    const text = valueText(v);
    return text === null ? empty('table-miss', origin) : filled(text, origin);
  }
  const hint = `${names.map((n, i) => `${n} ${valueText(values[i]) ?? 'null'}`).join(', ')} is not in the table ${src.table}`;
  switch (slot.onMiss ?? 'todo') {
    case 'empty':
      return empty('table-miss', origin);
    case 'error':
      return { ...empty('table-miss', origin), error: 'table-miss' };
    case 'raw': {
      const ids = values.map(valueText);
      // the origin names the first key: without its id there is no value to write
      if (ids[0] === null) return empty('no-value');
      return filled(ids.map((x) => x ?? '').join('/'), { kind: 'choice', unit: unit.path, property: names[0], valueId: ids[0] });
    }
    default:
      return todo('table-miss', hint, origin);
  }
}

/** A package built by hand has not been through the schema: the planner refuses a source that the slot may not have. */
function checkSource(slot) {
  const problem = sourceProblem(slot);
  if (problem) throw new FactoryError('package', problem.message, { rule: problem.rule });
}

/**
 * The cell of an `order` slot (a header: the same on every page).
 * @param {any} slot a slot of `mapping.json`
 * @param {any} ctx
 */
export function orderCell(slot, ctx) {
  checkSource(slot);
  const src = slot.from;
  if (slot.when !== undefined) {
    const w = evalIn(slot.when, {});
    if (w.error) return { ...empty('expr-null'), error: 'expr-error' };
    if (w.value !== true) return empty('no-value');
  }
  if ('order' in src) {
    const v = orderValue(ctx.order, src.order);
    return v === null ? empty('no-value') : filled(v, { kind: 'order', path: src.order });
  }
  if ('const' in src) return filled(localText(src.const, ctx), { kind: 'const' });
  if ('todo' in src) return todo('source-todo', localText(src.todo, ctx));
  throw new FactoryError('package', `a slot of scope order reads only order, const or todo sources`, { rule: 'F4' });
}

/**
 * The cell of an `entry` slot for a unit.
 * @param {any} slot a slot of `mapping.json`
 * @param {ReturnType<import('./units.js').buildUnits>[number]} unit the unit (its `quantity` may be overridden for a per-piece form)
 * @param {any} ctx
 */
export function entryCell(slot, unit, ctx) {
  checkSource(slot);
  const src = slot.from;
  const scope = unitScope(unit, ctx.units, ctx.scopes);
  if (slot.when !== undefined) {
    const w = evalIn(slot.when, scope);
    if (w.error) return { ...empty('expr-null'), error: 'expr-error' };
    if (w.value !== true) return empty('no-value');
  }
  if ('order' in src) {
    const v = orderValue(ctx.order, src.order);
    return v === null ? empty('no-value') : filled(v, { kind: 'order', path: src.order });
  }
  if ('item' in src) {
    const field = src.item;
    const raw = field === 'mark' ? unit.mark : field === 'quantity' ? unit.quantity : field === 'line' ? unit.line : field === 'product' ? unit.product : unit.orderCode;
    const v = valueText(raw);
    return v === null ? empty('no-value') : filled(v, { kind: 'item', field, units: [unit.path] });
  }
  if ('value' in src) {
    const raw = unit.values[src.value] === undefined ? null : unit.values[src.value];
    const id = valueText(raw);
    if (id === null) return empty('no-value');
    const text = src.as === 'label' ? valueLabel(ctx, unit.product, src.value, id) : id;
    return filled(text, { kind: 'choice', unit: unit.path, property: src.value, valueId: id });
  }
  if ('table' in src) return tableCell(src, slot, unit, ctx);
  if ('expr' in src || 'check' in src) {
    const isCheck = 'check' in src;
    const text = isCheck ? src.check : src.expr;
    const r = evalIn(text, scope);
    const calc = (extra = {}) => ({ kind: 'calc', expr: text, inputs: readInputs(text, scope), unit: unit.path, ...extra });
    if (r.error) return { ...empty('expr-null', calc()), error: 'expr-error' };
    if (!isCheck) {
      const v = valueText(r.value);
      return v === null ? empty('expr-null', calc()) : filled(v, calc());
    }
    const result = r.value === true;
    // a test on one visible property is a choice: the property and the value tested are in the origin; any other test is a calculation
    const refs = Object.keys(readInputs(text, scope)).filter((p) => Object.hasOwn(unit.values, p));
    const valueId = refs.length === 1 ? valueText(unit.values[refs[0]]) : null;
    if (refs.length === 1 && valueId !== null) return filled(result, { kind: 'choice', unit: unit.path, property: refs[0], valueId, test: text });
    return filled(result, calc());
  }
  if ('const' in src) return filled(localText(src.const, ctx), { kind: 'const' });
  if ('todo' in src) return todo('source-todo', localText(src.todo, ctx));
  throw new FactoryError('package', `a slot of scope entry cannot read a total source`, { rule: 'F4' });
}
