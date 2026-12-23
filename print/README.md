# @openquoteformat/print

The print renderer of **OpenQuote Format** (Part 3 of the specification, from version 0.2; and Part 5, the documents of a dealer, draft 0.4). From a tariff package and a print model it writes an HTML document where **every amount is asked of the reader** and marked (`data-amount`), turns it into a PDF with the engine you choose, then **checks** that the document says what the tariff says.

JavaScript (ES modules), Node 22 or later. The library (`src/print.js`) imports nothing from Node and runs in a browser with the reader's browser entry; the command line and the PDF engines are Node only.

## Install

```
cd tools/print && npm install
```

Dependencies (accepted for this tool; the reader and the viewer stay at zero dependencies; npm, not vendored): `liquidjs` (templates), `markdown-it` (Markdown pages), `@cantoo/pdf-lib` (a maintained fork of pdf-lib, behind the single module `src/pdfdoc.js`: merging that keeps form fields, PDF form fields), `qrcode-generator` (QR codes). The reader is found as `@openquoteformat/reader`, else as the sibling `tools/reader`, else by the environment variable `OQF_READER`. **Paged.js is vendored** in `libs/` (MIT, with its `sha256` in `libs/libs.json`, checked before every use, never loaded from an address). Needed on the machine, for PDFs and for the check: Chrome or Chromium (set `OQF_CHROME` if it is not found), and `pdftotext` and `pdfinfo` (poppler). Gotenberg is optional and **never started by this tool**.

## Commands

```
oqf print build    <package> [model] [--paper "A4 landscape"] [--out dir] [--language fr] [--images file.json] [--page page.md] [--rights enforce|warn|off]
                   [--scope s] [--product id] [--range id] [--market code] [--tax excl|incl] [--selection file.json]
                   [--settings dealer-settings.json] [--edition edition.json|none] [--conditions conditions.json ...]
oqf print pdf      <dir|file.html> [--engine chrome|gotenberg|paged] [--gotenberg <url>] [--out file.pdf] [--pdfa]
oqf print check    <package> <dir|file.html> [--pdf file.pdf ...] [--language fr] [--settings …] [--edition …] [--conditions …]      # exit code 3 on any gap
oqf print validate <package folder> [--model id]                                       # rules P1 to P9 (Part 3 §15), exit code 3
oqf print fields   <in.pdf> <out.pdf> <page.html> [--no-calc]                          # PDF form fields from {% field %}
oqf print preview  <package> [--port 8200]                                             # live preview of Markdown pages
oqf print engines  [--gotenberg <url>]                                                 # which engines can run here
```

`oqf print …` is reached from the reader's `oqf` command (loaded only when you ask for it), or as `oqf-print …` from this package.

- `build`: with a package folder that has `print/manifest.json`, `model` is the id of a model of that module (the default model when absent). With any other package, `model` is a model folder, or absent for the built-in model `plain`. Writes `<template>.html`, `images/` and `report.json` in `--out`. A **page model** (`pages`, Part 3 §6.5) writes one HTML per Markdown page (each with its own paper: `paper`, or `page`, in its front matter, else the paper of the model) and `pages.json`; the footer `{pagination}` counts the pages of the whole model (a page is taken for one sheet). Fonts and images named by a relative `url()` in a style sheet are copied next to the HTML (and sent to Gotenberg). Every file read follows the language variants of `print/locales/<tag>/` (Part 3 §6.6: `fr-BE`, then `fr`, then the default language, then the base file). `--rights enforce` (default) refuses a template that calls a function whose rights the model does not declare (rule P8); `warn` reports it, `off` ignores it.
- `pdf`: Chrome (DevTools `Page.printToPDF`, `preferCSSPageSize`) is the default engine. Gotenberg needs `--gotenberg <url>` or `GOTENBERG_URL`; a busy server (503) is retried. A folder that holds `pages.json` (a list of `{ "id", "html" }`) is printed page by page and merged, which gives mixed paper formats with every engine.
- `check`: replays every `data-amount` through the reader and compares to the cent; looks for every printed amount in the text of each PDF; reports amounts that sit outside a mark (rule P9), declared `manual` amounts, broken links, page count and sizes, the hashes of `print/` (P3, P5) and visible errors. The report follows Part 3 §13.2. Any gap gives exit code 3.

