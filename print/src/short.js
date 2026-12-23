// short.js: paper formats, the data offered to templates, Markdown pages with the short syntax, and editor proposals.
import { dealerWords } from './strings.js';
import { OqfError, esc, distance, FORMATS } from './text.js';
import { roleOf } from './access.js';
import { CATALOGUE, FUNCTIONS } from './catalogue.js';

// ---- paper ---------------------------------------------------------------------------------------------------------
const SIZES = { A0: [841, 1189], A1: [594, 841], A2: [420, 594], A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148], B4: [250, 353], B5: [176, 250], Letter: [216, 279], Legal: [216, 356], Tabloid: [279, 432] };
/** "A4 portrait", "A3 landscape", "A4-landscape", "A4" (French "paysage" accepted) -> { size, orientation, w, h (mm), token (§8.1: `A4`, `A3-landscape`), css }. Default: portrait. */
export function paperFormat(text) {
  const m = String(text).trim().match(/^([A-Za-z0-9]+)(?:[\s-]+(portrait|paysage|landscape))?$/);
  const name = m && Object.keys(SIZES).find((k) => k.toLowerCase() === m[1].toLowerCase());
  if (!name) throw new OqfError('paper-unknown', `unknown paper format: "${text}" (examples: A4 portrait, A3 landscape; sizes: ${Object.keys(SIZES).join(', ')})`);
  const landscape = /paysage|landscape/i.test(m[2] || '');
  const [a, b] = SIZES[name];
  return { size: name, orientation: landscape ? 'landscape' : 'portrait', w: landscape ? b : a, h: landscape ? a : b, token: landscape ? `${name}-landscape` : name, css: `${name} ${landscape ? 'landscape' : 'portrait'}` };
}

// ---- data of the tariff for templates ---------------------------------------------------------------------------------
/** Tables printed by `grid` for a product: one per combination of the choices left free (same rule as the tag). */
function tablesOf(api, pid) {
  const T = api.tariff, mod = T.model(pid);
  const sources = mod.grid ? [{ g: mod.grid, imposed: {} }] : (mod.branches ?? []).map((b) => ({ g: b.grid, imposed: { [b.value.prop]: b.value.id } }));
  const out = [];
  for (const { g, imposed } of sources) {
    const dims = g.axes.filter((a) => a.numeric && a.prop), free = g.axes.filter((a) => !a.numeric && a.prop);
    const others = dims.length === 2 ? free : dims.length === 1 ? free.slice(1) : free.slice(2);
    const combos = others.reduce((acc, a) => acc.flatMap((c) => T.sliceValues(a).map((v) => ({ ...c, [a.prop]: v }))), [{}]);
    for (const c of combos) out.push({ options: Object.entries({ ...imposed, ...c }).map(([k, v]) => `${k}=${v}`).join(',') });
  }
  return out;
}

