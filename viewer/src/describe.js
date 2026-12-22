// What the form needs, for a product and, recursively, for each instance of its components.
// It combines three things: the effective definition (labels, types, bounds, components), the result of the
// evaluation (values, origins, allowed values, messages, lines) and the explicit input (to know which input
// entry an instance comes from). Everything goes through the reader; nothing is evaluated here.

import { choiceValues, effectiveDefinition, labelText } from '../../reader/src/definition.js';
import { describe } from '../../reader/src/describe.js';
import { esc } from '../../reader/src/keys.js';

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;

/** First image of a `media` array (specification section 2.4), as { path, label }, or null. */
function firstImage(media) {
  const m = Array.isArray(media) ? media.find((x) => x && typeof x.path === 'string' && IMAGE.test(x.path)) : null;
  return m ? { path: m.path, label: m.label ?? null } : null;
}

/**
 * A certification as the page shows it (section 4.6): the scheme, the label, the reference, the level, the validity,
 * the logo (the first image of its `media`) and the address. `entry` is a result entry, or a certification of the tariff
 * (the supplier's or a range's), `raw` the definition in the tariff when `entry` comes from a result.
 */
export function certificationBadge(entry, raw, L) {
  const src = raw ?? entry;
  return {
    id: entry.id, scheme: entry.scheme, label: entry.label ?? L(src.label, '', src), reference: entry.reference ?? null, level: entry.level ?? null,
    validTo: entry.validTo ?? null, logo: firstImage(src.media), url: typeof src.url === 'string' ? src.url : null,
  };
}

/**
 * A function that turns a label into text, in the language and wording asked for. `of` names the text in the translation catalogues
 * (section 2.8): the item of the document that holds the label, or the whole key; without it only the document is read.
 * @param {import('../../reader/src/definition.js').Tariff} tariff
 */
export function labeller(tariff, lang, audience) {
  const doc = tariff.document.tariff ?? {};
  const languages = Array.isArray(doc.languages) ? doc.languages : [];
  const defaultLang = doc.defaultLanguage ?? 'en';
  return (label, fallback = '', of) => {
    const item = typeof of === 'object' && of !== null ? tariff.index().owners.get(of) : undefined;
    const key = typeof of === 'string' ? of : item === undefined ? undefined : `${item}.label`;
    return labelText(label, lang, defaultLang, audience, languages, key === undefined ? undefined : { catalogues: tariff.catalogues, key }) || fallback;
  };
}

/** The key of the label of a value of a choice: the value itself, or for a `valuesFrom` the row of the table (undefined when it has none). */
export function valueKey(tariff, prop, v) {
  const vf = prop.valuesFrom;
  if (!vf) return v.raw; // the value as written in the document
  const column = tariff.document.tables?.[vf.table]?.key;
  const row = v.row?.[column];
  return row === undefined || row === null ? undefined : `tables.${vf.table}.rows.${esc(row.toString())}.${vf.label}`;
}

/** The products of the tariff: [{ id, label }]. */
export function listProducts(tariff, L) {
  return Object.entries(tariff.document.products ?? {}).map(([id, p]) => ({ id, label: L(p.label, id, p) }));
}

/**
 * The tree of ranges (section 3), for browsing: [{ id, label, display, description, products: [{ id, label }], ranges: [...] }].
 * A range holds products or sub-ranges; `display` is only a hint. `description` is the one of the wording asked for (section 2.6).
 * A product id that does not exist is skipped (the tariff is validated before this is called).
 */
export function listRanges(tariff, L, describeFor) {
  const products = tariff.document.products ?? {};
  const walk = (r) => ({
    id: r.id, label: L(r.label, r.id, r), display: r.display ?? null, description: describeFor(r),
    products: (r.products ?? []).filter((id) => products[id]).map((id) => ({ id, label: L(products[id].label, id, products[id]) })),
    ranges: (r.ranges ?? []).map(walk),
  });
  return (Array.isArray(tariff.document.ranges) ? tariff.document.ranges : []).map(walk);
}

/**
 * Description of one item (a product with its evaluated result).
 * @param {object} tariff
 * @param {(label: unknown, fallback?: string) => string} L
 * @param {string} productId
 * @param {object} itemResult the result of the item (top-level or an instance)
 * @param {object|undefined} inputNode the explicit input of the item ({ values, components, ... })
 * @param {{ variant?: string, language?: string }} [wording] description variant and language (section 2.6)
 */
