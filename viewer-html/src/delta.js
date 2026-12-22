// What choosing a value would do to the item, from the result it has now and the result it would have.

import { decimalDiff } from './format.js';

// these messages name the chosen value in their text only: another value is another reason
const NAMED_IN_TEXT = new Set(['restricted', 'not-sold-in-market']);

/** The reasons that block a result: its error messages and those of its components, each as a comparable string. */
function reasons(result, path = '', out = new Set()) {
  for (const m of result.messages ?? []) if (m.severity === 'error') out.add(JSON.stringify([path, m.code, m.rule, m.on, NAMED_IN_TEXT.has(m.code) ? m.text : null]));
  for (const c of result.components ?? []) c.instances.forEach((inst, i) => reasons(inst, `${path}/${c.id}.${i}`, out));
  return out;
}

/**
 * 'blocked' when the choice blocks a valid item or adds a reason to a blocked one; else the signed difference of the unit totals,
 * or null when it cannot be computed.
 */
export function choiceEffect(current, next) {
  if (next.status === 'blocked') {
    const before = current.status === 'blocked' ? reasons(current) : null;
    if (!before || [...reasons(next)].some((r) => !before.has(r))) return 'blocked';
  }
  if (current.unitTotal == null || next.unitTotal == null) return null;
  return decimalDiff(current.unitTotal, next.unitTotal);
}