/** The `tariff` object offered to templates: ranges, products, common options. No price: amounts come from the tags. */
export function templateData(api) {
  const T = api.tariff, doc = T.doc;
  const only = api.options.products; // an edition prints some of the products (Part 5 §3.3)
  const products = T.ids().filter((pid) => !only || only.has(pid)).map((pid) => {
    const info = T.info(pid), mod = T.model(pid), def = T.def(pid);
    const axes = (mod.grid ? [mod.grid] : (mod.branches ?? []).map((b) => b.grid)).flatMap((g) => g.axes);
    const dim = (role) => { const a = axes.find((x) => x.numeric && x.role === role); return a ? { min: Math.min(...a.values), max: Math.max(...a.values) } : null; };
    const axisProps = new Set(axes.map((a) => a.prop).filter(Boolean));
    const own = def.properties.filter((pr) => !axisProps.has(pr.id) && !roleOf(pr.id, T.lib(pr.label)) && (pr.type === 'choice' ? T.valuesOf(pr).some((v) => v.price !== undefined) : pr.price !== undefined) && !api.omits(pid, pr.id));
    const color = def.properties.find((pr) => pr.type === 'choice' && /colou?r|couleur|teinte/i.test(pr.id) && T.valuesOf(pr).length >= 2)?.id ?? null; // colour property -> swatches
    let base = !!(mod.grid || mod.branches); // is there a base price to show (a table, or a computable "from")?
    if (!base) { try { base = !!T.minimum(pid); } catch { base = false; } }
    return { id: pid, color, base, code: info.code, label: info.label, technical_label: info.technical_label, price_kind: mod.grid ? 'grid' : mod.branches ? 'branches' : 'formula', has_grid: !!(mod.grid || mod.branches),
      tables: mod.grid || mod.branches ? tablesOf(api, pid) : [], width: dim('width'), height: dim('height'),
      options: own.filter((pr) => pr.id !== color).map((pr) => pr.id), signature: own.filter((pr) => pr.id !== color).map((pr) => pr.id + '|' + (pr.type === 'choice' ? T.valuesOf(pr).map((v) => v.id + ':' + JSON.stringify(v.price ?? null)).join(',') : JSON.stringify(pr.price))) };
  });
  // common properties: same values and same prices in at least 3 products -> printed once
  const count = new Map();
  for (const p of products) p.signature.forEach((sg) => { const o = count.get(sg) ?? { id: sg.split('|')[0], products: [] }; o.products.push(p.id); count.set(sg, o); });
  const frequent = [...count.entries()].filter(([, o]) => o.products.length >= 3);
  const common = frequent.map(([, o]) => ({ id: o.id, label: T.lib(T.def(o.products[0]).properties.find((x) => x.id === o.id).label), product: o.products[0], count: o.products.length }));
  const commonSigs = new Set(frequent.map(([sg]) => sg));
  for (const p of products) { p.own_options = p.options.filter((id, i) => !commonSigs.has(p.signature[i])); delete p.signature; }
  const byId = new Map(products.map((p) => [p.id, p])), seen = new Set(), ranges = [];
  // ranges hold ranges, at any depth: each one that holds products is listed, in the order of the tariff, so a product prints under its own range
  const all = [];
  const walk = (list) => { for (const r of list ?? []) { all.push(r); walk(r.ranges); } };
  walk(doc.ranges);
  for (const r of all) { const ids = (r.products ?? []).filter((x) => byId.has(x) && !seen.has(x)); ids.forEach((x) => seen.add(x)); if (ids.length) ranges.push({ id: r.id, label: r.label ?? r.id, products: ids.map((x) => byId.get(x)) }); }
  const rest = products.filter((p) => !seen.has(p.id));
  if (rest.length) { const r0 = all.find((r) => !(r.products ?? []).length && !(r.ranges ?? []).length); ranges.push({ id: r0?.id ?? 'products', label: r0?.label ?? (api.prices === undefined ? (ranges.length ? 'Other products' : 'Products') : dealerWords(api.language, {}).words[ranges.length ? 'other_products' : 'products']), products: rest }); }
  for (const g of ranges) for (const p of g.products) p.range = g.id;
  const lab = (x) => (x && typeof x === 'object' ? T.lib(x) : x);
  for (const g of ranges) g.label = lab(g.label);
  return { id: doc.tariff.id, version: doc.tariff.version, label: lab(doc.tariff.label), supplier: api.options.hideSupplier ? {} : doc.supplier ?? {}, ranges, products, common };
}