## The document of a dealer (Part 5, draft 0.4)

A dealer prints a tariff with its favourites, its names, its logo and its **sale prices**, without touching the package:

```
oqf print build demo_shutters --settings dealer-settings.json --out out
oqf print pdf   out/dealer.html --out price-list.pdf
oqf print check demo_shutters out/dealer.html --pdf price-list.pdf --settings dealer-settings.json
```

- The settings file holds the company, the sale conditions and one edition per tariff; `--edition` and `--conditions` give them apart. An edition found inside a package (the module `edition`) is applied; `--edition none` ignores it.
- The built-in model `dealer` is used unless `print.model` of the edition, or the command, names another one. It declares its options (cover, contents, page breaks, texts…) in `models/dealer/settings.json`.
- A sale price is the one that the reader gives from the conditions (Part 1 §13). The purchase price, the discounts and the coefficients are dropped before anything can print them. The check needs the conditions to replay the prices; it writes them nowhere.
- What is not applied is said (`edition` in `report.json`, and on the command line): a signature without the right to it, a missing company, colours changed to stay readable, names that remain in a document without the supplier. A model of the supplier may write its own logo and its own list of products: it ignores the edition for these, and the build says so and ends with the code 2.
- Fixed texts exist in English, French, German and Dutch.

## A minimal `print/` folder

```
demo_shutters/
  manifest.json            every file below with its sha256, "modules": ["print"]
  tariff.json
  print/
    manifest.json          { "print": "0.2", "id": …, "target": { "tariff": "demo_shutters" }, "models": [ … ], "rights": [ … ] }
    models/price-list/settings.json
    models/price-list/main.liquid
    shared/layouts/flow.liquid
```

`main.liquid`:

```liquid
{% layout "layouts/flow" %}
{% block body %}
  <h1>{{ tariff.label }}</h1>
  <p>Shutters {% from product: "vr_alu37" %}</p>
  {% grid product: "vr_alu37", widths: "800-1600", heights: "1000-1500" %}
{% endblock %}
```

Complete examples, valid and invalid, are in `spec/conformance/0.2/print/`.

## Output, CSS variables, contract

- The stable CSS variables of Part 3 §4.3 (`--oqf-text-color`, `--oqf-accent-color`, `--oqf-title-color`, `--oqf-size`, `--oqf-grid-size`, `--oqf-font`, `--oqf-margin-*`…) have French aliases (`--oqf-couleur-texte`, `--oqf-taille-grille`…). The renderer writes its defaults in `:where(:root)` (zero specificity), so any `:root` of a theme wins whatever the order. The margin boxes of `@page` cannot read `:root`: the build resolves the values (`pagevars`).
- `CONTRACT.md` lists every class `oqf-*`, every attribute `data-*` and every inline variable the engine writes (generated from `src/contract.js`; a test fails when the output holds something that is not in it).
- `print/media.json` (or the file named by `media` in `print/manifest.json`) is the media index of §9.2; `variables.json` in a model gives short names for the paths of `{price name}` and is offered to templates as `variables`. `page.named` produces `@page <name>` and `[data-page="<name>"] { page: <name> }`.
- `{price … | + whole bare unit}` (§6.3): `+` writes the sign, `whole` no cents, `bare` the number without the symbol, `unit` the symbol.
- The PDF engines wait for `window.oqfReady === true` (polling, 30 s at most, `OQF_READY_TIMEOUT` in ms); a page that does not define it is ready at once.
- `--pdfa` refuses a document with `calc` or a script before it is rendered. It does not claim that the PDF is a complete PDF/A file (no colour profile, no XMP). A `calc` field needs the right `pdf.script` (P8).
- `build` writes `report.json`: `package`, `model`, `paper`, `amounts`, `images` (`placed`, `distinct`, `missing`), `errors`, `pages[]`. `check` writes `check.json` with `ok`, and reports `pages.mismatch`, `resources.remote`, `raw_ids`, `broken_text` (`undefined`, `NaN`, `[object Object]` in the visible text), `hashes.checked`; any of them makes the verdict fail. An identifier inside the address of a link is not a raw id. `warnings` lists the sentences that give a customer no price ("computed by a formula", "variable supplement"); they do not fail the check.

