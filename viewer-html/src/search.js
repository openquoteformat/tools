// Search across the products of a tariff: product labels, ids, descriptions, and the labels of their properties and values.

import { effectiveDefinition, choiceValues } from '../../reader/src/browser.js';
import { labeller, valueKey } from '../../viewer/src/describe.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * An index of the products: one entry each with a text to search (lazily built, then reused).
 * @returns {{ id: string, label: string, text: string, options: string[] }[]}
 */
export function buildSearchIndex(tariff, language, audience = 'technical') {
  const L = labeller(tariff, language, audience);
  return Object.keys(tariff.document.products ?? {}).map((id) => {
    const p = tariff.document.products[id];
    const options = [];
    try {
      const def = effectiveDefinition(tariff, id);
      for (const prop of def.properties) {
        options.push(L(prop.label, prop.id, prop));
        if (prop.type === 'choice') for (const v of choiceValues(tariff, prop).slice(0, 200)) options.push(L(v.label, v.id, valueKey(tariff, prop, v)));
      }
    } catch { /* a product that cannot be described is searched by its own texts */ }
    const label = L(p.label, id, p);
    return { id, label, options, text: norm([id, label, ...options].join(' \n ')) };
  });
}

/**
 * Products matching every word of the query, best first: a label match before an option match.
 * @returns {{ id: string, label: string, via: string|null }[]} `via`: the option that matched, when the label did not
 */
export function searchProducts(index, query) {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = [];
  for (const e of index) {
    if (!words.every((w) => e.text.includes(w))) continue;
    const inLabel = words.every((w) => norm(`${e.id} ${e.label}`).includes(w));
    const via = inLabel ? null : e.options.find((o) => words.some((w) => norm(o).includes(w))) ?? null;
    hits.push({ id: e.id, label: e.label, via, rank: inLabel ? 0 : 1 });
  }
  return hits.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
}
