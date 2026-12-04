// The language of the viewer's own interface (English or French), separate from the language of the tariff.
//   t('key', { n: 3 })         the text in the interface language ({n} placeholders)
//   tp('key', n, { ... })      plural: looks up `key.one` (n is 0 or 1 in French, 1 in English) or `key.other`
//   detectUiLang(...)          URL (`ui=`, else `lang=`), else a saved choice, else the browser's languages
//   matchLanguage(...)         the best tariff language for a list of browser languages (the format's fallback chain)
// The two dictionaries live in i18n-dict.js. Pure module (no React, no DOM besides what detectUiLang is given).

import { EN, FR } from './i18n-dict.js';

export const UI_LANGS = ['en', 'fr'];
const DICT = { en: EN, fr: FR };
let current = 'en';

export const uiLang = () => current;
export function setUiLang(l) { if (UI_LANGS.includes(l)) current = l; return current; }

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k]))) : s);

/** The text for `key` in the interface language (English when the French text is missing, the key itself as a last resort). */
export function t(key, vars) { return fill(DICT[current][key] ?? EN[key] ?? key, vars); }

/** Plural form: `key.one` / `key.other` (French counts 0 as singular). */
export function tp(key, n, vars) {
  const one = current === 'fr' ? n === 0 || n === 1 : n === 1;
  return t(`${key}.${one ? 'one' : 'other'}`, { n, ...vars });
}

/** "fr", "fr-BE" ... -> 'fr' | 'en' | null (a language the interface does not have). */
export const uiLangOf = (tag) => { const p = String(tag ?? '').toLowerCase().split(/[-_]/)[0]; return UI_LANGS.includes(p) ? p : null; };

/**
 * The interface language: an explicit `ui=` in the address, else `lang=` of the address, else the visitor's saved choice, else the
 * first of the browser's languages that the interface has (French for fr, fr-BE...; English otherwise).
 * @param {{ ui?: string|null, lang?: string|null, saved?: string|null, browser?: string[] }} o
 */
export function detectUiLang({ ui, lang, saved, browser = [] } = {}) {
  return uiLangOf(ui) ?? uiLangOf(lang) ?? uiLangOf(saved) ?? browser.map(uiLangOf).find(Boolean) ?? 'en';
}

/**
 * The best language of a tariff for the visitor, following the format's fallback chain (fr-BE, then fr, then the tariff's default).
 * Each browser language is tried in order: the exact tag, then its shorter forms, then another regional form of the same language.
 * @param {string[]} wanted browser languages, most preferred first
 * @param {string[]} available the tariff's languages
 * @param {string} fallback the tariff's default language
 */
export function matchLanguage(wanted, available, fallback) {
  const low = new Map(available.map((a) => [a.toLowerCase(), a]));
  for (const w of wanted ?? []) {
    const parts = String(w).toLowerCase().replace(/_/g, '-').split('-');
    for (let n = parts.length; n >= 1; n--) { const hit = low.get(parts.slice(0, n).join('-')); if (hit) return hit; }
    const same = available.find((a) => a.toLowerCase().split('-')[0] === parts[0]);
    if (same) return same;
  }
  return fallback;
}
