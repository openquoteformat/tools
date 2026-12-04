import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTariff, evaluate, describe as describeItem, validateTariff, tagProblem, countryProblem, fallbackChain, truncateTag, coverage, extractCatalogue, labelText, LoadError } from '../src/index.js';
import { doc, withProduct } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const SUITE = join(here, '..', '..', '..', 'spec', 'conformance', '0.1', 'valid');
const CAT = join(SUITE, 'translation-catalogues');
const BIN = join(here, '..', 'bin', 'oqf.js');
const oqf = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8' });

test('2.7 language tags: valid forms and the reason for each refusal', () => {
  for (const ok of ['fr', 'nl', 'de', 'en', 'fr-BE', 'nl-BE', 'de-CH', 'fr-CA', 'zh-Hant-TW', 'zh-Hant', 'en-GB', 'fil']) assert.equal(tagProblem(ok), null, ok);
  const bad = {
    fr_BE: /use a hyphen, not an underscore/,
    'FR-be': /wrong case/, Fr: /wrong case/, 'fr-be': /not a language tag/,
    'fr-419': /numeric region is not allowed/, 'fr-BEL': /wrong case|BEL/,
    xx: /not an ISO 639-1 language code/, fra: /two-letter code 'fr'/, 'fr-XX': /not an ISO 3166-1 alpha-2 country code/, 'fr-UK': /'UK' is not an ISO 3166-1/,
    '': /not a language tag/, 'de-1996': /not a language tag/, 'x-private': /not a language tag/,
  };
  for (const [tag, re] of Object.entries(bad)) assert.match(tagProblem(tag) ?? 'ACCEPTED', re, tag);
  assert.match(tagProblem(5), /text/);
});

test('2.7 country codes: ISO 3166-1 alpha-2 in upper case, assigned codes only', () => {
  for (const ok of ['BE', 'GB', 'FR', 'CH', 'LU', 'CA']) assert.equal(countryProblem(ok), null, ok);
  const bad = { be: /upper case/, BEL: /alpha-3/, EU: /not a country/, UK: /United Kingdom is 'GB'/, 419: /numeric/, '056': /numeric/, XK: /not an assigned/, ZZ: /not an assigned/, B: /not a country code/, '': /not a country code/ };
  for (const [c, re] of Object.entries(bad)) assert.match(countryProblem(String(c)) ?? 'ACCEPTED', re, c);
});

test('2.3 fallback chain: the tag, its truncations, the default language and its truncations (RFC 4647 lookup)', () => {
  assert.deepEqual(fallbackChain('fr-Latn-BE', 'en'), ['fr-latn-be', 'fr-latn', 'fr', 'en']);
  assert.deepEqual(fallbackChain('FR-be', 'fr-BE'), ['fr-be', 'fr']); // compared without regard to case, no repetition
  assert.deepEqual(fallbackChain(undefined, 'nl-BE'), ['nl-be', 'nl']);
  assert.equal(truncateTag('de-x-foo'), 'de'); // a singleton left at the end goes too
  assert.equal(truncateTag('fr'), null);
});

test('2.3 label text with regional tags: exact, truncated, default, languages, smallest', () => {
  const l = { fr: 'F', 'fr-BE': 'FB', nl: 'N', 'zh-Hant-TW': 'ZT' };
  assert.equal(labelText(l, 'fr-BE', 'en'), 'FB');
  assert.equal(labelText(l, 'fr-CH', 'en'), 'F');
  assert.equal(labelText(l, 'FR-be', 'en'), 'FB'); // case-insensitive at lookup
  assert.equal(labelText(l, 'zh-Hant-HK', 'en'), 'F'); // zh-Hant-HK, zh-Hant, zh, en: none; then the smallest tag (fr)
  assert.equal(labelText(l, 'zh-Hant-TW', 'en'), 'ZT');
  assert.equal(labelText(l, 'de', 'nl-BE'), 'N'); // default language nl-BE: truncated to nl
  assert.equal(labelText(l, 'de', 'en', 'technical', ['nl', 'fr']), 'N'); // the first of `languages` the label has
  assert.equal(labelText('plain', 'fr-BE', 'en'), 'plain'); // a string is the default language
});

