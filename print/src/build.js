// build.js: `oqf print build` = package + print model -> HTML + images + report. Computes no price (the reader does).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, loadReader } from './node.js';
import { rightsViolations } from './validate.js';
import { assertPrintableCurrency } from './currency.js';
import { readingGuard, outsideError } from './sandbox.js';
import { readFieldSpecs } from './fields.js';
import { assertFieldSpec, missingFieldRights } from './fieldspec.js';
import { configureFormat, paperFormat } from './print.js';
import { pageVars, normaliseTheme } from './theme.js';
import { dealerCharge, prepareEdition, namesToFind, namesLeft } from './edition.js';
import { optionValues, optionProblems } from './options.js';
import { brandColors } from './colors.js';
import { dealerWords } from './strings.js';

const paragraphs = (x) => String(x ?? '').split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(HERE, '..');
export const BUILTIN_MODELS = path.join(ROOT, 'models');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
/** settings.json of a model, its theme with the stable names of the variables (§4.3). */
const readSettings = (p) => { const s = readJson(p); if (s.theme) s.theme = normaliseTheme(s.theme); return s; };
/** Deep merge: b wins, arrays are replaced. */
const merge = (a, b) => (b === undefined ? a : a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b) ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, merge(a[k], b[k])])) : b);

/** The folder of a model: a directory with settings.json, or a settings file. */
const settingsFile = (model) => (fs.statSync(model).isDirectory() ? path.join(model, 'settings.json') : model);

/** Reads settings.json of a model and its parents (`extends`: a built-in name, a sibling in models/, or a relative path). */
export function loadSettings(model, guard) {
  const file = settingsFile(path.resolve(model)), dir = path.dirname(file);
  // what a model may name: its own folder, the folders next to it (`extends`), the built-in models
  const own = guard ?? readingGuard([path.dirname(dir), BUILTIN_MODELS]);
  const s = readSettings(own.file(file));
  const css = (s.css ?? []).map((c) => path.resolve(dir, c));
  if (!s.extends) return { ...s, _dirs: [dir], _css: css };
  const parentDir = [path.resolve(dir, s.extends), path.join(path.dirname(dir), s.extends), path.join(BUILTIN_MODELS, s.extends)].find((d) => fs.existsSync(path.join(d, 'settings.json')));
  if (!parentDir) throw new Error(`extends "${s.extends}" not found (looked next to the model and in the built-in models)`);
  own.file(path.join(parentDir, 'settings.json'));
  const p = loadSettings(parentDir);
  return { ...merge(p, s), _dirs: [dir, ...p._dirs], _css: [...p._css, ...css] };
}

/**
 * Language variants (Part 3 §6.6): `variantOf(file)` gives the file to read for a path of print/: `print/locales/<tag>/<path>` for each tag of the
 * fallback chain of the language (fr-BE, fr, then the default language), then the base file. Any file of print/ can have variants.
 */
export async function variantResolver(printDir, language, defaultLocale) {
  const reader = await loadReader(), chain = language ? reader.fallbackChain(language, defaultLocale ?? language) : [];
  const dirs = fs.existsSync(path.join(printDir, 'locales')) ? fs.readdirSync(path.join(printDir, 'locales')) : [];
  return (file) => {
    const rel = path.relative(printDir, file);
    if (!dirs.length || rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep)[0] === 'locales') return file;
    for (const tag of chain) { const d = dirs.find((x) => x.toLowerCase() === String(tag).toLowerCase()); if (d) { const f = path.join(printDir, 'locales', d, rel); if (fs.existsSync(f)) return f; } }
    return file;
  };
}

/** True when `pkg` is a package folder that carries a print module (print/manifest.json). */
export const hasPrintModule = (pkg) => fs.existsSync(path.join(pkg, 'print', 'manifest.json'));

/**
 * Settings of a model of the print module of a package (Part 3 §2 to §4): the model is found by its `path` in print/manifest.json,
 * `extends` is a path relative to print/, templates are looked for in the model, then in shared/, then in print/.
 * @returns {object} settings in the form `loadSettings` returns, plus `_manifest` and `_model`
 */
