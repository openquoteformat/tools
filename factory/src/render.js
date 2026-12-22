// render.js: a fill plan -> HTML -> PDF with real fields (Part 4 sections 8 to 10). The plan is read, never recomputed: every value on a form is a value of the plan.
// The forms of a document are written in ONE HTML (one named `@page` for each form, so each page has the paper of its form) and made into a PDF by the print
// module (Chrome or Gotenberg, then `processFields`); the names of the fields are those of section 10.2, unique in the document, so nothing is renamed.
// A form is written from its `design.json` (design.js) or from its Liquid template (tags.js); both go through the same functions `slot`, `tick`, `pick`, `codes`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, renderPdf, processFields, paperFormat, esc, OqfError } from '@openquoteformat/print';
import { createPdf, loadPdf, PDFName, PDFHexString, StandardFonts, assertEncodable } from '@openquoteformat/print/pdfdoc';
import { FactoryError } from './errors.js';
import { canonicalJson, planHash } from './canonical.js';
import { createView, registerTags } from './tags.js';
import { layoutPage, checkDesign, marginMm, MM_PER_PT, DEFAULTS } from './design.js';
import { PRICE_FUNCTIONS, UNUSED_SLOT } from './names.js';
import { paperOf } from './shape.js';
import { orderWithoutAmounts } from './units.js';
import { staticRules } from './rules.js';
import { listedFiles, normalizePath } from './package.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The style sheets of the renderer: the base of the print module, then this module's. */
const BASE_CSS = path.join(path.dirname(fileURLToPath(import.meta.resolve('@openquoteformat/print'))), '..', 'shared', 'oqf-print.css');
const FACTORY_CSS = path.join(HERE, '..', 'shared', 'factory.css');

const r3 = (x) => Math.round(x * 1000) / 1000;
/** A CSS identifier for the named page of a form. */
const pageName = (id) => `f-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;

/** A path of the package that stays inside `factory/`: relative, no `..`, no scheme. */
function insidePackage(rel, what) {
  if (typeof rel !== 'string' || rel === '' || rel.startsWith('/') || rel.startsWith('\\') || rel.split(/[\\/]/).includes('..') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(rel) || rel.startsWith('//')) {
    throw new OqfError('path-outside', `${what}: '${rel}' is not a path inside the package (rule F2)`);
  }
  return rel;
}


/**
 * The files of `print/` that the package lets the forms read (`uses.print`, Part 4 section 2.4): paths relative to `print/`, each one a hashed file of the package manifest.
 * Nothing else of `print/` is read.
 */
function usesPrint(pkg) {
  const rels = (pkg.factory.manifest.uses?.print ?? []).map((rel) => insidePackage(rel, 'uses.print'));
  const hashed = new Set((pkg.manifest.files ?? []).map((f) => f.path));
  for (const rel of rels) if (!hashed.has(`print/${rel}`)) throw new FactoryError('package', `uses.print: '${rel}' is not a file of print/ listed in the manifest of the package (rule F1)`, { rule: 'F1' });
  const abs = (rel) => path.resolve(pkg.dir, 'print', rel);
  return { rels, set: new Set(rels), files: new Set(rels.map(abs)), abs, printDir: path.resolve(pkg.dir, 'print') + path.sep };
}

/** What a form needs to be drawn, found once: its paper, its margins, its lines per page. Checks the design (rule F12 and `design-overflow`) before anything is written. */
function prepareForm(plan, pkg, formPlan, view, measure) {
  const manifest = pkg.factory.manifest;
  const def = manifest.forms.find((f) => f.id === formPlan.form);
  const files = pkg.factory.forms[formPlan.form];
  if (!def || !files) throw new FactoryError('render', `the plan has a form '${formPlan.form}' that the package does not have`);
  const rights = def.rights ?? manifest.rights ?? [];
  if (!rights.includes('forms.fill')) throw new FactoryError('render', `the form '${formPlan.form}' does not declare the right forms.fill, so it cannot write fields (rule F7)`, { rule: 'F7' });
  const p = paperOf(def, files.design, manifest);
  const sheet = paperFormat(`${p.size} ${p.orientation}`);
  const margin = marginMm(p.margin);
  const paper = { w: sheet.w, h: sheet.h, margin, css: sheet.css };
  const prep = { def, files, paper, rights: new Set(rights), perPage: def.entries?.perPage, usable: { w: r3(sheet.w - margin[1] - margin[3]), h: r3(sheet.h - margin[0] - margin[2]) } };
  if (files.design) {
    const problems = checkDesign(files.design, files.mapping, def.layout).filter((p) => !UNUSED_SLOT.test(p)); // a slot that is not drawn nor `unused` is a warning (rule F12), not a defect of the page
    if (problems.length) throw new FactoryError('design', `the design of '${formPlan.form}' is not sound (rule F12): ${problems.join('; ')}`, { rule: 'F12', issues: problems });
    const first = formPlan.sheets[0];
    const pc = { form: formPlan, sheet: first, entry: formPlan.layout === 'sheet' ? first.entries[0] : null, row: formPlan.layout === 'sheet' ? { n: 1, blank: false } : null };
    const worst = layoutPage(files.design, { paper, view, pc, form: formPlan, perPage: prep.perPage, worst: true, locale: plan.request.locale, measure });
    if (worst.issues.length) throw new FactoryError('design-overflow', `the design of '${formPlan.form}' does not fit its paper: ${worst.issues.join('; ')}`, { rule: 'F12', issues: worst.issues });
  }
  return prep;
}

/** Reads `factory/data/*.json` as `data.<name>` (Part 3 section 5.5). */
function readData(pkg, listed) {
  const dir = path.join(pkg.dir, 'factory', 'data'), data = {};
  if (!fs.existsSync(dir)) return data;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && listed.has(`factory/data/${x}`)).sort()) data[f.replace(/\.json$/, '')] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  return data;
}

