# OpenQuote Format tools

Reference software for the **OpenQuote Format (OQF)**, an open format that describes configurable products and their prices.

This repository is one of the repositories of the project:

| Repository | Content |
|---|---|
| [spec](https://github.com/openquoteformat/spec) | The specification, JSON Schemas, examples, conformance suite, profiles, guides |
| **tools** (this one) | The reference reader and CLI `oqf`, printing, supplier order forms, and the viewers |
| [agent-kit](https://github.com/openquoteformat/agent-kit) | A kit that lets an AI agent convert a supplier's tariff to an OQF package and prove the result |
| [render-3d](https://github.com/openquoteformat/render-3d) | 3D previews of windows, doors, shutters, screens, pergolas and gates from a configured item |
| [openquoteformat.github.io](https://github.com/openquoteformat/openquoteformat.github.io) | The website [openquoteformat.org](https://openquoteformat.org) |

## Layout

| Path | What it is |
|---|---|
| [reader/](reader/) | `@openquoteformat/reader`: validates a tariff, evaluates a configuration, runs conformance cases, checks orders, runs a price bench. CLI `oqf`. JavaScript (ES modules), **no dependency**, Node 22 or later |
| [viewer/](viewer/) | `@openquoteformat/viewer`: a local web page (CLI `oqf-view`) to try a tariff, see the price, and build a price bench. No dependency, nothing loaded from the network |
| [viewer-html/](viewer-html/) | `@openquoteformat/viewer-html`: the viewer and configurator of the [website](https://openquoteformat.org/viewer/), one HTML file that works offline; favourites, names and settings of a dealer |
| [print/](print/) | `@openquoteformat/print`: price lists, product sheets and catalogues as PDF, with a check that asks the reader for every printed amount again; the documents of a dealer (draft 0.4). Command `oqf print` |
| [factory/](factory/) | `@openquoteformat/factory`: the order forms of a supplier, filled from an order, as PDF forms (draft 0.3). Command `oqf factory` |

The tools read the versions 0.1, 0.2 and the drafts 0.3 and 0.4 of the format.

## Quick start

The tests and the examples need the sibling `spec` repository checked out next to this one (`../spec`).

```bash
git clone https://github.com/openquoteformat/spec
git clone https://github.com/openquoteformat/tools
cd tools/reader
node bin/oqf.js validate ../../spec/examples/pergola/tariff.json
node bin/oqf.js test ../../spec/examples/pergola/tariff.json ../../spec/examples/pergola/cases.json
node ../viewer/bin/oqf-view.js ../../spec/examples/pergola/tariff.json    # then open the address it prints
```

See [reader/README.md](reader/README.md) and [viewer/README.md](viewer/README.md) for every command.

## Tests

```bash
(cd reader && node --test)     # unit tests + the conformance suite and the examples of ../spec
(cd viewer && node --test)
(cd viewer-html && node --test)
(cd print && npm install && node --test)      # needs Chrome, Chromium or Edge, and poppler
(cd factory && npm install && node --test)
```

## Licence

Dual licence: **AGPL-3.0-only** ([LICENSE](LICENSE)) and a **commercial licence** for organisations that want to use the code in closed-source products or services without the AGPL obligations ([COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)). Personal use and small open-source projects stay free under the AGPL. Contributions require a `Signed-off-by` line, see [CONTRIBUTING.md](CONTRIBUTING.md).

The OpenQuote Format specification itself is separate and free to implement (see the `spec` repository).

For AI coding agents: read [AGENTS.md](AGENTS.md).