export function describeItem(tariff, L, productId, itemResult, inputNode, wording = {}) {
  const def = effectiveDefinition(tariff, productId);
  // a description of the variant asked for, or null (a description is never in the result: it is asked for here)
  const desc = (item) => describe(item, wording.variant ?? 'default', wording.language, tariff);
  const state = new Map(itemResult.properties.map((p) => [p.id, p]));

  const properties = def.properties.map((p) => {
    const s = state.get(p.id) ?? {};
    const out = {
      id: p.id, label: L(p.label, p.id, p), type: p.type, group: p.group ?? null, stage: p.stage ?? 'quote',
      unit: p.unit ?? null,
      // bounds and step are shown only when the tariff writes them as numbers; an expression is not evaluated here
      min: typeof p.min === 'number' ? p.min : null, max: typeof p.max === 'number' ? p.max : null,
      step: typeof p.step === 'number' ? p.step : null, integer: p.integer === true,
      maxLength: p.type === 'text' ? p.maxLength ?? 255 : null,
      required: p.required === true,
      media: firstImage(p.media), description: desc(p),
      visible: s.visible !== false, value: s.value ?? null, origin: s.origin ?? 'none', allowed: s.allowed ?? null,
      restrictions: s.restrictions ?? null, // restrictions of the dealer conditions on the property and its values (section 13.3)
    };
    if (p.type === 'choice') {
      const raw = Array.isArray(p.values) ? p.values : [];
      out.values = choiceValues(tariff, p).map((v, i) => ({ id: v.id, label: L(v.label, v.id, valueKey(tariff, p, v)), media: firstImage(raw[i]?.media), description: desc(raw[i]) }));
    }
    return out;
  });

  const components = def.components.map((c) => {
    const userPlaced = c.presentWhen === undefined; // otherwise the tariff decides (section 6)
    const max = c.max === null ? null : (c.max ?? 1); // null: no maximum (Part 1 section 6)
    const entry = itemResult.components.find((x) => x.id === c.id);
    const list = inputNode?.components?.[c.id];
    const entries = Array.isArray(list) ? list : [];
    // The instances of the result come from the input entries whose product is accepted, at most `max`:
    // instance j of the result is the j-th such entry. With `presentWhen`, it is the first entry.
    const eligible = [];
    entries.forEach((e, i) => { if (c.accepts.includes(e?.product ?? c.accepts[0])) eligible.push(i); });
    const inputIndexes = userPlaced ? eligible.slice(0, max ?? undefined) : [0];
    return {
      id: c.id, label: L(c.label, c.id, def.bases.get(c.of)?.item ?? c), description: desc(c), of: c.of ?? null, position: c.position ?? null,
      assembly: c.assembly ?? null, // 'integrated' | 'supplied' | null (section 6): how the instances reach the customer; presentation only
      accepts: c.accepts.map((id) => ({ id, label: L(tariff.document.products?.[id]?.label, id, tariff.document.products?.[id]) })),
      min: c.min ?? 0, max, userPlaced,
      instances: (entry?.instances ?? []).map((inst, j) => {
        const inputIndex = inputIndexes[j] ?? j;
        return { inputIndex, ...describeItem(tariff, L, inst.product, inst, entries[inputIndex], wording) };
      }),
    };
  });

  return {
    product: productId, label: L(def.product.label, productId, def.product), media: firstImage(def.product.media), description: desc(def.product),
    // measures (section 4.4): the value of the item itself and the total (value x quantity, components included)
    measures: (itemResult.measures ?? []).map((m) => ({ id: m.id, label: L(def.measures.get(m.id)?.label, m.id, def.measures.get(m.id)), unit: m.unit, value: m.value, total: m.total })),
    // performances (section 4.5): the item's own, stated characteristics, with the label of the tariff; not aggregated
    performances: (itemResult.performances ?? []).map((p) => {
      const raw = def.performances.get(p.id);
      return { id: p.id, label: L(raw?.label, p.id, raw), value: p.value, unit: p.unit ?? null, unitText: p.unitText ?? null, standard: p.standard ?? null, description: desc(raw) };
    }),
    // certifications (section 4.6) that apply to the item: badges
    certifications: (itemResult.certifications ?? []).map((c) => certificationBadge(c, def.certifications.get(c.id), L)),
    // eco-contribution per scheme (section 9.7): outside unitTotal and total
    eco: itemResult.eco ?? [],
    visualType: typeof itemResult.visual?.type === 'string' ? itemResult.visual.type : null,
    quantity: itemResult.quantity, status: itemResult.status, messages: itemResult.messages, lines: itemResult.lines,
    unitTotal: itemResult.unitTotal ?? null, total: itemResult.total ?? null, orderCode: itemResult.orderCode ?? null,
    ignored: itemResult.ignored ?? [], rejected: itemResult.rejected ?? [],
    groups: def.groups.map((g) => ({ id: g.id, label: L(g.label, g.id, g) })),
    properties, components,
  };
}

/**
 * Apply the market listing of the reader (`listForMarket`) to the products and the range tree of the page: what the mode `hide` removes
 * is removed, a `block` or `warn` entry gets `mode` and `available` (section 3).
 */
export function applyMarket(products, ranges, list) {
  const flat = new Map();
  const walk = (rs) => { for (const r of rs) { for (const p of r.products ?? []) flat.set(p.id, p); walk(r.ranges ?? []); } };
  walk(list.ranges);
  for (const p of list.products) flat.set(p.id, p);
  // `mode`: block when not available, else the mode of the market or of the restriction; `restriction`: of the dealer conditions (section 13.3)
  const extra = (e) => { const mode = e.available === false ? 'block' : e.mode ?? e.restriction?.mode; return { ...(mode ? { mode } : {}), ...(e.restriction ? { restriction: e.restriction } : {}) }; };
  const mark = (p) => (flat.has(p.id) ? { ...p, available: flat.get(p.id).available, ...extra(flat.get(p.id)) } : null);
  const rec = (rs, ls) => rs.flatMap((r) => {
    const l = ls.find((x) => x.id === r.id);
    if (!l) return [];
    return [{ ...r, available: l.available, ...extra(l), products: r.products.map(mark).filter(Boolean), ranges: rec(r.ranges, l.ranges ?? []) }];
  });
  return { products: products.map(mark).filter(Boolean), ranges: rec(ranges, list.ranges) };
}
