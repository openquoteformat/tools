// Translation catalogues (specification, Part 1, section 2.8): checking a catalogue, listing the texts of a tariff with their
// translations, and the coverage of a language. A catalogue changes no amount, no rule and no hash of the tariff.

import { Catalogues, fallbackChain, pickEntry, tagProblem } from './i18n.js';
import { keyShape, locate } from './keys.js';
import { isKnownVersion, VERSION_NAMES } from './definition.js';
import { MessageSyntaxError, parseMessage } from './icu.js';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const MEMBERS = ['oqf', 'language', 'messages', 'review'];

/**
 * Check a catalogue document.
 * Errors: not an object, an unknown member, an `oqf` that is not a known version, `language` that is not a valid tag (or that differs from the declared tag),
 * `messages` not an object, a message that is not a text, a key that does not follow the grammar of section 2.8, a message label that is
 * not valid ICU. Warnings: a key that follows the grammar but names no text of the tariff.
 * @param {unknown} doc
 * @param {{slots: Map<string, any>, owners: Map<object, string>}} index index of the tariff (`buildIndex`)
 * @param {string} where path of the file, for the messages
 * @param {string} [declared] the tag under which `tariff.translations` declares it
 */
export function checkCatalogue(doc, index, where, declared) {
  const errors = [];
  const warnings = [];
  const err = (path, message) => errors.push({ path: path ? `${where}.${path}` : where, message });
  if (!isObj(doc)) { err('', 'a translation catalogue is a JSON object'); return { errors, warnings }; }
  for (const k of Object.keys(doc)) if (!MEMBERS.includes(k) && !k.startsWith('x-')) err(k, `unknown member '${k}'`);
  if (!isKnownVersion(doc.oqf)) err('oqf', `'oqf' must be ${VERSION_NAMES}`);
  const problem = tagProblem(doc.language);
  if (problem) err('language', `language: ${problem}`);
  else if (declared !== undefined && doc.language !== declared) err('language', `the catalogue declares language '${doc.language}' but tariff.translations lists it under '${declared}': they must be the same tag`);
  if (doc.review !== undefined && !['machine', 'human'].includes(doc.review)) err('review', "'review' is \"machine\" (texts produced by a machine, not yet checked by a person) or \"human\"");
  if (!isObj(doc.messages)) { err('messages', "'messages' is an object: key -> text"); return { errors, warnings }; }
  for (const [key, text] of Object.entries(doc.messages)) {
    const p = `messages.${key}`;
    if (typeof text !== 'string') { err(p, 'a message is a text'); continue; }
    const shape = keyShape(key);
    if (!shape) { err(p, `'${key}' is not a translation key (section 2.8): a key is a path of ids such as 'products.<product>.properties.<id>.label'`); continue; }
    if (!locate(index, key)) { warnings.push({ path: `${where}.${p}`, message: `unknown key: the tariff has no such text ('${key}')` }); continue; }
    if (shape.kind === 'message') {
      try { parseMessage(text); } catch (e) { if (!(e instanceof MessageSyntaxError)) throw e; err(p, `message syntax: ${e.message}`); }
    }
  }
  return { errors, warnings };
}

/** The inline texts of a label-like raw value: tag (lower case) -> { technical?, simple? }. A string is the technical wording in the default language. */
function inlineWordings(raw, defaultLang) {
  const m = new Map();
  if (typeof raw === 'string') m.set(defaultLang.toLowerCase(), { technical: raw });
  else if (isObj(raw)) {
    for (const [tag, v] of Object.entries(raw)) {
      if (typeof v === 'string') m.set(tag.toLowerCase(), { technical: v });
      else if (isObj(v)) m.set(tag.toLowerCase(), { technical: typeof v.technical === 'string' ? v.technical : undefined, simple: typeof v.simple === 'string' ? v.simple : undefined });
    }
  }
  return m;
}

/** The inline texts of one description text (a string, or an object keyed by tag): tag -> text. */
function inlineTexts(raw, defaultLang) {
  const m = new Map();
  if (typeof raw === 'string') m.set(defaultLang.toLowerCase(), raw);
  else if (isObj(raw)) for (const [tag, v] of Object.entries(raw)) if (typeof v === 'string') m.set(tag.toLowerCase(), v);
  return m;
}

/**
 * Every translatable text of the tariff (inline or in a catalogue), with its texts by tag: the unit of `extract`, `missing` and coverage.
 * @param {{ document: any }} tariff a Tariff (with its `index()` and `catalogues`)
 * @returns {{ key: string, slotKey: string, kind: 'label'|'message'|'description', variant: string|null, wording: 'technical'|'simple'|null, texts: Map<string, string> }[]}
 */