/** The CSS of the theme of a form: the `--oqf-*` variables of its settings, and its own style sheets. */
function formCss(pkg, def, files, listed) {
  const out = [];
  const vars = Object.entries(files.settings?.theme ?? {}).filter(([k]) => /^--[\w-]+$/.test(k)).map(([k, v]) => `${k}: ${String(v).replace(/[;{}]/g, '')};`);
  if (vars.length) out.push(`.oqf-page[data-form="${def.id}"] { ${vars.join(' ')} }`);
  const dir = path.join(pkg.dir, 'factory', def.path);
  for (const rel of [...(files.settings?.css ?? []), ...(fs.existsSync(path.join(dir, 'style.css')) ? ['style.css'] : [])]) {
    const f = path.join(dir, insidePackage(rel, `form '${def.id}' style`));
    if (listed.has(normalizePath(path.posix.join('factory', def.path, rel))) && fs.existsSync(f)) out.push(fs.readFileSync(f, 'utf8'));
  }
  return out.join('\n');
}


/** The error of LiquidJS for a template it does not find (`render`, `include`, `layout`), as a visible error of the form; null for any other error. */
function lookupFailure(e, form) {
  const m = /Failed to lookup "([^"]+)"/.exec(String(e?.message ?? ''));
  return m ? new OqfError('template-missing', `form '${form}': the template '${m[1]}' is not in the folder of the form, in factory/shared/ or among the .liquid files of uses.print`) : null;
}

/**
 * The style sheets of `uses.print` (`shared/theme.css` and the like), in the order of the list, read only. A relative `url()` (a font, an image) must name another file
 * of `uses.print`; it is copied next to the HTML under `uses/` and the address is written again. A file that is not listed is a counted error, never read.
 */
