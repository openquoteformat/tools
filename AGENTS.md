# AGENTS.md: developing the `tools` repository

Read this first if you are an AI coding agent working in this repository.

## Purpose

Reference implementation of the OpenQuote Format (OQF), versions 0.1 to 0.4: a reader/validator/evaluator with the CLI `oqf` (`reader/`), and a local web viewer `oqf-view` (`viewer/`). The reader is written only from the specification text; where the code and the specification differ, the specification (in the `spec` repository) wins and the difference is a bug in one of them.

## Repository map

- `reader/src/`: `browser.js` (browser-safe entry: the API of `index.js` minus anything that needs `node:fs`; `definition-fs.js` holds the file-system loading), `decimal.js` (exact decimals on BigInt), `lexer.js` / `parser.js` / `ast-json.js` / `expr.js` / `evaluator.js` (expressions), `tables.js`, `definition.js` (package loading, effective definition), `validate.js` (spec section 15), `evaluate.js` (evaluation and result), `conditions.js` (dealer conditions), `restrictions.js` (restrictions of the dealer conditions, section 13.3), `conformance.js` (case runner), `order.js` (Part 2), `verdict.js`, `bench.js`, `describe.js` (descriptions with variants), `i18n.js` / `countries.js` / `languages.js` (language tags, country codes, fallback), `keys.js` / `translations.js` (keys and catalogues), `icu.js` (message labels), `markets.js` (markets), `visual-diff.js` (JSON Patch between two visuals), `index.js` (public API).
- `reader/bin/oqf.js`: the CLI. `reader/scripts/make-manifest.js`: writes `manifest.json` of a package. `reader/test/`: unit tests.
- `viewer/src/` (server, page, `public/app.js`), `viewer/bin/oqf-view.js`, `viewer/test/`.
- `viewer-html/`: the standalone single-file viewer (React, bundled by esbuild into `dist/oqf-viewer.html`; the website serves the same file) and the `OqfViewer` React component. Sources in `src/`, tests in `test/`, tools in `scripts/`. See its README.

## Commands

```bash
(cd reader && node --test)     # 698 tests expected to pass
(cd viewer && node --test)     # 26 tests expected to pass
(cd viewer-html && node --test) # 112 tests expected to pass: the single-file viewer (needs esbuild and react only to build, not to test)
```

Both need the sibling repository `../spec` (conformance suite, examples, vocabulary). The reader test `semantic-onrequest.test.js` also uses `../agent-kit` when present (it is skipped otherwise).

## Sibling layout

The three repositories are checked out side by side:

```
openquote-format/
  spec/        specification, schemas, examples, conformance, profiles, guides
  tools/       this repository
  agent-kit/   conversion kit (imports ../tools/reader)
```

Tests reach `../../../spec/...` from `reader/test/` and `../../../../spec/examples` from `viewer/test/`. `agent-kit` imports `tools/reader/src/index.js` and calls `tools/reader/bin/oqf.js`: keep that public API and CLI stable.

## Conventions

- **Zero dependencies** in `reader/` and `viewer/` (Node standard library only). Do not add `dependencies`. No build step. ES modules.
- `print/` is the one tool with dependencies, accepted: `liquidjs`, `markdown-it`, `pdf-lib`, `qrcode-generator` (npm, not vendored). Paged.js is vendored in `print/libs/` with its sha256. OQF packages themselves embed their libraries in `print/libs/` with a sha256 (Part 3 §12).
- **Node 22 or later** (`engines` in both package.json).
- **Decimal arithmetic only** for prices and numbers: use `decimal.js`, never floating point, for anything that reaches a result.
- Evaluation is a pure function of the tariff and the input; the viewer shows the reader's result and does not recompute.
- Comment non-obvious code; keep functions small and the style of the surrounding file.
- The viewer listens on 127.0.0.1 only and loads nothing from the network: keep it so.

## Rules

- English only: code, comments, messages, tests, docs.
- No real supplier or brand names, no names of existing commercial quoting software, no personal paths. Examples and test data are fictitious.
- Every change keeps both test suites green. A behaviour change needs a test; a behaviour that the specification defines needs a conformance fixture in the `spec` repository (`conformance/0.1/`).
- Do not copy code from other implementations; the reader is derived from the specification.
- Licence: AGPL-3.0-only plus commercial (see README). Contributors sign off commits (`Signed-off-by`), see CONTRIBUTING.md.
