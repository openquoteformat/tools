// Dealer conditions (section 13), applied line by line to a result.

import { asTariff, roundingOf, isKnownVersion, VERSION_NAMES } from './definition.js';
import { Decimal, HUNDRED } from './decimal.js';
import { prepareAgreements } from './agreements.js';
import { isCoefficient, isDiscount } from './restrictions.js';

/** The layers of conditions, in their order of application (section 13.4). */
export const LAYERS = ['supplier', 'program', 'dealer'];

/**
 * Apply dealer conditions to a result (an item, or a basket: section 9.9, its own lines are priced like the lines of an item).
 * Every line gets `purchase`, and `sale` unless it is a dealer line. Every item gets
 * `purchaseUnitTotal`, `purchaseTotal`, `saleUnitTotal`, `saleTotal` (sums of rounded lines,
 * plus the totals of the component instances). Returns a new object; the result is not modified.
 * @param {import('./definition.js').Tariff|object} tariffLike
 * @param {object} result a result of evaluate()
 * @param {object|object[]|null} conditions a conditions document (section 13), or a list of them: LAYERS applied in cascade (section 13.4),
 *   supplier then program then dealer, with `layers` on every line and `purchaseByLayer` on every item; null with `agreements`: no discount of the dealer, coefficient 1
 * @param {{ agreements?: object[], date?: string, codes?: string[], dealer?: string, groups?: string[], market?: string|null, choices?: string[], language?: string }} [options]
 *   supplier agreements (section 13.1) applied in the same pass: they act on the purchase after the discounts of the conditions, with one rounding;
 *   `date` (the date of the order at the supplier; conditions whose validFrom-validTo does not contain it are refused), `codes` typed by the user, `dealer`, `groups`, `market`, `choices` (the advantages the dealer chose) are given by the program.
 *   The result then has `benefits` on the lines they touched and `agreements`, the trace per agreement.
 */
