// entries.js: one entry for each unit, then the line rule of the form: per-unit, per-piece, merge-identical (Part 4 section 3.4). Pure: no node: import.

import { Decimal } from '@openquoteformat/reader/browser';
import { canonicalJson } from './canonical.js';
import { entryCell } from './cells.js';

/** The entry-scope slots of a mapping, in the order of the file. */
export const slotsOfScope = (mapping, scope) => Object.entries(mapping.slots).filter(([, s]) => s.scope === scope);

/**
 * Step 5: one entry for each unit of a form. In a per-piece form a unit counts for one piece, so that an entry is one piece; the pieces are made at step 7.
 * @returns {{ units: string[], cells: Record<string, any> }[]}
 */
export function buildEntries(formDef, mapping, unitList, ctx) {
  const perPiece = formDef.entries?.mode === 'per-piece';
  return unitList.map((u) => {
    const view = perPiece ? { ...u, quantity: 1 } : u;
    const cells = {};
    for (const [id, slot] of slotsOfScope(mapping, 'entry')) cells[id] = entryCell(slot, view, ctx);
    return { units: [u.path], cells };
  });
}

/**
 * Two cells are equal for the identity of a merge when they have the same state and the same value. A cell to complete (`todo`) is equal to another only when
 * both wait for the same thing: the same reason and the same origin; for a script, also the instruction it asked for (`hint`).
 */
function cellKey(cell) {
  if (cell.state === 'todo') {
    const { unit, ...origin } = cell.origin; // the unit that the origin names is the one the cell came from: not part of what the cell waits for
    const script = origin.kind === 'script';
    if (script) delete origin.op; // the rank of the operation in the output of a script is not part of what the cell waits for
    return canonicalJson({ s: cell.state, r: cell.reason, o: origin, ...(script ? { h: cell.hint } : {}) });
  }
  return canonicalJson({ s: cell.state, v: cell.value });
}

/** The key of identity of an entry: its cells of the slots whose `merge` is `identity` (the default) and that the form draws (not `unused`). */
export function identityKey(entry, mapping) {
  return canonicalJson(slotsOfScope(mapping, 'entry')
    .filter(([, s]) => (s.merge ?? 'identity') === 'identity' && s.unused !== true)
    .map(([id]) => cellKey(entry.cells[id])));
}

/**
 * The merge of several cells of one slot (units merged into one entry). A merged cell keeps the origin of the first cell. A checker replays a merged slot
 * by recomputing the cell of each unit of `entry.units` and applying the merge rule of the slot (identity, join, sum, first, ignore) to them.
 */
export function mergeCells(mode, cells, unitPaths) {
  const first = cells[0];
  const withUnits = (cell, merge) => (cell.origin.kind === 'item'
    ? { ...cell, origin: { ...cell.origin, units: unitPaths, ...(merge ? { merge } : {}) } }
    : cell);
  if (mode === 'join' || mode === 'sum') {
    const filledCells = cells.filter((c) => c.state === 'filled');
    if (filledCells.length === 0) return withUnits(first);
    let value;
    if (mode === 'join') value = filledCells.map((c) => c.value).join(', ');
    else {
      const nums = filledCells.map((c) => Decimal.tryFrom(c.value));
      if (nums.some((n) => n === null)) return withUnits(first);
      value = nums.reduce((a, b) => a.add(b), new Decimal(0n)).toString();
    }
    return withUnits({ ...filledCells[0], value }, mode);
  }
  if (mode === 'first') return withUnits(first, 'first');
  return withUnits(first); // identity (all equal) and ignore (the first is kept)
}

/**
 * Step 7: group the entries by the rule of the form.
 * @param {{ units: string[], cells: Record<string, any> }[]} entries one for each unit, in the order of the units
 * @param {Map<string, any>} unitsByPath
 */
export function groupEntries(formDef, mapping, entries, unitsByPath) {
  const mode = formDef.entries?.mode ?? 'per-unit';
  if (mode === 'per-piece') {
    const out = [];
    for (const e of entries) {
      const q = Math.max(1, Math.floor(Number(unitsByPath.get(e.units[0])?.quantity ?? 1)));
      for (let i = 0; i < q; i++) out.push(structuredClone(e));
    }
    return out;
  }
  if (mode !== 'merge-identical') return entries;
  const groups = new Map(); // identity key -> entries, in the order of the first unit of each group
  for (const e of entries) {
    const k = identityKey(e, mapping);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  return [...groups.values()].map((list) => {
    if (list.length === 1) return list[0];
    const unitPaths = list.flatMap((e) => e.units);
    const cells = {};
    for (const [id, slot] of slotsOfScope(mapping, 'entry')) cells[id] = mergeCells(slot.merge ?? 'identity', list.map((e) => e.cells[id]), unitPaths);
    return { units: unitPaths, cells };
  });
}
