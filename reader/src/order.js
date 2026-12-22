// Checking an order against a tariff (specification, Part 2, sections 3 and 4).

import { EvaluationError } from './evaluate.js';
import { isTooDeep, LIMITS } from './limits.js';
import { asTariff, effectiveDefinition, isKnownVersion, VERSION_NAMES } from './definition.js';
import { evaluate } from './evaluate.js';
import { evaluateBasket } from './basket.js';
import { Decimal } from './decimal.js';

/** Two JSON scalars are equal; numbers (JSON numbers or decimal strings) are compared numerically. */
function sameValue(a, b) {
  if (a === b) return true;
  if (typeof a === 'boolean' || typeof b === 'boolean' || a === null || b === null) return false;
  if (typeof a !== 'number' && typeof b !== 'number') return false; // two different texts
  const x = Decimal.tryFrom(a);
  const y = Decimal.tryFrom(b);
  return x !== null && y !== null && x.cmp(y) === 0;
}

/**
 * Compare the result written in an order with the result computed from the tariff (Part 2, section 4, step 4).
 * `text`, `label` and `visual` are not compared.
 * @returns {{ path: string, ordered: any, computed: any }[]}
 */
export function compareResults(ordered, computed, path = 'result') {
  const diffs = [];
  const diff = (p, a, b) => diffs.push({ path: `${path}.${p}`, ordered: a, computed: b });

  for (const k of ['product', 'stage', 'market', 'hidden', 'status', 'unitTotal', 'total', 'orderCode']) {
    if ((ordered?.[k] ?? null) !== (computed[k] ?? null)) diff(k, ordered?.[k], computed[k]);
  }
  if (!sameValue(ordered?.quantity, computed.quantity)) diff('quantity', ordered?.quantity, computed.quantity);

  // properties: same ids in the same order, same visible, value, origin
  const op = Array.isArray(ordered?.properties) ? ordered.properties : [];
  if (op.length !== computed.properties.length) diff('properties.length', op.length, computed.properties.length);
  for (const cp of computed.properties) {
    const o = op.find((x) => x && x.id === cp.id);
    if (!o) {
      diff(`properties.${cp.id}`, undefined, cp);
      continue;
    }
    if (o.visible !== cp.visible) diff(`properties.${cp.id}.visible`, o.visible, cp.visible);
    if (!sameValue(o.value ?? null, cp.value ?? null)) diff(`properties.${cp.id}.value`, o.value, cp.value);
    if (o.origin !== cp.origin) diff(`properties.${cp.id}.origin`, o.origin, cp.origin);
  }

  // lines: exactly the same, in the same order
  const ol = Array.isArray(ordered?.lines) ? ordered.lines : [];
  if (ol.length !== computed.lines.length) diff('lines.length', ol.length, computed.lines.length);
  computed.lines.forEach((cl, i) => {
    const o = ol[i];
    if (!o) return;
    for (const k of ['id', 'kind', 'amount', 'discountCode', 'visibility']) {
      if (o[k] !== cl[k]) diff(`lines.${cl.id}.${k}`, o[k], cl[k]);
    }
    if ((o.taxCategory ?? null) !== (cl.taxCategory ?? null)) diff(`lines.${cl.id}.taxCategory`, o.taxCategory, cl.taxCategory);
    if ((o.net ?? false) !== (cl.net ?? false)) diff(`lines.${cl.id}.net`, o.net, cl.net); // net is absent when false
  });

  // eco-contribution per scheme and measures: the same entries in the same order (Part 1, sections 9.7 and 4.4)
  const oe = Array.isArray(ordered?.eco) ? ordered.eco : [];
  const ce = computed.eco ?? [];
  if (oe.length !== ce.length) diff('eco.length', oe.length, ce.length);
  ce.forEach((c, i) => {
    const o = oe[i];
    if (!o) return;
    for (const k of ['scheme', 'taxCategory', 'unitAmount', 'total']) if ((o[k] ?? null) !== (c[k] ?? null)) diff(`eco.${c.scheme}.${k}`, o[k], c[k]);
  });
  const om2 = Array.isArray(ordered?.measures) ? ordered.measures : [];
  const cm2 = computed.measures ?? [];
  if (om2.length !== cm2.length) diff('measures.length', om2.length, cm2.length);
  cm2.forEach((c, i) => {
    const o = om2[i];
    if (!o) return;
    if (o.id !== c.id) diff(`measures[${i}].id`, o.id, c.id);
    if (o.unit !== c.unit) diff(`measures.${c.id}.unit`, o.unit, c.unit);
    for (const k of ['value', 'total']) if (!sameValue(o[k] ?? null, c[k] ?? null)) diff(`measures.${c.id}.${k}`, o[k], c[k]);
  });

  // performances (Part 1, section 4.5) and certifications (section 4.6): the same entries in the same order; the labels are texts and are not compared
  for (const [key, members] of [['performances', ['value', 'unit', 'unitText', 'standard']], ['certifications', ['scheme', 'reference', 'level', 'validTo']]]) {
    const oa = Array.isArray(ordered?.[key]) ? ordered[key] : [];
    const ca = computed[key] ?? [];
    if (oa.length !== ca.length) diff(`${key}.length`, oa.length, ca.length);
    ca.forEach((c, i) => {
      const o = oa[i];
      if (!o) return;
      if (o.id !== c.id) diff(`${key}[${i}].id`, o.id, c.id);
      for (const k of members) if (!sameValue(o[k] ?? null, c[k] ?? null)) diff(`${key}.${c.id}.${k}`, o[k], c[k]);
    });
  }

  // messages: the same multiset by code, rule, severity, on
  const key = (m) => JSON.stringify([m?.code ?? null, m?.rule ?? null, m?.severity ?? null, m?.on ?? null]);
  const om = (Array.isArray(ordered?.messages) ? ordered.messages : []).map(key).sort();
  const cm = computed.messages.map(key).sort();
  if (om.length !== cm.length || om.some((x, i) => x !== cm[i])) diff('messages', om, cm);

  // components: exactly the same, with the same instances, recursively
  const oc = Array.isArray(ordered?.components) ? ordered.components : [];
  const expected = new Set(computed.components.map((c) => c.id));
  for (const o of oc) if (!expected.delete(o?.id)) diff(`components.${o?.id}`, o, undefined); // unknown, or written twice
  for (const cc of computed.components) {
    const o = oc.find((x) => x && x.id === cc.id);
    const oi = Array.isArray(o?.instances) ? o.instances : [];
    if (oi.length !== cc.instances.length) {
      diff(`components.${cc.id}.length`, oi.length, cc.instances.length);
      continue;
    }
    cc.instances.forEach((ci, i) => diffs.push(...compareResults(oi[i], ci, `${path}.components.${cc.id}[${i}]`)));
  }
  return diffs;
}

