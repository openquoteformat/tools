// The view model: what the page shows for a tariff and an explicit input. Everything goes through the reference reader;
// nothing is evaluated here. (The form description is shared with the node viewer.)

import { EvaluationError, evaluate, coverage, listForMarket, validateTariff, describe, effectiveDefinition, choiceValues } from '../../reader/src/browser.js';
import { defaultLanguage } from '../../reader/src/definition.js';
import { swatchOf } from './colour.js';
import { applyMarket, certificationBadge, describeItem, labeller, listProducts, listRanges } from '../../viewer/src/describe.js';

export const VARIANTS = ['default', 'simple', 'detailed', 'factory', 'supplier'];

/** What the header and the pickers need: identity, validity, languages, markets, validation. */
export function summarize(tariff) {
  const doc = tariff.document;
  const v = validateTariff(tariff);
  const L = labeller(tariff, defaultLanguage(tariff), 'technical');
  const t = doc.tariff ?? {};
  return {
    id: t.id, version: t.version, label: L(t.label, t.id ?? ''), currency: t.currency ?? null,
    validFrom: t.validFrom ?? null, validTo: t.validTo ?? null,
    supplier: doc.supplier ? { name: doc.supplier.name ?? doc.supplier.id, id: doc.supplier.id, website: doc.supplier.website ?? null, email: doc.supplier.email ?? null } : null,
    supplierCertifications: Array.isArray(doc.supplier?.certifications) ? doc.supplier.certifications.filter((c) => c && typeof c.scheme === 'string').map((c) => certificationBadge(c, null, L)) : [],
    languages: Array.isArray(t.languages) && t.languages.length ? t.languages : [defaultLanguage(tariff)],
    defaultLanguage: defaultLanguage(tariff),
    markets: Array.isArray(t.markets) ? t.markets : [], defaultMarket: t.defaultMarket ?? null,
    discountCodes: Array.isArray(doc.discountCodes) ? doc.discountCodes.map((c) => ({ id: c.id, label: L(c.label, c.id) })) : [],
    valid: v.valid, errors: v.errors, warnings: [...v.warnings, ...(tariff.warnings ?? [])],
    products: v.valid ? listProducts(tariff, L) : [], ranges: v.valid ? listRanges(tariff, L, (r) => describe(r, 'default', defaultLanguage(tariff), tariff)) : [],
  };
}

/**
 * Evaluate an input and describe the form. Never throws for a bad input: the error text is returned.
 * @returns {{ result?: object, form?: object, products?: object[], ranges?: object[], language?: object, error?: string }}
 */
export function evaluateView(tariff, input, { audience = 'technical', variant = 'default', evaluate: evalFn = evaluate, restrictions = null } = {}) {
  let result;
  try { result = evalFn(tariff, input); } catch (e) {
    if (e instanceof EvaluationError || e instanceof Error) return { error: e.message };
    throw e;
  }
  const language = input.language ?? defaultLanguage(tariff);
  const L = labeller(tariff, language, audience);
  const describeFor = (item) => describe(item, variant, language, tariff);
  // `restrictions`: { conditions, date } of the dealer conditions (section 13.3): the listing hides or greys out what they restrict
  const list = listForMarket(tariff, result.market ?? null, restrictions ? { ...restrictions, language } : {});
  const filtered = applyMarket(listProducts(tariff, L), listRanges(tariff, L, describeFor), list);
  const cov = coverage(tariff, language);
  return {
    result, form: addVisuals(addSwatches(tariff, describeItem(tariff, L, input.product, result, input, { variant, language })), result), products: filtered.products, ranges: filtered.ranges,
    language: { tag: language, written: cov.present.length, total: cov.total, fallback: cov.missing.length },
  };
}

/** A fresh input for a product, keeping what the user set at the top (stage, quantity, language, market). */
export function freshInput(product, previous = {}, summary = {}) {
  const i = { product, stage: previous.stage ?? 'quote', quantity: previous.quantity ?? 1, values: {}, components: {} };
  const language = previous.language ?? summary.defaultLanguage;
  if (language) i.language = language;
  const market = previous.market ?? summary.defaultMarket;
  if (market) i.market = market;
  return i;
}