## Options

- `show.contents` (Part 3 §4.1) shows or hides the table of contents of the built-in models; `show.toc` is still read as a deprecated alias (either one set to `false` hides it).

- What a template receives (Part 3 §5.5): `tariff` (no price), `lang`, `market`, `tax`, `paper` (`token`, `size`, `orientation`, `css`), `model`, `scope`, `settings`, `layout` (= `settings.layout`), `theme`, `show`, `footer`, `header`, `logo`, `format`, `report` (`report.errors`), and `data`. Markdown pages also get `page` and `meta` (their front matter).
- `data`: the JSON files of `print/data/` and of `data/` in the model folder (the model wins) are offered as `data.<file name>`: the spec tables for the filters `matrix`, `cell` and `price_text` (`{{ data.spec | matrix }}`). They are files of the package like the others (hashed).
- `{% example %}` and `{% price %}` take `components: "front_wheel.rim=carbon"` (the choices made inside the components of a composite product); `example` shows one row per component so that the rows add up to the total. A component row carries `data-component`, the check replays it.
- A surcharge that is a difference of two totals (a negative one, or one carried by another line) carries `data-versus`: the input it is compared with; the check evaluates both and subtracts. `from` and `minimum` mark the unit total (no `data-line`), the quantity the check replays.
- Prices and options (Part 3 §7.3.1): the cells of `grid` are base prices, and a cell is empty only when no choice makes the article; `price: "total"` asks for unit totals. `price: "base"` gives the base price of a product alone, with or without a table. A supplement counts from the base price; a value that does not apply in the configuration shown is never "included". When no single supplement can be given (a formula without its configuration, or a choice that changes the base price), the value is written "article from" and the smallest price of an article that has it. `from` and `minimum` print the smallest price of an article that can be made, or an error when it cannot be found safely.
- `[name values]` calls a page layout (`print/shared/layouts/name.liquid`) like `[layout name values]`; `layout: name` in a front matter wraps the page in the layout (its `body` block, else `content`, else the first). `{price product.base width=1200 height=1500}` (also `largeur=`, `hauteur=`, `w1200 h1500`).

- Templates are looked for in the model folder, the folders of its `extends` chain, `print/shared/`, then `print/`, then the built-in models (`models/`). `extends` is a path relative to `print/`.
- `settings.json` (Part 3 §4): `theme` (CSS variables `--oqf-*`), `css`, `show`, `footer`, `paper`, `logo`, `images`, `defaultInput`, `format` (`thousands`, `euro_space`).
- The default style is `shared/oqf-print.css` (classes `oqf-*`, variables `--oqf-*`); a supplier adds a class with `class: "house"` and its own style sheet.
- Function names are English; the French names are aliases generated from `functions.json`, so `{% prix produit: "vr_alu37", largeur: 1200 %}` and `{% price product: "vr_alu37", width: 1200 %}` give the same output. `functions.json` is the single source of the names, parameters, rights and examples; the copy in this package equals `spec/print/0.2/functions.json` (a test checks it).
- Numbers: French uses U+202F for thousands, a decimal comma and a no-break space before `€`; the other languages use `,` and `.`.

## PDF engines: the tested capabilities

One document that uses every capability is printed by each engine, and one test per capability checks the PDF (`test/engines.test.js`). An engine that is not installed is skipped cleanly (Gotenberg: set `GOTENBERG_URL`; the tests never start or stop it).