/**
 * Compare the `basket` written in an order (Part 2, section 2: `lines`, `itemsTotal`, `total`) with the basket computed from the tariff.
 * @returns {{ path: string, ordered: any, computed: any }[]}
 */
export function compareBasket(ordered, computed) {
  const diffs = [];
  const diff = (p, a, b) => diffs.push({ path: `basket.${p}`, ordered: a, computed: b });
  for (const k of ['itemsTotal', 'total']) if ((ordered?.[k] ?? null) !== (computed[k] ?? null)) diff(k, ordered?.[k], computed[k]);
  const ol = Array.isArray(ordered?.lines) ? ordered.lines : [];
  if (ol.length !== computed.lines.length) diff('lines.length', ol.length, computed.lines.length);
  computed.lines.forEach((cl, i) => {
    const o = ol[i];
    if (!o) return;
    for (const k of ['id', 'kind', 'amount', 'discountCode', 'visibility']) if (o[k] !== cl[k]) diff(`lines.${cl.id}.${k}`, o[k], cl[k]);
    if ((o.net ?? false) !== (cl.net ?? false)) diff(`lines.${cl.id}.net`, o.net, cl.net);
    if ((o.taxCategory ?? null) !== (cl.taxCategory ?? null)) diff(`lines.${cl.id}.taxCategory`, o.taxCategory, cl.taxCategory);
  });
  return diffs;
}

// members that conditions, agreements and restrictions add (sections 13, 13.1, 13.3, 13.4): an order carries none of them
const ADDED = {
  result: ['purchaseUnitTotal', 'purchaseTotal', 'saleUnitTotal', 'saleTotal', 'purchaseByLayer', 'layers', 'benefits', 'agreements', 'restrictions'],
  line: ['purchase', 'sale', 'layers', 'benefits'],
  property: ['restrictions'],
};

/** The paths of the members of a result (or of a basket) that only the dealer's conditions can have written, at every level. */
function dealerMembers(result, path) {
  const out = [];
  const list = (x) => (Array.isArray(x) ? x : []);
  const scan = (obj, names, at) => { for (const k of names) if (obj?.[k] !== undefined) out.push(`${at}.${k}`); };
  scan(result, ADDED.result, path);
  for (const l of list(result?.lines)) scan(l, ADDED.line, `${path}.lines.${l?.id}`);
  for (const p of list(result?.properties)) scan(p, ADDED.property, `${path}.properties.${p?.id}`);
  if (list(result?.messages).some((m) => m?.code === 'restricted' || m?.restriction !== undefined)) out.push(`${path}.messages.restricted`);
  for (const c of list(result?.components)) list(c?.instances).forEach((r, i) => out.push(...dealerMembers(r, `${path}.components.${c.id}[${i}]`)));
  return out;
}

