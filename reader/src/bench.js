// Price bench: give values, and see whether the tariff gives the price the supplier expects.
// Used by `oqf bench`. Not part of the specification: a convenience on top of the conformance cases (section 14),
// for people who check a tariff against a price list. A bench is a conformance document, or a table (CSV) that is
// turned into one: one row per price to check.

import { Decimal } from './decimal.js';
import { evaluate } from './evaluate.js';
import { compareExpect } from './conformance.js';
import { asTariff, effectiveDefinition } from './definition.js';

/** Columns of a bench table that are not property values. */
const RESERVED = new Set(['id', 'description', 'product', 'quantity', 'stage', 'expected', 'expected_line', 'source']);
const TRUE = new Set(['true', '1', 'yes', 'oui']);
const FALSE = new Set(['false', '0', 'no', 'non']);

/** Split one line of a table; fields may be quoted with `"` (a doubled quote stands for a quote). */
function splitLine(line, sep) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"' && cur === '') quoted = true;
    else if (ch === sep) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** "1 234,50 €" and "1234.5" -> a decimal string, else null. A comma is a decimal sign. */
function decimalText(cell) {
  const t = cell.replace(/[\s  €]/g, '').replace(',', '.');
  return Decimal.isDecimalString(t) ? t : null;
}

/**
 * Turn a bench table into conformance cases.
 *
 * The first line names the columns. `product` and `expected` are required; `id`, `description`, `quantity`, `stage`
 * and `source` are optional. Every other column is the id of a property, or `component.property` for a product
 * placed in a component (one instance per component; deeper: `component.component.property`). A column named after
 * a component alone gives the product of its instance. An empty cell gives no input. `expected` is a price (the
 * unit total), or `blocked` or `on-request` (the status). An optional column `expected_line` names a line of the
 * result (`color`, or `component.line` for the first instance of a component): `expected` is then the amount of that
 * line only, whatever the total and the status (a surcharge alone, without adding anything up). The separator is `;`, a tab or `,` (the first found in
 * the first line); lines that are empty or start with `#` are skipped.
 *
 * @param {string} text
 * @param {import('./definition.js').Tariff|object} tariffLike
 * @returns {{ cases: object[], errors: string[] }}
 */
export function parseBenchTable(text, tariffLike) {
  const tariff = asTariff(tariffLike);
  const errors = [];
  const cases = [];
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l, i) => ({ l, n: i + 1 })).filter((x) => x.l.trim() !== '' && !x.l.trimStart().startsWith('#'));
  if (lines.length === 0) return { cases, errors: ['the table is empty'] };
  const sep = [';', '\t', ','].find((s) => lines[0].l.includes(s)) ?? ';';
  const header = splitLine(lines[0].l, sep);
  for (const need of ['product', 'expected']) if (!header.includes(need)) errors.push(`the first line has no column '${need}'`);
  if (errors.length) return { cases, errors };

  const definitionOf = (productId) => {
    try { return effectiveDefinition(tariff, productId); } catch { return null; }
  };
  /** Put the cell at `path` in the input `node` of product `productId`; returns an error text or null. */
  const put = (node, productId, path, cell) => {
    const def = definitionOf(productId);
    if (!def) return `unknown product '${productId}'`;
    const [head, ...rest] = path;
    const component = def.components.find((c) => c.id === head);
    if (component) {
      node.components ??= {};
      const instance = (node.components[head] ??= [{}])[0];
      if (rest.length === 0) { instance.product = cell; return definitionOf(cell) ? null : `unknown product '${cell}'`; }
      const accepted = instance.product ?? (Array.isArray(component.accepts) ? component.accepts[0] : undefined);
      return accepted === undefined ? `component '${head}' accepts no product` : put(instance, accepted, rest, cell);
    }
    const property = def.properties.find((p) => p.id === head);
    if (!property || rest.length) return `product '${productId}' has no property or component '${path.join('.')}'`;
    node.values ??= {};
    if (property.type === 'number') {
      const d = decimalText(cell);
      if (d === null) return `'${cell}' is not a number (property '${head}')`;
      node.values[head] = d;
    } else if (property.type === 'boolean') {
      const b = cell.toLowerCase();
      if (!TRUE.has(b) && !FALSE.has(b)) return `'${cell}' is not true or false (property '${head}')`;
      node.values[head] = TRUE.has(b);
    } else node.values[head] = cell;
    return null;
  };

  for (const { l, n } of lines.slice(1)) {
    const cells = splitLine(l, sep);
    const get = (name) => cells[header.indexOf(name)] ?? '';
    const product = get('product');
    const expected = get('expected');
    const rowErrors = [];
    if (product === '') rowErrors.push('no product');
    else if (!definitionOf(product)) rowErrors.push(`unknown product '${product}'`);
    const input = { product };
    if (get('stage') !== '') input.stage = get('stage');
    if (get('quantity') !== '') input.quantity = decimalText(get('quantity')) ?? get('quantity');
    if (rowErrors.length === 0) {
      // the columns that name a component alone first: they give the product of the instance
      const columns = header.map((name, i) => ({ name, cell: cells[i] ?? '' })).filter((c) => !RESERVED.has(c.name) && c.name !== '' && c.cell !== '');
      columns.sort((a, b) => a.name.split('.').length - b.name.split('.').length);
      for (const c of columns) {
        const e = put(input, product, c.name.split('.'), c.cell);
        if (e) rowErrors.push(e);
      }
    }
    const expect = {};
    const price = decimalText(expected);
    const line = get('expected_line');
    if (line !== '') {
      if (price === null) rowErrors.push(`with 'expected_line', 'expected' is the price of the line, not '${expected}'`);
    } else if (expected === 'blocked' || expected === 'on-request') expect.status = expected;
    else if (price !== null) { expect.status = 'ok'; expect.unitTotal = price; } else rowErrors.push(expected === '' ? 'no expected price' : `'${expected}' is not a price, 'blocked' or 'on-request'`);
    if (rowErrors.length) { for (const e of rowErrors) errors.push(`line ${n}: ${e}`); continue; }
    cases.push({
      id: get('id') !== '' ? get('id') : `line-${n}`,
      ...(get('description') !== '' ? { description: get('description') } : {}),
      input, expect,
      ...(line !== '' && price !== null ? { 'x-line': { id: line, amount: price } } : {}),
      ...(get('source') !== '' ? { 'x-source': get('source') } : {}),
    });
  }
  return { cases, errors };
}

