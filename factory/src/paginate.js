// paginate.js: pages, blank lines, totals (Part 4 sections 3.4, 6.4). Pure: no node: import.

import { Decimal } from '@openquoteformat/reader/browser';
import { filled } from './cells.js';

/** The total of a slot over entries: a sum (exact, decimal) or a count of filled cells (a box counts when it is ticked). */
export function total(aggregate, slotId, over, entries) {
  const cells = entries.map((e) => e.cells[slotId]).filter((c) => c && c.state === 'filled');
  let value;
  if (aggregate === 'count') value = String(cells.filter((c) => c.value !== false).length);
  else value = cells.map((c) => Decimal.tryFrom(c.value)).filter((d) => d !== null).reduce((a, b) => a.add(b), new Decimal(0n)).toString();
  return filled(value, { kind: 'total', aggregate, slot: slotId, over });
}

/**
 * Step 8 for one form: cut the entries into sheets and compute the totals.
 * - `table`: `perPage` entries to a page, `n` and `of` counted in this form; on the last page `blank` fills it up (`blank: fill`, the default) or 0;
 *   the totals `over: form` stand on the last page, those `over: sheet` on each page;
 * - `sheet`: one page for each entry.
 * @returns {any[]} the sheets of the plan
 */
export function paginate(formDef, mapping, entries) {
  const totalSlots = Object.entries(mapping.slots).filter(([, s]) => s.scope === 'total');
  const pages = formDef.layout === 'table'
    ? Array.from({ length: Math.ceil(entries.length / formDef.entries.perPage) }, (_, i) => entries.slice(i * formDef.entries.perPage, (i + 1) * formDef.entries.perPage))
    : entries.map((e) => [e]);
  return pages.map((page, i) => {
    const last = i === pages.length - 1;
    const totals = {};
    for (const [id, slot] of totalSlots) {
      const aggregate = 'sum' in slot.from ? 'sum' : 'count';
      const over = slot.from.over ?? 'form';
      if (over === 'sheet') totals[id] = total(aggregate, slot.from[aggregate], 'sheet', page);
      else if (last) totals[id] = total(aggregate, slot.from[aggregate], 'form', entries);
    }
    const blank = formDef.layout === 'table' && last && (formDef.entries.blank ?? 'fill') === 'fill' ? formDef.entries.perPage - page.length : 0;
    return { n: i + 1, of: pages.length, entries: page, blank, ...(Object.keys(totals).length > 0 ? { totals } : {}) };
  });
}
