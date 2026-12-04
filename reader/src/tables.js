// Grids and rows tables (section 7): shape validation, compilation and lookup.

import { Decimal } from './decimal.js';

const ID = /^[a-z][a-z0-9_]{0,63}$/;
/** Largest number of axes of a grid (section 7.1). */
export const MAX_AXES = 8;

/**
 * @typedef {{ id: string, type: 'number'|'text', values: (Decimal|string)[], lookup: 'exact'|'ceil'|'floor' }} Axis
 * @typedef {{ type: 'grid', axes: Axis[], cells: (Decimal|null)[] }} Grid   cells are flattened, the last axis varying fastest
 * @typedef {{ type: 'rows', columns: {id: string, type: string}[], key: string|null, keyIndex: number, rows: unknown[][], index: Map<string, unknown[]> }} Rows
 */

const isNum = (x) => Decimal.tryFrom(x) !== null;

/**
 * Check the shape of a raw table (rule 9 of section 15).
 * @param {any} t
 * @param {string} path
 * @returns {{path: string, message: string}[]}
 */
export function checkTableShape(t, path) {
  const errs = [];
  const err = (p, message) => errs.push({ path: p, message });
  if (!t || typeof t !== 'object' || Array.isArray(t)) {
    err(path, 'a table must be an object');
    return errs;
  }
  const only = (obj, allowed, p) => {
    for (const k of Object.keys(obj ?? {})) if (!allowed.includes(k) && !k.startsWith('x-')) err(`${p}.${k}`, `unknown member '${k}'`);
  };
  if (t.type === 'grid') {
    only(t, ['type', 'axes', 'values'], path);
    if (!Array.isArray(t.axes) || t.axes.length < 1 || t.axes.length > MAX_AXES) {
      err(`${path}.axes`, `a grid has one to ${MAX_AXES} axes`);
      return errs;
    }
    t.axes.forEach((a, k) => {
      const ap = `${path}.axes[${k}]`;
      only(a, ['id', 'type', 'values', 'lookup'], ap);
      if (!a || typeof a.id !== 'string' || !ID.test(a.id)) err(`${ap}.id`, 'axis id must be an identifier');
      if (a?.type !== undefined && !['number', 'text'].includes(a.type)) err(`${ap}.type`, "axis type must be 'number' or 'text'");
      if (!Array.isArray(a?.values) || a.values.length === 0) {
        err(`${ap}.values`, 'axis values must be a non-empty array');
        return;
      }
      if (a.type === 'text') {
        // a text axis: distinct texts, found by equality only
        if (!a.values.every((v) => typeof v === 'string' || v === null)) err(`${ap}.values`, 'the values of a text axis must be texts (and `null` once)');
        else if (new Set(a.values).size !== a.values.length) err(`${ap}.values`, 'the values of a text axis must be distinct');
        if (a.lookup !== undefined && a.lookup !== 'exact') err(`${ap}.lookup`, "a text axis is always looked up with 'exact'");
        return;
      }
      if (!a.values.every((v) => typeof v === 'number' && isNum(v))) err(`${ap}.values`, 'axis values must be JSON numbers');
      else {
        const ds = a.values.map(Decimal.tryFrom);
        for (let i = 1; i < ds.length; i++) {
          if (!ds[i].gt(ds[i - 1])) {
            err(`${ap}.values[${i}]`, 'axis values must be strictly increasing');
            break;
          }
        }
      }
      if (a.lookup !== undefined && !['exact', 'ceil', 'floor'].includes(a.lookup)) {
        err(`${ap}.lookup`, "lookup must be 'exact', 'ceil' or 'floor'");
      }
    });
    if (errs.length) return errs;
    if (!Array.isArray(t.values)) {
      err(`${path}.values`, 'a grid needs a values matrix');
      return errs;
    }
    // `values` is nested as deep as there are axes: level k has one entry per value of axis k
    const level = (node, k, p) => {
      const axis = t.axes[k];
      if (!Array.isArray(node) || node.length !== axis.values.length) {
        err(p, `${Array.isArray(node) ? node.length : 'no'} entr${Array.isArray(node) && node.length === 1 ? 'y' : 'ies'} but axis '${axis.id}' has ${axis.values.length} value(s)`);
        return;
      }
      node.forEach((c, i) => {
        const cp = `${p}[${i}]`;
        if (k < t.axes.length - 1) level(c, k + 1, cp);
        else if (c !== null && !isNum(c)) err(cp, 'a grid cell is a number, a decimal string or null');
      });
    };
    level(t.values, 0, `${path}.values`);
    return errs;
  }
  if (t.type === 'rows') {
    only(t, ['type', 'columns', 'key', 'rows'], path);
    if (!Array.isArray(t.columns) || t.columns.length === 0) {
      err(`${path}.columns`, 'a rows table needs columns');
      return errs;
    }
    const seen = new Set();
    t.columns.forEach((c, k) => {
      const cp = `${path}.columns[${k}]`;
      only(c, ['id', 'type'], cp);
      if (!c || typeof c.id !== 'string' || !ID.test(c.id)) err(`${cp}.id`, 'column id must be an identifier');
      else if (seen.has(c.id)) err(`${cp}.id`, `duplicate column '${c.id}'`);
      else seen.add(c.id);
      if (!['text', 'number', 'boolean'].includes(c?.type)) err(`${cp}.type`, "column type is 'text', 'number' or 'boolean'");
    });
    if (errs.length) return errs;
    const keyIdx = typeof t.key !== 'string' ? -1 : t.columns.findIndex((c) => c.id === t.key);
    if (typeof t.key !== 'string') err(`${path}.key`, "'key' is required (the column that identifies a row)");
    else if (keyIdx < 0) err(`${path}.key`, `key column '${t.key}' does not exist`);
    if (!Array.isArray(t.rows)) {
      err(`${path}.rows`, 'a rows table needs rows');
      return errs;
    }
    const keys = new Set();
    t.rows.forEach((row, i) => {
      const rp = `${path}.rows[${i}]`;
      if (!Array.isArray(row) || row.length !== t.columns.length) {
        err(rp, `row has ${Array.isArray(row) ? row.length : 'no'} cell(s) but the table has ${t.columns.length} column(s)`);
        return;
      }
      row.forEach((cell, j) => {
        const col = t.columns[j];
        const ok =
          cell === null ||
          (col.type === 'text' && typeof cell === 'string') ||
          (col.type === 'boolean' && typeof cell === 'boolean') ||
          (col.type === 'number' && isNum(cell));
        if (!ok) err(`${rp}[${j}]`, `cell does not match type '${col.type}' of column '${col.id}'`);
      });
      if (keyIdx >= 0) {
        const k = row[keyIdx];
        if (k === null) err(`${rp}[${keyIdx}]`, 'key cell must not be null');
        else if (keys.has(String(k))) err(`${rp}[${keyIdx}]`, `duplicate key '${k}'`);
        else keys.add(String(k));
      }
    });
    return errs;
  }
  err(`${path}.type`, "table type must be 'grid' or 'rows'");
  return errs;
}

