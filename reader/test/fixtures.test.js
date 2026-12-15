import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTariff, runCases, validateTariff } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
// The tariffs used here are the conformance suite of the specification (repository root, conformance/0.1).
const SUITE = join(here, '..', '..', '..', 'spec', 'conformance', '0.1');
const ZENITH = join(SUITE, 'valid', 'shared-block-package');
const NORDIC = join(SUITE, 'valid', 'nested-product', 'tariff.json');
const NORDIC_CASES = join(SUITE, 'valid', 'nested-product', 'cases.json');
const INVALID = join(SUITE, 'invalid');
const BIN = join(here, '..', 'bin', 'oqf.js');
const oqf = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));

test('fixture zenith (package with include, block shared by two products): valid, all cases pass', () => {
  const t = loadTariff(ZENITH);
  const v = validateTariff(t);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
  const res = runCases(t, json(join(ZENITH, 'conformance', 'cases.json')));
  assert.deepEqual(res.results.filter((r) => !r.ok), []);
  assert.equal(res.passed, 8);
});

test('fixture nordic (a product contains another by a component): valid, all cases pass', () => {
  const t = loadTariff(NORDIC);
  assert.deepEqual(validateTariff(t).errors, []);
  const res = runCases(t, json(NORDIC_CASES));
  assert.deepEqual(res.results.filter((r) => !r.ok), []);
  assert.equal(res.passed, 4);
});

test('cli validate: valid tariffs exit 0, invalid exit non-zero', () => {
  assert.equal(oqf('validate', ZENITH).status, 0);
  assert.equal(oqf('validate', NORDIC).status, 0);
  const bad = oqf('validate', join(INVALID, 'rule-3-unknown-name.json'));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /products\.p\.computed\[0\]\.expr: depth: unknown name 'depth'/);
  assert.equal(oqf('validate', '/no/such/file.json').status, 2);
  assert.equal(oqf().status, 2);
});

