// Evaluation of a basket: the items of a quote or of an order, evaluated together (specification, Part 1, section 9.9).

import { asTariff, defaultLanguage, isSince } from './definition.js';
import { Decimal } from './decimal.js';
import { BasketScope, EvaluationError, assertValidTariff, checkLanguageAndMarket, evaluateItemIn, makeCtx, priceAmount } from './evaluate.js';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const levelOf = (m) => (isObj(m) && Number.isInteger(m.level) ? m.level : 0);

/**
 * Evaluate a basket: every item as `evaluate` does, then the lines and the rules the tariff defines for the whole basket
 * (`basketLines`, `basketRules`), which read the items through the aggregates `sum_of(items, e)`, `count_of(items, e)`...
 * @param {import('./definition.js').Tariff|object} tariffLike
 * @param {{ items: object[], market?: string|null, language?: string }} input `items`: inputs of section 11.1 (an item without `language` takes the one of the basket)
 * @param {{ catalogues?: object[], conditions?: object|object[], date?: string }} [options] `conditions` and `date`: as for `evaluate` (restrictions, section 13.3)
 * @returns {object} the result of a basket (section 12.2)
 * @throws {EvaluationError}
 */
export function evaluateBasket(tariffLike, input, options = {}) {
  const base = asTariff(tariffLike);
  assertValidTariff(base);
  if (!isObj(input) || !Array.isArray(input.items)) throw new EvaluationError("a basket needs an 'items' array");
  checkLanguageAndMarket(input);
  return evaluateBasketIn(base.withCatalogues(options.catalogues ?? []), input, options);
}

function evaluateBasketIn(tariff, input, options = {}) {
  const doc = tariff.document;
  const lang = input.language ?? defaultLanguage(tariff);
  // 1. the items: each one is evaluated alone, exactly as `evaluate` does (its market is its own; only the language is shared, it changes texts only)
  const evaluated = input.items.map((inp, i) => {
    if (!isObj(inp) || typeof inp.product !== 'string') throw new EvaluationError(`items[${i}]: an item needs a 'product'`);
    try {
      return evaluateItemIn(tariff, inp.language === undefined ? { ...inp, language: lang } : inp, null, options); // the restrictions of section 13.3 apply to each item
    } catch (e) {
      if (e instanceof EvaluationError) throw new EvaluationError(`items[${i}]: ${e.message}`, e.issues);
      throw e;
    }
  });
  const ctx = makeCtx(tariff, null, lang, input.market, 'quote');
  const scope = new BasketScope(ctx, evaluated.map((e) => e.item));
  const { rounding } = ctx;
  const dec = rounding.decimals;
  const money = (d) => (d === null ? null : d.toFixed(dec));
  const messages = [];

  // 2. the rules of the basket (`when` only), in the order of the tariff
  for (const r of doc.basketRules ?? []) {
    if (!scope.cond(r.when, false)) continue;
    const m = { code: 'rule', rule: r.id, severity: { forbid: 'error', warn: 'warning', info: 'info', request: 'request' }[r.effect] };
    if (r.on !== undefined) m.on = r.on;
    m.text = scope.expandOf(r, 'message');
    if (r.showOnQuote === true) m.showOnQuote = true;
    messages.push(m);
  }

  // 3. the lines of the basket: which ones exist, then their amounts by increasing level (section 9.3), then the lines
  const lines = [];
  const defs = [];
  for (const l of doc.basketLines ?? []) {
    if (!scope.cond(l.when, true)) continue;
    const k = scope.keyOf(l);
    defs.push({
      idx: defs.length, id: l.id, kind: 'fee', level: levelOf(l.price), priceMember: l.price,
      label: l.label === undefined ? undefined : scope.tr(l, 'label'), code: l.discountCode, visibility: l.visibility ?? 'customer',
      showZero: l.showZero === true, net: l.net === true, taxCategory: l.taxCategory, ukey: k === undefined ? undefined : `${k}.price.unavailable`,
    });
  }
  for (const it of [...defs].sort((a, b) => a.level - b.level || a.idx - b.idx)) {
    it.onRequest = isObj(it.priceMember) && it.priceMember.onRequest === true;
    const raw = priceAmount(ctx, ctx.tables, it.priceMember, scope, it, defs);
    it.amount = raw === null ? null : raw.round(rounding.step, rounding.mode);
  }
  let unavailable = false;
  for (const it of defs) {
    if (it.onRequest) {
      unavailable = true;
      messages.push({ code: 'price-on-request', severity: 'request', on: it.id, text: `The price of line '${it.id}' is on request.` });
      continue;
    }
    if (it.amount === null) {
      unavailable = true;
      const label = isObj(it.priceMember) ? it.priceMember.unavailable : undefined;
      messages.push({ code: 'price-unavailable', severity: 'error', on: it.id, text: label === undefined ? `The price of line '${it.id}' is unavailable.` : scope.expand(label, it.ukey, scope) });
      continue;
    }
    if (it.amount.isZero() && !it.showZero) continue;
    const line = { id: it.id, kind: 'fee' };
    if (it.label !== undefined) line.label = it.label;
    line.amount = it.amount;
    line.discountCode = it.code ?? doc.tariff.defaultDiscountCode;
    line.visibility = it.visibility;
    if (it.net) line.net = true;
    if (it.taxCategory !== undefined) line.taxCategory = it.taxCategory;
    lines.push(line);
  }

  // 4. totals: the totals of the items (the eco-contribution is outside them, section 9.7) and the lines of the basket
  let itemsTotal = new Decimal(0n);
  for (const e of evaluated) itemsTotal = itemsTotal === null || e.item.total === null ? null : itemsTotal.add(e.item.total);
  let linesSum = new Decimal(0n);
  for (const l of lines) linesSum = linesSum.add(l.amount);
  const total = itemsTotal === null || unavailable ? null : itemsTotal.add(linesSum).round(rounding.step, rounding.mode);

  // 5. status: as for an item (section 11.2 step 8), over the items and the messages of the basket
  const severities = new Set([...messages.map((m) => m.severity), ...evaluated.map((e) => e.result.status === 'blocked' ? 'error' : e.result.status === 'on-request' ? 'request' : 'ok')]);
  const status = severities.has('error') ? 'blocked' : severities.has('request') ? 'on-request' : 'ok';

  return {
    oqf: doc.oqf,
    tariff: { id: doc.tariff.id, version: doc.tariff.version },
    ...(isSince(doc.oqf, '0.3') ? { currency: doc.tariff.currency } : {}),
    ...(ctx.market !== null ? { market: ctx.market } : {}),
    status,
    items: evaluated.map((e) => e.result),
    messages,
    lines: lines.map((l) => ({ ...l, amount: l.amount.toFixed(dec) })),
    itemsTotal: money(itemsTotal),
    total: money(total),
  };
}
