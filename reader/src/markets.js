// Markets (specification, Part 1, section 2.7 and 3): the countries where a tariff is sold, and the restrictions of an item to some of
// them. A market is one ISO 3166-1 alpha-2 code in upper case. This module checks the declarations and answers "is this item available
// in market M, and with which effect?". A restriction changes no amount of the items that remain; it removes, blocks or flags.

import { countryProblem } from './i18n.js';
import { COUNTRIES } from './countries.js';
import { prepareRestrictions } from './restrictions.js';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** The effects of a restriction, from the strictest: `hide`, `block`, `warn`. */
export const MODES = ['hide', 'block', 'warn'];
export const MODE_RANK = { hide: 3, block: 2, warn: 1 };
/** The effect when neither the restriction nor `tariff.marketMode` says. */
export const DEFAULT_MODE = 'block';

/** Is a country allowed by a restriction `{ only } | { except }`? A missing or malformed restriction allows everything. */
export function allows(m, code) {
  if (!isObj(m)) return true;
  if (Array.isArray(m.only)) return m.only.includes(code);
  if (Array.isArray(m.except)) return !m.except.includes(code);
  return true;
}

/** The mode of the tariff (`tariff.marketMode`, else `block`). */
export const tariffMode = (doc) => (MODES.includes(doc?.tariff?.marketMode) ? doc.tariff.marketMode : DEFAULT_MODE);

// ---------------------------------------------------------------------------------------------
// Validation

/** `tariff.markets`, `tariff.defaultMarket`, `tariff.marketMode`. */
export function checkTariffMarkets(v, t) {
  if (t.markets !== undefined) {
    if (!Array.isArray(t.markets) || t.markets.length === 0) v.err('tariff.markets', "'markets' is a non-empty array of country codes (ISO 3166-1 alpha-2, upper case), such as [\"FR\", \"BE\"]");
    else {
      t.markets.forEach((c, i) => { const p = countryProblem(c); if (p) v.err(`tariff.markets[${i}]`, `markets: ${p}`); });
      if (new Set(t.markets).size !== t.markets.length) v.err('tariff.markets', 'a market is listed twice');
    }
  }
  if (t.defaultMarket !== undefined) {
    const p = countryProblem(t.defaultMarket);
    if (p) v.err('tariff.defaultMarket', `defaultMarket: ${p}`);
    else if (Array.isArray(t.markets) && !t.markets.includes(t.defaultMarket)) v.err('tariff.defaultMarket', `defaultMarket '${t.defaultMarket}' is not in 'markets'`);
  }
  if (t.marketMode !== undefined && !MODES.includes(t.marketMode)) v.err('tariff.marketMode', "'marketMode' is \"hide\", \"block\" or \"warn\" (default \"block\")");
}

/** Shape of one `markets` restriction. Returns the checked object, or null when it is not usable. */
function checkOne(v, m, path, tariffMarkets) {
  if (!isObj(m)) { v.err(path, "'markets' is an object { only | except, mode?, message? }"); return null; }
  v.only(m, ['only', 'except', 'mode', 'message'], path);
  const has = ['only', 'except'].filter((k) => m[k] !== undefined);
  if (has.length !== 1) { v.err(path, "'markets' has exactly one of 'only' and 'except'"); return null; }
  const k = has[0];
  if (!Array.isArray(m[k]) || m[k].length === 0) { v.err(`${path}.${k}`, `'${k}' is a non-empty array of country codes (ISO 3166-1 alpha-2, upper case)`); return null; }
  let ok = true;
  m[k].forEach((c, i) => {
    const p = countryProblem(c);
    if (p) { v.err(`${path}.${k}[${i}]`, `${k}: ${p}`); ok = false; }
    else if (Array.isArray(tariffMarkets) && !tariffMarkets.includes(c)) v.err(`${path}.${k}[${i}]`, `${k}: '${c}' is not in tariff.markets`);
  });
  if (new Set(m[k]).size !== m[k].length) { v.err(`${path}.${k}`, 'a country is listed twice'); ok = false; }
  if (m.mode !== undefined && !MODES.includes(m.mode)) v.err(`${path}.mode`, "'mode' is \"hide\", \"block\" or \"warn\"");
  if (m.message !== undefined) v.checkLabel(m.message, `${path}.message`);
  return ok ? m : null;
}

/** Compare a restriction with the ones above it: no widening, no looser mode (section 3). */
function checkAgainst(v, m, path, ancestors, docMode) {
  if (!m || !ancestors.length) return;
  if (Array.isArray(m.only)) {
    for (const c of m.only) for (const a of ancestors) if (!allows(a.m, c)) v.err(`${path}.only`, `only: '${c}' is excluded by ${a.path}: an item cannot widen what its parent excludes`);
  }
  if (m.mode !== undefined) {
    const parentMode = ancestors.map((a) => a.mode).reduce((x, y) => (MODE_RANK[y] > MODE_RANK[x] ? y : x));
    if (MODE_RANK[m.mode] < MODE_RANK[parentMode]) v.err(`${path}.mode`, `mode '${m.mode}' is looser than '${parentMode}' of the parent: a child may be stricter (hide > block > warn), not looser`);
  }
}