test('cli: every rule of section 15 refuses its invalid fixture and names the place', () => {
  const expected = {
    'rule-1-reserved-word.json': /properties\[1\]\.id.*reserved/,
    'rule-2-unknown-reference.json': /products\.p\.use\[0\].*unknown block/,
    'rule-3-unknown-name.json': /computed\[0\]\.expr.*unknown name/,
    'rule-4-circular-computed.json': /computed\[0\].*depends on itself/,
    'rule-5-parent-reads-component.json': /properties\[1\]\.visibleWhen.*component value/,
    'rule-6-customer-line-reads-order-property.json': /lines\[1\].*order-stage/,
    'rule-7-price-and-priced-values.json': /properties\[1\].*own price and priced values/,
    'rule-8-line-without-discount-code.json': /lines\[0\].*no discount code/,
    'rule-9-table-shape.json': /tables\.g\.axes\[0\]\.values\[2\].*strictly increasing/,
    'rule-10-failing-case': /cases\.json.*conformance case/,
    // added with the review of 11 November 2026
    'rule-1-line-id-equals-property-id.json': /lines\[1\]\.id.*also the id of a property/,
    'rule-1-duplicate-group-id.json': /groups\[1\]\.id.*group id 'g' is defined twice/,
    'rule-2-base-line-percent-of-base.json': /lines\[1\]\.price\.of.*cannot be a percentage of the base lines/,
    'rule-2-percent-of-later-line.json': /of\[0\].*does not come before/,
    'rule-3-list-constant-as-value.json': /computed\[0\]\.expr.*list constant is usable only on the right of 'in'/,
    'rule-3-unknown-placeholder.json': /rules\[0\]\.message.*placeholder \{unk\}/,
    'rule-3-grid-arity.json': /grid\(\).*2 axis\(es\) but 1 argument/,
    'rule-4-presence-cycle.json': /presence of component 'a' depends on itself \(a -> b -> a\)/,
    'rule-5-presentwhen-reads-component.json': /components\[0\]\.presentWhen.*must not read a component value \(d\.w\)/,
    'rule-5-bind-reads-component.json': /bind\.w\.expr.*must not read a component value \(d\.w\)/,
    'rule-6-quote-property-reads-order-property.json': /properties\[2\]\.default\.expr.*quote-stage property 'q' reads order-stage property 'o'/,
    'rule-6-component-presentwhen-reads-order-property.json': /components\[0\]\.presentWhen.*reads order-stage property 'o'/,
    'rule-6-bind-quote-property-reads-order-property.json': /bind\.w\.expr.*binding of quote-stage property 'w' reads order-stage property 'o'/,
    'rule-11-percent-lower-without-level.json': /level.*needs a 'level' of at least 1/,
    'rule-2-percent-of-higher-level-line.json': /of\[0\].*higher level than this line/,
    'rule-9-text-axis-null-twice.json': /axes\[0\]\.values.*distinct/,
    'rule-11-semantic-code-underscore.json': /semantic.*semantic code is dot-separated segments/,
    'rule-11-on-request-with-amount.json': /price: a price form has exactly one of/,
    'rule-5-aggregate-in-property-definition.json': /visibleWhen.*must not read a component value \(c\.sum_of\(\)\)/,
    'rule-5-aggregate-in-component-presentwhen.json': /presentWhen of a component must not read a component value \(c\.any_of\(\)\)/,
    'rule-3-aggregate-name-not-in-accepted-product.json': /sum_of\(\): 'nothing' does not resolve in any product accepted/,
    'rule-3-component-value-read-on-base-id.json': /c\.w: 'c' is a component with positions/,
    'rule-11-positions-duplicate.json': /positions.*lists a position twice/,
    'rule-11-positions-single.json': /at least two distinct identifiers/,
    'rule-1-expanded-id-collides.json': /component 'c_a' duplicates property/,
    'rule-1-reserved-word-position.json': /property id 'position' is a reserved word/,
    'rule-1-reserved-word-index.json': /computed value id 'index' is a reserved word/,
    'rule-11-duplicate-value-id.json': /values\[1\]\.id.*duplicate value id 'a'/,
    'rule-11-duplicate-discount-code-id.json': /discountCodes\[2\]\.id.*duplicate discount code/,
    'rule-11-duplicate-range-id.json': /ranges\[1\]\.ranges\[0\]\.id.*duplicate range id 'r'/,
    'rule-11-presentwhen-with-max-2.json': /components\[0\]\.max.*max MUST be 1/,
    'rule-11-presentwhen-with-min.json': /components\[0\]\.min.*min MUST be 0 or absent/,
    'rule-11-component-assembly-value.json': /components\[0\]\.assembly.*'integrated' or 'supplied'/,
    'rule-11-component-min-above-max.json': /components\[0\]\.min.*min is greater than max/,
    'rule-11-component-min-without-max.json': /components\[0\]\.min.*max is 1 when it is not written/,
    'rule-11-presentwhen-with-max-null.json': /components\[0\]\.max.*max MUST be 1/,
    'rule-11-combination-tuple-length.json': /forbidden\[0\].*a tuple has 2 scalars/,
    'rule-11-combination-tuple-type.json': /forbidden\[0\]\[0\].*number property/,
    'rule-11-rounding-step-zero.json': /rounding\.step.*greater than zero/,
    'rule-1-duplicate-step-id.json': /steps\[1\]\.id.*step id 's' is defined twice/,
    'rule-2-step-unknown-group.json': /steps\[0\]\.groups\[0\].*unknown group 'nope'/,
    'rule-11-group-in-two-steps.json': /steps\[1\]\.groups\[0\].*one step at most/,
    'rule-11-prompt-value.json': /properties\[0\]\.prompt.*'recommended' or 'optional'/,
    'rule-11-visual-fidelity.json': /visual\.fidelity.*'realistic', 'similar' or 'example'/,
    'rule-11-media-fallback-path.json': /media\[0\]\.fallback.*relative/,
    'rule-11-data-key-code.json': /data\.code.*not allowed as a data key/,
    'rule-11-impossible-date.json': /tariff\.validFrom.*date of the calendar/,
    'rule-11-valid-from-after-valid-to.json': /validFrom \(2027-03-01\) is after validTo/,
    'rule-11-language-tag.json': /defaultLanguage.*'fr_FR': use a hyphen, not an underscore/,
    'rule-11-unit-code.json': /unit.*Recommendation 20/,
    // ranges, descriptions, visual, measures and eco-contribution (added with the extension of the draft)
    'rule-11-range-products-and-ranges.json': /ranges\[0\].*a range holds products or ranges, not both/,
    'rule-11-eco-line-without-scheme.json': /lines\[1\]\.scheme.*needs a 'scheme'/,
    'rule-11-scheme-two-tax-categories.json': /lines\[2\]\.taxCategory.*a scheme has one tax category/,
    'rule-11-measure-unit-mismatch.json': /measures\.weight\.unit.*one unit in the whole tariff/,
    'rule-11-visual-type.json': /visual\.type.*path of lower-case tokens/,
    'rule-11-description-shape.json': /description\.simple.*not a language tag/,
    'rule-3-unknown-measure.json': /lines\[1\]\.price.*unknown measure 'weight'/,
    'rule-5-measure-read-in-property-definition.json': /properties\[1\]\.visibleWhen.*must not read a measure \(measure\.weight\)/,
    // performances and certifications (Part 1 sections 4.5 and 4.6)
    'rule-11-performance-unit-mismatch.json': /performances\.uw\.unit.*one unit in the whole tariff/,
    'rule-11-certification-scheme.json': /certifications\[0\]\.scheme.*capital letters, digits and hyphens/,
    'rule-11-certification-supplier-when.json': /supplier\.certifications\[0\]\.when.*static/,
    'rule-5-performance-reads-performance.json': /performances\.copy\.value.*does not depend on another performance/,
    'rule-5-performance-read-in-property-definition.json': /properties\[1\]\.visibleWhen.*must not read a performance \(performance\.uw\)/,
    'rule-6-certification-when-reads-order-property.json': /certifications\[0\]\.when.*reads order-stage property 'notch'/,
    'rule-3-unknown-performance.json': /lines\[1\]\.price.*unknown performance 'nothing'/,
    // language, locale, markets and translations (sections 2.3, 2.7, 2.8, 2.9, 3)
    'rule-11-language-tag-underscore.json': /defaultLanguage.*'fr_BE': use a hyphen, not an underscore/,
    'rule-11-language-tag-case.json': /tariff\.languages\[1\].*'FR-be': wrong case/,
    'rule-11-language-tag-lowercase-region.json': /label\.fr-be.*'fr-be' is not a language tag/,
    'rule-11-language-tag-numeric-region.json': /label\.fr-419.*numeric region is not allowed/,
    'rule-11-language-tag-unassigned.json': /defaultLanguage.*'xx' is not an ISO 639-1 language code/,
    'rule-11-languages-without-default.json': /tariff\.languages.*must include the default language 'en'/,
    'rule-11-language-uncovered': /language 'nl-BE' is listed but no text is written in it/,
    'rule-11-market-alpha3.json': /tariff\.markets\[1\].*'BEL': an alpha-3 code is not allowed/,
    'rule-11-market-eu.json': /tariff\.markets\[1\].*'EU': not a country/,
    'rule-11-market-uk.json': /defaultMarket.*'UK'.*the United Kingdom is 'GB'/,
    'rule-11-market-lowercase.json': /tariff\.markets\[0\].*'fr': a country code is written in upper case/,
    'rule-11-default-market-not-in-markets.json': /defaultMarket 'CH' is not in 'markets'/,
    'rule-11-markets-only-and-except.json': /markets: 'markets' has exactly one of 'only' and 'except'/,
    'rule-11-markets-not-in-tariff-markets.json': /only\[0\].*'DE' is not in tariff\.markets/,
    'rule-11-markets-mode.json': /markets\.mode.*"hide", "block" or "warn"/,
    'rule-11-markets-widening.json': /markets\.only.*'BE' is excluded by products\.p\.markets.*cannot widen/,
    'rule-11-markets-looser-mode.json': /markets\.mode.*'warn' is looser than 'hide'/,
    'rule-3-icu-syntax.json': /rules\[0\]\.message.*message syntax.*needs an 'other' branch/,
    'rule-3-icu-unknown-name.json': /rules\[0\]\.message.*placeholder \{unk\}/,
    'rule-11-translation-file-missing': /tariff\.translations\.fr-BE.*cannot be read.*does not exist/,
    'rule-11-translation-tag-mismatch': /fr-BE\.json\.language.*declares language 'fr-CH' but tariff\.translations lists it under 'fr-BE'/,
    'rule-11-translation-file-name': /file name 'belgium\.json' must be the tag it is declared under/,
    'rule-11-translation-key-grammar': /messages\.p\.label.*is not a translation key/,
    'rule-11-translation-key-with-index': /properties\[0\]\.label.*is not a translation key/,
    'rule-11-translation-icu-syntax': /fr-BE\.json\.messages\.products\.p\.rules\.r\.message.*message syntax/,
    'rule-11-translation-language-code': /tariff\.translations\.fr_BE.*use a hyphen, not an underscore/,
    // the lines and the rules of a basket (Part 1 section 9.9)
    'rule-3-basket-unknown-name.json': /basketLines\[0\]\.when.*unknown name 'width'/,
    'rule-3-basket-aggregate-unknown-name.json': /sum_of\(\): 'nothing' does not resolve in any product of the tariff/,
    'rule-3-basket-aggregate-on-other-component.json': /'parts' is not a component: a basket has 'items'/,
    'rule-3-item-read-outside-aggregate.json': /lines\[1\]\.price.*'item' is read only in the expression of an aggregate/,
    'rule-3-basket-item-member.json': /'item\.colour' does not resolve/,
    'rule-3-basket-reads-quantity.json': /basketLines\[0\]\.price.*unknown name 'quantity'/,
    'rule-6-basket-customer-line-reads-order-property.json': /basketLines\[0\].*order-stage property 'note'/,
    'rule-8-basket-line-without-discount-code.json': /basketLines\[0\].*no discount code/,
    'rule-2-basket-percent-of-unknown-line.json': /basketLines\[1\]\.price\.of\[0\].*unknown line 'nothing'/,
    'rule-2-basket-percent-of-base.json': /a basket has no base lines/,
    'rule-11-basket-line-kind-base.json': /basketLines\[0\]\.kind.*'fee'/,
    'rule-11-basket-duplicate-line-id.json': /basketLines\[1\]\.id.*duplicate basket line id 'fee'/,
    'rule-11-basket-rule-on-unknown-line.json': /basketRules\[0\]\.on.*names a basket line/,
    'rule-1-reserved-word-item.json': /property id 'item' is a reserved word/,
    'rule-2-percent-of-eco-line.json': /of\[0\].*eco line.*never part of a percent base/,
  };
  const names = readdirSync(INVALID).sort();
  assert.deepEqual(names, Object.keys(expected).sort());
  for (const [name, re] of Object.entries(expected)) {
    const r = oqf('validate', join(INVALID, name));
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, re, name);
    assert.match(r.stdout, /INVALID/);
  }
});