export function textEntries(tariff) {
  const index = tariff.index();
  const cats = tariff.catalogues;
  const defaultLang = tariff.document.tariff?.defaultLanguage ?? 'en';
  const out = [];
  for (const s of index.slots.values()) {
    if (s.kind === 'description') {
      // variants: the inline ones (a text is the default one), then those a catalogue adds
      const variants = new Map(); // name -> inline raw text (or undefined)
      const raw = s.raw;
      if (raw !== undefined && raw !== null) {
        if (isObj(raw) && Object.hasOwn(raw, 'default')) for (const [n, v] of Object.entries(raw)) { if (typeof v === 'string' || isObj(v)) variants.set(n, v); }
        else variants.set('default', raw);
      }
      for (const tag of cats.tags()) {
        for (const k of cats.index.get(tag).keys()) {
          if (k === s.key) variants.has('default') || variants.set('default', undefined);
          else if (k.startsWith(`${s.key}.`) && !k.slice(s.key.length + 1).includes('.')) { const n = k.slice(s.key.length + 1); variants.has(n) || variants.set(n, undefined); }
        }
      }
      for (const [n, v] of variants) {
        const key = n === 'default' ? s.key : `${s.key}.${n}`;
        const texts = inlineTexts(v, defaultLang);
        for (const tag of cats.tags()) { const c = cats.get(tag, key); if (c !== undefined) texts.set(tag, c); }
        if (texts.size) out.push({ key, slotKey: s.key, kind: 'description', variant: n, wording: null, texts });
      }
      continue;
    }
    const inline = inlineWordings(s.raw, defaultLang);
    const fromCat = new Map(); // tag -> wording
    for (const tag of cats.tags()) { const w = cats.wording(tag, s.key); if (w) fromCat.set(tag, w); }
    if (!inline.size && !fromCat.size) continue;
    const merged = new Map();
    for (const tag of new Set([...inline.keys(), ...fromCat.keys()])) {
      const a = inline.get(tag) ?? {};
      const b = fromCat.get(tag) ?? {};
      merged.set(tag, { technical: b.technical ?? a.technical, simple: b.simple ?? a.simple });
    }
    const hasSimple = [...merged.values()].some((w) => w.simple !== undefined);
    const wordings = hasSimple ? ['technical', 'simple'] : ['technical'];
    for (const w of wordings) {
      const texts = new Map();
      for (const [tag, v] of merged) if (v[w] !== undefined) texts.set(tag, v[w]);
      if (texts.size) out.push({ key: hasSimple ? `${s.key}.${w}` : s.key, slotKey: s.key, kind: s.kind, variant: null, wording: w, texts });
    }
  }
  return out;
}

/**
 * Coverage of a language: which texts have an entry for exactly this tag (inline or in a catalogue), which do not, and what the missing ones fall back to.
 * @param {object} tariff
 * @param {string} tag a locale tag
 */
export function coverage(tariff, tag) {
  const lc = tag.toLowerCase();
  const defaultLang = tariff.document.tariff?.defaultLanguage ?? 'en';
  const languages = Array.isArray(tariff.document.tariff?.languages) ? tariff.document.tariff.languages : [];
  const chain = fallbackChain(tag, defaultLang);
  const entries = textEntries(tariff);
  const present = [];
  const missing = [];
  for (const e of entries) {
    if (e.texts.has(lc)) { present.push(e); continue; }
    const got = pickEntry(e.texts, chain, languages);
    missing.push({ ...e, fallbackTag: got?.tag ?? null, fallbackText: got?.entry ?? null });
  }
  return { tag, total: entries.length, present, missing };
}

/** A catalogue document for `tag` holding every text of the tariff: the text of that language where it exists, else the fallback text (the one to translate). */
export function extractCatalogue(tariff, tag) {
  const cov = coverage(tariff, tag);
  const messages = {};
  for (const e of cov.present) messages[e.key] = e.texts.get(tag.toLowerCase());
  for (const e of cov.missing) if (e.fallbackText !== null) messages[e.key] = e.fallbackText;
  const keys = [...textEntries(tariff).map((e) => e.key)];
  return { oqf: '0.1', language: tag, messages: Object.fromEntries(keys.filter((k) => k in messages).map((k) => [k, messages[k]])) };
}

export { Catalogues };
