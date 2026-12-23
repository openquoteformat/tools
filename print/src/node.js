// node.js: Node helper. Opens an OQF package, creates a LiquidJS, installs the functions and renders templates.
// (src/print.js stays identical in the browser.)
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { Liquid } from 'liquidjs';
import { install, createPages, templateData } from './print.js';
import { insideFolder } from './sandbox.js';

const require = createRequire(import.meta.url);
let markdownIt = null; try { markdownIt = require('markdown-it'); } catch { /* Markdown pages unavailable */ }
let qrLib = null; try { qrLib = require('qrcode-generator'); } catch { /* QR codes unavailable: the tag says so */ }

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Loads the reader: OQF_READER (path to its index.js), else the package `@openquoteformat/reader`, else the sibling `tools/reader`. */
export async function loadReader() {
  if (process.env.OQF_READER) return import(pathToFileURL(path.resolve(process.env.OQF_READER)).href);
  try { return await import('@openquoteformat/reader'); } catch { /* not installed as a package */ }
  const sibling = path.join(HERE, '../../reader/src/index.js');
  if (fs.existsSync(sibling)) return import(pathToFileURL(sibling).href);
  throw new Error('the OQF reader was not found: install @openquoteformat/reader or set OQF_READER');
}

/**
 * Opens a package and prepares rendering.
 * @param {string} packageDir a tariff package directory or a tariff.json file
 * @param {object} [options] options of `install` (mode, classes, extensions, language...) + `liquid` (LiquidJS options) + `packages` (extra packages by key)
 */
export async function open(packageDir, options = {}) {
  const reader = await loadReader();
  const pkg = options.pkg ?? reader.loadTariff(packageDir);
  const others = {};
  for (const [k, d] of Object.entries(options.otherPackages ?? {})) others[k] = reader.loadTariff(d);
  const liquid = new Liquid({ renderLimit: 180000, memoryLimit: 2.5e8, parseLimit: 2e7, ...(options.liquid ?? {}) }); // no automatic escaping: our functions escape themselves. Limits of §5.1: at least 30 s of rendering is recommended (the smallest prices are computed during it), so 180 s, 250 MB, 20 M characters of template
  // a file named in a template (image, img) that exists in the package folder is addressed as images/<name> (`oqf print build` also copies it)
  const baseDir = fs.existsSync(packageDir) && fs.statSync(packageDir).isDirectory() ? packageDir : path.dirname(packageDir);
  const localImage = options.localImage ?? ((name) => (fs.existsSync(path.join(baseDir, name)) && insideFolder(baseDir, path.join(baseDir, name)) && fs.statSync(path.join(baseDir, name)).isFile() ? 'images/' + path.basename(name) : null));
  const api = install(liquid, pkg, { qrcode: qrLib, ...options, localImage, packages: others, reader: options.evaluator ?? reader });
  api.liquid = liquid;
  liquid.options.globals = { ...(liquid.options.globals ?? {}), tariff: templateData(api) };
  const pages = markdownIt ? createPages(api, { markdownit: markdownIt }) : null;
  /** Renders a template text with variables. */
  const render = (template, variables = {}) => liquid.parseAndRender(template, variables);
  return { liquid, pkg, reader, api, render, pages };
}