export function loadPrintModel(pkgDir, id, { variant = (f) => f, guard = readingGuard([pkgDir]) } = {}) {
  const printDir = path.join(pkgDir, 'print'), manifest = readJson(guard.file(path.join(printDir, 'manifest.json')));
  const model = id ? manifest.models.find((m) => m.id === id) : manifest.models.find((m) => m.default) ?? manifest.models[0];
  if (!model) throw new Error(`model "${id}" is not in print/manifest.json (${manifest.models.map((m) => m.id).join(', ')})`);
  const modelDir = path.join(printDir, model.path), file = path.join(modelDir, model.settings ?? 'settings.json');
  const chain = [], seen = new Set();
  for (let f = file; f; ) { // the chain of `extends`, child first; a loop is refused (rule P6)
    if (seen.has(f)) throw new Error('loop in extends (rule P6)');
    seen.add(f); const s = readSettings(guard.file(variant(guard.file(f)))); chain.push({ s, dir: path.dirname(f) });
    f = s.extends ? path.join(printDir, s.extends) : null;
  }
  let merged = {}; const css = [];
  for (const { s, dir } of [...chain].reverse()) { merged = merge(merged, s); css.push(...(s.css ?? []).map((c) => path.resolve(dir, c))); }
  const shared = path.join(printDir, 'shared'), theme = path.join(shared, 'theme.css');
  const paper = model.page?.size ? `${model.page.size} ${model.page.orientation ?? 'portrait'}` : manifest.page?.size ? `${manifest.page.size} ${manifest.page.orientation ?? 'portrait'}` : merged.paper;
  return { ...merged, default_input: merged.default_input ?? merged.defaultInput, paper: paper ?? 'A4 portrait', template: model.template, _dirs: [modelDir, ...chain.slice(1).map((c) => c.dir), shared, printDir], _css: [...(fs.existsSync(theme) ? [theme] : []), ...css], _manifest: manifest, _model: model, _print: printDir };
}

