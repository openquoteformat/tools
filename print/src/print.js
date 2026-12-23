// print.js: the print library. ONE code for Node and the browser; it imports no module of Node.
// The reader (price computation) and LiquidJS are PASSED by the caller, so the same code runs with `src/index.js` or `src/browser.js` of the reader.
//
// RULES (OQF 0.2, Part 3):
//   1. No price is copied or recomputed here: every amount comes from `reader.evaluate`. The only calculation done here is a MINIMUM
//      between amounts the reader already computed ("from" prices).
//   2. Every printed amount carries `data-amount` (exact decimal): a check can replay it.
//   3. An error (unknown code, dimension, option) is VISIBLE (red box) and counted; it can stop the output.
//   4. A supplier adds ITS functions and ITS styles without touching this file (see `extend`, `options.classes`).
//
// Official function names are English; the French names are aliases generated from functions.json.
import { OqfError, esc, normalize, closest, number, euros, per_m2, per_lm, mm, m, percent, FORMATS, cents, configureFormat, createFormats, localeOf } from './text.js';
import { strings, withoutExample } from './strings.js';
import { createAccess, splitTop, roleOf } from './access.js';
import { CATALOGUE, FUNCTIONS, entry, paramNames, valueAliases, aliasTable } from './catalogue.js';
import { installFunctions } from './functions.js';
import { installExtras } from './extras.js';

export const VERSION = '0.2.0';
export { OqfError, esc, normalize, number, euros, per_m2, per_lm, mm, m, percent, FORMATS, configureFormat, cents, CATALOGUE, FUNCTIONS, aliasTable };
export { createPages, shortArguments, paperFormat, templateData, propose } from './short.js';

/** The tags that write nothing but amounts. */
const AMOUNTS_ONLY = new Set(['price', 'from', 'grid', 'matrix', 'example', 'legend']);
/** HTML attributes from an object; empty or undefined values are left out. */
const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false)
  .map(([k, v]) => (typeof v === 'object' ? ` ${k}='${JSON.stringify(v).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'` : ` ${k}="${esc(v)}"`)).join(''); // objects as JSON in single quotes: data-input='{"width":1200}'
/** Joins CSS classes without duplicates or empty ones. */
const classes = (...c) => [...new Set(c.flatMap((x) => String(x ?? '').split(/\s+/)).filter(Boolean))].join(' ');

