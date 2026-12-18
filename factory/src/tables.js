// tables.js: the correspondence tables of Part 4 section 5: composite key, the key cell `*`, `lookup` on a numeric key column, first row that fits wins.
// Pure: no node: import.

import { scalarText } from './units.js';

/**
 * Find the row of a table for the values of a key.
 * @param {any} table a table of `factory/tables/` (type `rows`, `columns`, `key`, `rows`)
 * @param {any[]} values the values of the properties of the key, one for each key column of the table, in order (null when a property has no value)
 * @param {any} Decimal the reader's Decimal class
 * @returns {{ index: number, row: any[] } | null}
 */
export function findRow(table, values, Decimal) {
  const cols = table.columns.map((c) => c.id);
  const keyCols = (table.key ?? []).map((id) => ({ id, i: cols.indexOf(id), def: table.columns[cols.indexOf(id)] }));
  let candidates = table.rows.map((row, index) => ({ row, index }));
  keyCols.forEach((kc, k) => {
    if (kc.i < 0) { candidates = []; return; }
    const v = values[k];
    const lookup = kc.def.lookup === 'ceil' || kc.def.lookup === 'floor' ? kc.def.lookup : null;
    // the cells that fit by equality (`*` fits everything, null fits no value)
    const fits = (cell) => {
      if (cell === '*') return true;
      if (cell === null) return v === null || v === undefined;
      if (v === null || v === undefined) return false;
      if (kc.def.type === 'number') {
        const a = Decimal.tryFrom(cell);
        const b = Decimal.tryFrom(v);
        return a !== null && b !== null && a.eq(b);
      }
      return String(cell) === scalarText(v, Decimal);
    };
    if (lookup === null) {
      candidates = candidates.filter((c) => fits(c.row[kc.i]));
      return;
    }
    // ceil / floor: among the rows left, the row whose cell is the smallest at or above the value (ceil) or the largest at or below it (floor)
    const x = Decimal.tryFrom(v);
    if (x === null) { candidates = candidates.filter((c) => c.row[kc.i] === '*' || c.row[kc.i] === null); return; }
    let best = null; // the numeric cell that is the ceil (smallest at or above) or the floor (largest at or below) of the value
    for (const c of candidates) {
      const d = c.row[kc.i] === '*' ? null : Decimal.tryFrom(c.row[kc.i]);
      if (d === null || !(lookup === 'ceil' ? d.ge(x) : d.le(x))) continue;
      if (best === null || (lookup === 'ceil' ? d.lt(best) : d.gt(best))) best = d;
    }
    // the rows are still tried in order and the first that fits wins: a `*` row written before the numeric rows wins at its position (section 5.1)
    candidates = candidates.filter((c) => c.row[kc.i] === '*' || (best !== null && Decimal.tryFrom(c.row[kc.i])?.eq(best) === true));
  });
  return candidates.length > 0 ? candidates[0] : null;
}