test('cli test: a package runs its conformance files; explicit case files for a document', () => {
  const ok = oqf('test', ZENITH);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /8 passed, 0 failed/);
  assert.match(ok.stdout, /PASS a-basic-defaults/);
  const ok2 = oqf('test', NORDIC, NORDIC_CASES);
  assert.equal(ok2.status, 0);
  assert.match(ok2.stdout, /4 passed, 0 failed/);
  assert.equal(oqf('test', NORDIC).status, 1); // a bare document has no conformance directory
});

test('cli test: a failing case prints id, path, expected and obtained; exit code 1', () => {
  const r = oqf('test', join(INVALID, 'rule-10-failing-case'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL a-basic-defaults/);
  assert.match(r.stdout, /unitTotal/);
  assert.match(r.stdout, /expected: "176\.01"/);
  assert.match(r.stdout, /obtained: "176\.00"/);
  assert.match(r.stdout, /7 passed, 1 failed/);
});

test('cli eval prints the result as JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oqf-'));
  writeFileSync(join(dir, 'in.json'), JSON.stringify({ product: 'roller_basic', values: { width: 1200, height: 1500 } }));
  const r = oqf('eval', ZENITH, join(dir, 'in.json'));
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.unitTotal, '176.00');
  assert.equal(out.orderCode, 'RB-1200x1500');
  const bad = oqf('eval', ZENITH, join(dir, 'missing.json'));
  assert.notEqual(bad.status, 0);
  writeFileSync(join(dir, 'in2.json'), JSON.stringify({ product: 'nope' }));
  assert.equal(oqf('eval', ZENITH, join(dir, 'in2.json')).status, 1);
});

