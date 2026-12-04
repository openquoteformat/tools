// Indexes for the tables of a compiled tariff (section 7). The tables of tables.js are searched one value at a time;
// here every axis gets a finder that answers in O(log n) (numbers looked up with `ceil` or `floor`) or O(1) (exact numbers, texts),
// and every rows table gets a column index. The answers are exactly those of `gridCell`, `findRow` and `rowCell`.

import { Decimal } from './decimal.js';

/** Finder of the position of `x` on an axis, or -1 (the same rules as `position` in tables.js). */
function axisFinder(axis) {
  const v = axis.values;
  if (axis.type === 'text') {
    // a text axis: distinct texts (and `null` once), found by equality; a number or a boolean finds nothing
    const at = new Map();
    v.forEach((x, i) => {
      if (!at.has(x)) at.set(x, i);
    });
    return (x) => (typeof x === 'string' || x === null ? (at.get(x) ?? -1) : -1);
  }
  if (axis.lookup === 'exact') {
    const at = new Map();
    v.forEach((d, i) => {
      if (!at.has(d.toString())) at.set(d.toString(), i);
    });
    return (x) => (x instanceof Decimal ? (at.get(x.toString()) ?? -1) : -1);
  }
  if (axis.lookup === 'ceil') {
    // the first value >= x (the values are strictly increasing)
    return (x) => {
      if (!(x instanceof Decimal)) return -1;
      let lo = 0;
      let hi = v.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (v[mid].cmp(x) >= 0) hi = mid;
        else lo = mid + 1;
      }
      return lo < v.length ? lo : -1;
    };
  }
  // 'floor': the last value <= x
  return (x) => {
    if (!(x instanceof Decimal)) return -1;
    let lo = 0;
    let hi = v.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (v[mid].cmp(x) <= 0) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1; // -1 when every value is above x
  };
}

/**
 * Add the indexes to a table made by `compileTable` (the table keeps every member it had).
 * @param {import('./tables.js').Grid|import('./tables.js').Rows} t
 */
export function indexTable(t) {
  if (t.type === 'grid') {
    t.find = t.axes.map(axisFinder);
    t.sizes = t.axes.map((a) => a.values.length);
  } else {
    t.columnAt = new Map();
    t.columns.forEach((c, j) => {
      if (!t.columnAt.has(c.id)) t.columnAt.set(c.id, j);
    });
  }
  return t;
}

/** `gridCell` with the indexes: the value of a grid cell, or null. @param {any} grid @param {unknown[]} args one per axis */
export function fastGridCell(grid, args) {
  const n = grid.find.length;
  if (args.length !== n) return null;
  let index = 0;
  for (let k = 0; k < n; k++) {
    const p = grid.find[k](args[k]);
    if (p < 0) return null;
    index = index * grid.sizes[k] + p;
  }
  return grid.cells[index] ?? null;
}