/** A copy of an input without empty `values` / `components` and without the default quantity and stage. */
export function cleanInput(node) {
  const out = { ...node };
  if (out.values && !Object.keys(out.values).length) delete out.values;
  if (out.components) {
    out.components = Object.fromEntries(Object.entries(out.components).map(([k, list]) => [k, list.map((n) => cleanInput(n))]).filter(([, l]) => l.length));
    if (!Object.keys(out.components).length) delete out.components;
  }
  if (out.quantity === 1 || out.quantity === '1') delete out.quantity;
  return out;
}

/** The input node of an item; `path` is [componentId, index, componentId, index, ...] and [] the top item. */
export function nodeAt(root, path, create = false) {
  let n = root;
  for (let i = 0; i < path.length && n; i += 2) {
    const list = create ? ((n.components ??= {})[path[i]] ??= []) : n.components?.[path[i]];
    n = list ? (create ? (list[path[i + 1]] ??= {}) : list[path[i + 1]]) : undefined;
  }
  return n;
}

/**
 * Dealer conditions from simple fields: one entry per discount code `{ discount (percent, or several in cascade "38.5 + 5"), coefficient }`.
 * Returns a conditions document, or null when nothing is set.
 */
export function conditionsFrom(supplierId, rows) {
  const codes = {};
  for (const [code, r] of Object.entries(rows ?? {})) {
    const d = String(r.discount ?? '').trim().replace(/,/g, '.').split(/[+;\s]+/).filter(Boolean); // "38.5 + 5": several discounts in cascade
    const c = String(r.coefficient ?? '').trim().replace(',', '.');
    const entry = {};
    if (d.length && d.some((x) => Number(x) !== 0)) entry.discounts = d;
    if (c !== '' && Number(c) !== 1) entry.coefficient = c;
    if (Object.keys(entry).length) codes[code] = entry;
  }
  return Object.keys(codes).length ? { oqf: '0.1', supplier: supplierId, codes } : null;
}

// ---- catalogue, media and swatches ----

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
/** The first image path of a `media` array, or null. */
export const imageOf = (media) => (Array.isArray(media) ? media.find((m) => m && typeof m.path === 'string' && IMAGE.test(m.path))?.path ?? null : null);

/** Raw ranges by id (for their media), from the tariff document. */
export function rangeIndex(doc) {
  const map = new Map();
  const walk = (rs) => { for (const r of Array.isArray(rs) ? rs : []) { if (r?.id) map.set(r.id, r); walk(r?.ranges); } };
  walk(doc.ranges);
  return map;
}

/** The catalogue as the market shows it: ranges (nested) and the products held by no range. */
export function catalogueView(tariff, { language, market, variant = 'default', audience = 'technical', restrictions = null }) {
  const L = labeller(tariff, language ?? defaultLanguage(tariff), audience);
  const describeFor = (item) => describe(item, variant, language ?? defaultLanguage(tariff), tariff);
  const list = listForMarket(tariff, market ?? null, restrictions ? { ...restrictions, language: language ?? defaultLanguage(tariff) } : {});
  return applyMarket(listProducts(tariff, L), listRanges(tariff, L, describeFor), list);
}

/** Copy the `visual` of each result item onto its form item (the form is built from definitions, the visual comes from the result). */
export function addVisuals(form, result) {
  form.visual = result.visual ?? null;
  for (const c of form.components) {
    const rc = result.components?.find((x) => x.id === c.id);
    c.instances.forEach((inst, j) => { if (rc?.instances?.[j]) addVisuals(inst, rc.instances[j]); });
  }
  return form;
}

/** Add `swatch` (a CSS colour or null) and `image` (the path of its first image medium, or null) to every choice value of a form, recursively. */
export function addSwatches(tariff, form) {
  let def;
  try { def = effectiveDefinition(tariff, form.product); } catch { def = null; }
  for (const p of form.properties) {
    if (p.type !== 'choice' || !def) continue;
    const dp = def.properties.find((x) => x.id === p.id);
    const vs = dp ? choiceValues(tariff, dp) : [];
    p.values.forEach((v, i) => {
      v.swatch = swatchOf({ ...(Array.isArray(dp?.values) ? dp.values[i] : {}), ...(vs[i] ?? {}) }, v);
      v.image = imageOf(vs.find((x) => x.id === v.id)?.raw?.media); // media is an array (section 2.4): its first image
    });
  }
  for (const c of form.components) for (const inst of c.instances) addSwatches(tariff, inst);
  return form;
}