/** Every `markets` restriction of the document: shape, codes, membership of tariff.markets, widening, looser mode. */
export function checkMarkets(v, doc) {
  const tm = Array.isArray(doc?.tariff?.markets) ? doc.tariff.markets : undefined;
  const baseMode = tariffMode(doc);
  /** check `item.markets` below `ancestors` ([{ m, path, mode }]); returns the chain for the children */
  const visit = (item, path, ancestors) => {
    if (!isObj(item) || item.markets === undefined) return ancestors;
    const m = checkOne(v, item.markets, `${path}.markets`, tm);
    if (!m) return ancestors;
    checkAgainst(v, m, `${path}.markets`, ancestors, baseMode);
    return [...ancestors, { m, path: `${path}.markets`, mode: m.mode ?? (ancestors.length ? ancestors.map((a) => a.mode).reduce((x, y) => (MODE_RANK[y] > MODE_RANK[x] ? y : x)) : baseMode) }];
  };
  // ranges and the products they hold
  const rangesOf = new Map(); // product id -> [chain, ...] one chain per range that holds it
  const walkRanges = (rs, path, chain) => {
    (Array.isArray(rs) ? rs : []).forEach((r, i) => {
      if (!isObj(r)) return;
      const p = `${path}[${i}]`;
      const c = visit(r, p, chain);
      for (const pid of Array.isArray(r.products) ? r.products : []) rangesOf.set(pid, [...(rangesOf.get(pid) ?? []), c]);
      walkRanges(r.ranges, `${p}.ranges`, c);
    });
  };
  walkRanges(doc?.ranges, 'ranges', []);
  const members = (src, path, chain) => {
    for (const key of ['components', 'lines']) (Array.isArray(src[key]) ? src[key] : []).forEach((x, i) => visit(x, `${path}.${key}[${i}]`, chain));
    for (const [i, pr] of (Array.isArray(src.properties) ? src.properties : []).entries()) {
      for (const [j, val] of (Array.isArray(pr?.values) ? pr.values : []).entries()) visit(val, `${path}.properties[${i}].values[${j}]`, chain);
    }
  };
  for (const [pid, p] of Object.entries(isObj(doc?.products) ? doc.products : {})) {
    if (!isObj(p)) continue;
    const chains = rangesOf.get(pid) ?? [[]];
    // a product held by several ranges is checked against the first one (it is reachable through the others)
    const chain = visit(p, `products.${pid}`, chains.length === 1 ? chains[0] : []);
    members(p, `products.${pid}`, chain);
  }
  for (const [bid, b] of Object.entries(isObj(doc?.blocks) ? doc.blocks : {})) if (isObj(b)) members(b, `blocks.${bid}`, []);
}

/** `market == 'be'` and the like: a text compared with `market` should be a country code (warning, section 2.7). */
export function checkMarketLiterals(v, ast, path) {
  const isMarket = (n) => n?.t === 'ref' && n.path.length === 1 && n.path[0] === 'market';
  const lit = (n) => (n?.t === 'lit' && typeof n.v === 'string' ? n.v : null);
  const warn = (text) => { const p = countryProblem(text); if (p) v.warn(path, `market is compared with a text that is not a country code: ${p}`); };
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.t === 'op' && (n.op === '==' || n.op === '!=') && n.args.length === 2) {
      const [a, b] = n.args;
      if (isMarket(a) && lit(b) !== null) warn(lit(b));
      if (isMarket(b) && lit(a) !== null) warn(lit(a));
    } else if (n.t === 'op' && n.op === 'in' && isMarket(n.args[0]) && n.args[1]?.t === 'list') {
      for (const it of n.args[1].items) if (lit(it) !== null) warn(lit(it));
    } else if (n.t === 'match' && isMarket(n.subject)) {
      for (const arm of n.arms) for (const w of arm.when) if (typeof w === 'string') warn(w);
    }
    for (const k of ['args', 'items']) if (Array.isArray(n[k])) n[k].forEach(walk);
    for (const k of ['cond', 'then', 'else', 'subject', 'lo', 'hi']) if (n[k] && typeof n[k] === 'object') walk(n[k]);
    if (Array.isArray(n.arms)) n.arms.forEach((a) => walk(a.then));
  };
  walk(ast);
}

// ---------------------------------------------------------------------------------------------
// Evaluation

/**
 * The effect of the restrictions on an item, for the market `market`: `null` when the item is available (or when there is no market:
 * a market-agnostic evaluation ignores every restriction), else `{ mode, via }` with the strictest mode among the restrictions that apply.
 * @param {{m: object, mode: string, node?: object}[]} chain the restrictions from the outermost ancestor to the item
 * @param {string|null} market
 */
export function effect(chain, market) {
  if (market === null || market === undefined) return null;
  let best = null;
  for (const r of chain) {
    if (allows(r.m, market)) continue;
    if (best === null || MODE_RANK[r.mode] > MODE_RANK[best.mode]) best = { mode: r.mode, message: r.m.message, node: r.node };
  }
  return best;
}

