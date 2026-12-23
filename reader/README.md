# OpenQuote Format reference reader

A reader for **OpenQuote Format**, versions 0.1, 0.2 and the drafts 0.3 and 0.4, written only from the specification
(the `spec` repository, `spec/spec/`). JavaScript (ES modules), Node 22 or later (developed on Node 26),
**no dependencies**, no build step. It writes its structure checks by hand, so they are compared with the
JSON schemas (`schemas/<version>/check.mjs` in the `spec` repository, section "e"): every wrong tariff the schemas refuse, the reader refuses too.

## Install

Nothing to install. Run it from this directory.

## Commands

```
node bin/oqf.js validate <tariff.json | package directory>
node bin/oqf.js eval     <tariff> <input.json> [--catalogue file.json ...] [--conditions f ...] [--date YYYY-MM-DD]   # result as JSON on stdout; extra translation layers, later ones win; restrictions of dealer conditions (section 13.3)
node bin/oqf.js i18n extract <tariff> --locale <tag>     # every translatable text with its key, as a catalogue to translate
node bin/oqf.js i18n missing <tariff> --locale <tag> [--strict]   # the keys with no text written for that locale
node bin/oqf.js list     <tariff> [--market <BE>] [--conditions f ...] [--date YYYY-MM-DD] [--language tag] [--json] # the ranges and products as they appear in a market and under the restrictions
node bin/oqf.js test     <tariff> [cases.json ...]      # a package without case files runs conformance/*.json
node bin/oqf.js order    <tariff> <order.json>          # checks an order against the tariff (Part 2, section 4), with its two hashes; prints the notes
node bin/oqf.js verdict  <tariff> [cases.json ...] [--json]   # one answer: valid + cases pass, ends with a VERDICT line
node bin/oqf.js bench    <tariff> <prices.csv | cases.json> [...] [--tolerance n] [--json]   # price bench, ends with a BENCH line
node bin/oqf.js agreement <agreement.json> [<tariff>]   # validates a supplier agreement (rule 12), against the tariff when given
node bin/oqf.js conditions <conditions.json> [<tariff>] # validates dealer conditions and their restrictions (rule 13), against the tariff when given
node bin/oqf.js price    <tariff> <input.json> [--conditions f ...] [--agreement f ...] [--code C ...] [--date YYYY-MM-DD] [--dealer id] [--group g ...] [--choice id ...] [--market XX]
                                                          # the priced result: dealer conditions (section 13) and supplier agreements (section 13.1)
node --test                                              # unit tests
```

