# OQF viewer (single file)

A standalone viewer for [OpenQuote Format](https://openquoteformat.github.io) price lists: **one HTML file**, no server, no install, no
network. Open `dist/oqf-viewer.html` (double-click it, from `file://`), then drop a tariff on it, or try the examples. It is the same
build that the website serves at `viewer/`.

![Landing](docs/landing-light.png)

## What it does

- **Opens** a `tariff.json`, a package **folder** (tariff, manifest, translations, conformance cases, media), a **`.zip`** of a package
  (read with the browser's own `DecompressionStream`; no dependency), or an **https address** (`?url=`), and checks it first.
- **Browses** the catalogue as the market shows it: a tree of ranges, product cards with thumbnails (the package's images, else a
  pictogram drawn from the product's `visual`), the price "from" (the default configuration), option and sub-product badges, breadcrumbs, search across products, options and values, arrow-key navigation.
- **Configures**: a large live picture of the product at the top (drawn from its `visual`, 3D in the 3D build); a step rail with the
  groups of the tariff as steps (a tick when complete); choices of up to 12 values as **tiles** with a picture, a RAL swatch or a pictogram
  (openings, hinge sides, box shapes) and a **price badge** (what choosing it would do to the unit total, computed by the tariff);
  longer lists and colours in a searchable picker (a bottom sheet on a phone, a centred dialog with a mouse), colours as a swatch grid
  split into standard and surcharge; booleans as cards with a toggle; numbers with a stepper, a slider and the unit; components as nested
  sections with add and remove; inline messages, rejected inputs, values set by a parent, and a highlight on what a rule changed.
- **Prices**: a drawing-sheet title block with a main action (copy the configured item, or `onAddToQuote`) with the total excl. tax (it animates and shows the change), status, unit total, quantity, order
  code; price lines with discount codes, net and dealer lines, tax categories; eco-contributions per scheme apart; measures,
  performances, certifications; messages by severity; optional dealer conditions (discount and coefficient per code).
- **Supplier agreements** (Part 1 §13.1): the agreements of a package (`agreements/*.json`, with its `conditions.json`) or loaded from a file, each switched on or off with its state (in force, or why not); a field to add a code (accepted, or refused with the reason: unknown, expired, another product, another dealer or market); a dealer identifier, groups and the advantages the dealer chooses; a **planned order date** (today plus a delay of 30 days by default, adjustable) for which the agreements are priced, with a warning when a promotion ends before it; the purchase price and the advantages applied or refused on each line in the dealer view, and in the customer view the sale price and only the advantages marked visible. The state is in the URL hash (`code=`, `dealer=`, `group=`, `odate=`, `delay=`, `cview=1`). Try the example `supplier-agreements` with the code `AUTOMNE26`.
- **Your own choices** (Part 5 of the draft 0.4): a star marks a product as a favourite; favourites come first in the catalogue. **My settings** gives your own name to the price list, a range or a product, in each language: it shows in the list, the search, the configurator and the price lines, and changes no amount. One file, `dealer-settings.json`, holds them with your sale conditions: save it, load it (or drop it on the page), and give the same one to `oqf print build --settings`, which prints your favourites under your names. The choices are kept in the browser (`localStorage`); an edition found inside a package is used until you make your own. A React host passes `settings` and gets `onSettings(settings)`.
- **Dealer conditions in layers and their restrictions** (Part 1 §13.3, §13.4): the conditions documents of a package (`conditions/*.json`) or loaded from files, each with its layer (supplier, program, dealer), its period and whether it is in force on the planned order date, switched on or off (`off=` in the URL hash). The reader applies their restrictions while it evaluates: a hidden product or value is left out, a blocked one greyed out with its text, a warned one flagged, each with a chip that names the layer that decided it (the strictest wins); a panel lists every restriction of the item. In the dealer view the summary gives the purchase after each layer, and each line its trace (discounts and coefficient of each layer); a layer out of its period makes the reader refuse the whole. Try the example `dealer-conditions`.
- **Tests**: replays every conformance case of the package with the reader and shows pass or fail with the differing paths; one click loads a case in the configurator.
- **Translations**: coverage per language, the texts that fall back, a draft catalogue to translate.
- **JSON**: the configured item, the result or the tariff, to copy or download.
- **Problems**: a check like an IDE's, see below.
- **Two languages, English and French, for the interface itself** (EN | FR switcher in the header, separate from the tariff language selector). Detected from the address (`ui=`, else `lang=`), else the visitor's saved choice, else `navigator.languages`; the tariff language is matched the same way with the format's fallback chain (fr-BE, fr, the tariff's default) and follows when the interface language is switched. A manual choice is saved. The React component takes a `uiLanguage` prop. Texts live in `src/i18n-dict.js` (a test checks that both dictionaries have the same keys); the problems the viewer itself produces are shown in French by `src/i18n-problems.js`.
- Language, market, wording (trade or customer) and description variant selectors; light, dark or automatic theme; the state is in the URL
  hash (`#example=window&product=pvc_1&lang=fr-BE&market=BE&v.width=1500`) so a view can be shared.

| Catalogue | Configurator | Configurator, dark |
|---|---|---|
| ![](docs/catalogue-light.png) | ![](docs/configurator-light.png) | ![](docs/configurator-dark.png) |

| Phone | Phone, price summary | Test cases |
|---|---|---|
| ![](docs/phone-configurator.png) | ![](docs/phone-summary.png) | ![](docs/test-cases.png) |

## Checking a price list when it opens

Every opening runs a full check first, and says what it found:

1. **Files**: `tariff.json` present; every file the tariff names (`include`, `tariff.translations`), every file the manifest lists, every
   `media` path: a missing one is named with the path it was expected at.
2. **JSON syntax**: on a mistake you get the file, the line and the column, an excerpt with a caret, and a message. The position is found
   by the viewer's own scanner, because the messages of `JSON.parse` differ between browsers.
3. **Structure and rules** of the specification (the reader's validation): each error with its file, JSON path, rule (`§15 rule 11`…),
   an explanation and the text concerned. Warnings are kept apart.
4. **Manifest**: what the reference reader refuses is refused here: in every version a hash that differs or a listed file that is
   missing; in a 0.3 package a file that is not listed (before 0.3 it is a warning). In live-folder mode none of them refuses.
   A file that is not listed, or that a system adds (`.DS_Store`, a hidden folder), is never read, in any version and any mode.
5. **A package received from someone else** (Part 0, §8): an unknown version, a module folder that is not declared, a path that leaves
   the package, two zip entries of the same path (or that a system would write to the same file: case, Unicode form, final dots
   and spaces), a symbolic link in a zip, a duplicate JSON member and the limits of the reader
   (`reader/src/limits.js`) are refused, in live-folder mode too. A browser cannot see that a file of a dropped folder is a link.

The **Problems** tab groups them by file, errors first, with counts in the header. An error that blocks says so: the price list cannot be
used until it is fixed. A warning lets you carry on. An unexpected exception is caught and listed there too, with its context; nothing
fails silently and the page never goes blank.

![Problems](docs/problems.png)

## Live folder mode (for people who write tariffs)

**Open a folder (live)** uses the File System Access API (`showDirectoryPicker`: Chrome, Edge; it works from `file://` and from https).
The viewer reads the folder, then watches it: it polls the size and `lastModified` of every file once a second and when the window gets the
focus (and reacts at once where `FileSystemObserver` exists). When a file changes it re-reads the folder, re-validates and re-evaluates,
**keeping the product, the inputs, the language, the market and the scroll position**, and shows a toast such as "Reloaded · 2 files
changed". Errors appear live in the Problems tab; if a file is half written and cannot be parsed, the previous version stays on screen.
The manifest hashes are not checked in this mode ("Dev mode" banner); a button shows the `manifest.json` the folder would need. The last
folder is remembered (IndexedDB) and offered as "Reopen".

Where `showDirectoryPicker` does not exist (Firefox, Safari) the live button is disabled with an explanation, and **Choose a folder
(snapshot)** reads the folder once through `<input webkitdirectory>`; **Reload folder** picks it again, keeping your choices.

## Open by address

`viewer/?url=https://host/path/tariff.json` (or `…/package.zip`) fetches the file in your browser; for a `tariff.json` the viewer also
fetches the files it names (included files, translation catalogues) and `cases.json` beside it. The host must allow it
(`Access-Control-Allow-Origin: *`; GitHub Pages and `raw.githubusercontent.com` do), else the page says so and suggests dropping the file.
Only `https:` addresses are read. This is the only network use, and the Content-Security-Policy of the page allows nothing else
(`connect-src https:`).

## Use it as a React component

```jsx
import { OqfViewer } from '@openquoteformat/viewer-html';          // dist/oqf-viewer-react.js; React and ReactDOM come from you

<OqfViewer
  tariff={tariffJson}                // the parsed tariff.json (or `files`, below)
  files={{ 'translations/fr-BE.json': '…', 'media/a.png': bytes }}   // other files of a package: { path: text | Uint8Array } or a Map
  language="fr-BE" market="BE" product="pvc_1"
  input={{ product: 'pvc_1', values: { width: 1500 } }}               // an explicit configured item (wins over `product`)
  variant="simple" audience="simple" theme="auto"
  plugin3d={undefined}               // an OQF3D plugin; else window.OQF3D when present
  onChange={(item, result) => {}}    // every configuration change: the configured item (input) and the reader's result
  onOpen={(summary) => {}}           // once the tariff is opened and checked
  onAddToQuote={(item, result) => {}} // the main button of the summary ("Add to quote"); without it the button copies the configured item
/>
```

Without `tariff` or `files` it is the standalone page (landing, drop zone, examples). The component injects its style sheet once. The
building blocks are in `src/ui/` (`Catalogue`, `Configurator` with `Field`, `Tile`, `Picker`, `ComponentBox`, `Summary`, `Panels`
with `Cases`, `Translations`, `JsonView`, `Problems`, `View3D`); the design tokens are CSS custom properties at the top of
`src/style.css` (colour, space, shape, type, motion): change them and the whole page follows.

## Optional 3D

If a plugin with the `OQF3D` contract is present (`supports(item)`, `mount(element, item, opts)` returning `{ update, setView, dispose }`,
`thumbnail(item, { width, height })`), the configurator shows a **3D view** (exterior or interior, updated on each change) and the
catalogue cards without an image use generated thumbnails, one at a time, while the pictogram shows. Without it nothing changes. The build
writes `dist/oqf-viewer-3d.html`, with the plugin inlined, when `../../render-3d/dist/oqf-3d-plugin.js` exists: a local demo build, not for publication.

## Build and test

```bash
cd tools/viewer-html
npm install            # esbuild, react, react-dom (dev dependencies; or set OQF_NODE_MODULES to a folder that has them)
node build.mjs         # dist/oqf-viewer.html (≈ 0.6 MB), dist/oqf-viewer-react.js, and dist/oqf-viewer-3d.html when the plugin exists
node --test            # unit tests (zip reader, package assembly, diagnostics, state, URL loading, live folder, pictograms, model…)
node scripts/shot.mjs "example=window&product=pvc_1" out.png [--mobile] [--dark] [--full] [--click selector]   # screenshots with headless Chrome
node scripts/open-package.mjs <package dir> out.png                 # open a local package folder in the built page and screenshot it
node scripts/bench.mjs <package dir>...                             # opening and re-evaluation times, in Node and in the browser bundle
```

The build embeds the examples of the `spec` repository (and the showcase package when it exists). The page contains no external
resource: no CDN, no web font, no analytics. Its Content-Security-Policy allows scripts and styles inline, images from the page, and
`https:` fetches for the open-by-address feature only.

## Limits

- Zip64 and encrypted zips are not read; media are shown for `png`, `jpg`, `gif`, `webp`, `svg`.
- Folder watching by polling reads the file list each second: a package with thousands of files makes that visible.
- The pictograms are drawings from the `visual` of the item (window, door, roller shutter, swing shutter, venetian blind, awning, screen,
  insect screen, garage door, gate, pergola); a product type without one gets a plain frame.
- The simple dealer conditions form takes one discount and one coefficient per code (the reader's `applyConditions` takes a list of discounts); loaded conditions files keep their lists, and when a layer is on, the form is not shown.
- The component is for React 18 or later; the standalone page bundles React 19.