export function applyConditions(tariffLike, result, conditions, options = {}) {
  const tariff = asTariff(tariffLike);
  const { step, mode, decimals } = roundingOf(tariff);
  const agr = options?.agreements?.length ? prepareAgreements(tariff, result, options.agreements, options) : null;
  const supplier = tariff.document.supplier?.id;
  // several conditions documents are LAYERS (section 13.4): a list gives the trace per layer on every line and every item
  const layered = Array.isArray(conditions);
  let docs = layered ? conditions : conditions === null || conditions === undefined ? [] : [conditions];
  if (agr && docs.length === 0) docs = [{ supplier, codes: {} }];
  if (docs.length === 0) throw new Error(layered ? 'give at least one conditions document' : "conditions need a 'codes' object");
  const date = options?.date;
  const layerOf = (doc) => doc.layer ?? 'supplier';
  for (const doc of docs) {
    const name = layered ? `the ${layerOf(doc)} conditions${doc.id !== undefined ? ` '${doc.id}'` : ''}: ` : '';
    if (!doc || typeof doc.codes !== 'object' || doc.codes === null) throw new Error(`${name}conditions need a 'codes' object`);
    if (doc.oqf !== undefined && !isKnownVersion(doc.oqf)) throw new Error(`${name}'oqf' must be ${VERSION_NAMES}`);
    // the bounds (section 13), for every code of the document, used by a line or not
    for (const [code, r] of Object.entries(doc.codes)) {
      for (const d of r?.discounts ?? []) if (Decimal.tryFrom(d) && !isDiscount(Decimal.tryFrom(d))) throw new Error(`${name}discount for '${code}' must be from 0 to 100, got ${JSON.stringify(d)}`);
      const c = r?.coefficient === undefined ? null : Decimal.tryFrom(r.coefficient);
      if (c && !isCoefficient(c)) throw new Error(`${name}coefficient for '${code}' must be greater than 0, got ${JSON.stringify(r.coefficient)}`);
    }
    if (!LAYERS.includes(layerOf(doc))) throw new Error(`${name}'layer' is "supplier", "program" or "dealer"`);
    // the conditions are those of the supplier of the tariff (section 13), in every layer
    if (doc.supplier !== supplier) throw new Error(`${name}these conditions are from supplier '${doc.supplier}', the tariff is from '${supplier}'`);
    // dated conditions (section 13): when the program gives the date of the order at the supplier (section 13.2), conditions that are not
    // in force on that date are refused, never applied quietly; without a date the program has chosen them and they are applied.
    // With layers, one layer out of its period refuses the whole: a reader never prices with some of the layers only (section 13.4)
    if (date !== undefined && date !== null && ((doc.validFrom !== undefined && date < doc.validFrom) || (doc.validTo !== undefined && date > doc.validTo))) {
      throw new Error(`${name}these conditions are not in force on ${date}: they are valid from ${doc.validFrom ?? 'any date'} to ${doc.validTo ?? 'any date'}`);
    }
  }
  // the order of application: supplier, then program, then dealer; documents of the same layer in the order given (a stable sort)
  docs = docs.map((d, i) => [d, i]).sort((x, y) => LAYERS.indexOf(layerOf(x[0])) - LAYERS.indexOf(layerOf(y[0])) || x[1] - y[1]).map((x) => x[0]);
  const dec = (x, what) => {
    const d = Decimal.tryFrom(x);
    if (!d) throw new Error(`${what} must be a number (decimal string or JSON number), got ${JSON.stringify(x)}`);
    return d;
  };
  // the rule of one layer for a discount code: the code, else `*`, else nothing (no discount, and no coefficient from this layer)
  const rule = (doc, code) => {
    const key = Object.hasOwn(doc.codes, code) ? code : Object.hasOwn(doc.codes, '*') ? '*' : null;
    const r = key === null ? null : doc.codes[key];
    if (!r) return { key: null, discounts: [], coefficient: null };
    return {
      key,
      discounts: (r.discounts ?? []).map((d) => dec(d, `discount for '${code}'`)),
      coefficient: r.coefficient === undefined ? null : dec(r.coefficient, `coefficient for '${code}'`),
    };
  };
  const ident = (doc) => ({ layer: layerOf(doc), ...(doc.id !== undefined ? { id: doc.id } : {}) });
  // `parent`: the scope of the item above (agreements read `parent`); `basket`: the lines of a basket, whose scope reads the items
  const walk = (item, parent = null, basket = false) => {
    let purchase = new Decimal(0n);
    let sale = new Decimal(0n);
    const scope = agr ? (basket ? agr.basketScope(result.items) : agr.scopeFor(item, parent)) : null;
    const byLayer = docs.map(() => new Decimal(0n)); // the purchase after each layer, without the agreements (trace, section 13.4)
    const lines = item.lines.map((l) => {
      const a = dec(l.amount, 'amount');
      const eco = l.kind === 'eco'; // the eco lines are outside the totals (section 9.7)
      const touched = l.net !== true && !eco; // a net line, and every eco line: no discount touches it (section 13), purchase = a
      // the layers in cascade: a x prod over the layers of prod(1 - d/100), computed exactly as a x prod(100 - d) / 100^n;
      // the coefficient is the one of the LAST layer that gives one for this code (section 13.4), 1 when none does
      let exact = a;
      let coefficient = Decimal.fromInt(1);
      const trace = [];
      docs.forEach((doc, k) => {
        const r = rule(doc, l.discountCode);
        if (touched && r.discounts.length) {
          let x = exact;
          for (const d of r.discounts) x = x.mul(HUNDRED.sub(d));
          exact = x.shift(-2 * r.discounts.length);
        }
        if (r.coefficient !== null) coefficient = r.coefficient;
        const after = exact.round(step, mode);
        if (!eco) byLayer[k] = byLayer[k].add(after);
        if (layered) {
          trace.push({ ...ident(doc), ...(r.key !== null ? { code: r.key } : {}), discounts: touched ? r.discounts.map((d) => d.toString()) : [], ...(r.coefficient !== null ? { coefficient: r.coefficient.toString() } : {}), purchase: after.toFixed(decimals) });
        }
      });
      let p = exact.round(step, mode);
      // the agreements (section 13.1): after the discounts above, on the same unrounded amount, then one rounding
      const ag = agr && !eco ? agr.applyLine(scope, basket ? null : item, l, exact, { step, mode, decimals }) : null;
      if (ag?.changed) p = ag.value.round(step, mode);
      if (!eco) purchase = purchase.add(p);
      const out = { ...l, purchase: p.toFixed(decimals), ...(layered ? { layers: trace } : {}) };
      if (ag?.benefits.length) out.benefits = ag.benefits;
      if (l.visibility !== 'dealer') {
        // an eco line is passed on to the buyer at the same amount: no coefficient (section 13)
        const s = eco ? p : p.mul(coefficient).round(step, mode);
        if (!eco) sale = sale.add(s);
        out.sale = s.toFixed(decimals);
      }
      return out;
    });
    const components = item.components.map((c) => ({ ...c, instances: c.instances.map((i) => walk(i, scope)) }));
    const q = dec(item.quantity, 'quantity');
    let unavailable = item.unitTotal === null;
    for (const c of components) {
      for (const inst of c.instances) {
        if (inst.purchaseTotal === null) unavailable = true;
        else {
          purchase = purchase.add(Decimal.parse(inst.purchaseTotal));
          sale = sale.add(Decimal.parse(inst.saleTotal));
          if (layered) inst.purchaseByLayer.forEach((e, k) => { byLayer[k] = byLayer[k].add(Decimal.parse(e.purchaseTotal)); });
        }
      }
    }
    const fmt = (d, mult) => (unavailable ? null : d.mul(mult).round(step, mode).toFixed(decimals));
    return {
      ...item,
      lines,
      components,
      purchaseUnitTotal: fmt(purchase, Decimal.fromInt(1)),
      purchaseTotal: fmt(purchase, q),
      saleUnitTotal: fmt(sale, Decimal.fromInt(1)),
      saleTotal: fmt(sale, q),
      // the purchase total after each layer, in the order of application (section 13.4); the agreements come after the last one
      ...(layered ? { purchaseByLayer: docs.map((doc, k) => ({ ...ident(doc), purchaseUnitTotal: fmt(byLayer[k], Decimal.fromInt(1)), purchaseTotal: fmt(byLayer[k], q) })) } : {}),
    };
  };
  if (Array.isArray(result?.items) && Array.isArray(result.lines) && result.product === undefined) {
    // a basket (section 9.9): every item as above, its own lines the same way; the totals add them up
    const items = result.items.map((i) => walk(i));
    const own = walk({ lines: result.lines, components: [], quantity: '1', unitTotal: result.total }, null, true);
    const sum = (key) => (own[key] === null || items.some((i) => i[key] === null) ? null : items.reduce((a, i) => a.add(Decimal.parse(i[key])), Decimal.parse(own[key])).round(step, mode).toFixed(decimals));
    const byLayer = layered
      ? { purchaseByLayer: docs.map((doc, k) => {
          const parts = [own, ...items].map((i) => i.purchaseByLayer[k].purchaseTotal);
          return { ...ident(doc), purchaseTotal: parts.some((x) => x === null) ? null : parts.reduce((a, x) => a.add(Decimal.parse(x)), new Decimal(0n)).round(step, mode).toFixed(decimals) };
        }) }
      : {};
    return { ...result, items, lines: own.lines, purchaseTotal: sum('purchaseTotal'), saleTotal: sum('saleTotal'), ...byLayer, ...(agr ? { agreements: agr.summary() } : {}) };
  }
  const priced = walk(result);
  return agr ? { ...priced, agreements: agr.summary() } : priced;
}
