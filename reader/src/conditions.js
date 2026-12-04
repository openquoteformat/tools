// Dealer conditions (section 13), applied line by line to a result.

import { asTariff, roundingOf } from './definition.js';
import { Decimal, HUNDRED } from './decimal.js';

/**
 * Apply dealer conditions to a result.
 * Every line gets `purchase`, and `sale` unless it is a dealer line. Every item gets
 * `purchaseUnitTotal`, `purchaseTotal`, `saleUnitTotal`, `saleTotal` (sums of rounded lines,
 * plus the totals of the component instances). Returns a new object; the result is not modified.
 * @param {import('./definition.js').Tariff|object} tariffLike
 * @param {object} result a result of evaluate()
 * @param {object} conditions a conditions document (section 13)
 */
export function applyConditions(tariffLike, result, conditions) {
  const tariff = asTariff(tariffLike);
  const { step, mode, decimals } = roundingOf(tariff);
  const codes = conditions?.codes;
  if (!codes || typeof codes !== 'object') throw new Error("conditions need a 'codes' object");
  // the conditions are those the supplier of the tariff granted (section 13); their dates are for the program that chooses them
  const supplier = tariff.document.supplier?.id;
  if (conditions.supplier !== supplier) throw new Error(`these conditions are from supplier '${conditions.supplier}', the tariff is from '${supplier}'`);
  const dec = (x, what) => {
    const d = Decimal.tryFrom(x);
    if (!d) throw new Error(`${what} must be a number (decimal string or JSON number), got ${JSON.stringify(x)}`);
    return d;
  };
  const rule = (code) => {
    const r = Object.hasOwn(codes, code) ? codes[code] : codes['*'];
    if (!r) return { discounts: [], coefficient: Decimal.fromInt(1) };
    return {
      discounts: (r.discounts ?? []).map((d) => dec(d, `discount for '${code}'`)),
      coefficient: r.coefficient === undefined ? Decimal.fromInt(1) : dec(r.coefficient, `coefficient for '${code}'`),
    };
  };
  const walk = (item) => {
    let purchase = new Decimal(0n);
    let sale = new Decimal(0n);
    const lines = item.lines.map((l) => {
      const a = dec(l.amount, 'amount');
      const { discounts, coefficient } = rule(l.discountCode);
      // a x prod(1 - d/100), computed exactly as a x prod(100 - d) / 100^n
      let p = a;
      if (l.net !== true && l.kind !== 'eco') {
        for (const d of discounts) p = p.mul(HUNDRED.sub(d));
        p = p.shift(-2 * discounts.length).round(step, mode);
      } // a net line, and every eco line: the discounts do not touch it (section 13), purchase = a; an eco line's sale = a too
      const eco = l.kind === 'eco'; // the eco lines are outside the totals (section 9.7)
      if (!eco) purchase = purchase.add(p);
      const out = { ...l, purchase: p.toFixed(decimals) };
      if (l.visibility !== 'dealer') {
        // an eco line is passed on to the buyer at the same amount: no coefficient (section 13)
        const s = eco ? p : p.mul(coefficient).round(step, mode);
        if (!eco) sale = sale.add(s);
        out.sale = s.toFixed(decimals);
      }
      return out;
    });
    const components = item.components.map((c) => ({ ...c, instances: c.instances.map(walk) }));
    const q = dec(item.quantity, 'quantity');
    let unavailable = item.unitTotal === null;
    for (const c of components) {
      for (const inst of c.instances) {
        if (inst.purchaseTotal === null) unavailable = true;
        else {
          purchase = purchase.add(Decimal.parse(inst.purchaseTotal));
          sale = sale.add(Decimal.parse(inst.saleTotal));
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
    };
  };
  return walk(result);
}