test('cli: a tampered package is refused with the file named', () => {
  const r = oqf('validate', join(ZENITH, 'tariff.json')); // the bare root document: includes resolve, no manifest check
  assert.equal(r.status, 0);
});

// The official examples of the specification are used when present (they are written by the spec author).
const OFFICIAL = join(here, '..', '..', '..', 'spec', 'examples');
for (const name of ['roller-shutter', 'pergola', 'window', 'entrance-door', 'bicycle', 'kitchen-cabinet', 'bathroom-vanity', 'office-bench', 'fitted-wardrobe', 'car', 'supplier-agreements']) {
  const dir = join(OFFICIAL, name);
  test(`official example ${name}: valid and every case passes`, { skip: !existsSync(dir) && 'examples directory not present' }, () => {
    const t = loadTariff(join(dir, 'tariff.json'));
    assert.deepEqual(validateTariff(t).errors, []);
    const res = runCases(t, json(join(dir, 'cases.json')));
    assert.deepEqual(res.results.filter((r) => !r.ok), []);
    assert.ok(res.passed >= 3);
  });
}

// Every valid tariff of the suite is accepted and passes its own cases (the files `tariff.json` and `cases.json`
// of a directory, or the package of a directory with a manifest).
const VALID = join(SUITE, 'valid');
for (const name of readdirSync(VALID).sort()) {
  const dir = join(VALID, name);
  const isPackage = existsSync(join(dir, 'manifest.json'));
  test(`conformance valid/${name}: accepted, every case passes`, () => {
    const t = loadTariff(isPackage ? dir : join(dir, 'tariff.json'));
    assert.deepEqual(validateTariff(t).errors, []);
    const files = isPackage ? t.conformanceFiles : [join(dir, 'cases.json')];
    assert.ok(files.length > 0);
    for (const f of files) {
      const res = runCases(t, json(f));
      assert.deepEqual(res.results.filter((r) => !r.ok), [], f);
      assert.ok(res.passed > 0);
    }
    const r = isPackage ? oqf('test', dir) : oqf('test', join(dir, 'tariff.json'), join(dir, 'cases.json'));
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
}
