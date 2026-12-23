// The dealer's own choices (Part 5): favourites, names and settings file, for the viewer. The same file serves the print tool, so a favourite marked
// here is a favourite printed there. Pure module; the reader checks the documents, and no price depends on them.
import { parseJson } from '../../reader/src/definition.js';
import { EDITION_VERSION, labelText, dealerName, markedBy, validateDealerSettings, validateEdition } from '../../reader/src/browser.js';

export const emptySettings = () => ({ oqf: EDITION_VERSION });
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Whether a JSON file holds the settings or the edition of a dealer, and not a tariff. @returns {'settings'|'edition'|null} */
export function kindOfDocument(doc) {
  if (!isObj(doc) || doc.products || doc.codes) return null;
  if (isObj(doc.tariff) && ['marks', 'names', 'identity', 'print', 'locked'].some((k) => k in doc)) return 'edition';
  return ['editions', 'company', 'conditions', 'defaults'].some((k) => k in doc) ? 'settings' : null;
}

/**
 * Reads a settings file, or one edition that joins the settings. A document that is wrong, or of a later version, is refused as a whole.
 * @returns {{ settings: object } | { error: string } | null} null when the text is neither
 */
export function readSettings(text, current = emptySettings()) {
  let doc; try { doc = parseJson(text, 'file'); } catch { return null; }
  const kind = kindOfDocument(doc); if (!kind) return null;
  const v = kind === 'settings' ? validateDealerSettings(doc) : validateEdition(doc);
  if (!v.valid) return { error: `${v.errors[0].path}: ${v.errors[0].message}` };
  return { settings: kind === 'settings' ? doc : withEdition(current, doc.tariff.id, doc) };
}

/** The edition of a tariff: the dealer's own, else the one that came inside the package, else an empty one. */
export const editionFor = (settings, tariffId, inside = null) => settings?.editions?.[tariffId] ?? inside ?? { oqf: EDITION_VERSION, tariff: { id: tariffId } };
/** The settings with this edition. A company received with a package is not the dealer's: it is not kept. */
export function withEdition(settings, tariffId, edition) { const { company, ...mine } = edition; return { ...emptySettings(), ...settings, editions: { ...settings?.editions, [tariffId]: mine } }; }

/** The version of the tariff that the dealer saw, written with the first change (section 11). */
export const seen = (edition, tariff) => ({ ...edition, tariff: { ...edition.tariff, version: edition.tariff.version ?? tariff.document.tariff.version, products: edition.tariff.products ?? Object.keys(tariff.document.products ?? {}) } });

const USES = { favorite: 'favorites', print: 'marked' };
/**
 * Marks a product, or takes the mark off. A mark that names a range becomes the list of its products at the first change, so that one of them can leave it.
 * @param {'favorite'|'print'} use
 */
export function toggleMark(edition, tariff, product, use, on = !markedBy(edition, tariff)[USES[use]].has(product)) {
  const now = markedBy(edition, tariff)[USES[use]]; if (on) now.add(product); else now.delete(product);
  // the marks of products lose this use; the others (options, values, other uses) stay as they are
  const rest = (edition.marks ?? []).map((m) => (m.target.property === undefined ? { ...m, uses: m.uses.filter((u) => u !== use) } : m)).filter((m) => m.uses.length);
  const gone = (edition.marks ?? []).filter((m) => m.target.property === undefined && m.uses.includes(use)).flatMap((m) => [m.target.product ?? []].flat()).filter((p) => !tariff.document.products?.[p]); // a product that this version no longer has may come back
  const list = [...new Set([...Object.keys(tariff.document.products ?? {}).filter((p) => now.has(p)), ...gone])];
  const marks = [...(list.length ? [{ target: { product: list.length === 1 ? list[0] : list }, uses: [use] }] : []), ...rest];
  const { marks: _, ...others } = edition; return marks.length ? { ...others, marks } : others;
}

const text = (tariff, label, key, tag, defaultLanguage, languages) => labelText(label, tag, defaultLanguage, 'technical', languages, { catalogues: tariff.catalogues, key });
const esc = (s) => String(s).replaceAll('~', '~0').replaceAll('.', '~1');
export const keyOf = { tariff: () => 'tariff.label', range: (id) => `ranges.${esc(id)}.label`, product: (id) => `products.${id}.label` };
/** Gives a name in a language; an empty text takes it off. */
export function rename(edition, language, key, text) {
  const names = structuredClone(edition.names ?? {}), clean = String(text ?? '').trim();
  if (clean) (names[language] ??= {})[key] = text; else if (names[language]) { delete names[language][key]; if (!Object.keys(names[language]).length) delete names[language]; }
  const { names: _, ...others } = edition; return Object.keys(names).length ? { ...others, names } : others;
}

/**
 * The names as layers of catalogues (Part 1 §2.8), one per language: the listing, the configurator, the search and the results then show them.
 * Each layer already holds the text that section 4.2 gives for its language, so that a name in another language still wins over the supplier's.
 * With the tariff, a price line that has the very label of its product takes the name of the product too: it is the same article to the reader.
 */
export function nameLayers(edition, languages, defaultLanguage, tariff = null) {
  const keys = [...new Set(Object.values(edition?.names ?? {}).flatMap(Object.keys))]; if (!keys.length) return [];
  const lines = keys.flatMap((key) => { const p = /^products\.([^.]+)\.label$/.exec(key)?.[1], product = tariff?.document.products?.[p]; return (product?.lines ?? []).filter((l) => l.label !== undefined && languages.every((tag) => text(tariff, l.label, `products.${p}.lines.${l.id}.label`, tag, defaultLanguage, languages) === text(tariff, product.label, key, tag, defaultLanguage, languages))).map((l) => [key, `products.${p}.lines.${l.id}.label`]); });
  return [...new Set([...languages, defaultLanguage, ...Object.keys(edition.names)])].map((language) => ({
    oqf: EDITION_VERSION, language,
    messages: Object.fromEntries([...keys.map((k) => [k, k]), ...lines].flatMap(([from, key]) => { const text = dealerName(edition.names, from, language, defaultLanguage, languages); return /\.(simple|technical)$/.test(key) ? [[key, text]] : /\.label$/.test(key) ? [[key, text], [`${key}.simple`, text]] : [[key, text]]; })),
  }));
}

/** What to tell when the tariff is not the version that the dealer saw (section 11), or null. Only the members that the edition has are compared. */
export function changesSince(edition, tariff) {
  const { version, products } = edition?.tariff ?? {}, now = tariff.document.tariff.version, all = Object.keys(tariff.document.products ?? {});
  if (version === undefined || version === now) return null;
  const named = new Set([...(edition.marks ?? []).flatMap((m) => [m.target.product ?? []].flat())]);
  return { from: version, to: now, added: products ? all.filter((p) => !products.includes(p)) : [], gone: [...named].filter((p) => !all.includes(p)) };
}