/** Two hashes are both known and differ (compared without regard to case). */
const differ = (a, b) => Boolean(a && b) && String(a).toLowerCase() !== String(b).toLowerCase();

/**
 * Check an order (Part 2, section 4, steps 2 to 4; step 1, the schema, is left to a schema validator).
 * @param {any} tariff a loaded tariff
 * @param {any} order the order document
 * @param {{ sha256?: string, contentSha256?: string }} [options] sha256: hash of the manifest or of the document; contentSha256: `tariffContentSha256`; when known
 * @returns {{ ok: boolean, issues: { path: string, message: string }[], items: { line: number, ok: boolean, differences: any[] }[], notes: { path: string, message: string }[] }}
 *  `notes` are information that does not refuse the order
 */
export function checkOrder(tariff, order, options = {}) {
  const t = asTariff(tariff);
  const head = t.document.tariff ?? {};
  const issues = [];
  const issue = (path, message) => issues.push({ path, message });
  const notes = [];
  const carried = (p) => issue(p, 'an order carries no price or restriction of the dealer: this member is added by conditions, agreements or restrictions (Part 2, section 2)');
  const currency = (value, path) => { if (value !== undefined && value !== head.currency) issue(path, `currency ${value}: the tariff is in ${head.currency}`); };
  // an absent `oqf` is a matter for the schema (step 1); one that is written must be known
  if (order?.oqf !== undefined && !isKnownVersion(order.oqf)) issue('oqf', `'oqf' must be ${VERSION_NAMES}, got ${JSON.stringify(order?.oqf)}`);

  // step 2: the tariff is the one named by the order
  if (order?.supplier?.id !== t.document.supplier?.id) issue('supplier.id', `the order is for supplier '${order?.supplier?.id}', the tariff is from '${t.document.supplier?.id}'`);
  if (order?.tariff?.id !== head.id) issue('tariff.id', `the order names tariff '${order?.tariff?.id}', this tariff is '${head.id}'`);
  if (order?.tariff?.version !== head.version) issue('tariff.version', `the order names version '${order?.tariff?.version}', this tariff is version '${head.version}'`);
  // the hash of what computes decides when both sides have it; a package that changed without it is then only noted
  const byContent = Boolean(order?.tariff?.contentSha256 && options.contentSha256);
  if (byContent && differ(order.tariff.contentSha256, options.contentSha256)) issue('tariff.contentSha256', `hash mismatch (order ${order.tariff.contentSha256}, tariff ${options.contentSha256})`);
  if (differ(order?.tariff?.sha256, options.sha256)) {
    const message = `hash mismatch (order ${order.tariff.sha256}, tariff ${options.sha256})`;
    if (byContent) notes.push({ path: 'tariff.sha256', message: `${message}: the package changed, not what computes` });
    else issue('tariff.sha256', message);
  }
  currency(order?.tariff?.currency, 'tariff.currency');

  // step 3: rules of an order
  const items = Array.isArray(order?.items) ? order.items : [];
  if (items.length === 0) issue('items', 'an order has at least one item');
  const seen = new Set();
  const out = [];
  items.forEach((item, i) => {
    const at = `items[${i}]`;
    if (!Number.isInteger(item?.line) || item.line < 1) issue(`${at}.line`, 'line is an integer of at least 1');
    else if (seen.has(item.line)) issue(`${at}.line`, `line ${item.line} is used twice`);
    else seen.add(item.line);
    if (item?.input?.stage !== 'order') issue(`${at}.input.stage`, "the stage of an ordered item is 'order'");
    if (item?.result?.status !== 'ok') issue(`${at}.result.status`, "a blocked configuration cannot be ordered (status must be 'ok')");
    const rt = item?.result?.tariff;
    if (rt?.id !== order?.tariff?.id || rt?.version !== order?.tariff?.version) {
      issue(`${at}.result.tariff`, 'the result was not computed with the tariff version named by the order');
    }

    dealerMembers(item?.result, `${at}.result`).forEach(carried);
    currency(item?.result?.currency, `${at}.result.currency`);

    // step 4: the result is the one the tariff gives for this input
    let differences = [];
    try {
      differences = compareResults(item?.result, evaluate(t, item?.input ?? {}));
    } catch (e) {
      differences = [{ path: 'result', ordered: undefined, computed: `evaluation failed: ${e.message}` }];
    }
    for (const d of differences) issue(`${at}.${d.path}`, `ordered ${JSON.stringify(d.ordered)}, computed ${JSON.stringify(d.computed)}`);
    out.push({ line: item?.line, ok: differences.length === 0, differences });
  });

  // the lines and rules the tariff defines for the whole order (Part 1 section 9.9, Part 2 section 4 step 5)
  const doc = t.document;
  const hasBasket = (doc.basketLines ?? []).length > 0 || (doc.basketRules ?? []).length > 0;
  if (hasBasket && order?.basket === undefined) issue('basket', "the tariff defines basket lines or rules: the order must carry 'basket' (Part 2, section 4)");
  if (order?.basket !== undefined) dealerMembers(order.basket, 'basket').forEach(carried);
  if (order?.basket !== undefined && items.length > 0) {
    try {
      const computed = evaluateBasket(t, { items: items.map((i) => i?.input ?? {}), ...(order.market !== undefined ? { market: order.market } : {}) });
      if (computed.status !== 'ok') issue('basket', `the basket of the order is '${computed.status}': ${computed.messages.map((m) => m.rule ?? m.code).join(', ')}`);
      for (const d of compareBasket(order.basket, computed)) issue(d.path, `ordered ${JSON.stringify(d.ordered)}, computed ${JSON.stringify(d.computed)}`);
    } catch (e) {
      issue('basket', `evaluation failed: ${e.message}`);
    }
  }

  return { ok: issues.length === 0, issues, items: out, notes };
}