/** The restriction `{ m, mode, message }` of an item given its parent chain and the tariff mode; the chain for its children. */
export function extend(chain, item, doc) {
  if (!isObj(item) || !isObj(item.markets)) return chain;
  const inherited = chain.length ? chain.map((r) => r.mode).reduce((x, y) => (MODE_RANK[y] > MODE_RANK[x] ? y : x)) : tariffMode(doc);
  return [...chain, { m: item.markets, node: item.raw ?? item, mode: MODES.includes(item.markets.mode) ? item.markets.mode : inherited }];
}

/**
 * Availability of a product in a market (sections 2.7 and 3): the restrictions of the ranges that hold it (it is available when one
 * range that holds it lets it through, or when no range holds it), those of the product, and `tariff.markets` (a market outside the
 * list is a restriction with the mode of the tariff).
 * @returns {{ mode: string, message?: unknown }|null}
 */
export function productEffect(tariff, pid, market) {
  if (market === null || market === undefined) return null;
  const doc = tariff.document;
  const cache = (tariff.marketCache ??= new Map());
  const k = `${pid}\u0000${market}`;
  if (cache.has(k)) return cache.get(k);
  const mode0 = tariffMode(doc);
  let result = null;
  if (Array.isArray(doc.tariff?.markets) && !doc.tariff.markets.includes(market)) result = { mode: mode0 };
  else {
    const chains = [];
    const walk = (rs, chain) => {
      for (const r of Array.isArray(rs) ? rs : []) {
        if (!isObj(r)) continue;
        const c = extend(chain, r, doc);
        if ((Array.isArray(r.products) ? r.products : []).includes(pid)) chains.push(c);
        walk(r.ranges, c);
      }
    };
    walk(doc.ranges, []);
    const effects = chains.map((c) => effect(c, market));
    // reachable through a range that lets it through: no restriction from the ranges; else the loosest effect of the ranges
    const fromRanges = effects.length === 0 || effects.some((e) => e === null) ? null : effects.reduce((x, y) => (MODE_RANK[y.mode] < MODE_RANK[x.mode] ? y : x));
    const own = effect(extend([], doc.products?.[pid], doc), market);
    result = [fromRanges, own].filter(Boolean).reduce((x, y) => (x === null || MODE_RANK[y.mode] > MODE_RANK[x.mode] ? y : x), null);
  }
  cache.set(k, result);
  return result;
}

/**
 * The products and ranges of a tariff as they appear in a market: each entry with `available` (false when blocked) and, for a restricted
 * one, its `mode` (`block` or `warn`); what the mode `hide` removes is not listed. Without a market nothing is restricted.
 * With `options.conditions`, the restrictions of the dealer conditions (section 13.3) apply too: a product or a range they hide is not
 * listed, one they block is listed with `available: false`, and the entry carries `restriction` (its id, mode, `by`, `reason`, `text`).
 * @param {object} tariff
 * @param {string|null} market
 * @param {{ conditions?: object|object[], date?: string, language?: string }} [options]
 */
export function listForMarket(tariff, market, options = {}) {
  const doc = tariff.document;
  const R = prepareRestrictions(tariff, options.conditions, { date: options.date, market: market ?? null, language: options.language });
  /** the entry members of a market effect `e` and a restriction `r` together: the strictest decides; null when hidden */
  const status = (e, r) => {
    if ((e && e.mode === 'hide') || (r && r.mode === 'hide')) return null;
    const blocked = (e && e.mode === 'block') || (r && r.mode === 'block');
    return { available: !blocked, ...(e ? { mode: e.mode } : {}), ...(r ? { restriction: r } : {}) };
  };
  const prodEntry = (pid) => {
    const st = status(productEffect(tariff, pid, market), R ? R.product(pid) : null);
    return st && { id: pid, ...st };
  };
  const walk = (rs, chain, ids) => (Array.isArray(rs) ? rs : []).flatMap((r) => {
    if (!isObj(r)) return [];
    const c = extend(chain, r, doc);
    const path = [...ids, r.id]; // this range and those above it: a restriction of one of them reaches it
    const st = status(effect(c, market), R ? R.range(path) : null);
    if (!st) return [];
    return [{
      id: r.id, ...st,
      ...(Array.isArray(r.products) && r.products.length ? { products: r.products.map(prodEntry).filter(Boolean) } : {}),
      ...(Array.isArray(r.ranges) && r.ranges.length ? { ranges: walk(r.ranges, c, path) } : {}),
    }];
  });
  const inRanges = new Set();
  const collect = (rs) => { for (const r of Array.isArray(rs) ? rs : []) { for (const p of r?.products ?? []) inRanges.add(p); collect(r?.ranges); } };
  collect(doc.ranges);
  return {
    market,
    ranges: walk(doc.ranges, [], []),
    products: Object.keys(doc.products ?? {}).filter((p) => !inRanges.has(p)).map(prodEntry).filter(Boolean), // products held by no range
  };
}

export { COUNTRIES };
