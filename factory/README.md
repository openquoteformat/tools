# @openquoteformat/factory

The factory module of **OpenQuote Format 0.3** (Part 4 of the specification, working draft). From an order and a package it writes a **fill plan** (which supplier order forms are needed, which lines each one has, what every box holds and where each value comes from), draws the forms as HTML and as PDF forms with real fields, and **checks** that a PDF says what the plan says.

JavaScript (ES modules), Node 22 or later. The planner (`src/plan.js` and the modules it uses) imports nothing from Node and runs in a browser; the scripts of a package run in a QuickJS (WebAssembly) sandbox; the renderer, the check and the command line are Node only.

## Install

```
cd tools/factory && npm install
```

Dependencies: `quickjs-emscripten` (the sandbox of the scripts), `ajv` (the schemas). The reader and the print module are peers (`@openquoteformat/reader`, `@openquoteformat/print`); the PDF is made by the print chain (Chrome, or Gotenberg), and Poppler (`pdftotext`) is used by the check when it is installed.

## Commands

```
oqf factory plan     <package> <order.json> [--locale en] [--generated-on YYYY-MM-DD] [--documents one|per-form] [--out plan.json]
oqf factory pdf      <package> <order.json> --out <dir> [--engine chrome|gotenberg|paged] [--gotenberg <url>] [--no-plan]
oqf factory check    <package> <order.json> [--pdf file.pdf ...] [--plan plan.json]      # exit code 3 when it fails
oqf factory validate <package>                                                          # rules F1 to F14, exit code 3
```

`oqf factory …` is reached from the reader's `oqf` command (loaded only when you ask for it), or as `oqf-factory …` from this package. Exit codes: 0 ok, 1 usage or failure, 2 the PDF shows visible errors, 3 the check or the validation fails.

- `plan` writes the plan in canonical JSON (RFC 8785) on the standard output, or in `--out`. The cells to complete and the units that no form serves go to the standard error: they are signals for a person, not failures.
- `pdf` writes `<dir>/<document>.html`, `<dir>/<document>.pdf` and `<dir>/plan.json`. The plan is attached to each PDF as `oqf-plan.json` and its hash is written in the keywords, unless `--no-plan`.
- `check` replays the plan and prints the report of Part 4 §11.2 (JSON), the rule of each failure, then `check: OK` or `check: FAILED`. With `--pdf` it reads the pages and the fields of the PDF (the HTML written next to it, with the same name, is read too); with `--plan` it checks a plan that was kept.
- `validate` checks the package alone against the rules of §12 and prints one line for each violation, starting with the number of its rule; it also lists the warnings and the values of a table that have no row (`uncovered`).

Nothing leaves the machine while a form is made: a request that the page of a document makes outside its folder is blocked, `pdf` shows it as an error and `check`, which loads the HTML of each document in Chrome, fails under rule F2 (without Chrome, a document that holds a script fails). Without the HTML of each document nothing is rendered: the report says `resources.rendered: false` and the verdict line says so. Gotenberg cannot cut the network and refuses a document that holds a script. A package that holds a symbolic link is refused before any file is read.

## The check

`checkFactory({ order, pkg, request, plan?, pdf?, html?, limits?, validate?, planner? })` runs the nine steps of §11.1 and returns the report:

| Step | What | Report member |
|---|---|---|
| 1 | the order matches the tariff of the package (F11) and Part 2 §4 | `errors` |
| 2 | the plan is recomputed from `(order, package, request)` and its comparable form (§6.6) must equal that of the plan under check (F9); each script is run twice | `plan` |
| 3 | every cell is rebuilt from its origin; a merged slot is rebuilt by recomputing the cell of each unit of the entry and applying the merge rule of the slot | `origins` |
| 4 | every unit is served or listed in `unserved`; the quantities of a form add up | `coverage` |
| 5 | signals: `todo`, `unserved`, `expr-null` (never fail the check) | `signals` |
| 6 | pages: their number and their size against the plan | `pages` |
| 7 | fields of the PDF: names, types and initial values against the cells | `pdf` |
| 8 | hashes of the files, nothing loaded from outside (F1, F2) | `hashes`, `resources` |
| 9 | visible errors: a failed script, a rejected operation, a cell in error | `errors`, `scripts` |

`violations` lists every failure with its rule (`F1` to `F14`); `validation` holds the result of the rules of the package (`validate`), which the check also runs unless `validate: false`. `ok` is the verdict of §11.3 (the static violations and the units lost in the plan count too).

`validateFactory(dirOrPackage)` is the validator alone: F1 and F2 (hashes, paths, addresses), F3, F4 (shape, unique ids, `follows` that exists and does not loop, version of the tariff), F5 (names that resolve in the products served), F6 (tables, stale rows), F7 (rights against the functions and operations used), F8 to F10 and F14 (forbidden globals, clock and random number, amounts, network, by static analysis), F12 (line rule, slots cited, `design-overflow` read from the tables). F9, F11 and F13 need an order and are checked by `checkFactory`.

## API

- `loadFactoryPackage(dir)`, `makePlan(order, pkg, request)` (synchronous, no scripts), `createPlanner()` (with the QuickJS sandbox), `canonicalJson`, `planHash`: the planner.
- `@openquoteformat/factory/render`: `renderPlan(plan, pkg, { out, engine, attachPlan })`.
- `@openquoteformat/factory/check`: `checkFactory`. `@openquoteformat/factory/rules`: `validateFactory`.

Fictitious test packages are in `test/fixtures`. Tests: `npm test`.