// ---------------------------------------------------------------------------------------------
// preparing an ordered item when the dealer has restrictions (Part 2, section 2)

/** The item cannot be ordered as it is; `issues` names each difference or message. */
export class OrderError extends Error {
  /** @param {string} message @param {{ path: string, message: string }[]} [issues] */
  constructor(message, issues = []) {
    super(message);
    this.name = 'OrderError';
    this.issues = issues;
  }
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
/** The same value for a price: a boolean that is not there counts as `false`. */
const sameChoice = (a, b) => (typeof a === 'boolean' || typeof b === 'boolean' ? (a ?? false) === (b ?? false) : sameValue(a ?? null, b ?? null));
const show = (v) => (v === null || v === undefined ? 'no value' : `'${v}'`);

/** What the values and the amounts of the tariff differ in, between the result `shown` with the restrictions and `alone`. */
function priceDiffs(shown, alone, at = '') {
  const out = [];
  const add = (path, message, more) => out.push({ path: `${at}${path}`, message, ...more });
  for (const cp of shown.properties) {
    const other = alone.properties.find((p) => p.id === cp.id);
    if (!sameChoice(cp.value, other?.value)) {
      add(`properties.${cp.id}`, `the value of '${at}${cp.id}' (with the restrictions: ${show(cp.value)}; with the tariff alone: ${show(other?.value)})`, cp.visible === false ? { hidden: `${at}${cp.id}` } : undefined);
    }
  }
  for (const k of ['unitTotal', 'total', 'orderCode']) if (shown[k] !== alone[k]) add(k, `'${at}${k}' (with the restrictions: ${show(shown[k])}; with the tariff alone: ${show(alone[k])})`);
  const amounts = (r) => JSON.stringify([r.lines.map((l) => [l.id, l.kind, l.amount, l.discountCode, l.visibility, l.net === true, l.taxCategory]), r.eco ?? [], (r.measures ?? []).map((m) => [m.id, m.value, m.total])]);
  if (amounts(shown) !== amounts(alone)) add('lines', `the lines of '${at || 'the item'}' are not the same with the tariff alone`);
  for (const c of shown.components) {
    const other = alone.components.find((x) => x.id === c.id)?.instances ?? [];
    if (other.length !== c.instances.length) add(`components.${c.id}`, `'${at}${c.id}' has ${c.instances.length} instance(s) with the restrictions and ${other.length} with the tariff alone`);
    else c.instances.forEach((r, i) => out.push(...priceDiffs(r, other[i], `${at}${c.id}[${i}].`)));
  }
  return out;
}

/**
 * Write in `input` the values that the restrictions changed: those of `shown` that `alone` does not give. A value locked by the parent
 * cannot be written. @returns {boolean} whether the input changed
 */
function writeValues(tariff, input, shown, alone) {
  let changed = false;
  for (const p of shown.properties) {
    if (p.origin === 'bound' || sameChoice(p.value, alone.properties.find((x) => x.id === p.id)?.value)) continue;
    const value = p.value === null && typeof alone.properties.find((x) => x.id === p.id)?.value === 'boolean' ? false : p.value;
    if (input.values?.[p.id] === value) continue;
    input.values = { ...input.values, [p.id]: value };
    changed = true;
  }
  const def = effectiveDefinition(tariff, shown.product);
  for (const c of shown.components) {
    const comp = def.components.find((x) => x.id === c.id);
    const other = alone.components.find((x) => x.id === c.id)?.instances ?? [];
    if (!c.instances.length || other.length !== c.instances.length) continue; // a value of the parent decides first
    const entries = Array.isArray(input.components?.[c.id]) ? [...input.components[c.id]] : [];
    const usable = (e) => isObj(e) && comp.accepts.includes(e.product ?? comp.accepts[0]);
    // the entry of the input that made the instance i: the only one when the tariff decides, else the i-th accepted one
    const index = comp.presentWhen !== undefined ? [0] : entries.map((e, i) => (usable(e) ? i : null)).filter((i) => i !== null);
    let wrote = false;
    c.instances.forEach((r, i) => {
      if (other[i].product !== r.product) return;
      const at = index[i];
      const entry = usable(entries[at]) ? { ...entries[at], product: r.product } : { product: r.product };
      if (!writeValues(tariff, entry, r, other[i])) return;
      entries[at] = entry;
      wrote = true;
    });
    if (wrote) {
      input.components = { ...input.components, [c.id]: entries };
      changed = true;
    }
  }
  return changed;
}

/** The messages of severity `error` or `request` of an item and its instances. */
const blocking = (r) => [...r.messages.filter((m) => m.severity === 'error' || m.severity === 'request'), ...r.components.flatMap((c) => c.instances.flatMap(blocking))];

/**
 * Make an ordered item (Part 2, section 2): the supplier has no conditions, so the input must give, with the tariff alone, the values and
 * the amounts the dealer obtained with the restrictions. (1) evaluate with the restrictions: the status is `ok`; (2) write in the input
 * each value the restrictions changed; (3) evaluate with the tariff alone and compare.
 * @param {import('./definition.js').Tariff|object} tariffLike
 * @param {object} input section 11.1 of Part 1; the stage is set to `order`; it is not modified
 * @param {{ conditions?: object|object[], date?: string }} [options] as for `evaluate`
 * @returns {{ input: object, result: object }} the `input` and `result` of an ordered item
 * @throws {OrderError} the item cannot be ordered
 * @throws {EvaluationError} as `evaluate`
 */
export function orderItem(tariffLike, input, options = {}) {
  const tariff = asTariff(tariffLike);
  if (isTooDeep(input)) throw new EvaluationError(`the input is over the limit of ${LIMITS.depth} levels of nested values`); // before anything walks it
  const made = { ...structuredClone(input), stage: 'order' };
  const shown = evaluate(tariff, made, { conditions: options.conditions, date: options.date });
  if (shown.status !== 'ok') {
    const messages = blocking(shown).map((m) => ({ path: m.on ?? '', message: m.text }));
    throw new OrderError(`this item cannot be ordered, it is '${shown.status}': ${messages.map((m) => m.message).join(' ')}`, messages);
  }
  let result = evaluate(tariff, made);
  const first = priceDiffs(shown, result);
  // a value written may let a dependent one differ: write again until nothing moves (bounded as the passes of an evaluation are)
  for (let round = 0; round < 16 && writeValues(tariff, made, shown, result); round++) result = evaluate(tariff, made);
  const left = priceDiffs(shown, result);
  if (result.status !== 'ok' || left.length) {
    const why = first.filter((d) => d.path.includes('properties.'));
    const hidden = why.filter((d) => d.hidden);
    if (hidden.length) {
      // nothing to choose: the user does not see the property
      const names = hidden.map((d) => `'${d.hidden}'`).join(', ');
      throw new OrderError(`this item cannot be ordered with this restriction: it hides ${names}, and the tariff does not accept the item without a value`, hidden.map(({ path }) => ({ path, message: 'hidden by a restriction, and required by the tariff' })));
    }
    const issues = why.length ? why : left;
    if (!issues.length) {
      const messages = blocking(result).map((m) => ({ path: m.on ?? '', message: m.text }));
      throw new OrderError(`this item cannot be ordered: with the tariff alone it is '${result.status}': ${messages.map((m) => m.message).join(' ')}`, messages);
    }
    throw new OrderError(`this item cannot be ordered as shown: choose yourself ${issues.map((d) => d.message).join('; ')}`, issues);
  }
  return { input: made, result };
}
