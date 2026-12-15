// Checking an order against a tariff (specification, Part 2, sections 3 and 4).

import { asTariff } from './definition.js';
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

  // components: the same instances, recursively
  const oc = Array.isArray(ordered?.components) ? ordered.components : [];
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

/**
 * Check an order (Part 2, section 4, steps 2 to 4; step 1, the schema, is left to a schema validator).
 * @param {any} tariff a loaded tariff
 * @param {any} order the order document
 * @param {{ sha256?: string }} [options] sha256: hash of the tariff bytes, when known
 * @returns {{ ok: boolean, issues: { path: string, message: string }[], items: { line: number, ok: boolean, differences: any[] }[] }}
 */
export function checkOrder(tariff, order, options = {}) {
  const t = asTariff(tariff);
  const head = t.document.tariff ?? {};
  const issues = [];
  const issue = (path, message) => issues.push({ path, message });

  // step 2: the tariff is the one named by the order
  if (order?.supplier?.id !== t.document.supplier?.id) issue('supplier.id', `the order is for supplier '${order?.supplier?.id}', the tariff is from '${t.document.supplier?.id}'`);
  if (order?.tariff?.id !== head.id) issue('tariff.id', `the order names tariff '${order?.tariff?.id}', this tariff is '${head.id}'`);
  if (order?.tariff?.version !== head.version) issue('tariff.version', `the order names version '${order?.tariff?.version}', this tariff is version '${head.version}'`);
  if (order?.tariff?.sha256 && options.sha256 && order.tariff.sha256.toLowerCase() !== options.sha256.toLowerCase()) {
    issue('tariff.sha256', `hash mismatch (order ${order.tariff.sha256}, tariff ${options.sha256})`);
  }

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
  if (order?.basket !== undefined && items.length > 0) {
    try {
      const computed = evaluateBasket(t, { items: items.map((i) => i?.input ?? {}), ...(order.market !== undefined ? { market: order.market } : {}) });
      if (computed.status !== 'ok') issue('basket', `the basket of the order is '${computed.status}': ${computed.messages.map((m) => m.rule ?? m.code).join(', ')}`);
      for (const d of compareBasket(order.basket, computed)) issue(d.path, `ordered ${JSON.stringify(d.ordered)}, computed ${JSON.stringify(d.computed)}`);
    } catch (e) {
      issue('basket', `evaluation failed: ${e.message}`);
    }
  }

  return { ok: issues.length === 0, issues, items: out };
}
