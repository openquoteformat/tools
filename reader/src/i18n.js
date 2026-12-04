// Language tags, country codes, locale fallback and translation catalogues (specification, Part 1, sections 2.3, 2.6, 2.7 and 2.8).
//
// No dependency: Node standard library and the `Intl` object only. Nothing here touches an amount, a rule or a hash.

import { COUNTRIES } from './countries.js';
import { LANGUAGES_639_1 } from './languages.js';

// ---------------------------------------------------------------------------------------------
// Codes (section 2.7)

const TAG_SHAPE = /^([a-z]{2,3})(?:-([A-Z][a-z]{3}))?(?:-([A-Z]{2}))?$/; // language, optional script (Titlecase), optional region (UPPERCASE), hyphens only

/** `null` when `tag` is a valid locale tag of OQF, else a message that names the problem and the expected form. */
export function tagProblem(tag) {
  if (typeof tag !== 'string') return 'a language tag is a text';
  const m = TAG_SHAPE.exec(tag);
  if (!m) {
    if (tag.includes('_')) return `'${tag}': use a hyphen, not an underscore (for example 'fr-BE')`;
    if (/^[A-Za-z]{2,3}(-[A-Za-z0-9]+)*$/.test(tag) && tag.toLowerCase() !== tag && /^[A-Za-z]{2,3}(-|$)/.test(tag)) {
      return `'${tag}': wrong case; write the language in lower case, a script in Titlecase and a region in UPPER case, as in 'fr', 'fr-BE', 'zh-Hant-TW'`;
    }
    if (/^[a-z]{2,3}-[0-9]{3}$/.test(tag)) return `'${tag}': a numeric region is not allowed; the region is an ISO 3166-1 alpha-2 country code in upper case (for example 'fr-BE')`;
    if (/^[a-z]{2,3}-[A-Z]{3}$/.test(tag)) return `'${tag}': the region is a two-letter ISO 3166-1 alpha-2 code (for example 'BE'), not 'BEL'`;
    return `'${tag}' is not a language tag: expected an ISO 639-1 language in lower case, optionally a script and an ISO 3166-1 alpha-2 country in upper case, joined by hyphens ('fr', 'fr-BE', 'zh-Hant-TW')`;
  }
  const [, lang, , region] = m;
  if (lang.length === 2 && !LANGUAGES_639_1.has(lang)) return `'${tag}': '${lang}' is not an ISO 639-1 language code`;
  if (lang.length === 3) {
    // a three-letter code is allowed only when the language has no two-letter code: ICU maps 'fra', 'eng', 'deu'... to their two-letter form
    let canonical = lang;
    try { canonical = Intl.getCanonicalLocales(lang)[0]; } catch { /* keep */ }
    if (canonical !== lang) return `'${tag}': the language has the two-letter code '${canonical}' (ISO 639-1); use '${tag.replace(lang, canonical)}'`;
  }
  if (region !== undefined && !COUNTRIES.has(region)) return `'${tag}': '${region}' is not an ISO 3166-1 alpha-2 country code`;
  return null;
}

/** True when `tag` is a valid locale tag. */
export const isLocaleTag = (tag) => tagProblem(tag) === null;

/** `null` when `code` is a market (an ISO 3166-1 alpha-2 country code in upper case), else a message. */
export function countryProblem(code) {
  if (typeof code !== 'string') return 'a country code is a text';
  if (COUNTRIES.has(code)) return null;
  if (COUNTRIES.has(code.toUpperCase()) && code !== code.toUpperCase()) return `'${code}': a country code is written in upper case ('${code.toUpperCase()}')`;
  if (/^[0-9]{3}$/.test(code)) return `'${code}': a numeric code is not allowed; use the ISO 3166-1 alpha-2 code in upper case (for example 'BE')`;
  if (/^[A-Za-z]{3}$/.test(code)) return `'${code}': an alpha-3 code is not allowed; use the two-letter ISO 3166-1 alpha-2 code (for example 'BE', not 'BEL')`;
  if (code === 'UK') return "'UK': not an ISO 3166-1 code; the United Kingdom is 'GB'";
  if (code === 'EU') return "'EU': not a country (not an ISO 3166-1 alpha-2 assigned code); a market is one country, list its members";
  if (/^[A-Z]{2}$/.test(code)) return `'${code}' is not an assigned ISO 3166-1 alpha-2 country code`;
  return `'${code}' is not a country code: expected two upper-case letters (ISO 3166-1 alpha-2), such as 'BE' or 'GB'`;
}

// ---------------------------------------------------------------------------------------------
// Fallback (section 2.3)

/** The tag with its last subtag removed (`zh-Hant-TW` -> `zh-Hant` -> `zh`), or null. A lone singleton left at the end goes too (RFC 4647 lookup). */
export function truncateTag(tag) {
  const parts = tag.split('-');
  parts.pop();
  while (parts.length > 1 && parts[parts.length - 1].length === 1) parts.pop();
  return parts.length ? parts.join('-') : null;
}

/** `tag` and its truncations, longest first, lower-cased. */
function lookupList(tag) {
  const out = [];
  for (let t = typeof tag === 'string' ? tag.toLowerCase() : null; t; t = truncateTag(t)) out.push(t);
  return out;
}

/**
 * The tags to try, in order, for a text in the requested language (section 2.3), lower-cased and without repetition:
 * the requested tag and its truncations (RFC 4647 lookup), then the default language of the tariff and its truncations.
 * The two last steps (the first of `languages` the text has, the smallest tag it has) depend on the text: see `pickEntry`.
 * @param {string|undefined} lang requested language
 * @param {string} defaultLang
 */
