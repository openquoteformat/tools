import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { EN, FR } from '../src/i18n-dict.js';
import { t, tp, setUiLang, detectUiLang, matchLanguage, uiLangOf } from '../src/i18n.js';
import { translateProblem, translateMessage } from '../src/i18n-problems.js';
import { syntaxProblem } from '../src/diagnostics.js';
import { formatMoney } from '../src/format.js';

test('both dictionaries have exactly the same keys, and no empty text', () => {
  assert.deepEqual(Object.keys(FR).sort(), Object.keys(EN).sort());
  for (const k of Object.keys(EN)) { assert.ok(EN[k] !== '' || k.startsWith('x.'), k); assert.ok(FR[k] !== undefined, k); }
});

test('the placeholders are the same in both languages', () => {
  const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const k of Object.keys(EN)) assert.equal(vars(FR[k]), vars(EN[k]), k);
});

test('every plural key has one and other in both languages', () => {
  for (const k of Object.keys(EN)) if (/\.one$/.test(k)) assert.ok(EN[k.replace(/one$/, 'other')] && FR[k.replace(/one$/, 'other')], k);
});

test('French typography: no space before : ; ! ? or inside guillemets that is not a no-break space', () => {
  for (const [k, v] of Object.entries(FR)) {
    assert.ok(!/ [:;!?»]/.test(v), `${k}: a normal space before a high punctuation mark`);
    assert.ok(!/« /.test(v), `${k}: a normal space after «`);
  }
});

test('every key used in the sources exists', () => {
  const used = new Set();
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = `${dir}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.(jsx?|js)$/.test(e.name) && !/^i18n/.test(e.name)) for (const m of readFileSync(p, 'utf8').matchAll(/\bt[p]?\('([\w.-]+)'/g)) used.add(m[1]); } };
  walk(new URL('../src', import.meta.url).pathname);
  for (const k of used) assert.ok(k in EN || `${k}.one` in EN, `missing key ${k}`);
});

test('t, tp and the interface language', () => {
  setUiLang('en');
  assert.equal(t('status.valid'), 'Valid');
  assert.equal(tp('status.errors', 1), '1 error');
  assert.equal(tp('status.errors', 0), '0 errors');
  setUiLang('fr');
  assert.equal(t('status.valid'), 'Valide');
  assert.equal(tp('status.errors', 0), '0 erreur');
  assert.equal(tp('status.errors', 2), '2 erreurs');
  assert.equal(t('3d.na'), '3D pas encore disponible pour ce produit');
  assert.equal(t('no.such.key'), 'no.such.key');
  setUiLang('en');
});

test('the interface language: address first, then the saved choice, then the browser', () => {
  assert.equal(detectUiLang({ browser: ['fr-BE', 'en'] }), 'fr');
  assert.equal(detectUiLang({ browser: ['de', 'fr'] }), 'fr');
  assert.equal(detectUiLang({ browser: ['de'] }), 'en');
  assert.equal(detectUiLang({ saved: 'en', browser: ['fr'] }), 'en');
  assert.equal(detectUiLang({ ui: 'fr', saved: 'en', browser: ['en'] }), 'fr');
  assert.equal(detectUiLang({ lang: 'fr-BE', saved: 'en' }), 'fr');
  assert.equal(detectUiLang({ ui: 'en', lang: 'fr' }), 'en');
  assert.equal(uiLangOf('FR_be'), 'fr');
});

test('the tariff language follows the format fallback chain', () => {
  assert.equal(matchLanguage(['fr-BE'], ['en', 'fr-BE', 'nl-BE'], 'en'), 'fr-BE');
  assert.equal(matchLanguage(['fr-BE', 'en'], ['en', 'fr'], 'en'), 'fr');
  assert.equal(matchLanguage(['fr-CA'], ['en', 'fr-BE'], 'en'), 'fr-BE');
  assert.equal(matchLanguage(['de-AT', 'fr'], ['en', 'fr'], 'en'), 'fr');
  assert.equal(matchLanguage(['ja'], ['en', 'fr'], 'en'), 'en');
  assert.equal(matchLanguage([], ['en', 'fr'], 'en'), 'en');
  assert.equal(matchLanguage(['FR-be'], ['en', 'fr-BE'], 'en'), 'fr-BE');
});

test('amounts are formatted in the interface language', () => {
  assert.equal(formatMoney('1234.50', 'EUR', 'fr').replace(/\s/g, ' '), '1 234.50 €'.replace('.', ','));
  assert.equal(formatMoney('1234.50', 'EUR', 'en').replace(/\s/g, ' '), '1,234.50 €');
});

test('problems are shown in French and left alone in English', () => {
  const p = syntaxProblem('tariff.json', '{"a": 1,}');
  setUiLang('en');
  assert.equal(translateProblem(p), p);
  setUiLang('fr');
  const f = translateProblem(p);
  assert.equal(f.title, 'JSON invalide');
  assert.match(f.message, /Virgule finale avant }/);
  assert.match(f.message, /ligne 1, colonne/);
  assert.match(f.rule, /Syntaxe JSON/);
  assert.equal(p.title, 'Invalid JSON'); // the data itself is untouched
  setUiLang('en');
});

test('the built-in messages of the reader read in the interface language; the texts of the tariff stay as written', () => {
  setUiLang('fr');
  try {
    assert.equal(translateMessage({ code: 'required', text: "'Finition' is required." }).text, 'Le champ «\u00a0Finition\u00a0» est obligatoire.');
    assert.equal(translateMessage({ code: 'price-unavailable', text: "The price of line 'base' is unavailable." }).text, 'Le prix de la ligne «\u00a0base\u00a0» n’est pas disponible.');
    assert.equal(translateMessage({ code: 'component-count', text: "'Panniers': 3 instance(s), expected 0 to 2." }).text, '«\u00a0Panniers\u00a0»\u00a0: 3\u00a0élément(s), attendu de 0 à 2.');
    const own = { code: 'price-unavailable', text: 'Dimensions hors fabrication' }; // a text of the tariff ("unavailable")
    assert.equal(translateMessage(own), own);
    const rule = { code: 'sport_needs_led', text: 'Le pack Sport…' };
    assert.equal(translateMessage(rule), rule);
    setUiLang('en');
    const m = { code: 'required', text: "'Trim' is required." };
    assert.equal(translateMessage(m), m);
  } finally { setUiLang('en'); }
});