function usesCss(pkg, uses, out, errors) {
  const css = [];
  for (const rel of uses.rels.filter((r) => r.endsWith('.css'))) {
    const text = fs.readFileSync(uses.abs(rel), 'utf8');
    css.push(text.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g, (m, q, u) => {
      if (/^(data:|[A-Za-z][A-Za-z0-9+.-]*:|\/|#)/.test(u)) return m;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), u.split(/[?#]/)[0]));
      if (target.startsWith('..') || !uses.set.has(target)) { errors.push({ function: 'uses.print', code: 'uses-print-unlisted', message: `${rel} names '${u}', which is not a file listed in uses.print` }); return m; }
      const dest = path.join(out, 'uses', target);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(uses.abs(target), dest);
      return `url("uses/${target}")`;
    }));
  }
  return css;
}

/**
 * Renders the documents of a plan.
 * @param {any} plan the plan (`makePlan`)
 * @param {any} pkg the package (`loadFactoryPackage`)
 * @param {{ out: string, engine?: 'chrome' | 'gotenberg' | 'paged', gotenberg?: string, attachPlan?: boolean, fontSize?: number, order?: object }} options
 *   `out`: the folder written; `attachPlan` (default true): the plan is attached to each PDF as `oqf-plan.json` and its hash is written in the properties of the PDF;
 *   `fontSize`: the size in points of the fields of a template (a design fixes its own: `style.fontSize`, 7 by default);
 *   `order`: the order, given to the templates of the forms that declare `order.read` as the variable `order` (a form that does not declare it never sees it)
 * @returns {Promise<{ ok: boolean, errors: any[], documents: { id: string, pdf: string, html: string, fields: { name: string, type: string }[], pages: number, errors: any[] }[] }>}
 *   `errors` lists every visible error, counted: a character the font cannot draw, a cell the planner flagged, a function that is not allowed, a page count that differs
 *   from the plan. A document with errors is written anyway (the errors are red on the page); a program that checks (section 11) fails on them.
 */
export async function renderPlan(plan, pkg, options = {}) {
  const { out, engine = 'chrome', gotenberg, attachPlan = true, fontSize = DEFAULTS.fontSize } = options;
  const order = options.order ? orderWithoutAmounts(options.order) : null; // a template gets no amount of the order (section 7.2)
  if (!out) throw new FactoryError('render', 'renderPlan needs `out`, the folder to write');
  // Part 4 section 3.6: a renderer refuses a template that uses a function without its right (F7) or that writes an amount (F10), before drawing anything.
  // The static rules of the validator are reused, not copied.
  const refused = [], note = (rule, where, message) => { if (rule === 'F7' || rule === 'F10') refused.push({ rule, where, message }); };
  staticRules(pkg, { add: note, warn: () => {}, uncovered: [], stale: [] });
  if (refused.length) throw new FactoryError('render', `the package breaks rule ${refused[0].rule} and cannot be rendered: ${refused.map((r) => `${r.rule} ${r.where}: ${r.message}`).join('; ')}`, { rule: refused[0].rule, issues: refused });
  fs.mkdirSync(path.join(out, 'images'), { recursive: true });
  const fontDoc = await createPdf();
  const font = await fontDoc.embedFont(StandardFonts.Helvetica); // the font of the PDF fields: what it cannot draw is refused before it is written
  const badChar = (text) => { try { assertEncodable(text, font); return null; } catch (e) { return String(e.message).replace(/^glyph-missing: /, ''); } };
  const measure = (text, pt) => { try { return font.widthOfTextAtSize(text, pt) * MM_PER_PT; } catch { return 0; } };
  const listed = listedFiles(pkg.manifest); // nothing else of the package is read
  const factoryDir = path.resolve(pkg.dir, 'factory') + path.sep;
  const listedAt = (file) => listed.has(`factory/${path.resolve(file).slice(factoryDir.length).split(path.sep).join('/')}`);
  const data = readData(pkg, listed);
  const uses = usesPrint(pkg); // the files of print/ the forms may read
  const usesDirs = [...new Set(uses.rels.filter((r) => r.endsWith('.liquid')).map((r) => path.dirname(uses.abs(r))))];
  const all = [], documents = [];
  const locale = plan.request.locale, defaultLocale = pkg.factory.manifest.defaultLocale;

  for (const docEntry of plan.documents) {
    const errors = [];
    const copied = new Map();
    /** A pictogram of the package: copied next to the HTML, addressed `images/<name>`. */
    const image = (rel) => {
      insidePackage(rel, 'image');
      // `print/<path>` is a file of print/ that `uses.print` lists (read only, copied next to the HTML like any image); the others are files of factory/
      const fromPrint = rel.startsWith('print/');
      if (fromPrint && !uses.set.has(rel.slice(6))) throw new OqfError('uses-print-unlisted', `the image '${rel}' is not in uses.print (Part 4 section 2.4)`);
      const src = fromPrint ? uses.abs(rel.slice(6)) : path.join(pkg.dir, 'factory', rel);
      if ((!fromPrint && !listedAt(src)) || !fs.existsSync(src) || !fs.statSync(src).isFile()) throw new OqfError('image-missing', `the image '${rel}' is not in ${fromPrint ? 'print/' : 'factory/'}`);
      if (!copied.has(rel)) {
        const name = rel.replace(/^images\//, '').replace(/[\\/]/g, '-');
        fs.copyFileSync(src, path.join(out, 'images', name));
        copied.set(rel, `images/${name}`);
      }
      return copied.get(rel);
    };
    // template lookup (section 2.4): the folder of the form, then factory/shared/, then the folders of the .liquid files of uses.print; set again for each form,
    // so a partial of one form never shadows a partial of the same name in another form of the document. Of print/, only the listed files are readable.
    const lookupDirs = (def) => [path.join(pkg.dir, 'factory', def.path), path.join(pkg.dir, 'factory', 'shared'), ...usesDirs].filter((d) => fs.existsSync(d));
    const readable = (p) => { const a = path.resolve(p); return a.startsWith(factoryDir) ? listedAt(a) : !a.startsWith(uses.printDir) || uses.files.has(a); };
    // `file` is inside `root` when it is `root` itself or below `root + separator` (a bare prefix would let forms/a reach forms/ab); LiquidJS calls `containsSync` for the synchronous render
    const contains = (root, file) => { const r = path.resolve(root), f = path.resolve(file); return f === r || f.startsWith(r + path.sep); };
    const guardedFs = {
      readFileSync: (p) => { if (!readable(p)) throw new Error(`ENOENT: ${p}`); return fs.readFileSync(p, 'utf8'); },
      readFile: async (p) => { if (!readable(p)) throw new Error(`ENOENT: ${p}`); return fs.promises.readFile(p, 'utf8'); },
      existsSync: (p) => readable(p) && fs.existsSync(p), exists: async (p) => readable(p) && fs.existsSync(p),
      resolve: (root, file, ext) => path.resolve(root, path.extname(file) ? file : file + ext), sep: '/', contains, containsSync: contains, dirname: path.dirname,
    };
    const node = await open(pkg.dir, { language: locale, errors, liquid: { root: [], extname: '.liquid', fs: guardedFs, relativeReference: false } });
    const { api, liquid } = node;
    const tariffView = liquid.options.globals.tariff; // the `tariff` of Part 3 section 5.5 (no amount in it); a form gets it only with the right tariff.read
    const findTemplate = (def, name) => { for (const d of lookupDirs(def)) { const f = path.join(d, `${name}.liquid`); if (readable(f) && fs.existsSync(f)) return f; } return null; };
    const state = { tables: pkg.factory.tables, locale, defaultLocale, image, badChar, errors };
    const view = createView(api, { ...state });
    view.image = image;
    registerTags(api, view);
    // the functions of Part 3 that write an amount are refused in a form (rule F10): a visible, counted error replaces them
    const refuse = (name) => () => api.fail(new OqfError('function-not-allowed', `${name} writes an amount or reads prices, which a form may not do (rule F10)`), name, false);
    for (const f of api.catalogue) {
      if (!PRICE_FUNCTIONS.includes(f.name)) continue;
      for (const n of [f.name, ...(f.aliases?.fr ?? [])]) { liquid.registerTag(n, { parse() {}, render(ctx, emitter) { emitter.write(refuse(n)()); } }); liquid.registerFilter(n, refuse(n)); }
    }

    const forms = docEntry.forms.map((id) => plan.forms.find((f) => f.form === id));
    const preps = new Map(forms.map((f) => [f.form, prepareForm(plan, pkg, f, view, measure)]));
    const pages = [], css = [fs.readFileSync(BASE_CSS, 'utf8'), fs.readFileSync(FACTORY_CSS, 'utf8'), ...usesCss(pkg, uses, out, errors)], atPage = [];
    let expected = 0;
    for (const f of forms) {
      const prep = preps.get(f.form);
      atPage.push(`@page ${pageName(f.form)} { size: ${prep.paper.css}; margin: ${prep.paper.margin.map((m) => `${r3(m)}mm`).join(' ')}; }`);
      const extra = formCss(pkg, prep.def, prep.files, listed);
      // what this form's templates see (Part 3 section 5.5 with Part 4 sections 3.6 and 8.1): never `market`, `tax` or `report` (they carry amounts); `tariff` only with tariff.read
      const st = prep.files.settings ?? {};
      liquid.options.root = liquid.options.partials = liquid.options.layouts = lookupDirs(prep.def);
      liquid.options.globals = { settings: st, theme: st.theme ?? {}, show: st.show ?? {}, footer: st.footer ?? {}, logo: st.logo ?? null, format: st.format ?? {}, lang: locale, paper: prep.paper, data, ...(prep.rights.has('tariff.read') ? { tariff: tariffView } : {}) };
      const scopeOf = (sheet, pc, more = {}) => ({ form: f, sheet, entry: pc.entry, row: pc.row, common: f.common, totals: sheet.totals ?? {}, lang: locale, locale, data, paper: prep.paper, ...(prep.rights.has('order.read') ? { plan, order } : {}), ...more });
      if (extra) css.push(extra);
      const rule = prep.files.design?.style?.ruleWidth ?? DEFAULTS.ruleWidth;
      for (const sheet of f.sheets) {
        expected++;
        const pc = { form: f, sheet, entry: f.layout === 'sheet' ? sheet.entries[0] : null, row: f.layout === 'sheet' ? { n: 1, blank: false } : null };
        let inner;
        if (prep.files.design) {
          const component = (name, w, h) => {
            const file = findTemplate(prep.def, insidePackage(name, 'render'));
            if (!file) throw new OqfError('component-missing', `the component '${name}' is not in the folder of the form '${f.form}', nor in factory/shared/, nor in uses.print`);
            return liquid.parseAndRenderSync(fs.readFileSync(file, 'utf8'), scopeOf(sheet, pc, { w, h }));
          };
          let laid;
          try { laid = layoutPage(prep.files.design, { paper: prep.paper, view, pc, form: f, perPage: prep.perPage, locale, measure, component }); } catch (e) { if (!(e instanceof OqfError)) throw e; laid = { html: api.fail(e, 'render', true), issues: [] }; }
          if (laid.issues.length) throw new FactoryError('design-overflow', `the design of '${f.form}' does not fit its paper: ${laid.issues.join('; ')}`, { rule: 'F12', issues: laid.issues });
          inner = `${laid.html}<div class="oqf-pageno">Page ${sheet.n} / ${sheet.of}</div>`;
        } else {
          const scope = scopeOf(sheet, pc);
          try { inner = liquid.parseAndRenderSync(prep.files.template, scope); } catch (e) {
            const e2 = lookupFailure(e, f.form) ?? e; // a partial that the lookup does not find is a visible, counted error
            if (!(e2 instanceof OqfError)) throw e;
            inner = api.fail(e2, 'template', true);
          }
        }
        pages.push(`<section class="oqf-page oqf-page--${f.layout}" data-form="${esc(f.form)}" data-sheet="${sheet.n}" data-of="${sheet.of}" style="page:${pageName(f.form)};width:${prep.usable.w}mm;height:${r3(prep.usable.h - 0.3)}mm;--oqf-rule:${rule}pt">${inner}</section>`);
      }
    }
    const title = esc(plan.order.id);
    const html = `<!doctype html>\n<html lang="${esc(locale)}"><head><meta charset="utf-8"><title>${title}</title><style>\n${css.join('\n')}\n${atPage.join('\n')}\n</style></head><body>\n${pages.join('\n')}\n</body></html>\n`;
    const htmlFile = path.join(out, `${docEntry.id}.html`), pdfFile = path.join(out, `${docEntry.id}.pdf`), raw = path.join(out, `.${docEntry.id}.raw.pdf`);
    fs.writeFileSync(htmlFile, html);
    // the network is cut while the engine renders: what the page asked for and did not get is a visible error (rule F2)
    let blocked;
    try { ({ blocked } = await renderPdf(htmlFile, raw, { engine, gotenberg })); } catch (e) {
      // Gotenberg cannot cut the network and refuses the document (`P2` of the print module); a page that waits for a blocked request never gets ready
      if (e.rule === 'P2' || e.blocked?.length) throw new FactoryError('render', `${docEntry.id}: ${e.message}`, { rule: 'F2' });
      throw e;
    }
    for (const { url, type } of blocked) errors.push({ function: 'render', code: 'network-blocked', rule: 'F2', url, message: `${docEntry.id}: the page asked for ${url} (${type}), which is not a file of the document; the request was blocked (rule F2)` });
    const done = await processFields(raw, pdfFile, htmlFile, { fontSize, plain: true });
    fs.rmSync(raw, { force: true });

    // the page count is the one of the plan (section 11.1, step 6), and the plan is attached to the PDF (section 10.4)
    const pdf = await loadPdf(fs.readFileSync(pdfFile));
    const count = pdf.getPageCount();
    if (count !== expected) errors.push({ function: 'render', code: 'page-count', message: `${docEntry.id}: the PDF has ${count} page(s), the plan has ${expected} sheet(s); a form that does not fit its page makes extra pages` });
    if (attachPlan) {
      const text = canonicalJson(plan), hash = planHash(plan);
      await pdf.attach(new TextEncoder().encode(text), 'oqf-plan.json', { mimeType: 'application/json', description: 'OpenQuote Format 0.3 fill plan of this document', creationDate: new Date(plan.request.generatedOn ?? 0), modificationDate: new Date(plan.request.generatedOn ?? 0) });
      pdf.setKeywords([`oqf-plan-sha256:${hash}`]);
      if (typeof pdf.getInfoDict === 'function') pdf.getInfoDict().set(PDFName.of('OQFPlanSha256'), PDFHexString.fromText(hash));
      fs.writeFileSync(pdfFile, await pdf.save());
    }
    const seen = new Set(), unique = errors.filter((e) => { const k = JSON.stringify([e.function, e.code, e.form, e.sheet, e.slot, e.message]); return seen.has(k) ? false : (seen.add(k), true); }); // the same fault of the same cell is counted once
    errors.splice(0, errors.length, ...unique);
    all.push(...errors);
    // a group of radio boxes is one field: the fields are listed by name
    documents.push({ id: docEntry.id, pdf: pdfFile, html: htmlFile, fields: [...new Map(done.fields.map((x) => x.split(' ')).map(([name, type]) => [name, { name, type }])).values()], pages: count, errors });
  }
  return { ok: all.length === 0, errors: all, documents };
}

/**
 * Rule F12, `design-overflow`, for the validator: does every design of the package fit its paper in the worst case (every line of a table, every code of a
 * legend, the widest text)? It reads the tables, not an order, and writes nothing.
 * @param {any} pkg the package (`loadFactoryPackage`, with `dir`)
 * @param {{ forms?: string[], locale?: string }} [options] the forms to look at (default: every form that has a design)
 * @returns {Promise<{ form: string, rule?: string, code: string, message: string, issues?: string[] }[]>} one entry for each design that does not fit (or that breaks rule F7 or F12 in the way `renderPlan` refuses it)
 */
export async function checkDesigns(pkg, options = {}) {
  const manifest = pkg.factory.manifest;
  const locale = options.locale ?? manifest.defaultLocale;
  const found = [];
  const fontDoc = await createPdf();
  const font = await fontDoc.embedFont(StandardFonts.Helvetica);
  const measure = (text, pt) => { try { return font.widthOfTextAtSize(text, pt) * MM_PER_PT; } catch { return 0; } };
  const errors = [];
  const node = await open(pkg.dir, { language: locale, errors });
  const view = createView(node.api, { tables: pkg.factory.tables, locale, defaultLocale: manifest.defaultLocale, image: (rel) => rel, badChar: () => null, errors });
  for (const def of manifest.forms) {
    const files = pkg.factory.forms[def.id];
    if (!files?.design || (options.forms && !options.forms.includes(def.id))) continue;
    // a plan with one empty page: the worst case reads the design, the tables and the paper, never a cell
    const formPlan = {
      form: def.id, layout: def.layout, units: [],
      slots: Object.fromEntries(Object.entries(files.mapping.slots).map(([id, s]) => [id, { type: s.type, scope: s.scope }])),
      common: {}, sheets: [{ n: 1, of: 1, entries: [], blank: 0 }],
    };
    try {
      prepareForm({ request: { locale } }, pkg, formPlan, view, measure);
    } catch (e) {
      if (!(e instanceof FactoryError)) throw e;
      found.push({ form: def.id, ...(e.rule ? { rule: e.rule } : {}), code: e.code, message: e.message, ...(e.issues ? { issues: e.issues } : {}) });
    }
  }
  return found;
}
