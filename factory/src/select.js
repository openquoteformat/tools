// select.js: which forms serve which units (Part 4 section 3.3): `serves` (products, ranges, level), `when`, annexes (`follows`). Pure: no node: import.

import { evaluateExpression } from '@openquoteformat/reader/browser';
import { FactoryError } from './errors.js';
import { unitScope } from './units.js';

/** Why a form serves a unit by its `serves`, as the plan writes it (`product x`, `range y`), or null when it does not. The product comes first. */
export function servesReason(form, unit) {
  const s = form.serves;
  if (!s) return null;
  const level = s.level ?? 'any';
  if (level !== 'any' && level !== unit.level) return null;
  if (Array.isArray(s.products) && s.products.includes(unit.product)) return `product ${unit.product}`;
  if (Array.isArray(s.ranges)) {
    const r = unit.ranges.find((id) => s.ranges.includes(id));
    if (r !== undefined) return `range ${r}`;
  }
  return null;
}

/** A condition of the manifest (`when`) on a unit: true only when the expression gives true. A text that is not an expression is an error of the package. */
export function whenHolds(text, unit, ctx, where) {
  if (text === undefined) return true;
  try {
    return evaluateExpression(text, unitScope(unit, ctx.units, ctx.scopes)) === true;
  } catch (e) {
    throw new FactoryError('bad-expression', `${where}: '${text}' is not an expression (${e.message})`, { rule: 'F5' });
  }
}

/**
 * Step 3 of the planning: for each form, in the order of the manifest, the units that match `serves` and `level`, then `when`.
 * Annexes are filled by `selectAnnexes` once the units of the followed forms are known.
 * @returns {Map<string, { units: string[], reason: string|null, candidates: string[] }>} form id -> units kept, why, and the units that fit `serves` (before `when`)
 */
export function selectUnits(forms, units, ctx) {
  const out = new Map();
  for (const form of forms) {
    if (form.follows !== undefined) { out.set(form.id, { units: [], reason: null, candidates: [] }); continue; }
    const candidates = [];
    const kept = [];
    let reason = null;
    for (const u of units) {
      const why = servesReason(form, u);
      if (why === null) continue;
      candidates.push(u.path);
      if (!whenHolds(form.when, u, ctx, `form '${form.id}' when`)) continue;
      kept.push(u.path);
      reason ??= why;
    }
    out.set(form.id, { units: kept, reason, candidates });
  }
  return out;
}

/**
 * The units of an annex: those of the followed form for which its `when` is true (no `when`: all of them). A chain of annexes is resolved in order.
 * @param {any[]} forms the forms of the manifest
 * @param {Map<string, { units: string[] }>} selection updated in place
 * @param {(id: string) => boolean} [keep] annexes whose units were set by hand (the dispatcher) and are not recomputed
 */
export function selectAnnexes(forms, units, selection, ctx, keep = () => false) {
  const byPath = new Map(units.map((u) => [u.path, u]));
  const done = new Set();
  const resolve = (form, stack = []) => {
    if (done.has(form.id) || form.follows === undefined) return;
    if (stack.includes(form.id)) throw new FactoryError('package', `the forms ${[...stack, form.id].join(' -> ')} follow one another in a loop`, { rule: 'F4' });
    const followed = forms.find((f) => f.id === form.follows);
    if (!followed) throw new FactoryError('package', `form '${form.id}' follows '${form.follows}', which does not exist`, { rule: 'F4' });
    resolve(followed, [...stack, form.id]);
    done.add(form.id);
    if (keep(form.id)) return;
    const kept = selection.get(followed.id).units.filter((p) => whenHolds(form.when, byPath.get(p), ctx, `form '${form.id}' when`));
    selection.set(form.id, { units: kept, reason: null, candidates: kept });
  };
  for (const f of forms) resolve(f);
}