| Capability | Chrome | Gotenberg | Paged.js, then Chrome |
|---|---|---|---|
| Mixed paper formats and named pages | yes | yes | **no**: every page takes the first size. Gap filled by a series of documents merged (`pages.json`, tested for every engine) |
| Table of contents with page numbers | yes (two passes) | yes (two passes) | yes, in **one pass** (`target-counter`) |
| Running headers and footers (margin boxes) | yes | yes | yes |
| "page n / N" | yes | yes | yes |
| Long tables, header row repeated | yes | yes | **no** (known limit of Paged.js 0.4.3) |
| Images | yes | yes | yes |
| Internal links | yes | yes | yes |
| QR code (vector) | yes | yes | yes |
| PDF form fields and calculations | yes (post-processing with @cantoo/pdf-lib, the same for every engine; boxes, radios and lists can be pre-set (`checked`, `selected`), any field read-only, `fontSize`: one line 10 pt by default, several lines automatic up to 9 pt, a character the font cannot draw is an error) | yes | yes |
| Fonts (embedded, accents and symbols extracted) | yes | yes | yes |
| Series of documents merged | yes | yes | yes |

The two gaps of Paged.js are kept as `todo` tests: they run, and tell when Paged.js fixes them. On the price list of the `showcase` example (546 amounts), the three engines found every amount in the PDF text; Paged.js cut the same document into 8 pages instead of 7 (its own pagination). **Paged.js is worth using only to get a table of contents in one pass or when `target-counter` is needed; Chrome stays the default.**

## Network and files: a package is not trusted

A page may hold a script (Part 3 §2.3). While a document is rendered, Chrome is cut from the network (no name resolved, dead proxy, loopback included, no WebRTC UDP) and every request is intercepted: only `data:`, `blob:`, `about:` and the files of the folder of the document pass. A refused request is an error: `pdf` lists it (`P2  blocked request`, exit code 2), `check` and `validate` fail with rule P2, and `renderPdf` / `renderSeries` return it as `blocked`; `blockedRequests(html)` gives the list without printing. `check` therefore needs Chrome for a document that holds a script. Gotenberg cannot be cut from here: it is refused a document with a script, an `on…` attribute, a frame, a redirection or an address outside the folder, and what it gets carries a Content-Security-Policy. While the HTML is made, nothing outside the folder of the package is read (templates, settings, style sheets, fonts, media index, data, symbolic links): rule P2. In the PDF, the only scripts are those of the calculations of §11.3 (checked grammar; rights `forms.fill` and `pdf.script`); a `javascript:`, `vbscript:` or `data:` link is refused. A relative, `file:`, `ftp:` or `launch:` link never leaves in a PDF: it is removed, with a warning. A tariff that is not in euros is not printed (rule P7).

## Rendering the examples

```
node bin/render-examples.mjs <output> [--engines chrome,gotenberg,paged] [--languages en,fr] [--examples dir] [--gotenberg url] [--only package] [--model id] [--rights enforce|warn|off] [--work dir] [--forbidden terms.txt]
```

The gallery is searched for a personal path, the name of an AI tool and the terms of `--forbidden` (a hit fails the run); `summary.json` holds relative paths only.

Without `--languages`, every language of the package's tariff is rendered (not just `en,fr`). The work folder is a unique temporary folder, so two runs at the same time are safe if each has its own `<output>`.

Renders every `print/` found in `../spec/examples` (each model × language × engine) with the official build (fonts, language variants, Markdown pages, form fields), runs `check` on every part, and writes `<output>/<package>/<model>.<language>.<engine>.pdf` and `.png` (first page) and a JSON summary (stdout and `<output>/summary.json`); exit code 3 when a check fails.

## Tests

```
npm test        # node --test --test-concurrency=2 test/
```

The tests need the sibling `spec/` checkout (examples, `functions.json`, conformance suite) and skip cleanly without it. Chrome, Gotenberg and poppler are optional for the tests that need them.

## Licence

AGPL-3.0-only, with the same commercial licence note as the reader (see `../COMMERCIAL-LICENSE.md`). Paged.js is MIT (`libs/pagedjs-LICENSE.md`).