/** Splits the arguments of a tag `{% name a: 1, b: "x", c %}` into { named: [[name, expression|undefined]], positional: [expression] }. Expressions stay Liquid. */
export function parseArguments(text) {
  const named = [], positional = [];
  for (const part of splitTop(text ?? '')) {
    const nm = part.match(/^([A-Za-z_][\w-]*)\s*:\s*([\s\S]*)$/);
    if (nm && !/^["']/.test(part)) named.push([nm[1], nm[2].trim() === '' ? undefined : nm[2].trim()]);
    else if (/^[A-Za-z_][\w-]*$/.test(part)) named.push([part, undefined]); // a lone word: a flag (true); for `option` it is read as a variable
    else positional.push(part);
  }
  return { named, positional };
}

/** The tags that Part 3 §5.1 does not allow: a template that uses one gets a visible error, and nothing else is written for it. */
export const FORBIDDEN_TAGS = ['include', 'increment', 'decrement', 'echo', 'liquid'];
/** Largest depth of nested `render` (§5.1: at least 16 levels allowed). */
export const MAX_RENDER_DEPTH = 24;
/**
 * LiquidJS as §5.1 restricts it: no `include`, `increment`, `decrement`, `echo`, `liquid` (an error, visible and counted, replaces them), and a bounded depth of `render`.
 * The time, memory and size limits are options of the Liquid instance (`renderLimit`, `memoryLimit`, `parseLimit`: see node.js).
 */
function restrictLiquid(liquid, options) {
  const visible = (code, message) => `<div class="oqf-error" role="alert" data-oqf-error="${code}"><strong>OQF error</strong> ${esc(message)}</div>`;
  const note = (e) => { (options.errors ??= []).push(e); return e; };
  for (const name of FORBIDDEN_TAGS) liquid.registerTag(name, { parse() {}, render(ctx, emitter) { const e = note({ function: name, code: 'tag-not-allowed', message: `the tag {% ${name} %} is not allowed in a template (Part 3 §5.1)` }); emitter.write(visible(e.code, e.message)); } });
  const Render = liquid.tags.render;
  if (Render) {
    let depth = 0;
    liquid.tags.render = class extends Render {
      *render(ctx, emitter) {
        if (depth >= MAX_RENDER_DEPTH) { const e = note({ function: 'render', code: 'render-depth', message: `render is nested deeper than ${MAX_RENDER_DEPTH} levels (Part 3 §5.1)` }); emitter.write(visible(e.code, e.message)); return; }
        depth++; try { yield* super.render(ctx, emitter); } finally { depth--; }
      }
    };
  }
}

/**
 * Registers the filters and tags in `liquid` and returns the library context.
 * @param {object} liquid  LiquidJS instance (`new Liquid()`), Node or browser
 * @param {object} pkg     tariff loaded by the reader (`loadTariff(...)`)
 * @param {object} options
 *   - reader    : REQUIRED, the OQF reader module (index.js or browser.js)
 *   - language  : language of the labels (default: the tariff's)
 *   - mode      : "show" (default: red box) or "stop" (throws at the first problem)
 *   - classes   : default CSS classes per function, e.g. { grid: "my-grid", price: "bold" } (supplier style)
 *   - knownClasses : supplier classes to offer in an editor
 *   - extensions: functions (api) => { api.tag(...); api.filter(...) } called after the installation
 *   - qrcode    : the `qrcode-generator` library (otherwise `qrcode` raises a visible error)
 *   - media     : { images: [index entries], give(entry) -> url } media library; localImage(name) -> url|null
 */
export function install(liquid, pkg, options = {}) {
  restrictLiquid(liquid, options);
  const L = options.reader;
  if (!L || typeof L.evaluate !== 'function') throw new Error('install: options.reader (the OQF reader module) is required');
  const T = createAccess(pkg, L, options);
  const api = { version: VERSION, tariff: T, pkg, reader: L, liquid, options, errors: options.errors ??= [], catalogue: [...FUNCTIONS], implementations: new Map() };
  api.mode = options.mode ?? 'show';
  // language, number style and fixed texts of the output: one set per installation, so several languages can live side by side
  api.language = options.language ?? pkg.document.tariff?.defaultLanguage ?? 'en';
  api.F = createFormats({ ...localeOf(api.language), ...(options.format?.thousands !== undefined ? { thousands: options.format.thousands } : {}), ...(options.format?.euro_space !== undefined ? { space: options.format.euro_space } : {}) });
  const S = strings(api.language); api.S = options.prices === undefined ? S : (key, vars) => withoutExample(S(key, vars));

  // ---- errors -----------------------------------------------------------------------------------------------------
  /** Handles a business error: counts it, then (by mode) throws it or returns a visible red box. */
  api.fail = (e, fn, block = false) => {
    if (!(e instanceof OqfError)) throw e; // a real program failure is never hidden
    api.errors.push({ function: fn, code: e.code, message: e.message });
    if (api.mode === 'stop') { e.message = `[${fn}] ${e.message}`; throw e; }
    const tag = block ? 'div' : 'span';
    return `<${tag} class="oqf-error${block ? '' : ' oqf-error--inline'}" role="alert"${attrs({ 'data-oqf-error': e.code, 'data-oqf-function': fn })}><strong>OQF error</strong> <code>${esc(fn)}</code>: ${esc(e.message)}</${tag}>`;
  };
  /** To call after the rendering: throws one error listing everything that failed (check before the PDF). */
  api.verify = () => { if (api.errors.length) throw new OqfError('render-failed', `${api.errors.length} OQF error(s):\n` + api.errors.map((x) => `  - [${x.function}] ${x.message}`).join('\n'), { errors: api.errors }); };
  /** The prices of the document (Part 5 §9.3): undefined without an edition, else `sale`, `list` or `none`. */
  api.prices = options.prices;
  /** An amount that no reader gave (`manual`, `cell`, `price_text`) is an amount of the supplier: left out with `sale` and `none`, and said. */
  api.leftOut = []; api.supplierAmount = (text, html) => { if (!['sale', 'none'].includes(api.prices)) return html; api.leftOut.push(String(text)); return ''; };
  /** Options and values that the dealer leaves out of its documents (Part 5 §3.2). */
  api.omits = options.omits ?? (() => false);
  api.classFor = (name, params) => classes(options.classes?.[name], params?.class);

  api.tools = { esc, classes, attrs, number, euros, per_m2, per_lm, mm, m, percent, FORMATS, normalize, cents, OqfError };

  /** Target of a function: a product named by `product` or `article` (the code can also give dimensions). */
  api.target = (p) => {
    const name = p.product ?? p.article ?? p.path;
    if (name == null || name === '' || name === true) throw new OqfError('product-missing', 'The parameter `product` (or `article`) is missing.');
    const a = api.findArticle(name);
    return { pid: a.product.id, info: a.product, dims: a.dims ?? {} };
  };
  /** Reader input: free properties + options + dimensions read in the article code. `reserved` = names that are parameters, not properties. */
  api.input = (fnName, p, target) => {
    const v = {};
    for (const [role, val] of Object.entries(target.dims)) { const prop = (() => { try { return T.property(target.pid, role); } catch { return null; } })(); if (prop) v[prop.id] = val; }
    // parameters of the function are reserved; dimensions (integer-mm) and free `<property>` names are properties of the product
    const e = entry('tag', fnName) ?? entry('filter', fnName);
    const reserved = new Set([...(e?.params ?? []).filter((x) => x.type !== 'integer-mm' && x.name !== '<property>').map((x) => x.name), ...(api.extensionReserved?.[fnName] ?? []), 'components']);
    return api.ordered(target.pid, { ...v, ...T.input(target.pid, p, reserved) });
  };

  /** Input with width then height first (their ids come from the roles of the product), the rest in the given order. */
  api.ordered = (pid, input) => {
    const role = (k) => { try { return roleOf(k, T.lib(T.property(pid, k).label)); } catch { return null; } };
    const keys = Object.keys(input), first = ['width', 'height'].flatMap((r) => keys.filter((k) => role(k) === r));
    return Object.fromEntries([...first, ...keys.filter((k) => !first.includes(k))].map((k) => [k, input[k]]));
  };

  // ---- article codes ------------------------------------------------------------------------------------------------
  let codeIndex = null;
  /** Index of the codes: norm(code) -> [{ type, pid, propId?, valueId?, code }]. */
  api.codes = () => {
    if (codeIndex) return codeIndex;
    codeIndex = new Map();
    const add = (code, e) => { const k = normalize(code); if (!k) return; if (!codeIndex.has(k)) codeIndex.set(k, []); codeIndex.get(k).push({ ...e, code }); };
    for (const pid of T.ids()) {
      const info = T.info(pid);
      for (const c of info.codes) add(c, { type: 'product', pid });
      for (const prop of T.def(pid).properties) for (const v of T.valuesOf(prop)) if (v.code) add(v.code, { type: 'value', pid, propId: prop.id, valueId: v.id });
    }
    return codeIndex;
  };
  /** Finds an "article": a product, or an option value by its code; reads the dimensions of a full orderCode. */
  api.findArticle = (name) => {
    if (name && typeof name === 'object' && name.product?.id) return { type: name.type ?? 'product', product: name.product, dims: name.dims ?? {} };
    if (name && typeof name === 'object' && name.id && pkg.document.products[name.id]) return { type: 'product', product: T.info(name.id), dims: {} };
    const text = String(name ?? '').trim();
    for (const pid of T.ids()) { // 1. full orderCode: "VR37-1200x1250-SA" -> product + dimensions
      const pat = T.info(pid).pattern, r = pat && text.match(pat.regex);
      if (r) { const dims = {}; pat.names.forEach((n, i) => { const role = roleOf(n, ''); if (role) dims[role] = Number(r[i + 1]); }); return { type: 'product', product: T.info(pid), dims, code: T.info(pid).code }; }
    }
    const found = api.codes().get(normalize(text)); // 2. exact code (product or option value)
    if (found?.length) {
      const prods = [...new Set(found.filter((x) => x.type === 'product').map((x) => x.pid))];
      if (prods.length === 1) return { type: 'product', product: T.info(prods[0]), dims: {}, code: text };
      if (prods.length > 1) throw new OqfError('article-ambiguous', `The article code "${text}" names several products: ${prods.join(', ')}. Use the identifier.`, { candidates: prods });
      const v = found[0];
      return { type: 'value', product: T.info(v.pid), property: v.propId, value: v.valueId, code: text, others: found.slice(1).map((x) => x.pid) };
    }
    try { return { type: 'product', product: T.product(text), dims: {} }; } catch (e) { // 3. fallback: identifier or label
      if (!(e instanceof OqfError) || e.code !== 'product-unknown') throw e;
      const near = closest(text, [...new Set([...api.codes().keys()].map((k) => api.codes().get(k)[0].code))]);
      throw new OqfError('article-unknown', `Article code "${text}" unknown. Close codes: ${near.join(', ') || '(none)'}.`, { suggestions: near });
    }
  };

  /** Option path "product.property.value" -> { product, prop, value }. */
  api.path = (text) => {
    const parts = String(text ?? '').split('.');
    if (parts.length === 2) { // "product.property": a property with its own price (limiter, per m²...); a choice without value stays an error
      let simple = null;
      try {
        const product = parts[0] === 'common' ? T.product(T.ids().find((id) => { try { T.property(id, parts[1]); return true; } catch { return false; } }) ?? parts[0]) : T.product(parts[0]);
        const prop = T.property(product.id, parts[1]);
        if (prop.type !== 'choice') simple = { product, prop, value: { id: prop.type === 'boolean' ? true : 1, label: T.lib(prop.label), code: null, price: prop.price, raw: prop }, simple: true };
      } catch (e) { if (!(e instanceof OqfError)) throw e; }
      if (simple) return simple;
    }
    if (parts.length < 3) { // an article code of a value is accepted alone
      const a = api.findArticle(text);
      if (a.type === 'value') { const prop = T.def(a.product.id).properties.find((p) => p.id === a.property); return { product: a.product, prop, value: T.valuesOf(prop).find((v) => v.id === a.value) }; }
      throw new OqfError('path-invalid', `"${text}": an option path is written "product.property.value" (3 parts)`);
    }
    const [pn, prn, ...rest] = parts;
    const product = T.product(pn === 'common' ? (T.ids().find((id) => { try { return T.property(id, prn).type === 'choice'; } catch { return false; } }) ?? pn) : pn);
    const prop = T.property(product.id, prn);
    if (prop.type !== 'choice') throw new OqfError('property-without-values', `${product.id}.${prop.id} is not a choice: no values to list`);
    return { product, prop, value: T.value(product.id, prop, rest.join('.')) };
  };

  // ---- registration of tags and filters ------------------------------------------------------------------------------
  /** Time spent by function and product in the document being rendered: what the message of the time limit names. */
  api.spent = new Map();
  api.clock = (fn, what, t0) => { const of = typeof what === 'string' ? what : what?.id, k = of ? `${fn} of ${of}` : fn; api.spent.set(k, (api.spent.get(k) ?? 0) + performance.now() - t0); };
  api.slowest = () => [...api.spent].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, ms]) => `${k} ${(ms / 1000).toFixed(1)} s`).join(', ');
  /** Names under which a function is registered: the official one and the aliases of functions.json. */
  const namesOf = (type, name) => [name, ...(entry(type, name)?.aliases?.fr ?? [])];
  /** Registers a tag implementation `render(params, api) -> html` and declares it (with its French aliases) to LiquidJS. */
  api.tag = (name, def, sheet) => {
    if (sheet && !api.catalogue.some((f) => f.name === name && f.type === 'tag')) api.catalogue.push({ type: 'tag', category: 'supplier', params: [], description: { en: '', fr: '' }, output: { type: 'block', classes: [] }, ...sheet, name, origin: 'extension' });
    if (def.reserved) (api.extensionReserved ??= {})[name] = def.reserved;
    api.implementations.set(name, def);
    const table = entry('tag', name);
    const pnames = paramNames(table), vals = valueAliases(table);
    for (const registered of namesOf('tag', name)) {
      liquid.registerTag(registered, {
        parse(token) { this.parsed = parseArguments(token.args); },
        *render(lctx, emitter) {
          const p = {};
          const canon = (k) => { const key = k.replace(/-/g, '_'); return pnames.get(key) ?? key; };
          for (const [k, expr] of this.parsed.named) p[canon(k)] = expr === undefined ? true : yield this.liquid._evalValue(expr, lctx);
          for (const [k, tbl] of Object.entries(vals)) if (typeof p[k] === 'string' && tbl[p[k]]) p[k] = tbl[p[k]]; // French values of enumerated parameters
          const pos = [];
          for (const expr of this.parsed.positional) pos.push(yield this.liquid._evalValue(expr, lctx));
          if (def.positional) { // first argument without a name (e.g. {% option "c2.colour.white" %})
            let val = pos[0];
            if (val === undefined) { const first = this.parsed.named.find(([, e]) => e === undefined); if (first) { val = yield this.liquid._evalValue(first[0], lctx); delete p[canon(first[0])]; } }
            if (val !== undefined) p[def.positional] = val;
          }
          if (api.prices === 'none' && AMOUNTS_ONLY.has(name)) { if (def.block !== false) emitter.write(''); return; }
          let html;
          const t0 = performance.now();
          try { html = def.render(p, api); } catch (e) { html = api.fail(e, name, def.block !== false); }
          api.clock(`{% ${name} %}`, p.product ?? (def.positional ? p[def.positional] : undefined), t0);
          emitter.write(api.emit(html, def.block !== false));
        },
      });
    }
  };
  /** Output of a function: the HTML as is, or (while rendering a Markdown page) a token replaced after markdown-it, so Markdown never touches produced HTML. */
  api.emit = (html, block) => {
    if (!api.tokens) return html;
    api.tokens.push(html);
    return block ? `\n\n<div data-oqf-token="${api.tokens.length - 1}"></div>\n\n` : `⁣${api.tokens.length - 1}⁣`;
  };
  /** Registers a filter. The positional order comes from the params of its catalogue entry (position 0 is the filtered value). */
  api.filter = (name, fn, sheet) => {
    if (sheet && !api.catalogue.some((f) => f.name === name && f.type === 'filter')) api.catalogue.push({ type: 'filter', category: 'supplier', params: [], description: { en: '', fr: '' }, output: { type: 'text', classes: [] }, ...sheet, name, origin: 'extension' });
    const e = entry('filter', name), pnames = paramNames(e);
    const withPos = (e?.params ?? []).filter((x) => x.position !== undefined).sort((a, b) => a.position - b.position);
    const order = (withPos.length ? withPos : (e?.params ?? []).filter((x) => x.name !== '<property>')).map((x) => x.name).slice(1); // the first is the filtered value
    for (const registered of namesOf('filter', name)) {
      liquid.registerFilter(registered, function (value, ...args) {
        const p = {};
        let pos = 0;
        for (const a of args) {
          if (Array.isArray(a) && a.length === 2 && typeof a[0] === 'string') p[pnames.get(a[0]) ?? a[0]] = a[1]; // "width: 1200" arrives as [name, value]
          else p[order[pos++] ?? `_${pos}`] = a;
        }
        const t0 = performance.now();
        try { return fn(value, p, api); } catch (err) { return api.fail(err, name, false); } finally { api.clock(`| ${name}`, value, t0); }
      });
    }
  };

  configureFormat(options.format ?? {});
  installFunctions(api);
  installExtras(api);
  for (const ext of options.extensions ?? []) ext(api);
  return api;
}

/** Extension: a supplier calls `extend(api, (api) => { api.tag(...); api.filter(...) })`; same as `options.extensions`. */
export function extend(api, extension) { extension(api); return api; }

/** The catalogue (base and extensions) with, for each parameter taking a list, the resolved source description. */
export function resolvedCatalogue(api) {
  return api.catalogue.map((f) => ({ ...f, params: f.params.map((p) => (p.values?.source ? { ...p, values: { ...p.values, description: CATALOGUE.sources?.[p.values.source] } } : p)) }));
}
