// ops.js: applies the operations that a script returned (Part 4 section 7.3) to the draft plan, after checking each one against the rights
// of the script, its form, its targets and its types. A rejected operation changes nothing and is listed with its reason; the others are applied
// in order. Pure: no clock, no file system.
//
// The draft is the one makePlan builds: { forms: [ { form, layout, units: [path], entries?: [ { units, cells } ], common? } ] }, with every form of the
// manifest. `context` is what the draft does not hold: { units: Set of every unit path, slotsOf(formId) -> the `slots` of the mapping | null }.

const UNIT_PATH = /^[1-9][0-9]*(\/[a-z][a-z0-9_]*\/[0-9]+)*$/;
const FORM_ID = /^(?!.*__)[a-z][a-z0-9_-]{0,63}$/; // factory-manifest.schema.json $defs.id
const SLOT_ID = /^(?!.*__)[a-z][a-z0-9_]{0,63}$/; // $defs.slotId
const DECIMAL = /^-?[0-9]+(\.[0-9]+)?$/;
const isText = (v, max = 200) => typeof v === 'string' && v.length >= 1 && v.length <= max;

/** Why an operation is badly formed (section 7.3 and factory-script-output.schema.json), or null. The only reason is 'wrong-type'. */
function shapeError(op) {
  if (op === null || typeof op !== 'object' || Array.isArray(op)) return 'the operation is not an object';
  const allowed = { 'add-form': ['op', 'form', 'units', 'why'], 'drop-form': ['op', 'form', 'units', 'why'], set: ['op', 'form', 'unit', 'slot', 'value', 'why'], todo: ['op', 'form', 'unit', 'slot', 'hint', 'why'] }[op.op];
  if (!allowed) return `unknown operation '${String(op.op)}'`;
  for (const k of Object.keys(op)) if (!allowed.includes(k)) return `unexpected member '${k}'`;
  if (typeof op.form !== 'string' || !FORM_ID.test(op.form)) return 'form is not an identifier';
  if (!isText(op.why)) return 'why is a text of 1 to 200 characters';
  const paths = (list) => Array.isArray(list) && list.length > 0 && list.every((u) => typeof u === 'string' && UNIT_PATH.test(u));
  if (op.op === 'add-form' && !paths(op.units)) return 'units is a non-empty list of unit paths';
  if (op.op === 'drop-form' && op.units !== undefined && !paths(op.units)) return 'units is a non-empty list of unit paths';
  if (op.op === 'set' || op.op === 'todo') {
    if (typeof op.slot !== 'string' || !SLOT_ID.test(op.slot)) return 'slot is an identifier';
    if (op.op === 'set' && (typeof op.unit !== 'string' || !UNIT_PATH.test(op.unit))) return 'unit is a unit path';
    if (op.op === 'todo' && op.unit !== undefined && (typeof op.unit !== 'string' || !UNIT_PATH.test(op.unit))) return 'unit is a unit path';
    if (op.op === 'set' && typeof op.value !== 'string' && typeof op.value !== 'boolean') return 'value is a text or a boolean';
    if (op.op === 'todo' && !isText(op.hint)) return 'hint is a text of 1 to 200 characters';
  }
  return null;
}

/**
 * Apply the operations of one script to the draft (in place).
 * @param {object} draft the draft plan (see above)
 * @param {object[]} ops the operations, as the script returned them
 * @param {{ id: string, role: 'dispatcher'|'form', form?: string, rights?: string[] }} script
 * @param {{ units: Set<string>, slotsOf: (formId: string) => object|null }} context
 * @returns {{ rejected: { op: number, reason: 'no-right'|'outside-form'|'unknown-target'|'wrong-type' }[] }}
 */
export function applyOps(draft, ops, script, context) {
  const rights = script.rights ?? [];
  const rejected = [];
  const reject = (i, reason) => rejected.push({ op: i, reason });
  const formOf = (id) => draft.forms.find((f) => f.form === id);
  ops.forEach((op, i) => {
    // an operation of an unknown name has no right to check: it is badly formed
    const route = op?.op === 'add-form' || op?.op === 'drop-form';
    const fill = op?.op === 'set' || op?.op === 'todo';
    if (!route && !fill) return reject(i, 'wrong-type');
    // rights: plan.route belongs to the dispatcher, plan.fill to a form script (section 3.6)
    if (route && !(rights.includes('plan.route') && script.role === 'dispatcher')) return reject(i, 'no-right');
    if (fill && !(rights.includes('plan.fill') && script.role === 'form')) return reject(i, 'no-right');
    // scope: a form script touches its own form only
    if (fill && op.form !== script.form) return reject(i, 'outside-form');
    if (shapeError(op) !== null) return reject(i, 'wrong-type');

    const form = formOf(op.form);
    if (!form) return reject(i, 'unknown-target');
    if (route) {
      if (op.units !== undefined && !op.units.every((u) => context.units.has(u))) return reject(i, 'unknown-target');
      if (op.op === 'add-form') form.units = [...form.units, ...op.units.filter((u) => !form.units.includes(u))];
      else form.units = op.units === undefined ? [] : form.units.filter((u) => !op.units.includes(u));
      return undefined;
    }

    // set / todo: the slot must exist in the mapping of the form; a `set` or a `todo` with a unit aims at an entry slot, a `todo` with no unit at a header slot
    const slot = context.slotsOf(op.form)?.[op.slot];
    if (!slot || !form.entries) return reject(i, 'unknown-target');
    const origin = { kind: 'script', script: script.id, op: i, why: op.why };
    if (op.unit === undefined) {
      if (slot.scope !== 'order' || !form.common?.[op.slot]) return reject(i, 'unknown-target');
      form.common[op.slot] = { state: 'todo', value: null, reason: 'script-flag', hint: op.hint, origin };
      return undefined;
    }
    if (slot.scope !== 'entry') return reject(i, 'unknown-target');
    const entry = form.entries.find((e) => e.units.includes(op.unit));
    if (!entry || !entry.cells[op.slot]) return reject(i, 'unknown-target');
    if (op.op === 'todo') {
      entry.cells[op.slot] = { state: 'todo', value: null, reason: 'script-flag', hint: op.hint, origin };
      return undefined;
    }
    // a value of the type of the slot: a box takes true or false, every other slot a text (a number is a decimal string)
    if (slot.type === 'check' ? typeof op.value !== 'boolean' : typeof op.value !== 'string' || (slot.type === 'number' && !DECIMAL.test(op.value))) return reject(i, 'wrong-type');
    entry.cells[op.slot] = { state: 'filled', value: op.value, origin };
    return undefined;
  });
  return { rejected };
}
