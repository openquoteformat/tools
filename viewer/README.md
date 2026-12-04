# OpenQuote Format viewer

A small local web page to **see** whether a converted tariff is right: pick a product, enter values, add
sub-products, and watch the options, the messages and the price change. It also feeds a **price bench**: type the
price the supplier expects for the configuration on screen, and it is saved as a conformance case that can be
replayed (`node ../reader/bin/oqf.js test <tariff> <bench file>`).

JavaScript (ES modules), Node 22 or later, **no dependency**, no build step, nothing loaded from the network. The
evaluation is done on the server by the reference reader (`../reader/`, not modified); the page posts the input and
redraws from the answer.

## Run

```
node bin/oqf-view.js <tariff file or package directory> [--port 4173] [--bench <file>] [--tolerance <n>]
```

It prints the URL (`http://127.0.0.1:4173/`). The server listens on `127.0.0.1` only and refuses any other `Host`.
Edit the tariff on disk, then press "Reload tariff" in the page. Stop it with Ctrl+C.

```
node --test        # tests of the viewer (starts the server on port 0)
```

## The page

- **Left**: product, stage (`quote` / `order`), quantity, language (any tag, with the tariff's languages offered; a line says how many texts fall back to another language), market (any country code, with the tariff's markets offered; the lists of products and ranges follow it: `hide` removes, `block` and `warn` are flagged), trade or customer wording of the labels,
  the properties in effective order (grouped as the tariff groups them; hidden ones on request), and the components
  (products in products, at any depth, one entry per position when the component has positions). Components placed
  by the user have "add" and "remove"; components present by rule of the tariff have neither.
- The page keeps only your **explicit inputs** and never rewrites them. What is shown is the value of the result,
  with its origin (`input`, `default`, `bound`, `none`). "reset" removes the input of a property. Inputs the reader
  rejected or ignored are shown as such. A `bound` value is locked by the parent.
- **Right**: status, messages, price lines (net and dealer-only lines are marked), the lines and unit total of each
  instance under its component, unit total, total, order code; buttons to copy the input and the result as JSON.
- **Catalogue**: the ranges of the tariff as a tree (a range holds products or sub-ranges, with its `display` hint); a click on a product starts a fresh configuration of it.
- **Description**: a selector (`default`, `simple`, `detailed`, `factory`, `supplier`) chooses the variant of the descriptions (product, properties, values, components, ranges), asked from the reader's `describe`; `false` shows nothing, an absent variant shows `default`.
- **Measures, eco, tax**: each item shows its `measures` (own value and total, with the unit), its eco-contribution per scheme in a table apart from the totals (with the tax category), and the lines carry their `scheme` and `taxCategory`.
- **Performances and certifications**: each item shows its own `performances` in a table (label, value with its unit, standard; "not stated" when the value is `null`) and its applicable `certifications` as badges (the logo when the tariff gives an image, else the scheme; reference, level and validity in the tooltip). The certificates of the supplier are shown in the banner.
- **Banner**: tariff id, version, supplier, outcome of the validation. An invalid tariff is not evaluated.

## The price bench

Type the expected supplier price (a dot or a comma), a source (free text, such as "price list p. 12") and a name,
then "Add to bench". Only a configuration whose status is `ok` can be added. The case is appended to the bench file
(default `bench.json` in the current directory, created at the first addition):

```json
{ "oqf": "0.1",
  "cases": [
    { "id": "default-pergola", "description": "Default pergola",
      "input": { "product": "bioclim_px" },
      "expect": { "status": "ok", "unitTotal": "8310.00" },
      "x-source": "price list p. 12" } ] }
```

The ids are unique (made from the name, else `case-<n>`). The list below the form is computed with `runBench` of
the reader (`--tolerance` is the absolute tolerance on the price, default 0): PASS or FAIL, expected, obtained,
gap, ratio, problems, and the note "every failing price is the expected price x r" when it applies. Click a case to
load its input in the form; "Delete" removes it from the file. The bench file is read again at every display, so
it may be edited by hand.

## Limits

- Bounds (`min`, `max`, `step`) are shown only when the tariff writes them as numbers; a bound given as an
  expression is not shown (the `out-of-range` message still appears).
- The quantity of a component instance cannot be set in the page (the input format allows it).
- A component whose `visibleWhen` is not true has no instance: "add" then has no visible effect.
- The input of a component placed by the user is matched to the result by order: the instance `j` of the result is
  the `j`-th entry of the input whose product is accepted, within `max`.
- The page is meant for one person on one machine: no login, no concurrent-edit protection of the bench file.