/** Relative addresses of a style sheet (`url(fonts/a.woff2)`): those that stay inside the package (no scheme, no `..`, no `data:`). */
const relativeUrls = (css) => [...css.matchAll(/url\(\s*(["']?)([^)"']+)\1\s*\)/g)].map((m) => m[2].trim()).filter((u) => !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(u) && !u.split(/[\\/]/).includes('..'));

/** The documents of a dealer for a package (Part 5), prepared; null when there is none, or when `edition` is false. The edition inside a package given to somebody is used when the caller gives none. */
export async function dealerOf({ pkgPath, edition, settings, conditions, company, date }) {
  if (edition === false) return null;
  const reader = await loadReader(), folder = fs.existsSync(pkgPath) && fs.statSync(pkgPath).isDirectory();
  let inside = null;
  if (folder && fs.existsSync(path.join(pkgPath, reader.EDITION_FILE))) {
    const paths = fs.readdirSync(pkgPath, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(pkgPath, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/'));
    const g = reader.packageEdition({ manifest: readJson(path.join(pkgPath, 'manifest.json')), paths, read: (p) => readJson(path.join(pkgPath, p)) });
    if (g.problems.length) throw new Error(`rule ${g.problems[0].rule}: ${g.problems[0].path}: ${g.problems[0].message}`);
    inside = g.edition;
  }
  if (!edition && !settings && !inside) return null;
  const pkg = reader.loadTariff(pkgPath), own = settings?.editions?.[pkg.document.tariff.id];
  return { pkg, ...prepareEdition({ edition: edition ?? own ?? inside ?? undefined, settings, conditions, company, pkg, reader, date, contentSha256: reader.tariffContentSha256(pkgPath) }) };
}

/** The names of the options and values left out of the products printed, for the sentence of rule E5. */
function omittedNames(api, dealer) {
  const T = api.tariff, out = new Set();
  for (const pid of dealer.products) for (const pr of T.def(pid).properties) {
    if (dealer.marks.omits(pid, pr.id)) out.add(T.lib(pr.label));
    else if (pr.type === 'choice') for (const v of T.valuesOf(pr)) if (dealer.marks.omits(pid, pr.id, v.id)) out.add(`${T.lib(pr.label)}: ${v.label}`);
  }
  return [...out];
}

/** The paper of a Markdown page: its front matter `paper`, else `page` (a named page of the manifest, or a paper token), else the paper of the model. */
function pagePaper(meta, modelPaper, manifest) {
  if (meta.paper) return meta.paper;
  if (meta.page) return manifest?.page?.named?.[meta.page] ?? meta.page;
  return modelPaper;
}

/**
 * Builds the HTML of a print model for a package.
 * A flow model (`template`) gives one HTML file. A page model (`pages`, Part 3 §6.5) gives one HTML file per Markdown page, each with its own
 * paper, listed in `pages.json` (the series that `oqf print pdf` converts apart and merges). The language variants of print/locales/ are used for
 * every file read (§6.6). Fonts and images that the style sheets name with a relative `url()` are copied next to the HTML.
 * @param {object} o { package, model, paper, out, language, scope, product, range, market, tax, selection (what is chosen, §5.5: `scope`, a product id, a range id, a market, `excl`|`incl`, an input as JSON text or a file), images (overrides settings.images), page (a .md file overriding settings.template),
 *   edition, settings, conditions, company, date: the documents of a dealer (Part 5): its edition for this tariff, else its settings file, which holds them all; `edition: false` prints the package as the supplier made it, even when somebody added an edition to it,
 *   rights: 'enforce' (default: a template that calls a function the model has no right for is refused, rule P8) | 'warn' | 'off' }
 * @returns {Promise<{ html: string, report: object, settings: object, paper: object, file: string, parts: object[] }>} `html` and `file` are those of the first part
 */
export async function build({ package: pkgPath, model, paper, out, language, images: imagesOverride, page, rights: rightsMode = 'enforce', scope: scopeOpt, product: productOpt, range: rangeOpt, market: marketOpt, tax: taxOpt, selection: selectionOpt, liquid: liquidOptions, edition: editionOpt, settings: dealerSettings, conditions, company, date = new Date().toLocaleDateString('sv-SE') }) {
  const dealer = await dealerOf({ pkgPath, edition: editionOpt, settings: dealerSettings, conditions, company, date });
  if (dealer) { // the choices of the edition; what the caller asks for wins
    language ??= dealer.edition.print?.language ?? dealer.pkg.document.tariff.defaultLanguage; // never the language of the built-in model
    model ??= dealer.edition.print?.model;
    const own = fs.existsSync(pkgPath) && fs.statSync(pkgPath).isDirectory() && hasPrintModule(pkgPath) && readJson(path.join(pkgPath, 'print', 'manifest.json')).models.some((m) => m.id === model);
    if (!own && !(model && fs.existsSync(model))) { // a model of the package, else one of the program (Part 5 §3.3)
      const mine = model && /^[\w-]+$/.test(model) && fs.existsSync(path.join(BUILTIN_MODELS, model, 'settings.json')) ? model : 'dealer';
      if (model && mine !== model) dealer.notes.push({ code: 'model', message: `the print model "${model}" is unknown: the model "dealer" is used` });
      model = path.join(BUILTIN_MODELS, mine);
    }
  }
  const pkgFolder = fs.existsSync(pkgPath) && fs.statSync(pkgPath).isDirectory() ? path.resolve(pkgPath) : null;
  const isModule = pkgFolder && hasPrintModule(pkgFolder) && !(model && fs.existsSync(model));
  const printDir = isModule ? path.join(pkgFolder, 'print') : null;
  const pkgDir = fs.existsSync(pkgPath) && fs.statSync(pkgPath).isDirectory() ? path.resolve(pkgPath) : path.dirname(path.resolve(pkgPath));
  const guard = readingGuard([pkgDir, BUILTIN_MODELS, path.join(ROOT, 'shared')]); // rule P2: nothing else is read
  const manifest0 = isModule ? readJson(guard.file(path.join(printDir, 'manifest.json'))) : null;
  const lang0 = language ?? manifest0?.defaultLocale;
  const variant = isModule ? await variantResolver(printDir, lang0, manifest0.defaultLocale) : (f) => f;
  const read = (f) => fs.readFileSync(guard.file(variant(f)), 'utf8'), json = (f) => JSON.parse(read(f));
  const isFile = (f) => fs.existsSync(f) && fs.statSync(f).isFile();
  // `model` is a model folder (a free-standing model), or the id of a model of the print module of the package, or absent (its default model)
  const settings = isModule ? loadPrintModel(pkgFolder, model, { variant, guard }) : loadSettings(model ?? path.join(BUILTIN_MODELS, 'plain'));
  if (!isModule) guard.roots.push(...settings._dirs); // a model folder that the caller chose
  const pap = paperFormat(paper ?? settings.paper ?? 'A4 portrait');
  // rule P6: a `paper` asked by the user is one of the papers offered (`page.formats`, the model over the manifest)
  const offered = isModule ? { ...(manifest0.page ?? {}), ...(settings._model.page ?? {}) }.formats : null;
  if (paper && offered?.length && !offered.map((t) => paperFormat(t).token).includes(pap.token)) throw new Error(`rule P6: the paper ${pap.token} is not in page.formats [${offered.join(', ')}]`);
  fs.mkdirSync(path.join(out, 'images'), { recursive: true });
  // rule P8: a model has only the rights it declares
  if (isModule && rightsMode !== 'off') {
    const bad = rightsViolations(pkgFolder, settings._model.id);
    if (bad.length && rightsMode === 'enforce') throw new Error(`rule P8: ${bad.map((x) => `${x.path}: ${x.message}`).join('; ')}`);
  }
  // 1. images: model folders, then package media, then the media library; every used image is COPIED into out/images (relative addresses)
  const copied = new Map();
  const copy = (src, name) => { if (!copied.has(src)) { const n = name ?? path.basename(src); copied.set(src, n); fs.copyFileSync(src, path.join(out, 'images', n)); } return 'images/' + copied.get(src); };
  const imageDirs = [...settings._dirs.map((d) => path.join(d, 'images')), path.join(pkgDir, 'print', 'images'), path.join(pkgDir, 'media'), pkgDir]; // a file of print/images/ (§9.3), then a path of the package
  const localImage = (name) => {
    if (path.isAbsolute(name)) { guard.refused.push(name); return null; }
    for (const d of imageDirs) { const f = variant(path.join(d, name)); if (isFile(f)) return guard.check(f) ? copy(f, path.basename(name)) : null; }
    return null;
  };
  // the media index (§9.2): print/media.json, or the file that `media` of the manifest names; `file` is a path of the package. (A free-standing model may name its own index in `media`.)
  let media;
  if (isModule && manifest0.media) guard.file(path.join(printDir, manifest0.media));
  const indexFile = isModule ? [manifest0.media ? path.join(printDir, manifest0.media) : null, path.join(printDir, 'media.json')].filter(Boolean).map(variant).find(fs.existsSync) : settings.media ? path.resolve(settings._dirs[0], settings.media) : null;
  if (indexFile) {
    const index = JSON.parse(fs.readFileSync(guard.file(indexFile), 'utf8')), base = isModule ? pkgFolder : path.dirname(indexFile);
    // the name of the copy comes from the id: no separator of it may lead outside images/
    media = { images: index.images, give: (e) => copy(guard.file(path.resolve(base, e.path ?? e.file)), `${e.id}${path.extname(e.file)}`.replace(/[\\/]/g, '-')) };
  }
  // variables.json of the model (and of the models it extends): short names of paths for `{price radio}` (§6.3), offered to the templates as `variables`
  const variables = {};
  for (const d of [...settings._dirs].reverse()) { const f = variant(path.join(d, 'variables.json')); if (fs.existsSync(f)) Object.assign(variables, json(path.join(d, 'variables.json'))); }
  // 2. LiquidJS: templates searched in the model, its parents, shared/, then the built-in models; every read goes through the language variants
  const roots = [...settings._dirs.filter((d) => fs.existsSync(d)), BUILTIN_MODELS];
  // templates (layout, render, include): LiquidJS looks in the roots only; a name that would read outside the package is noted
  const there = (p) => fs.existsSync(variant(p)) && guard.check(variant(p));
  const contains = (root, file) => { const r = path.resolve(root), f = path.resolve(file); return f === r || f.startsWith(r + path.sep); };
  const nodeFs = {
    readFileSync: read, readFile: async (p) => read(p), existsSync: there, exists: async (p) => there(p),
    resolve: (root, file, ext) => { const f = path.resolve(root, path.extname(file) ? file : file + ext); if ((path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) && fs.existsSync(f)) guard.check(f); return f; },
    sep: '/', contains, containsSync: contains, dirname: path.dirname,
  };
  const charges = new Set(); // filled once the tariff is open: the charges of the supplier to its dealer, which a customer does not read
  const forEdition = dealer ? { pkg: dealer.pkg, evaluator: dealer.reader, names: dealer.names, prices: dealer.prices, samePercent: dealer.percent, omits: (p, id, value) => charges.has(`${p}.${id}`) || dealer.marks.omits(p, id, value), products: dealer.products, hideSupplier: !dealer.brand.supplier } : {};
  const node = await open(pkgPath, { ...forEdition, language: language ?? settings.language, format: settings.format ?? {}, media, localImage, otherPackages: Object.fromEntries(Object.entries(settings.packages ?? {}).map(([k, v]) => [k, guard.file(path.resolve(settings._dirs[0], v))])), liquid: { root: roots, extname: '.liquid', fs: nodeFs, relativeReference: false, ...(liquidOptions ?? {}) } });
  const { api, liquid } = node;
  if (dealer && dealer.prices !== 'list') {
    const names = new Set(); for (const pid of dealer.products) for (const pr of api.tariff.def(pid).properties) if (dealerCharge(pr)) { charges.add(`${pid}.${pr.id}`); names.add(api.tariff.lib(pr.label)); }
    if (names.size) dealer.notes.push({ code: 'dealer-charges', message: `not printed, a charge to the dealer that has no sale price: ${[...names].join(', ')}` });
  }
  liquid.registerFilter('css_string', (s) => String(s ?? '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/["\\<>\n\r]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)); // a text inside a CSS string
  assertPrintableCurrency(node.pkg.document); // with or without print/ (rule P7)
  api.options.images = merge(settings.images ?? {}, imagesOverride ?? {});
  api.options.defaultInput = settings.default_input ?? {};
  api.options.swatches = settings.swatches ?? {}; // colour of a value by its id (§4.1)
  configureFormat(settings.format ?? {});
  // templates of layouts are visible to the short syntax (the order of unnamed values, the names of the page layouts)
  api.templates = {};
  for (const d of settings._dirs) { const ld = path.join(d, 'layouts'); if (fs.existsSync(ld)) for (const f of fs.readdirSync(ld)) if (f.endsWith('.liquid')) api.templates['layouts/' + f.replace(/\.liquid$/, '')] ??= read(path.join(ld, f)); }
  // 3. style sheets: the library, the base, then the model's; fonts and images named by `url()` are copied (the same relative address works next to the HTML)
  const assetDirs = (cssFile) => [path.dirname(cssFile), ...(printDir ? [printDir] : []), ...settings._dirs];
  const copyAssets = (cssFile, text) => {
    // an absolute path, or a `..` that leaves the package: nothing to copy, and rule P2
    for (const u of [...text.matchAll(/url\(\s*(["']?)([^)"']+)\1\s*\)/g)].map((m) => m[2].trim().split(/[?#]/)[0])) {
      if (u.startsWith('/') && !u.startsWith('//')) guard.refused.push(u);
      else if (!/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u) && u.split(/[\\/]/).includes('..') && !assetDirs(cssFile).some((d) => guard.allows(path.resolve(d, u)))) guard.refused.push(u);
    }
    for (const u of relativeUrls(text)) {
      const clean = u.split(/[?#]/)[0], src = assetDirs(cssFile).map((d) => variant(path.resolve(d, clean))).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
      if (!src || !guard.check(src)) continue;
      const dest = path.join(out, clean); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest);
    }
    return text;
  };
  const base_css = [path.join(ROOT, 'shared/oqf-print.css'), path.join(BUILTIN_MODELS, 'base/flow.css')].map((f) => copyAssets(f, read(f))).join('\n'); // what the renderer supplies (§4.3), written first
  const themeText = Object.keys(settings.theme ?? {}).length ? `:root {\n${Object.entries(settings.theme).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}` : ''; // the renderer writes the theme variables in :root (§4.3)
  let css = [base_css, themeText, ...settings._css.map((f) => copyAssets(f, read(f)))].filter(Boolean).join('\n'); // the sheets of the renderer, the theme, then the shared sheets and those of the model
  // 4. data of the package for the templates: print/data/*.json and data/*.json of the model (the model wins), as `data.<file name>`
  const data = {};
  for (const d of [...settings._dirs].reverse().map((x) => path.join(x, 'data'))) { // the model is read last: it wins
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json')).sort()) data[f.replace(/\.json$/, '')] = json(path.join(d, f));
  }
  const tariffDoc = api.tariff.doc.tariff, docTitle = tariffDoc?.label ? api.tariff.lib(tariffDoc.label) : tariffDoc.id;
  const lang = language ?? settings.language ?? tariffDoc?.defaultLanguage ?? 'en';
  // what an edition gives to the templates (Part 5 §9.2); without one, the default values of the options and the supplier alone
  const problems = optionProblems(settings); if (problems.length) throw new Error(`rule P6: settings.json: ${problems[0].path}: ${problems[0].message}`);
  const reader = await loadReader(), lookup = (texts) => reader.dealerName(Object.fromEntries(Object.entries(texts).map(([t, x]) => [t, { x }])), 'x', lang, tariffDoc?.defaultLanguage ?? 'en', tariffDoc?.languages) ?? '';
  const chosen = optionValues(settings, dealer?.edition.print, lookup, lang);
  if (dealer && chosen.unused.length) dealer.notes.push({ code: 'options', message: `options that the model does not take: ${chosen.unused.join(', ')}` });
  const omitted = dealer ? omittedNames(api, dealer) : [];
  const lines = (x) => String(x ?? '').split('\n').map((s) => s.trim()).filter(Boolean), activity = dealer?.company?.activity;
  const forTemplates = {
    options: chosen.values, omitted,
    brand: dealer ? dealer.brand : { supplier: true, dealer: false, network: null, name: node.pkg.document.supplier?.name ?? '', logo: '' },
    company: dealer?.company ? { ...dealer.company, activity: typeof activity === 'object' ? lookup(activity) : activity ?? '', lines: [...lines(dealer.company.address), dealer.company.phone, dealer.company.email, dealer.company.website].filter(Boolean), legal: (dealer.company.legal ?? []).map((l) => (typeof l.label === 'object' ? { ...l, label: lookup(l.label) } : l)) } : null,
    source: dealer ? dealer.source : { version: tariffDoc.version, validFrom: tariffDoc.validFrom ?? null, validTo: tariffDoc.validTo ?? null, printed: date, reference: reader.tariffContentSha256(pkgPath).slice(0, 8) },
    prices: dealer ? dealer.prices : 'list',
    ...dealerWords(lang, dealer?.source ?? { version: tariffDoc.version, reference: '' }), supplier_lines: dealer && !dealer.brand.supplier ? [] : ['address', 'phone', 'email', 'website'].flatMap((k) => lines(node.pkg.document.supplier?.[k])),
    introduction_paragraphs: paragraphs(chosen.values.introduction), terms_paragraphs: paragraphs(chosen.values.terms),
  };
  if (dealer?.colors) { const c = brandColors({ primary: dealer.colors.primary ?? settings.theme?.['--oqf-brand-primary'] ?? '#0b5aa2', secondary: dealer.colors.secondary ?? settings.theme?.['--oqf-brand-secondary'] ?? '#c2571a' }); css += `\n:root {\n${Object.entries(c.variables).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`; for (const x of c.changed) dealer.notes.push({ code: 'colors', message: `${x.use}: ${x.from} becomes ${x.to} to stay readable` }); }
  if (dealer) { // the picture of a product: its own, else that of the nearest range that holds it
    const photo = (x) => (x?.media ?? []).find((m) => (m.role ?? 'photo') === 'photo' && /\.(png|jpe?g|webp|svg)$/i.test(m.path))?.path, near = new Map(), walk = (l, above) => { for (const g of l ?? []) { const p = photo(g) ?? above; for (const id of g.products ?? []) if (!near.has(id)) near.set(id, p); walk(g.ranges, p); } }; walk(node.pkg.document.ranges);
    for (const p of liquid.options.globals.tariff.products) { const f = photo(node.pkg.document.products[p.id]) ?? near.get(p.id); p.photo = f ? localImage(f) : null; }
    const all = [...new Set(liquid.options.globals.tariff.products.map((p) => p.photo).filter(Boolean))], step = Math.max(1, Math.floor(all.length / 3)); forTemplates.cover_pictures = [0, step, 2 * step].map((i) => all[i]).filter((x, i, l) => x && l.indexOf(x) === i);
  }
  const visible = Object.fromEntries(Object.entries(settings).filter(([k]) => !k.startsWith('_')));
  const modelInfo = settings._model ? { id: settings._model.id, label: settings._model.label ? api.tariff.lib(settings._model.label) : settings._model.id, pattern: settings._model.pattern ?? null, scopes: settings._model.scopes ?? [] } : { id: path.basename(settings._dirs[0]), label: settings.name ?? '', pattern: null, scopes: [] };
  // the margin boxes of a page cannot read the variables of :root: their font, size, colour and margins are resolved here (theme.js), from the sheets in the order of the document
  const pagevars = pageVars(css);
  // the named pages (§8.3): `page.named` of the manifest, the model over it; one `@page <name>` and one `page:` rule per name, written for any layout
  const namedPages = Object.entries({ ...(manifest0?.page?.named ?? {}), ...(settings._model?.page?.named ?? {}) });
  if (namedPages.length) css += '\n' + namedPages.map(([name, token]) => `@page ${name} { size: ${paperFormat(token).css}; margin: ${pagevars.margin_top} ${pagevars.margin_right} ${pagevars.margin_bottom} ${pagevars.margin_left}; }\n[data-page="${name}"] { page: ${name}; }`).join('\n');
  // what is chosen (§5.5): the scope among those of the model, a product and a range of the tariff, the market, the VAT shown, the selection
  const tdata = liquid.options.globals.tariff, scopes = modelInfo.scopes;
  if (scopeOpt && scopes.length && !scopes.includes(scopeOpt)) throw new Error(`scope "${scopeOpt}" is not one of the scopes of the model ${modelInfo.id} (${scopes.join(', ')})`);
  const productObj = productOpt ? tdata.products.find((x) => x.id === productOpt) ?? (() => { throw new Error(`product "${productOpt}" is not in the tariff`); })() : null;
  const rangeObj = rangeOpt ? tdata.ranges.find((x) => x.id === rangeOpt) ?? (() => { throw new Error(`range "${rangeOpt}" is not in the tariff`); })() : productObj ? tdata.ranges.find((x) => x.products.some((q) => q.id === productObj.id)) ?? null : null;
  if (taxOpt && !['excl', 'incl'].includes(taxOpt)) throw new Error(`tax must be excl or incl, not "${taxOpt}"`);
  const selection = selectionOpt ? (typeof selectionOpt === 'string' ? JSON.parse(fs.existsSync(selectionOpt) ? fs.readFileSync(selectionOpt, 'utf8') : selectionOpt) : selectionOpt) : null;
  const scope = scopeOpt ?? scopes[0] ?? (selection ? 'selection' : productObj ? 'product' : rangeObj && rangeOpt ? 'range' : 'tariff');
  // what a template receives (Part 3 §5.5): settings, layout, theme, show, footer, logo, format, model, scope, lang, market, tax, paper, report, data, ...
  // the logo is an image of the model or of the package: copied with the others, wherever the settings write it from (the model, print/, the package)
  const logoFile = settings.logo && !/^data:/i.test(settings.logo) && !path.isAbsolute(settings.logo) ? [...settings._dirs, printDir, ...imageDirs].filter(Boolean).map((d) => variant(path.join(d, settings.logo))).find(isFile) : null;
  // without a logo in the model, the one of the tariff: the first medium of the supplier with the role `icon` (Part 5 §5.1)
  const supplierLogo = () => { const m = dealer && (node.pkg.document.supplier?.media ?? []).find((x) => x.role === 'icon'), f = m && path.join(pkgDir, m.path); return f && isFile(f) && guard.check(f) ? copy(f) : null; };
  const logo = dealer && !dealer.brand.supplier ? null : logoFile ? (guard.check(logoFile) ? copy(logoFile) : null) : settings.logo ?? supplierLogo();
  const globalsOf = (paperOf, extra = {}) => ({ ...forTemplates, pagevars, variables, show: settings.show ?? {}, paper: paperOf, css, footer: settings.footer ?? {}, header: settings.header ?? {}, logo, theme: settings.theme ?? {}, format: settings.format ?? {}, layout: settings.layout ?? {}, settings: visible, lang, market: marketOpt ?? settings.market ?? tariffDoc?.defaultMarket ?? null, tax: taxOpt ?? settings.tax ?? 'excl', model: modelInfo, scope, product: productObj, range: rangeObj, selection, report: { errors: api.errors }, data, gallery: api.options.images?.galleries ?? [], model_name: settings.name ?? '', ...extra });
  // 5. render: a Liquid template, or Markdown pages each wrapped in the base layout
  const jobs = []; // { source (a .md file or a template name), paper }
  if (settings._model?.pages !== undefined && (!Array.isArray(settings._model.pages) || settings._model.pages.some((x) => typeof x !== 'string'))) throw new Error(`the model "${settings._model.id}": \`pages\` must be an array of file names (one Markdown file per page), not ${typeof settings._model.pages === 'string' ? 'a text' : 'that'} (print/manifest.json, schema of Part 3 §2)`);
  const given = page ?? null, pageList = given ? null : settings._model?.pages ?? null;
  if (pageList) for (const rel of pageList) jobs.push({ md: variant(path.join(settings._dirs[0], rel)), name: path.basename(rel).replace(/\.md$/, ''), paper: null });
  else if ((given ?? settings.template ?? 'price-list').endsWith('.md')) { const t = given ?? settings.template; const f = path.isAbsolute(t) || fs.existsSync(t) ? t : settings._dirs.map((d) => variant(path.join(d, t))).find(fs.existsSync); jobs.push({ md: f, name: path.basename(t).replace(/\.md$/, ''), paper: null }); }
  else jobs.push({ template: given ?? settings.template ?? 'price-list', name: path.basename(given ?? settings.template ?? 'price-list').replace(/\.liquid$/, '') });
  const parts = [];
  for (const [i, job] of jobs.entries()) {
    let html, partPaper = pap, meta = {};
    api.spent.clear();
    try {
    if (job.md) {
      if (!node.pages) throw new Error('Markdown pages need the markdown-it package');
      const src = fs.readFileSync(given ? job.md : guard.file(job.md), 'utf8'), front = src.replace(/\r/g, '').match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
      for (const l of front.split('\n')) { const k = l.match(/^([\w-]+)\s*:\s*(.*)$/); if (k) meta[k[1]] = k[2].trim().replace(/^["']|["']$/g, ''); }
      if (!paper) { const t = pagePaper(meta, null, manifest0); if (t) partPaper = paperFormat(t); }
      // the footer of a page model counts the pages of the whole document (a part is taken for one sheet)
      liquid.options.globals = { ...liquid.options.globals, ...globalsOf(partPaper, jobs.length > 1 ? { part_index: i + 1, part_count: jobs.length } : {}) };
      const r = await node.pages.render(src, { variables });
      html = await liquid.parseAndRender('{% layout "base/layout-flow" %}{% block body %}{{ content }}{% endblock %}', { content: r.html, title: r.meta.title ?? docTitle });
    } else {
      liquid.options.globals = { ...liquid.options.globals, ...globalsOf(partPaper) };
      html = await liquid.renderFile(job.template, { title: docTitle });
    }
    } catch (e) {
      if (guard.refused.length) throw outsideError(guard.refused); // "not found" of a name that leads outside
      // a template that goes beyond a limit of §5.1 (time, memory, size) is stopped: a visible error replaces the document, and it is counted
      if (!/limit/i.test(String(e.message))) throw e;
      // the document is replaced, never printed in part: the message says what took the time and what to do
      const code = 'limit-exceeded', reason = String(e.message).split('\n')[0];
      const message = /render limit/i.test(reason) && api.spent.size
        ? `${reason}. Longest: ${api.slowest()}. Print fewer products in one document (--product, --range, or a model split in several), or take out of the model what is listed here (a smallest price, {% from %} or | minimum, is the longest to compute).`
        : reason;
      api.errors.push({ function: 'template', code, message });
      html = `<!doctype html>\n<html lang="${lang}"><head><meta charset="utf-8"><title>${docTitle}</title></head><body><div class="oqf-error" role="alert" data-oqf-error="${code}"><strong>OQF error</strong> ${message.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div></body></html>`;
    }
    if (guard.refused.length) throw outsideError(guard.refused);
    if (dealer && dealer.prices !== 'none') html = html.replace(/<html\b/i, `<html data-oqf-prices="${dealer.prices}"`); // Part 5 §9.3: the check asks for sale prices
    // the fields of the output, written by the tag or by hand: a calculation of §11.3 only, and the rights of the model (rule P8)
    const specs = readFieldSpecs(html);
    specs.forEach(assertFieldSpec);
    const lacking = isModule && rightsMode === 'enforce' ? missingFieldRights(specs, settings._model.rights) : [];
    if (lacking.length) throw Object.assign(new Error(`rule P8: the output of the model "${settings._model.id}" holds form fields that need the rights ${lacking.join(', ')}, not declared in its \`rights\``), { rule: 'P8' });
    const file = path.join(out, `${job.name}.html`);
    fs.writeFileSync(file, html);
    parts.push({ id: job.name, html, file, paper: partPaper, meta });
  }
  const first = parts[0], all = parts.map((x) => x.html).join('\n');
  if (parts.length > 1) fs.writeFileSync(path.join(out, 'pages.json'), JSON.stringify(parts.map((x) => ({ id: x.id, html: path.basename(x.file), paper: x.paper.token })), null, 1));
  const unresolved = api.unresolvedRules(); // an image rule that gives no file is a finding, not a silence (§9.3)
  for (const x of unresolved) api.errors.push({ function: 'images.rules', code: 'image-rule-unresolved', message: `the image rule for ${x.product ?? x.value ?? JSON.stringify(x)} gives no file${x.file ? ` ("${x.file}" is not found)` : ' (no `file`)'}` });
  const report = { package: tariffDoc.id, model: settings._model?.id ?? path.basename(settings._dirs[0]), paper: pap.token, amounts: (all.match(/data-amount="/g) ?? []).length, images: { rules_unresolved: unresolved, placed: api.imageReport.placed.length, distinct: api.imageReport.distinct.size, missing: api.imageReport.missing.length, missing_detail: api.imageReport.missing.map((d) => d.words?.join(' ') ?? d.file ?? JSON.stringify(d)).slice(0, 40) }, errors: api.errors, pages: parts.map((x) => ({ id: x.id, paper: x.paper.token, amounts: (x.html.match(/data-amount="/g) ?? []).length })) };
  if (dealer) {
    // what the document does not do of what the edition asks: said, never hidden (Part 5 §9.1). A supplier's model may ignore an edition altogether.
    const missing = (code, rule, message) => { dealer.notes.push({ code, rule, message }); if (rule) api.errors.push({ function: 'edition', code, message: `rule ${rule}: ${message}` }); };
    const text = all.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>'), written = all.replace(/\\22 /g, '"');
    if (!written.includes(dealer.source.reference)) missing('source', 'E4', 'the model does not write the version and the reference of the tariff on its pages');
    if (dealer.company && !text.includes(dealer.company.name)) missing('brand', null, 'the model does not show the dealer');
    for (const x of omitted) if (!text.includes(x)) missing('omitted', 'E5', `the model does not say that an option was left out: ${x}`);
    const others = [...new Set([...all.matchAll(/<table class="oqf-grid\b[^>]*data-product="([^"]*)"/g)].map((m) => m[1]))].filter((p) => !dealer.products.has(p)); if (others.length) missing('products', 'E8', `the model prints products that the edition does not choose: ${others.join(', ')}`);
    if (api.leftOut.length) dealer.notes.push({ code: 'left-out', message: `amounts of the supplier left out: ${[...new Set(api.leftOut)].join(', ')}` });
    const left = namesLeft(`${text} ${docTitle}`, namesToFind({ supplier: node.pkg.document.supplier, signature: dealer.signature, company: dealer.hidden, network: dealer.network }));
    if (left.length) missing('names-left', 'E12', `names that should not be there: ${left.map((x) => `"${x.text}" (${x.count})`).join(', ')}`);
    report.edition = { signature: dealer.signature, right: dealer.right, prices: dealer.prices, products: dealer.products.size, notes: dealer.notes, names_left: left };
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  return { html: first.html, report, settings, paper: first.paper, file: first.file, parts };
}