/** Convert one raw cell of a rows table to a runtime value. */
function cellValue(col, cell) {
  if (cell === null) return null;
  return col.type === 'number' ? Decimal.tryFrom(cell) : cell;
}

const keyOf = (v) => (v instanceof Decimal ? `n:${v.toString()}` : typeof v === 'string' ? `t:${v}` : `b:${v}`);

/**
 * Compile a table whose shape has been checked.
 * @param {any} t
 * @returns {Grid|Rows}
 */
export function compileTable(t) {
  if (t.type === 'grid') {
    const axes = t.axes.map((a) =>
      a.type === 'text'
        ? { id: a.id, type: 'text', values: a.values.slice(), lookup: 'exact' }
        : { id: a.id, type: 'number', values: a.values.map(Decimal.tryFrom), lookup: a.lookup ?? 'ceil' },
    );
    // flatten the nested matrix, the last axis varying fastest
    const cells = [];
    const walk = (node, k) => {
      if (k === axes.length) cells.push(node === null ? null : Decimal.tryFrom(node));
      else for (const child of node) walk(child, k + 1);
    };
    walk(t.values, 0);
    return { type: 'grid', axes, cells };
  }
  const keyIndex = t.key === undefined ? -1 : t.columns.findIndex((c) => c.id === t.key);
  const rows = t.rows.map((r) => r.map((cell, j) => cellValue(t.columns[j], cell)));
  const index = new Map();
  if (keyIndex >= 0) for (const r of rows) index.set(keyOf(r[keyIndex]), r);
  return { type: 'rows', columns: t.columns.map((c) => ({ id: c.id, type: c.type })), key: t.key ?? null, keyIndex, rows, index };
}

/** Position of `x` on an axis, or -1 (section 7.1). */
function position(axis, x) {
  const v = axis.values;
  if (axis.type === 'text') return typeof x === 'string' || x === null ? v.indexOf(x) : -1; // a text axis may hold null once: the place of a null argument
  if (!(x instanceof Decimal)) return -1;
  switch (axis.lookup) {
    case 'exact':
      return v.findIndex((a) => a.eq(x));
    case 'ceil':
      return v.findIndex((a) => a.ge(x));
    case 'floor': {
      let r = -1;
      for (let i = 0; i < v.length; i++) if (v[i].le(x)) r = i;
      return r;
    }
    default:
      return -1;
  }
}

/**
 * Value of a grid cell; null when out of range, empty, or when an argument has the wrong type for its axis.
 * @param {Grid} grid
 * @param {unknown[]} args one argument per axis
 * @returns {Decimal|null}
 */
export function gridCell(grid, args) {
  if (args.length !== grid.axes.length) return null;
  let index = 0;
  for (let k = 0; k < args.length; k++) {
    const p = position(grid.axes[k], args[k]);
    if (p < 0) return null;
    index = index * grid.axes[k].values.length + p;
  }
  return grid.cells[index] ?? null;
}

/** The row whose key equals `key` (rule of `==`), or null. */
export function findRow(table, key) {
  if (table.type !== 'rows' || table.keyIndex < 0) return null;
  if (key === null || key === undefined) return null;
  return table.index.get(keyOf(key)) ?? null;
}

/** Column value of a row, or undefined when the column does not exist. */
export function rowCell(table, row, columnId) {
  const j = table.columns.findIndex((c) => c.id === columnId);
  return j < 0 ? undefined : row[j];
}

/** A row as an object { columnId: value }. */
export function rowObject(table, row) {
  const o = {};
  table.columns.forEach((c, j) => {
    o[c.id] = row[j];
  });
  return o;
}