// ---- Markdown pages (short syntax) ---------------------------------------------------------------------------------------
/** Splits "c2 d70 rules=1000,1500 title="My title"" into { pos, kv }. */
export function shortArguments(s) {
  const pos = [], kv = {}; const re = /([\w-]+)=("[^"]*"|\S+)|"([^"]*)"|(\S+)/g; let m;
  while ((m = re.exec(s))) { if (m[1]) kv[m[1]] = m[2].replace(/^"|"$/g, ''); else pos.push(m[3] ?? m[4]); }
  return { pos, kv };
}
const lq = (x) => (x === true || x === false || x === 'true' || x === 'false' || /^-?\d+(\.\d+)?$/.test(x) ? String(x) : JSON.stringify(String(x))); // Liquid value: a number or a string
/** The short blocks and the order of their unnamed values come from the catalogue (`short.order` of each tag). */
const SHORT = Object.fromEntries(FUNCTIONS.filter((f) => f.type === 'tag' && f.short).map((f) => [f.name, f.short.order ?? []]));
const SHORT_BLOCKS = Object.keys(SHORT);
/** Block name (official or French alias) -> official name; undefined when it is not a short block. */
function blockName(n) {
  if (SHORT_BLOCKS.includes(n)) return n;
  const f = FUNCTIONS.find((x) => x.type === 'tag' && SHORT_BLOCKS.includes(x.name) && (x.aliases?.fr ?? []).includes(n));
  return f?.name;
}
const ALL_BLOCK_NAMES = () => [...SHORT_BLOCKS, ...FUNCTIONS.filter((x) => x.type === 'tag' && SHORT_BLOCKS.includes(x.name)).flatMap((x) => x.aliases?.fr ?? [])];

/** The choice (finish, frame...) of the product that has a value named `word`: returns the property identifier. */
function propertyOfValue(api, pid, word) {
  const T = api.tariff;
  for (const pr of T.def(pid).properties) if (pr.type === 'choice') { try { T.value(pid, pr, word); return pr.id; } catch { /* not this one */ } }
  return null;
}

/** Translates a short block [name ...] to the equivalent LiquidJS tag. */
function blockToLiquid(api, name, rest) {
  const { pos, kv } = shortArguments(rest), order = SHORT[name] ?? [], params = {};
  pos.forEach((v, i) => { if (order[i]) params[order[i]] = v; });
  if (params.choice !== undefined) { // "d70" -> the real name of the choice
    if (params.product) { const pid = api.tariff.product(params.product).id, prop = propertyOfValue(api, pid, params.choice); if (prop) params[prop] = params.choice; }
    delete params.choice;
  }
  if (name === 'grid') { kv.dividers ??= kv.traits ?? 'auto'; delete kv.traits; kv.zebra ??= kv.zebre ?? true; delete kv.zebre; } // short defaults: thick rule every 500 mm, light zebra
  for (const [k, v] of Object.entries(kv)) params[k] = v;
  return `{% ${name} ${Object.entries(params).map(([k, v]) => `${k.replace(/-/g, '_')}: ${lq(v)}`).join(', ')} %}`;
}

/** `width=1200`, `height=1500` (English names and French aliases `largeur`, `hauteur`, short `w`, `l`, `h`) or `property=value` -> { name: value }; null when `a` is not an assignment. */
const DIMENSIONS = { width: 'width', largeur: 'width', w: 'width', l: 'width', height: 'height', hauteur: 'height', h: 'height' };
function keyValue(a) {
  const m = String(a).match(/^([\w-]+)=(.+)$/); if (!m) return null;
  return { [DIMENSIONS[m[1].toLowerCase()] ?? m[1].replace(/-/g, '_')]: m[2].replace(/^"|"$/g, '') };
}

/** Translates {price path args | settings} to price / from / option. */
function priceToLiquid(api, expr, variables) {
  const [left, ...after] = expr.split('|').map((x) => x.trim()); // what follows `|` are the settings: `+` the sign, `unit` the symbol, `whole` no cents, `bare` the number alone (§6.3)
  const settings = {};
  for (const w of after.join(' ').split(/\s+/).filter(Boolean)) {
    if (w === '+') settings.sign = true; else if (['unit', 'whole', 'bare'].includes(w)) settings[w] = true;
    else throw new OqfError('setting-unknown', `{price ${left} | ${w}}: "${w}" is not a setting (+, unit, whole, bare).`);
  }
  const flags = [settings.sign && '_sign: true', settings.whole && '_whole: true', settings.bare && '_bare: true', settings.unit && '_unit: true'].filter(Boolean);
  let [path, ...args] = left.split(/\s+/);
  if (variables?.[path]) path = variables[path]; // short name declared in the variables
  const parts = path.split('.');
  if (parts[1] === 'base') { // product.base [choice] [hNNN lNNN | min]
    const pid = api.tariff.product(parts[0]).id, p = { product: pid };
    let min = false;
    for (const a of args) {
      if (keyValue(a)) Object.assign(p, keyValue(a)); // width=1200, height=1500, largeur=..., hauteur=..., or a property=value
      else if (a === 'min' || a === 'max') min = a;
      else if (/^h\d+$/.test(a)) p.height = a.slice(1);
      else if (/^[lw]\d+$/.test(a)) p.width = a.slice(1);
      else { const pr = propertyOfValue(api, pid, a); if (!pr) throw new OqfError('value-unknown', `{price ${left}}: "${a}" is neither a dimension (h500, w750) nor a choice of the product ${pid}.`); p[pr] = a; }
    }
    const a = Object.entries(p).map(([k, v]) => `${k}: ${lq(v)}`).join(', ');
    const all = [a, ...flags].filter(Boolean).join(', ');
    return min ? `{% from ${all}, text: "" %}` : `{% price ${all}, price: "base" %}`;
  }
  const extra = [];
  for (const a of args) { if (/^h\d+$/.test(a)) extra.push(`height: ${a.slice(1)}`); else if (/^[lw]\d+$/.test(a)) extra.push(`width: ${a.slice(1)}`); else if (keyValue(a)) extra.push(...Object.entries(keyValue(a)).map(([k, v]) => `${k}: ${lq(v)}`)); }
  return `{% option "${path}", display: "price"${settings.sign ? '' : ', sign: false'}${extra.length ? ', ' + extra.join(', ') : ''}${flags.filter((f) => !f.startsWith('_sign')).length ? ', ' + flags.filter((f) => !f.startsWith('_sign')).join(', ') : ''} %}`;
}

/**
 * Creates the Markdown page engine: `render(text, { variables })` -> { meta, html }.
 * Chain: front matter -> short syntax ([block], {price}, :::, ==x==) translated -> LiquidJS (layout, block, render)
 *   -> tag outputs turned into tokens -> markdown-it -> tokens put back. A mistake becomes a red box, never a wrong price.
 */
export function createPages(api, { markdownit }) {
  const md = markdownit({ html: true, linkify: false, typographer: false });
  const frontMatter = (src) => {
    const m = src.replace(/\r/g, '').match(/^---\n([\s\S]*?)\n---\n?/); if (!m) return { meta: {}, body: src };
    const meta = {}; for (const l of m[1].split('\n')) { const k = l.match(/^([\w-]+)\s*:\s*(.*)$/); if (k) meta[k[1]] = k[2].trim().replace(/^["']|["']$/g, ''); }
    return { meta, body: src.slice(m[0].length) };
  };
  const inlineError = (err) => { api.errors.push({ function: 'page', code: err.code, message: err.message }); return `<span class="oqf-error oqf-error--inline" role="alert" data-oqf-error="${esc(err.code)}"><strong>OQF error</strong> ${esc(err.message)}</span>`; };
  const guarded = (f) => { try { return f(); } catch (err) { if (!(err instanceof OqfError)) throw err; return inlineError(err); } };
  /** A layout called in one line -> {% render %}; the order of unnamed values is read in the template (comment "order: a, b"). */
  const layoutCall = (name, rest) => {
    const { pos, kv } = shortArguments(rest);
    const order = ((api.templates?.[`layouts/${name}`] ?? '').match(/order\s*:\s*([\w ,-]+)/) ?? [])[1]?.split(',').map((x) => x.trim()) ?? [];
    const params = {}; pos.forEach((v, i) => { if (order[i]) params[order[i]] = v; }); Object.assign(params, kv);
    return `{% render "layouts/${name}", ${Object.entries(params).map(([k, v]) => `${k.replace(/-/g, '_')}: ${lq(v)}`).join(', ')} %}`;
  };
  const translate = (body, variables = {}) => {
    let t = body;
    t = t.replace(/\{(?:price|prix)\s+([^}%{]+)\}/g, (_, e) => guarded(() => priceToLiquid(api, e.trim(), variables)));
    t = t.replace(/\[([a-zà-ÿ][a-zà-ÿ0-9_-]*)((?:\s[^\]\n]*)?)\](?!\()/gi, (all, name, rest) => {
      const n = name.toLowerCase(), official = blockName(n);
      if (official) return guarded(() => blockToLiquid(api, official, rest.trim(), variables));
      if (n === 'layout' || n === 'mise-en-page') { const { pos } = shortArguments(rest.trim()); return guarded(() => layoutCall(pos[0], rest.trim().slice(pos[0].length).trim())); }
      if (api.templates?.[`layouts/${name}`] !== undefined) return guarded(() => layoutCall(name, rest.trim())); // [table-and-photo ...]: a page layout called by its name (§6.3)
      const close = ALL_BLOCK_NAMES().find((b) => distance(b, n) <= 1); // typo of a known block; otherwise the bracket stays text
      return close ? inlineError(new OqfError('block-unknown', `block [${n}] unknown; did you mean [${close}]?`)) : all;
    });
    t = t.replace(/^:::[ \t]*([\w-]+)[ \t]*([^\n]*)\n([\s\S]*?)^:::[ \t]*$/gm, (_, name, title, content) => {
      if (name === 'columns' || name === 'colonnes') return `\n<div class="oqf-columns-md"><div>\n\n${content.split(/^\|\|\|[ \t]*$/m).join('\n\n</div><div>\n\n')}\n\n</div></div>\n`;
      return `\n<div class="oqf-callout oqf-callout--${name}">\n${title ? `<p class="oqf-callout__title">${title}</p>\n` : ''}\n${content}\n</div>\n`;
    });
    return t.replace(/==([^=\n]+)==/g, '<mark>$1</mark>'); // highlight
  };
  return {
    translate,
    async render(src, { variables = {}, liquid = api.liquid } = {}) {
      const { meta, body } = frontMatter(src);
      let t = translate(body, variables);
      const layout = meta.layout ?? meta['mise-en-page'];
      if (layout) { // the page is the content of the layout: the text goes in its block (`body`, else `content`, else the first); a layout with no block is drawn before the text
        const blocks = [...(api.templates?.[`layouts/${layout}`] ?? '').matchAll(/\{%-?\s*block\s+(\w+)/g)].map((m) => m[1]);
        if (blocks.length) t = `{% layout "layouts/${layout}" %}{% block ${blocks.includes('body') ? 'body' : blocks.includes('content') ? 'content' : blocks[0]} %}\n\n${t}\n\n{% endblock %}`; // blank lines: the page is Markdown inside the HTML of the layout
        else t = `{% render "layouts/${layout}"${Object.entries(meta).filter(([k]) => !['layout', 'mise-en-page', 'page', 'paper', 'id', 'class'].includes(k)).map(([k, v]) => `, ${k.replace(/-/g, '_')}: ${lq(v)}`).join('')} %}\n` + t;
      }
      api.tokens = [];
      try {
        const out = await liquid.parseAndRender(t, { meta, page: meta });
        const tokens = api.tokens;
        return { meta, html: md.render(out).replace(/<div data-oqf-token="(\d+)"><\/div>/g, (_, i) => tokens[i]).replace(/⁣(\d+)⁣/g, (_, i) => tokens[i]) };
      } finally { api.tokens = null; }
    },
  };
}

// ---- proposals for an editor (autocomplete): the possible values drawn from the package ------------------------------------
/**
 * Possible values for a source of the catalogue.
 * @param {object} api context returned by `install`
 * @param {string} source one key of the catalogue `sources`
 * @param {object} [ctx] { product, property } for dependent sources
 * @returns {Array<{value: string, label?: string}>}
 */
export function propose(api, source, ctx = {}) {
  const T = api.tariff;
  switch (source) {
    case 'products': return T.ids().map((id) => { const i = T.info(id); return { value: id, code: i.code, label: i.label }; });
    case 'article-codes': { const out = [], seen = new Set(); for (const [k, list] of api.codes()) for (const e of list) { const key = `${e.type}|${e.pid}|${e.propId ?? ''}|${k}`; if (seen.has(key)) continue; seen.add(key); out.push({ value: e.code, label: e.type === 'product' ? T.info(e.pid).label : `${T.info(e.pid).label}: ${e.propId}`, type: e.type, product: e.pid }); } return out; }
    case 'properties': { const pid = T.product(ctx.product).id; return T.def(pid).properties.map((p) => ({ value: p.id, label: T.lib(p.label), type: p.type })); }
    case 'values': { const pid = T.product(ctx.product).id; const props = ctx.property ? [T.property(pid, ctx.property)] : T.def(pid).properties.filter((p) => p.type === 'choice'); return props.flatMap((p) => T.valuesOf(p).map((v) => ({ value: v.id, label: v.label, code: v.code, property: p.id }))); }
    case 'option-paths': return T.ids().flatMap((pid) => T.def(pid).properties.filter((p) => p.type === 'choice').flatMap((p) => T.valuesOf(p).map((v) => ({ value: `${pid}.${p.id}.${v.id}`, label: v.label }))));
    case 'dimensions': { const pid = T.product(ctx.product).id; const g = T.model(pid).grid; return g ? g.axes.filter((a) => a.numeric).flatMap((a) => a.values.map((v) => ({ value: String(v), axis: a.role ?? a.id }))) : []; }
    case 'assignments': { const pid = T.product(ctx.product).id; return T.def(pid).properties.filter((p) => p.type === 'choice').flatMap((p) => T.valuesOf(p).map((v) => ({ value: `${p.id}=${v.id}`, label: `${T.lib(p.label)}: ${v.label}` }))); }
    case 'formats': return Object.keys(FORMATS).map((value) => ({ value }));
    case 'css-classes': return [...(api.catalogue.flatMap((f) => f.output?.classes ?? [])), ...(api.options.knownClasses ?? [])].filter((v, i, a) => a.indexOf(v) === i).map((value) => ({ value }));
    default: throw new OqfError('source-unknown', `source "${source}" unknown. Sources: ${Object.keys(CATALOGUE.sources ?? {}).join(', ')}`);
  }
}
