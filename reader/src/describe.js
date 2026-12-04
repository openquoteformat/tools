// Descriptions with named variants (specification, Part 1, sections 2.6 and 2.8).
//
// A `description` is a text (a string, or an object keyed by language tag: the same shape as a label, without the
// simple/technical split) or an object of variants recognised by its member `default`. A description never changes
// a calculation and is not copied into a result: a program asks for it with describe().

import { asTariff, defaultLanguage, labelResolved } from './definition.js';
import { catalogueHas } from './i18n.js';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * The description of an item of a tariff (a range, product, group, property, choice value, component or line), for a variant and a language.
 *
 * - a text is the shorthand of `{ "default": text }`: it is the answer for every variant;
 * - for a set of variants: the variant asked for if it is a text; `false` means "no description" (no fallback);
 *   an absent or `null` variant falls back on `default`, resolved the same way (`false`, `null` or absent: no description);
 * - the texts come from the document and from the catalogues of the tariff (section 2.8): the key of the default variant is
 *   `<item>.description`, that of another variant `<item>.description.<variant>`; a catalogue may hold a description the document does not have.
 *
 * @param {object} item the raw item of the tariff document (anything that may carry a `description`)
 * @param {string} [variant] a variant name (`default` when absent); recommended names: simple, detailed, factory, supplier
 * @param {string} [language] a locale tag; the default language of the tariff when absent
 * @param {import('./definition.js').Tariff|object} [tariff] gives the default language, the `languages` and the catalogues of the tariff
 * @param {{ catalogues?: object[] }} [options] more catalogue layers, which win (section 2.8)
 * @returns {string|null} the text, or null when the item has no description for this variant
 */
export function describe(item, variant = 'default', language, tariff, options = {}) {
  const t = tariff === undefined ? null : asTariff(tariff).withCatalogues(options.catalogues ?? []);
  const defaultLang = t ? defaultLanguage(t) : (language ?? 'en');
  const languages = Array.isArray(t?.document?.tariff?.languages) ? t.document.tariff.languages : [];
  const lang = language ?? defaultLang;
  const catalogues = t?.catalogues;
  const base = t ? t.index().owners.get(item) : undefined; // key of the item, to find its catalogue texts
  const slot = base === undefined ? undefined : `${base}.description`;
  const keyOf = (name) => (slot === undefined ? undefined : name === 'default' ? slot : `${slot}.${name}`);
  const fromCatalogue = (name) => keyOf(name) !== undefined && catalogues !== undefined && catalogueHas(catalogues, keyOf(name));
  const text = (v, name) => {
    const r = labelResolved(v, lang, defaultLang, 'technical', languages, keyOf(name) === undefined ? undefined : { catalogues, key: keyOf(name), exact: true });
    return r.text === '' ? null : r.text;
  };

  const d = item?.description;
  const isVariants = isObj(d) && Object.hasOwn(d, 'default');
  const inline = (name) => (isVariants ? d[name] : name === 'default' ? d : undefined); // a text is the default variant only
  const defined = (name) => {
    const v = inline(name);
    return (v !== undefined && v !== null && v !== false) || fromCatalogue(name);
  };
  if (d === undefined && !fromCatalogue('default') && !fromCatalogue(variant)) return null;
  if (d === null && !fromCatalogue('default') && !fromCatalogue(variant)) return null;
  // a text description (no variants, no catalogue variant) answers every variant
  if (!isVariants && !(variant !== 'default' && fromCatalogue(variant))) return defined('default') ? text(inline('default'), 'default') : null;
  if (inline(variant) === false) return null; // explicitly disabled: no fallback
  if (defined(variant)) return text(inline(variant), variant);
  const dv = inline('default');
  if (dv === false) return null;
  return defined('default') ? text(dv, 'default') : null;
}