export function fallbackChain(lang, defaultLang) {
  return [...new Set([...lookupList(lang), ...lookupList(defaultLang)])];
}

/**
 * Choose among the entries of a text, keyed by lower-case tag: the first of `chain` that is present, then the first of `languages`
 * (the tariff's list, in its order) that is present, then the smallest tag in Unicode code point order. `usable(entry)` tells whether
 * an entry gives a text at all (a label entry may hold neither wording).
 * @template T
 * @param {Map<string, T>} entries
 * @param {string[]} chain
 * @param {string[]} languages
 * @returns {{ tag: string, entry: T }|null}
 */
export function pickEntry(entries, chain, languages = [], usable = () => true) {
  const order = [...chain, ...languages.filter((l) => typeof l === 'string').map((l) => l.toLowerCase()), ...[...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))];
  for (const t of order) if (entries.has(t) && usable(entries.get(t))) return { tag: t, entry: entries.get(t) };
  return null;
}

// ---------------------------------------------------------------------------------------------
// Catalogues (section 2.8)

/**
 * The translation catalogues of a tariff, layer by layer: package catalogues first, then those the program supplies; a later layer wins.
 * A layer is a catalogue document `{ oqf, language, messages, review? }`.
 */
export class Catalogues {
  /** @param {object[]} [layers] */
  constructor(layers = []) {
    this.layers = layers;
    /** @type {Map<string, Map<string, string>>} lower-case tag -> key -> text, the layers already merged */
    this.index = new Map();
    for (const l of layers) {
      const tag = String(l.language).toLowerCase();
      const m = this.index.get(tag) ?? new Map();
      this.index.set(tag, m);
      for (const [k, v] of Object.entries(l.messages ?? {})) if (typeof v === 'string') m.set(k, v);
    }
  }

  get size() { return this.layers.length; }

  /** The same layers plus `extra`, which win. */
  with(extra) { return new Catalogues([...this.layers, ...extra]); }

  /** The tags that have at least one message, lower-case. */
  tags() { return [...this.index.keys()]; }

  /** Wordings of a label-like key in a tag: `K` and `K.technical` give the technical one, `K.simple` the simple one; undefined when none. */
  wording(tag, key) {
    const m = this.index.get(tag);
    if (!m) return undefined;
    const technical = m.get(`${key}.technical`) ?? m.get(key);
    const simple = m.get(`${key}.simple`);
    return technical === undefined && simple === undefined ? undefined : { technical, simple };
  }

  /** The text of one exact key in a tag. */
  get(tag, key) { return this.index.get(tag)?.get(key); }
}

export const NO_CATALOGUES = new Catalogues();

/**
 * Text of a label (section 2.3) with the catalogue entries of its key merged in: for each tag, a catalogue entry wins over the inline text.
 * @param {unknown} label raw label: a string (technical, default language) or an object keyed by tag
 * @param {object} o
 * @param {string|undefined} o.lang requested language
 * @param {string} o.defaultLang
 * @param {'technical'|'simple'} [o.audience]
 * @param {string[]} [o.languages]
 * @param {Catalogues} [o.catalogues]
 * @param {string} [o.key] the key of the text (section 2.8); without it catalogues are not read
 * @param {boolean} [o.exact] read only the key itself in the catalogues (a description: `.simple` is a variant, not a wording)
 * @returns {{ text: string, tag: string|null, source: 'inline'|'catalogue'|null }} `tag` is the tag the text was found under (lower-case); `text` is '' when there is none
 */
export function resolveLabel(label, { lang, defaultLang, audience = 'technical', languages = [], catalogues = NO_CATALOGUES, key, exact = false }) {
  const entries = new Map(); // tag -> { technical?, simple?, from }
  const addInline = (tag, v) => {
    const t = tag.toLowerCase();
    const e = typeof v === 'string' ? { technical: v } : v && typeof v === 'object' ? { technical: v.technical, simple: v.simple } : {};
    entries.set(t, { ...e, from: 'inline' });
  };
  if (typeof label === 'string') addInline(defaultLang, label);
  else if (label && typeof label === 'object') for (const [tag, v] of Object.entries(label)) addInline(tag, v);
  if (key !== undefined && catalogues.size) {
    for (const tag of catalogues.tags()) {
      const w = exact ? (catalogues.get(tag, key) === undefined ? undefined : { technical: catalogues.get(tag, key) }) : catalogues.wording(tag, key); // `exact`: a description, whose suffixes are variants, not wordings
      if (!w) continue;
      const base = entries.get(tag) ?? {};
      entries.set(tag, { technical: w.technical ?? base.technical, simple: w.simple ?? base.simple, from: 'catalogue' });
    }
  }
  const other = audience === 'technical' ? 'simple' : 'technical';
  const usable = (e) => (e[audience] ?? e[other]) !== undefined && (e[audience] ?? e[other]) !== null;
  const got = pickEntry(entries, fallbackChain(lang, defaultLang), languages, usable);
  if (!got) return { text: '', tag: null, source: null };
  return { text: got.entry[audience] ?? got.entry[other], tag: got.tag, source: got.entry.from };
}

/** True when some catalogue has the exact key, in any tag. */
export function catalogueHas(catalogues, key) {
  return catalogues.tags().some((t) => catalogues.get(t, key) !== undefined);
}