test('2.8 package catalogues: declared files are loaded, undeclared ones are not, coverage is reported', () => {
  const t = loadTariff(CAT);
  const v = validateTariff(t);
  assert.deepEqual(v.errors, []);
  assert.ok(v.info.some((l) => /translation fr-BE: 2 of 11 text\(s\) written/.test(l)), v.info.join('\n'));
  assert.equal(t.translationFiles.length, 3);
});

test('2.8 a catalogue supplied by the program wins over the package, later layers win, amounts do not change', () => {
  const t = loadTariff(CAT);
  const input = { product: 'shade', language: 'fr-BE' };
  const base = evaluate(t, input);
  const one = evaluate(t, input, { catalogues: [{ oqf: '0.1', language: 'fr-BE', messages: { 'products.shade.lines.base.label': 'A' } }] });
  const two = evaluate(t, input, { catalogues: [{ oqf: '0.1', language: 'fr-BE', messages: { 'products.shade.lines.base.label': 'A' } }, { oqf: '0.1', language: 'fr-BE', messages: { 'products.shade.lines.base.label': 'B' } }] });
  assert.deepEqual([base.lines[0].label, one.lines[0].label, two.lines[0].label], ['Store solaire', 'A', 'B']);
  assert.deepEqual([one.unitTotal, two.unitTotal, one.total], [base.unitTotal, base.unitTotal, base.total]);
  // the layer is not remembered by the tariff
  assert.equal(evaluate(t, input).lines[0].label, 'Store solaire');
  // loadTariff takes the layers too
  const t2 = loadTariff(CAT, { catalogues: [{ oqf: '0.1', language: 'fr-BE', messages: { 'products.shade.lines.base.label': 'C' } }] });
  assert.equal(evaluate(t2, input).lines[0].label, 'C');
});

test('2.8 a layer supplied by the program is checked: grammar errors refuse it, unknown keys are warnings', () => {
  const t = loadTariff(CAT);
  assert.throws(() => evaluate(t, { product: 'shade' }, { catalogues: [{ oqf: '0.1', language: 'fr_BE', messages: {} }] }), (e) => e instanceof LoadError && /invalid translation catalogue/.test(e.message));
  assert.throws(() => evaluate(t, { product: 'shade' }, { catalogues: [{ oqf: '0.1', language: 'fr', messages: { 'bad.key': 'x' } }] }), LoadError);
  const w = t.withCatalogues([{ oqf: '0.1', language: 'fr', messages: { 'products.nothing.label': 'x' } }]);
  assert.match(w.catalogueWarnings[0].message, /unknown key/);
});

test('2.8 an input language that is not a tag is refused; p.label never reads a catalogue', () => {
  const t = loadTariff(CAT);
  assert.throws(() => evaluate(t, { product: 'shade', language: 'fr_BE' }), /input\.language.*underscore/);
  const d = withProduct({ properties: [{ id: 'c', type: 'choice', default: 'a', values: [{ id: 'a', label: { en: 'Alpha' } }] }], orderCode: 'X-{c.label}' });
  const cat = { oqf: '0.1', language: 'en', messages: { 'products.p.properties.c.values.a.label': 'Beta' } };
  assert.equal(evaluate(d, { product: 'p' }, { catalogues: [cat] }).orderCode, 'X-Alpha'); // expressions never depend on a catalogue
});