/** The amount of line `path` of a result (`line`, or `component.line` in the first instance), or undefined. */
function lineAmount(result, path) {
  const [head, ...rest] = path.split('.');
  if (rest.length === 0) return result.lines.find((l) => l.id === head)?.amount;
  const instance = result.components.find((c) => c.id === head)?.instances[0];
  return instance && lineAmount(instance, rest.join('.'));
}

/**
 * Run a bench: every case is evaluated, and its expected price is compared with the price obtained.
 *
 * The expected price is `expect.unitTotal`, else `expect.total`; a case with `x-line` (`{ id, amount }`, the column
 * `expected_line` of a table) compares the amount of that line instead. Prices are compared as numbers ("152.3" is
 * "152.30"), within `tolerance`. The other members of `expect` are compared as in section 14.
 *
 * @param {import('./definition.js').Tariff|object} tariffLike
 * @param {object[]} cases conformance cases
 * @param {{ tolerance?: string|number }} [options] absolute tolerance on the price (default 0)
 * @returns {{ rows: { id: string, ok: boolean, expected?: string, obtained?: string, gap?: string, ratio?: number,
 *   status?: string, problems: string[] }[], passed: number, failed: number, ms: number,
 *   commonRatio: number|null }} `commonRatio`: when at least three prices fail and all of them are the expected
 *   price times the same number, that number (a general price change, not as many mistakes)
 */
export function runBench(tariffLike, cases, options = {}) {
  const tariff = asTariff(tariffLike);
  const tolerance = Decimal.tryFrom(options.tolerance ?? 0) ?? Decimal.fromInt(0);
  const show = (x) => (x === undefined ? 'nothing' : JSON.stringify(x));
  const started = performance.now();
  const rows = cases.map((c, i) => {
    const id = typeof c?.id === 'string' ? c.id : `#${i}`;
    const row = { id, ok: false, problems: [] };
    let result;
    try {
      result = evaluate(tariff, c.input);
    } catch (e) {
      row.problems.push(e.message);
      return row;
    }
    row.status = result.status;
    // the expected price: the first of unitTotal and total that is a number; everything else is compared as in section 14
    const others = { ...(c.expect ?? {}) };
    const line = c['x-line'];
    const totalKey = ['unitTotal', 'total'].find((k) => Decimal.tryFrom(others[k]) !== null) ?? null;
    const key = line ? `line ${line.id}` : totalKey;
    const want = key ? Decimal.tryFrom(line ? line.amount : others[key]) : null;
    if (key) {
      row.expected = String(line ? line.amount : others[key]);
      if (!line) delete others[key];
    }
    for (const d of compareExpect(others, result)) row.problems.push(`${d.path}: expected ${show(d.expected)}, obtained ${show(d.actual)}`);
    if (key) {
      const actual = line ? lineAmount(result, line.id) : result[key];
      const got = Decimal.tryFrom(actual);
      row.obtained = String(actual);
      if (got === null) row.problems.push(`${key}: expected ${row.expected}, obtained ${show(actual)}`);
      else {
        const gap = got.sub(want);
        if (!gap.isZero()) {
          // the gap is written with the decimals of the price obtained
          const decimals = row.obtained.includes('.') ? row.obtained.length - row.obtained.indexOf('.') - 1 : 0;
          row.gap = (gap.sign > 0 ? '+' : '') + gap.toFixed(Math.max(decimals, gap.toString().includes('.') ? gap.toString().length - gap.toString().indexOf('.') - 1 : 0));
          if (!want.isZero()) row.ratio = Number(got.toString()) / Number(want.toString());
        }
        if (gap.abs().gt(tolerance)) row.problems.push(`${key}: expected ${row.expected}, obtained ${row.obtained}`);
      }
    }
    row.ok = row.problems.length === 0;
    return row;
  });
  const ms = Math.round(performance.now() - started);
  const passed = rows.filter((r) => r.ok).length;

  // a common ratio: every failing price is the expected one times the same number, within the rounding of the prices
  let commonRatio = null;
  const off = rows.filter((r) => !r.ok && r.ratio !== undefined);
  if (off.length >= 3 && off.length === rows.filter((r) => !r.ok).length) {
    let lo = -Infinity;
    let hi = Infinity;
    for (const r of off) {
      const decimals = r.obtained.includes('.') ? r.obtained.length - r.obtained.indexOf('.') - 1 : 0;
      const half = 0.5 * 10 ** -decimals;
      const [a, b] = [(Number(r.obtained) - half) / Number(r.expected), (Number(r.obtained) + half) / Number(r.expected)].sort((x, y) => x - y);
      lo = Math.max(lo, a);
      hi = Math.min(hi, b);
    }
    if (lo <= hi) commonRatio = Number(((lo + hi) / 2).toFixed(4));
  }
  return { rows, passed, failed: rows.length - passed, ms, commonRatio };
}