`validate` applies section 15 (rules 1 to 9 and 11); for a package it also runs the package's
conformance cases (rule 10), and prints one `info:` line per language other than the default one (texts written, texts that fall back, section 2.8). Exit codes: 0 success, 1 invalid tariff or failing case, 2 usage or
unreadable input. `verdict` is for programs and agents that must conclude. It validates the tariff, runs the cases (the
files given, else the package's `conformance/*.json`) and prints the failures, then one last line:
`VERDICT: SUCCESS (...)` or `VERDICT: FAILED - <reason>`. `success` needs a valid tariff, at least one
conformance case, and no failing case; a tariff without any case is `failed` ("no conformance case: nothing
proves the prices"). With `--json` it prints one object `{ verdict, valid, errors, warnings,
cases: { files, passed, failed }, reasons }`. Exit codes: 0 success, 1 failed (including an unreadable
tariff), 2 wrong usage.

`bench` is the **price bench**: you give values, and you see whether the tariff gives the price the supplier
expects. It is made to be quick to write and quick to run. A bench is a table with one row per price:

```
id;product;width;height;lighting;left_screen;left_screen.fabric;expected;source
defaults;bioclim_px;;;;;;8310,00;price list p. 3
with-screen;bioclim_px;4500;;led;screen_zip;s1_black;13 595,00;price list p. 5
screen-alone;screen_zip;3000;2500;;;;1290;
```

`product` and `expected` are required; `id`, `description`, `quantity`, `stage` and `source` are optional. Every
other column is the id of a property, or `component.property` for a product placed in a component (a column
named after the component alone gives the product of its instance). An empty cell gives no input. `expected` is a
price, written with a dot or a comma (the unit total), or `blocked` or `on-request`. An optional column
`expected_line` names a line (`color`, `component.line`): `expected` is then the amount of that line only. The separator is `;`, a tab
or `,`; lines that start with `#` are skipped. A conformance document (`cases.json`) is a bench too: its
`unitTotal` (else `total`) is the expected price, and the other members of `expect` are compared as in section 14.
Prices are compared as numbers, within `--tolerance` (0 by default). Each row prints the price expected and
obtained, the gap and the ratio; the last line is `BENCH: PASS (n of n)` or `BENCH: FAIL (k of n)`. When at least
three prices fail and all of them are the expected price times the same number, the bench says so: that is a
general price change between two versions of a tariff, not as many mistakes. Exit codes: 0 pass, 1 fail, 2 usage.
The [viewer](../viewer/) adds prices to a bench from what is on screen.

A package is a directory with `manifest.json` (SHA-256 of every listed file is
checked) and `tariff.json`; a single document works too. The ZIP form (`.oqf`) is not supported.
Symbolic links are refused; a file that is not listed is refused in 0.3, and only reported (never read) in 0.1 and 0.2.
Section 8 of Part 0: an object with two members of the same name is refused in every document, and the limits are in `LIMITS` (256 nested levels of folders, JSON values, expressions and reference chains; 10 000 files; 200 MB).

## API (`src/index.js`)

```js
import { loadTariff, validateTariff, evaluate, applyConditions, validateConditions, runCases } from './src/index.js';

const tariff = loadTariff('path/to/package-or-file.json');   // or an object
const { valid, errors, warnings } = validateTariff(tariff);  // [{ path, message }]
const result = evaluate(tariff, { product: 'p', values: { width: 1200 } });
const priced = applyConditions(tariff, result, conditions);  // dealer conditions, line by line
const withAgreements = applyConditions(tariff, result, conditions, { agreements, date: '2026-10-02', codes: ['SPRING26'], dealer: 'D-1' }); // and supplier agreements (section 13.1)
validateAgreement(agreement, tariff);                        // { valid, errors, warnings }; codeDigest(id, code) is the fingerprint of a code
const layered = applyConditions(tariff, result, [supplierConditions, programConditions, dealerConditions], { date: '2027-03-15' }); // layers in cascade (section 13.4): `layers` on every line, `purchaseByLayer` on every item
// restrictions of the dealer conditions (section 13.3): given to evaluate, they grey, hide or flag products, options and values
const restricted = evaluate(tariff, input, { conditions, date: '2026-10-02' }); // conditions: one document or a list; date needed by a restriction with a period
validateConditions(conditions, tariff);                      // { valid, errors, warnings } (rule 13 of section 15)
listForMarket(tariff, null, { conditions, date: '2026-10-02', language: 'en' }); // products and ranges with the restrictions: `hide` left out, `block` not available
const report = runCases(tariff, casesDocument);              // { passed, failed, results }

// orders (Part 2). orderItem prepares an ordered item for a dealer with restrictions: the input then gives, with the tariff alone, what was shown
const item = orderItem(tariff, input, { conditions, date });      // { input, result }; throws OrderError (the value to choose)
const hash = tariffContentSha256('path/to/package-or-file.json'); // order.tariff.contentSha256 (Node only)
const check = checkOrder(tariff, order, { sha256, contentSha256: hash }); // { ok, issues, items, notes }

// languages, translation catalogues and markets (sections 2.3, 2.7 to 2.9, 3.1)
const t2 = loadTariff('path/to/package', { catalogues: [distributorLayer] });          // layers of the program win over the package's
const r2 = evaluate(tariff, { product: 'p', language: 'fr-BE', market: 'BE' }, { catalogues: [dealerLayer] }); // texts only; amounts never change
const cov = coverage(tariff, 'nl-BE');              // { total, present, missing: [{ key, fallbackTag, fallbackText }] }
const draft = extractCatalogue(tariff, 'it');       // a catalogue holding every text, the fallback text where none is written
const list = listForMarket(tariff, 'BE');           // { ranges, products } with `available` and `mode`; `hide` is left out
tagProblem('fr_BE');   // "'fr_BE': use a hyphen, not an underscore (for example 'fr-BE')"; null when the tag is valid
countryProblem('EU');  // "'EU': not a country ..."; null for BE, GB, FR

// descriptions with variants (section 2.6): a string, or null when the item has none for this variant
const text = describe(tariff.document.products.p, 'simple', 'en', tariff);
// changes of the visual (section 12.2): a JSON Patch (add, remove, replace) on the visual trees of two results
const patch = diffVisual(previousResult, nextResult);       // [{ op, path: '/visual/...', value? }]
```

### The edition of a dealer (Part 5, draft 0.4)

`validateEdition(edition, tariff?)` and `validateDealerSettings(settings)` check the two documents; an error carries the number of its rule. `signatureOf({ tariff, conditions, declaration, company, signature })` says who may sign, `whiteLabelOf(conditions, date)` what the supplier decided for this dealer. `dealerName(names, key, language, defaultLanguage, languages)` gives the name of the dealer for a text, `markedBy(edition, tariff)` its favourites and what it leaves out, `packageEdition({ manifest, paths, read })` the edition inside a package given to somebody. None of them computes a price, and an evaluation never reads an edition.

## Browser

`src/browser.js` (package export `@openquoteformat/reader/browser`) is the same API without the file system: `loadTariff(parsedObject, { readInclude? })`, `evaluate`, `describe`, `diffVisual`, `validateTariff`, `runCases`, `effectiveDefinition`, `choiceValues`, `labelText`, and the compiled mode (`compileTariff`, `serializeCompiled`, `loadCompiled`...). It reaches no `node:` module (a test checks it), so a page can import it directly. Loading from a path, package integrity checks and `verdict` stay in the Node entry.

## Compiled mode

For a viewer or a configurator that keeps a tariff open: opening may take a moment (with a progress bar), then every change of the
customer is answered at once, from the same engine and with the same results as the interpreter.

```js
import { compileTariff, serializeCompiled, loadCompiled, isCompiledCurrent, packageHash } from './src/index.js'; // or '@openquoteformat/reader/browser'

const compiled = await compileTariff(tariff, { onProgress: (p) => bar(p.fraction, p.label) }); // slow, once
const result = compiled.evaluate(input, { catalogues });        // deep-equal to evaluate(tariff, input, { catalogues })
compiled.listCatalogue('BE', 'fr-BE');                           // ranges and products of a market, with their labels (frozen)
compiled.describe(item, 'simple', 'fr-BE');                      // the same text as describe(item, ..., tariff)
compiled.dependencies('product_id');                             // { propertyId: [ids it reads] | null }

const bytes = serializeCompiled(compiled);                       // Uint8Array: keep it (IndexedDB, a file)
if (isCompiledCurrent(bytes, await packageHash(tariff))) {       // same package, same reader: reopen without compiling
  const again = loadCompiled(bytes);                             // validates nothing, parses no expression; the same results
}
```

`onProgress` receives `{ phase, label, phaseIndex, phaseCount, done, total, fraction }`; the phases (`COMPILE_PHASES`) are
`validate`, `resolve-definitions`, `index-tables`, `compile-expressions`, `dependency-graph`, `precompute-catalogue`, then `done`.
The opening gives the event loop back between phases and at least every 15 ms inside them (validation is one synchronous call).
`compiled.timings` holds the milliseconds of each phase.

What is done once, and what it changes at each evaluation:

- **Expressions** become closures built from the tree (no `eval`, no `new Function`: a strict content security policy lets them run);
  nothing is parsed or dispatched on node types at run time; the table and the column an expression names are found once.
- **Tables** get indexes: binary search on the axes read with `ceil` or `floor`, a map for exact numbers and texts, a column index for rows tables.
- **Definitions**: the effective definition of every product, the values of the choices, the kind of every name, are built once; the texts of
  labels and messages (per language and catalogues) and the parsed messages are remembered; extra catalogue layers are checked once per layer.
- **Dependency graph**: for every property, the properties its state is computed from (through its expressions and the computed values they
  use). The passes of section 11.2 compute a property again only when something it reads has a new value; a property that also reads
  components is computed in every pass, as in the interpreter. This is exact, not approximate: the fuzz tests compare every result.
- **Catalogue**: `listCatalogue` for the default market and each market and language the tariff names is listed at opening.

`serializeCompiled` writes a header line (`format`, `formatVersion`, `readerVersion`, `packageHash`) and a JSON body: the document and its
catalogues, the result of the validation, the trees of the expressions in the JSON form of section 8.7 (a text whose tree that form cannot
carry exactly stays a text), the dependency graph and the listings. `loadCompiled` refuses bytes from another reader version or format
(compile again). `packageHash` is the SHA-256 of the document and the catalogues; compare it with the header (`peekCompiled`) to know
whether a cache is stale. Indexes of tables are rebuilt when the bytes are read (it is linear and cheaper than reading them).

Limits: a result is always computed in full (there is no per-session memory of the previous result; the saving is in what each
evaluation looks up, not in skipping the price lines); the compiled path is the same algorithm as the interpreter, which stays the
reference (`evaluate`); an invalid tariff compiles but every evaluation raises the interpreter's error.
`node bench/compile-bench.mjs <package | tariff.json> ...` prints the time of each phase of the opening, the size and reload time of the
bytes, and the median and 95th percentile of one change for the interpreter, the compiled tariff and the reloaded one.

## Structure

| File | Role |
|---|---|
| `src/decimal.js` | exact decimals on `BigInt` (section 2.2), `round` |
| `src/lexer.js`, `src/parser.js` | expression text to AST (section 8.2) |
| `src/ast-json.js`, `src/expr.js` | JSON form (section 8.7) to the same AST, with a cache |
| `src/evaluator.js` | operators, paths, functions (sections 8.3 to 8.6) |
| `src/tables.js` | grids and rows tables (section 7) |
| `src/definition-fs.js` | loading from a path or a package directory (Node only) |
| `src/browser.js` | browser-safe entry |
| `src/definition.js` | document loading from an object, includes, effective definition, labels, `valuesFrom` |
| `src/validate.js` | validation (section 15) |
| `src/evaluate.js` | evaluation algorithm, price lines, result (sections 9, 11, 12) |
| `src/conditions.js` | dealer conditions (section 13) |
| `src/agreements.js` | supplier agreements (section 13.1): validation (rule 12), codes, resolution of the advantages line by line, trace |
| `src/conformance.js` | `expect` comparison and case runner (section 14) |
| `src/i18n.js`, `src/countries.js`, `src/languages.js` | language tags and country codes (ISO 639-1 and ISO 3166-1 lists, with their source), the fallback chain, label resolution with catalogues (sections 2.3, 2.7) |
| `src/keys.js`, `src/translations.js` | the keys of the translatable texts, catalogue checks, extract, missing, coverage (section 2.8) |
| `src/icu.js` | message labels: `{path}` and the ICU subset, with `Intl.PluralRules` (section 2.9) |
| `src/markets.js` | markets: checks of `markets`, availability, `hide` / `block` / `warn`, listing (section 3.1) |
| `src/describe.js` | `describe`: the description of an item for a variant and a language (section 2.6) |
| `src/compile.js`, `src/compile-expr.js`, `src/fast-tables.js`, `src/deps.js` | compiled mode: opening, closures for expressions, table indexes, dependency graph (see "Compiled mode") |
| `src/compiled-io.js`, `src/ast-serialize.js`, `src/sha256.js` | serialised compiled tariff, trees in the JSON form of section 8.7, package hash |
| `src/visual-diff.js` | `visualTree` and `diffVisual`: the JSON Patch between the visuals of two results (section 12.2) |
| `src/order.js` | order check (Part 2, sections 3 and 4) |
| `src/verdict.js` | the verdict of `oqf verdict` |
| `src/bench.js` | the price bench of `oqf bench`: bench tables, comparison of prices, common ratio |
| `bin/oqf.js` | command line |
| `scripts/make-manifest.js` | writes `manifest.json` for a fixture package (version and modules of the package) |
| `bench/compile-bench.mjs` | benchmark of the compiled mode against the interpreter |
| `test/` | unit tests; they also run the conformance suite of the specification (`conformance/` of the sibling `spec` repository) and the examples |

The open points of the specification, and the reading this reader chose for each, are kept with the
design notes (`spec/spec/0.1/en/notes/` in the `spec` repository). Where the text is silent, the reader follows the text of the
specification as corrected by the review of 11 November 2026.