test('2.8 descriptions: the default variant is .description, the others .description.<variant>; a catalogue may hold the only text', () => {
  const t = loadTariff(CAT);
  const item = t.document.products.shade;
  assert.equal(describeItem(item, 'default', 'fr', t), 'Store banne à bras articulés, toile acrylique, pose en façade.');
  assert.equal(describeItem(item, 'simple', 'fr-BE', t), "Un store pour faire de l'ombre sur votre terrasse.");
  assert.equal(describeItem(item, 'factory', 'fr', t), 'Store banne à bras articulés, toile acrylique, pose en façade.'); // an absent variant falls back to default
  const t2 = t.withCatalogues([{ oqf: '0.1', language: 'fr-BE', messages: { 'products.shade.description': 'Version belge.' } }]);
  assert.equal(describeItem(item, 'default', 'fr-BE', t2), 'Version belge.');
  assert.equal(describeItem(item, 'default', 'fr', t2), 'Store banne à bras articulés, toile acrylique, pose en façade.');
  // `false` is structural: a catalogue cannot give a text to a variant disabled on purpose
  const dd = loadTariff(doc((d) => { d.products.p.description = { default: 'D', supplier: false }; }));
  const withCat = dd.withCatalogues([{ oqf: '0.1', language: 'en', messages: { 'products.p.description.supplier': 'S' } }]);
  assert.equal(describeItem(dd.document.products.p, 'supplier', 'en', withCat), null);
});

test('2.8 extract and missing: the keys of a tariff with their text, and those with no text for a locale', () => {
  const t = loadTariff(CAT);
  const cov = coverage(t, 'nl-BE');
  assert.equal(cov.total, 11);
  assert.equal(cov.present.length, 3);
  const miss = cov.missing.find((m) => m.key === 'products.shade.properties.color.label');
  assert.deepEqual([miss.fallbackTag, miss.fallbackText], ['fr', 'Couleur']);
  const ex = extractCatalogue(t, 'it');
  assert.equal(ex.language, 'it');
  assert.equal(ex.messages['products.shade.label'], 'Store banne'); // no text for it: the text it falls back to is the one to translate
  assert.equal(ex.messages['products.shade.rules.too_wide.message'], 'Largeur maximale {max} mm');
});

test('cli i18n: missing lists the keys with the fallback text, extract prints a catalogue, bad locale is refused', () => {
  const m = oqf('i18n', 'missing', CAT, '--locale', 'nl-BE');
  assert.equal(m.status, 0);
  assert.match(m.stdout, /products\.shade\.properties\.color\.label\t\(falls back to fr\) "Couleur"/);
  assert.match(m.stdout, /i18n nl-BE: 3 of 11 text\(s\) written, 8 missing/);
  assert.equal(oqf('i18n', 'missing', CAT, '--locale', 'nl-BE', '--strict').status, 1);
  const x = JSON.parse(oqf('i18n', 'extract', CAT, '--locale', 'de-CH').stdout);
  assert.equal(x.language, 'de-CH');
  assert.equal(x.messages['products.shade.label'], 'Markise'); // the inline de-CH text
  assert.equal(oqf('i18n', 'missing', CAT, '--locale', 'fr_BE').status, 2);
  assert.match(oqf('validate', CAT).stderr, /info: translation fr-BE: 2 of 11/);
});

test('2.8 a catalogue file that tariff.translations does not declare is not read and gives a warning', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oqf-i18n-'));
  cpSync(CAT, dir, { recursive: true });
  writeFileSync(join(dir, 'translations', 'it.json'), JSON.stringify({ oqf: '0.1', language: 'it', messages: { 'products.shade.label': 'Tenda' } }));
  const t = loadTariff(dir);
  assert.ok(t.warnings.some((w) => w.path === 'translations/it.json' && /not declared in tariff\.translations/.test(w.message)), JSON.stringify(t.warnings));
  assert.equal(evaluate(t, { product: 'shade', language: 'it' }).lines[0].label, 'Store banne'); // not read: the default language
  // a declared catalogue whose hash differs from the manifest rejects the package
  writeFileSync(join(dir, 'translations', 'nl-BE.json'), '{"oqf":"0.1","language":"nl-BE","messages":{}}');
  assert.throws(() => loadTariff(dir), /integrity/);
});
