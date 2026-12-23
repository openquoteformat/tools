// functions.js: the functions of the base: price, from, option, options, grid, example, explain and the filters that find and compute.
// The HTML written here is the contract of functions.json (spec/print/0.2): every class is `oqf-*`, every amount carries data-amount.
import { OqfError, cents } from './text.js';
import { roleOf, readSelection } from './access.js';
import { formInWords, explainProduct } from './explain.js';

const listOf = (x) => (x == null || x === '' || x === true ? [] : String(x).split(/[,;]+/).map((s) => s.trim()).filter(Boolean));
const numberSet = (x) => new Set(String(x ?? '').split(/[,;\s]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n)));
/** Names that the short syntax passes to the tags `price`, `from` and `option` for the settings after `|` (not properties). */
const SHORT_SETTINGS = ['_sign', '_whole', '_bare', '_unit'];
/** A CSS colour: a theme token ("rose" -> var(--color-rose, ...)) or a CSS value ("#fcc", "rgb(...)"). */
const cssColor = (c, fallback) => { const t = String(c ?? '').trim(); if (!t) return fallback; return /^[a-z][a-z0-9-]*$/i.test(t) && !/^(red|blue|green|black|white|gray|grey|yellow|pink|orange|purple|cyan|magenta|transparent)$/i.test(t) ? `var(--color-${t}, ${fallback})` : t; };

export function installFunctions(api) {
  const { tariff: T, tools: O } = api;
  const F = api.F, S = api.S;
  const fmt = (name) => { const f = F.FORMATS[name ?? 'euros']; if (!f) throw new OqfError('format-unknown', `Format "${name}" unknown. Formats: ${Object.keys(F.FORMATS).join(', ')}.`); return f; };
  api.fmt = fmt;
  /**
   * The text of an amount with the settings of the short syntax `{price … | + whole bare unit}` (§6.3): `_sign` writes the sign, `_whole` no cents (rounded to the unit),
   * `_bare` the number without the symbol, `_unit` the symbol (the default). Without a setting it is the format of the tag.
   */
  api.amountText = (p, amount) => {
    if (!p._sign && !p._whole && !p._bare && !p._unit) return fmt(p.format)(amount);
    let a = String(amount); const neg = a.startsWith('-'); a = a.replace('-', '');
    if (p._whole) { const [i, d = ''] = a.split('.'); a = String(BigInt(i) + (Number((d + '0')[0]) >= 5 ? 1n : 0n)); }
    const body = p._bare ? F.number(a, { decimals: p._whole ? 0 : 2, short: true }) : p._whole ? F.number(a, { decimals: 0 }) + F.space + '\u20ac' : fmt(p.format)(a);
    return (neg ? '\u2212 ' : p._sign ? '+ ' : '') + body;
  };
  api.optionInline = (p, c) => optionInline(api, p, c);
  /** Label of a quantity (a computed value or a property) without its unit: "Area (m²)" -> "area". */
  api.quantityLabel = (pid) => (id) => { const x = T.def(pid).computed.find((y) => y.id === id) ?? T.def(pid).properties.find((y) => y.id === id); return x?.label ? T.lib(x.label).replace(/\s*\(.*\)\s*$/, '').toLowerCase() : null; };
  api.words = (pid) => ({ F, S, quantityLabel: api.quantityLabel(pid), sale: api.prices === 'sale' ? { percent: api.options.samePercent === true } : null });

  // ---- filters: find ----
  api.filter('product', (v) => productObject(T, T.product(v)));
  api.filter('article', (v) => articleObject(T, api.findArticle(v)));
  api.filter('label', (v) => labelOf(api, v));
  api.filter('exists', (v) => { try { labelOf(api, v); return true; } catch (e) { if (e instanceof OqfError) return false; throw e; } });
  // ---- filters: compute ----
  // An amount from the reader travels as a String that remembers where it comes from; the format filters (euros, number...) turn it into a MARKED element
  const tagged = (amount, source) => Object.assign(new String(String(amount)), { oqfSource: { ...source, amount: String(amount) } });
  const marked = (v, text) => (v?.oqfSource ? `<span class="oqf-price" data-oqf="filter"${api.tools.attrs({ 'data-product': v.oqfSource.product, 'data-input': v.oqfSource.input, 'data-amount': v.oqfSource.amount, 'data-line': v.oqfSource.line, 'data-versus': v.oqfSource.versus, 'data-versus-line': v.oqfSource.versusLine, 'data-via': 'filter' })}>${api.tools.esc(text)}</span>` : text);
  const targetAndInput = (name, v, p) => { const target = api.target({ product: v }); return { target, input: api.input(name, p, target) }; };
  api.filter('amount', (v, p) => { const { target, input } = targetAndInput('amount', v, p); return tagged(T.price(target.pid, input).amount, { product: target.pid, input: api.ordered(target.pid, input) }); });
  api.filter('minimum', (v, p) => { const { target, input } = targetAndInput('minimum', v, p); const r = T.smallest(target.pid, input); if (!r) throw new OqfError('price-unavailable', `No base price for ${target.pid}`); return tagged(r.amount, { product: target.pid, input: api.ordered(target.pid, r.input ?? input) }); });
  api.filter('surcharge', (v, p) => { const c = api.path(v); const input = api.input('surcharge', p, { pid: c.product.id, dims: {} }); const r = T.supplement(c.product.id, c.prop, c.value.id, input); if (!r.available) throw new OqfError('option-unavailable', `${v}: ${r.reason}`); return tagged(r.amount, { product: c.product.id, input: api.ordered(c.product.id, { ...input, [c.prop.id]: c.value.id }), ...(r.difference ? { versus: api.ordered(c.product.id, input), versusLine: r.offset } : { line: c.prop.id }) }); });
  // ---- filters: formats ----
  for (const name of ['euros', 'per_m2', 'per_lm', 'mm', 'm', 'percent']) api.filter(name, (v, p) => { if (v === '' || v == null) throw new OqfError('number-empty', `| ${name}: empty value`); return marked(v, F[name](String(v), p.short === true || p.short === 'true')); });
  api.filter('number', (v, p) => (v === '' || v == null ? '' : marked(v, F.number(String(v), { decimals: Number(p.decimals ?? 2), short: p.short === true }))));
  api.filter('explain', (v) => explanationText(api, v).join(' '));

  // ---- tag price ----
  api.tag('price', { block: false, reserved: [...SHORT_SETTINGS, 'price'], render(p) {
    const target = api.target(p), input = api.input('price', p, target);
    if (p.price !== undefined && p.price !== true && String(p.price) !== 'total') {
      // the base price alone, by the rule of the grid: the lines `base` and those of the choices given, and the document says so
      if (String(p.price) !== 'base') throw new OqfError('price-unknown', `price "${p.price}" unknown (base, total)`);
      const m = T.makeable(target.pid, input), given = Object.keys(input).filter((k) => k !== 'components');
      const amount = m ? T.basePart(m.r.res, given) : null;
      if (amount === null) throw new OqfError('price-unavailable', `No base price for ${target.pid}.`);
      const text = money(amount);
      // said only when something comes on top of it
      const beyond = m.r.res.lines.some((l) => l.kind !== 'base' && l.kind !== 'eco' && l.visibility !== 'hidden' && !given.includes(l.id) && Number(l.amount)) || (m.r.res.components ?? []).some((c) => c.instances.some((i) => Number(i.total)));
      return `<span class="${O.classes('oqf-price', api.classFor('price', p))}"${O.attrs({ 'data-oqf': 'price', 'data-product': target.pid, 'data-input': { ...input, ...m.with }, 'data-amount': text, 'data-part': 'base', 'data-includes': given.length ? given.join(' ') : undefined })}>${O.esc(api.amountText(p, text))}</span>${beyond ? `<small class="oqf-price__scope"> (${O.esc(S('base_only'))})</small>` : ''}`;
    }
    const r = T.price(target.pid, input);
    return `<span class="${O.classes('oqf-price', api.classFor('price', p))}"${O.attrs({ 'data-oqf': 'price', 'data-product': target.pid, 'data-input': input, 'data-amount': r.amount })}>${O.esc(api.amountText(p, r.amount))}</span>`;
  } });

  // ---- tag from ----
  api.tag('from', { block: false, reserved: SHORT_SETTINGS, render(p) {
    const target = api.target(p), input = api.input('from', p, target);
    const r = T.smallest(target.pid, input);
    if (!r) throw new OqfError('price-unavailable', `No base price can be computed for ${target.pid}.`);
    const ri = api.ordered(target.pid, r.input);
    const dim = (role) => { const k = Object.keys(ri).find((x) => { try { return roleOf(x, T.lib(T.property(target.pid, x).label)) === role; } catch { return false; } }); return k === undefined ? null : ri[k]; };
    const w = dim('width'), h = dim('height');
    const detail = p.detail === true ? ` (${w !== null && h !== null ? `${F.number(w, { decimals: 0 })} × ${F.mm(h)}` : Object.entries(ri).map(([k, x]) => `${k} ${x}`).join(', ')})` : '';
    const text = p.text === undefined || p.text === true ? S('from') : String(p.text);
    // a reduction sold as an article: "from" has no meaning in front of a negative amount
    const lead = text === '' || (cents(r.amount) < 0n && T.singlePrice(target.pid, r, input)) ? '' : `${O.esc(text)} `;
    return `<span class="${O.classes('oqf-from', api.classFor('from', p))}" data-oqf="from">${lead}<span class="oqf-price"${O.attrs({ 'data-product': target.pid, 'data-input': ri, 'data-amount': r.amount })}>${O.esc(api.amountText(p, r.amount))}</span>${O.esc(detail)}</span>`;
  } });

  // ---- tags option, options ----
  api.tag('option', { positional: 'path', block: false, reserved: [...SHORT_SETTINGS, 'sign'], render: (p) => optionInline(api, p, api.path(p.path)) });
  api.tag('options', { reserved: ['max_values', 'sign'], render(p) {
    const target = api.target(p);
    if (p.property === undefined || p.property === true) return productSupplements(api, p, target); // without property: every supplement of the product
    const prop = T.property(target.pid, p.property ?? '');
    if (prop.type !== 'choice') throw new OqfError('property-without-values', `${target.pid}.${prop.id} is not a choice`);
    const values = T.valuesOf(prop).filter((v) => !listOf(p.include).length || listOf(p.include).includes(v.id)).filter((v) => !listOf(p.exclude).includes(v.id) && !api.omits(target.pid, prop.id, v.id)).slice(0, p.limit ? Number(p.limit) : undefined);
    const given = api.input('options', p, target), rows = values.map((v) => `<tr>${optionState(api, p, { product: target.info, prop, value: v }, 'td', given).joined}</tr>`).join('');
    const cols = Number(p.columns) > 1 ? ` style="column-count:${Number(p.columns)}"` : '';
    return `<table class="${O.classes('oqf-options', api.classFor('options', p))}" data-oqf="options"${cols}><caption>${O.esc(p.title ?? T.lib(prop.label))}</caption><tbody>${rows}</tbody></table>`;
  } });

  // ---- tag grid ----
  api.tag('grid', { reserved: ['rows', 'columns', 'step', 'format', 'column_rules', 'row_rules', 'column_tint', 'row_tint', 'corner', 'color', 'price'], render: (p) => renderGrid(api, p) });

  // ---- tag example ----
  api.tag('example', { render(p) {
    const target = api.target(p), input = api.input('example', p, target), r = T.price(target.pid, input);
    const mark = (l, amount, line, component) => `<td class="oqf-price"${O.attrs({ 'data-amount': amount, 'data-product': target.pid, 'data-input': input, 'data-line': line, 'data-component': component })}>${O.esc(F.euros(amount))}</td>`;
    const lines = r.res.lines.filter((l) => l.amount != null && l.visibility !== 'hidden');
    // a composite product: after its own lines, one row per component (the total of its instance, nested components included), so that the rows add up to the total
    const compDefs = T.def(target.pid).components;
    const compRows = (r.res.components ?? []).flatMap((c) => c.instances.map((inst, i) => {
      const label = T.lib(compDefs.find((d) => d.id === c.id)?.label ?? c.id), name = c.instances.length > 1 ? `${label} ${i + 1}` : label;
      return `<tr class="oqf-example__component"><td>${O.esc(name)}${inst.product ? ` (${O.esc(T.info(inst.product).label)})` : ''}</td>${mark(null, inst.total, undefined, i === 0 ? c.id : `${c.id}[${i}]`)}</tr>`;
    })).join('');
    const rows = lines.filter((l) => l.kind !== 'eco').map((l) => `<tr><td>${O.esc(l.label)}</td>${mark(l, l.amount, l.id)}</tr>`).join('') + compRows;
    const eco = lines.filter((l) => l.kind === 'eco').map((l) => `<tr class="oqf-example__eco"><td>${O.esc(l.label)}</td>${mark(l, l.amount, l.id)}</tr>`).join('');
    const total = `<tr class="oqf-example__total"><td>${O.esc(p.total === undefined || p.total === true ? S('total') : p.total)}</td>${mark(null, r.amount, undefined)}</tr>`;
    return `<div class="${O.classes('oqf-example', api.classFor('example', p))}" data-oqf="example"><p class="oqf-example__title">${O.esc(p.title ?? S('example_title'))}</p><table class="oqf-example__lines"><tbody>${rows}${total}${eco}</tbody></table></div>`;
  } });

  // ---- tag explain ----
  api.tag('explain', { positional: 'path', render(p) {
    const sentences = explanationText(api, p.path ?? p.product);
    return `<div class="${O.classes('oqf-explain', api.classFor('explain', p))}" data-oqf="explain">${sentences.map((x) => `<p>${O.esc(x)}</p>`).join('')}</div>`;
  } });
}

/** Object returned by | product. Its `toString` gives the label: `{{ "c2" | product }}` writes the product label. */
function productObject(T, info) {
  const g = T.model(info.id).grid;
  const dimensions = {};
  if (g) for (const ax of g.axes) if (ax.numeric) dimensions[ax.role ?? ax.id] = { property: ax.prop, values: ax.values, min: Math.min(...ax.values), max: Math.max(...ax.values), lookup: ax.lookup };
  const slices = {};
  if (g) for (const ax of g.axes) if (!ax.numeric && ax.property) slices[ax.prop] = T.sliceValues(ax);
  return { id: info.id, code: info.code, codes: info.codes, label: info.label, technical_label: info.technical_label, code_source: info.source, dimensions, slices, properties: T.def(info.id).properties.map((p) => p.id), toString: () => info.label };
}
/** Object returned by | article. */
function articleObject(T, a) {
  const base = productObject(T, a.product);
  if (a.type === 'value') { const prop = T.def(a.product.id).properties.find((p) => p.id === a.property); const v = T.valuesOf(prop).find((x) => x.id === a.value); return { type: 'value', code: a.code, product: base, property: prop.id, value: v.id, label: v.label, other_products: a.others, toString: () => v.label }; }
  return { type: 'product', code: a.code ?? a.product.code, product: base, ...base, width: a.dims?.width, height: a.dims?.height, toString: () => a.product.label };
}
/** Label of a product, an article or an option path. */
function labelOf(api, v) {
  const text = typeof v === 'object' && v ? (v.label ?? String(v)) : String(v ?? '');
  if (typeof v === 'object' && v?.label) return v.label;
  if (text.split('.').length >= 3) return api.path(text).value.label;
  const a = api.findArticle(text);
  return a.type === 'value' ? api.tariff.valuesOf(api.tariff.def(a.product.id).properties.find((p) => p.id === a.property)).find((x) => x.id === a.value).label : a.product.label;
}
/** Explanation sentences for a product (text) or an option (path). */
function explanationText(api, v) {
  const T = api.tariff;
  const text = typeof v === 'object' && v ? (v.id ?? String(v)) : String(v ?? '');
  if (text.includes('.')) { const c = api.path(text); return [formInWords(c.value.price, { ...api.words(c.product.id), plain: true }).text + '.']; }
  const pid = api.findArticle(text).product.id;
  return explainProduct(T, pid, api.words(pid));
}

/**
 * State of an option for display: what is written after its label, computed by the reader.
 * `as` = "span" (inline: option, swatch) or "td" (a row of the table `options`: label cell + price cell).
 */
export function optionState(api, p, c, as = 'span', given = null) {
  const T = api.tariff, O = api.tools, F = api.F, S = api.S, pid = c.product.id;
  const input = given ?? api.input('option', p, { pid, dims: {} });
  const f = formInWords(c.value.price, { ...api.words(pid) });
  const dimsGiven = Object.keys(input).some((k) => roleOf(k, T.lib(T.def(pid).properties.find((x) => x.id === k)?.label)));
  const constant = f.kind === 'amount' || (f.kind === 'rate' && c.value.price?.unit === 'C62') || c.value.price === undefined; // a piece: the reader prices one unit
  const wrap = as === 'td' ? (cls, body, more = '') => `<td class="${cls}"${more}>${body}</td>` : (cls, body, more = '') => `<span class="${cls}"${more}>${body}</span>`;
  const label = as === 'td' ? `<td class="oqf-option__label">${O.esc(c.value.label)}</td>` : `<span class="oqf-option__label">${O.esc(c.value.label)}</span>`;
  const swatchLabel = as === 'li' ? `<span class="oqf-swatch__label">${O.esc(c.value.label)}</span>` : label;
  let tail;
  // no single surcharge to give (a formula, or a choice that changes the table of the base price): the smallest price of an article with this value
  // a configuration stated by the tag (`options: "trim=medium"`) prices a formula for that configuration, on a product that has no dimensions
  const priced = dimsGiven || (Object.keys(input).length > 0 && !T.def(pid).properties.some((x) => roleOf(x.id, T.lib(x.label))));
  const smallestWith = (v) => { try { return T.smallest(pid, { [c.prop.id]: v }); } catch { return null; } };
  const articleFrom = () => {
    const r = smallestWith(c.value.id);
    if (!r) return r;
    // a reduction sold as an article: its amount alone when nothing else moves it, never "from" in front of a negative amount
    const negative = cents(r.amount) < 0n;
    if (negative && !T.singlePrice(pid, r, { [c.prop.id]: c.value.id })) return null;
    return wrap('oqf-option__form', `<span class="oqf-from">${negative ? '' : `${O.esc(S('article_from'))} `}<span class="oqf-price"${O.attrs({ 'data-product': pid, 'data-input': api.ordered(pid, r.input), 'data-amount': r.amount })}>${O.esc(api.amountText({ ...p, _sign: false }, r.amount))}</span></span>`);
  };
  // (the values are first compared at one configuration: the smallest prices are only computed for a choice that moves the price there)
  const changesBase = () => {
    if (dimsGiven || c.value.price !== undefined || c.prop.type !== 'choice') return false;
    // on a product with dimensions, only a choice that selects the price table (an axis of it): computing the others can be very long
    const mod = T.model(pid), axis = (mod.grid ? [mod.grid] : (mod.branches ?? []).map((b) => b.grid)).some((g) => g.axes.some((a) => a.prop === c.prop.id));
    // elsewhere, only its value of the reference article (the others are written "article from" below, when their supplement is not nil)
    const own = !axis && T.def(pid).properties.some((x) => roleOf(x.id, T.lib(x.label)));
    if (own) { const r = T.supplement(pid, c.prop, c.value.id, { ...T.reference(pid), ...input }); if (!r.available || cents(r.amount) !== 0n) return false; }
    const plain = T.valuesOf(c.prop).filter((v) => v.price === undefined), at = { ...T.reference(pid), ...input };
    const moves = plain.length > 1 && plain.some((v) => { const r = T.supplement(pid, c.prop, v.id, at); return r.available && cents(r.amount) !== 0n; });
    if (!moves) return false;
    const smallest = plain.map((v) => smallestWith(v.id)?.amount).filter(Boolean);
    // the cheapest value, when it is also the one of the reference article, stays "Included"
    const r = T.supplement(pid, c.prop, c.value.id, at);
    if (r.available && cents(r.amount) === 0n && smallestWith(c.value.id)?.amount === smallest.reduce((a, b) => (Number(b) < Number(a) ? b : a), smallest[0])) return false;
    return new Set(smallest).size > 1;
  };
  const from = (!priced && f.kind === 'formula') || changesBase() ? articleFrom() : null;
  if (from) tail = from;
  else if (priced || constant) { // it can be priced: the reader computes
    const base = dimsGiven ? input : { ...T.reference(pid), ...input }; // without dimensions: the article of the cheapest price
    const r = T.supplement(pid, c.prop, c.value.id, base);
    const zero = r.available && cents(r.amount) === 0n;
    // not offered in this configuration: never "included"; its price form, and what it depends on
    if (r.depends) tail = wrap('oqf-option__form', O.esc([c.value.price === undefined ? null : f.text, S('depends')].filter(Boolean).join(', ')));
    // a value limited by a condition is not available HERE, and may be elsewhere
    else if (!r.available) tail = wrap('oqf-option__form', O.esc(S(c.value.raw?.allowedWhen != null ? 'depends' : 'not_available')));
    // "included" names its product and input, so that the check can ask the reader again
    else if (zero) tail = wrap('oqf-option__included', O.esc(S('included')), O.attrs({ 'data-product': pid, 'data-input': api.ordered(pid, { ...base, [c.prop.id]: c.value.id }), 'data-property': c.prop.id }));
    else if (c.value.price === undefined && !dimsGiven) tail = articleFrom() ?? wrap('oqf-option__form', O.esc(S('variable')));
    else {
      const neg = Number(r.amount) < 0, shown = p.display === 'price' && p.sign === false ? '' : neg ? '− ' : '+ ';
      const text = shown + api.amountText({ ...p, _sign: false }, String(r.amount).replace('-', ''));
      // a surcharge that is a line of the reader is replayed as that line; a surcharge that is the DIFFERENCE of two totals (a negative one, or one carried by
      // another line) names the input it is compared with in `data-versus`: the check evaluates both and subtracts
      tail = wrap('oqf-option__price oqf-price', O.esc(text), O.attrs({ 'data-product': pid, 'data-input': api.ordered(pid, { ...base, [c.prop.id]: c.value.id }), 'data-amount': r.amount, 'data-line': r.difference ? undefined : c.prop.id, 'data-versus': r.difference ? api.ordered(pid, base) : undefined, 'data-versus-line': r.difference ? r.offset : undefined }));
    }
  } else tail = wrap('oqf-option__form', O.esc(f.text)); // no dimensions: only the form of the price is described
  if (api.prices === 'none') return { label, swatchLabel, tail: '', joined: label }; // no amount, and no element that would hold one (Part 5 §9.3)
  const limit = c.value.raw?.allowedWhen != null ? S('limited') : Array.isArray(c.prop.default) && c.prop.default.some((d) => d?.when !== undefined && d.value === c.value.id) ? S('imposed') : null;
  if (limit && /class="oqf-option__(included|price)/.test(tail)) tail = tail.replace(/<\/(span|td)>$/, `<small class="oqf-option__limit"> (${O.esc(limit)})</small></$1>`);
  return { label, swatchLabel, tail, joined: as === 'td' ? label + tail : `${label} ${tail}` };
}
/** The two cells "label" and "supplement" of an option row (kept for the callers that want them apart). */
export const optionCells = (api, p, c) => optionState(api, p, c, 'td').joined;
/** Inline option (tag `option`). */
export function optionInline(api, p, c) {
  const O = api.tools, mode = p.display ?? 'full';
  if (!['full', 'label', 'price'].includes(mode)) throw new OqfError('display-unknown', `display "${mode}" unknown (full, label, price)`);
  const st = optionState(api, p, c, 'span');
  const body = mode === 'label' ? st.label : mode === 'price' ? st.tail : `${st.label} ${st.tail}`;
  return `<span class="${O.classes('oqf-option', api.classFor('option', p))}" data-oqf="option">${body}</span>`;
}

/** Supplements of a product: one table per property that carries a price (tag `options` without `property`). */
function productSupplements(api, p, target) {
  const T = api.tariff, O = api.tools, pid = target.pid, mod = T.model(pid);
  const axisProps = new Set((mod.grid ? [mod.grid] : (mod.branches ?? []).map((b) => b.grid)).flatMap((g) => g.axes).map((a) => a.prop).filter(Boolean));
  const include = listOf(p.include), exclude = listOf(p.exclude), max = Number(p.max_values ?? 40), blocks = [], given = api.input('options', p, target);
  for (const prop of T.def(pid).properties) {
    if (axisProps.has(prop.id) || roleOf(prop.id, T.lib(prop.label)) || (include.length && !include.includes(prop.id)) || exclude.includes(prop.id) || api.omits(pid, prop.id)) continue;
    const title = T.lib(prop.label);
    if (prop.type === 'choice') {
      const vals = T.valuesOf(prop).filter((v) => !api.omits(pid, prop.id, v.id));
      if (!vals.some((v) => v.price !== undefined)) continue;
      if (vals.length > max && !include.includes(prop.id)) { blocks.push(`<p class="oqf-options__note"><b>${O.esc(title)}</b>: ${vals.length} values (full list: tag options with property).</p>`); continue; }
      const rows = vals.map((v) => `<tr>${optionState(api, p, { product: target.info, prop, value: v }, 'td', given).joined}</tr>`).join('');
      blocks.push(`<table class="oqf-options" data-oqf="options"><caption>${O.esc(title)}</caption><tbody>${rows}</tbody></table>`);
    } else if (prop.price !== undefined) {
      const c = api.path(`${pid}.${prop.id}`);
      blocks.push(`<table class="oqf-options" data-oqf="options"><tbody><tr>${optionState(api, p, c, 'td', given).joined}</tr></tbody></table>`);
    }
  }
  if (!blocks.length) throw new OqfError('options-empty', `${pid} has no property with a price to list.`);
  return `<div class="${O.classes('oqf-options-group', api.classFor('options', p))}" data-oqf="options-product"${p.columns ? ` style="column-count:${Number(p.columns)}"` : ''}>${blocks.join('')}</div>`;
}

/** Class that shrinks a wide table: width ~ columns x characters of the longest cell. */
function scaleClass(nbColumns, body) {
  const maxLen = Math.max(1, ...[...body.matchAll(/>([^<]{1,14})<\/td>/g)].map((m) => m[1].length));
  const n = nbColumns * (maxLen + 1);
  return n > 220 ? ' oqf-grid--xxl' : n > 170 ? ' oqf-grid--xl' : n > 120 ? ' oqf-grid--large' : '';
}

/** Reading sentence of a grid from the lookup rule of its axes. */
const money = (c) => `${c < 0n ? '-' : ''}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, '0')}`;

function readingLegend(api, axes) {
  const lookups = new Set(axes.map((a) => a.lookup));
  return lookups.size === 1 ? api.S(`lookup_${[...lookups][0] === 'floor' ? 'floor' : [...lookups][0] === 'exact' ? 'exact' : 'ceil'}`) : axes.map((a) => `${api.tariff.lib(a.property.label)}: ${api.S(`lookup_${a.lookup === 'floor' ? 'floor' : a.lookup === 'exact' ? 'exact' : 'ceil'}`)}`).join(' ');
}

/**
 * Tag grid: the base price table, every cell computed by the reader. Supported: two dimension axes (height x width); one dimension axis
 * (row = one choice of the table); no dimension axis (table of choices); base price written as `match ... grid()` (one table per branch).
 * Selection: `widths` / `heights` pick dimension values; `rows` / `columns` pick values on the axis printed in rows / in columns
 * (a range "800-1500" or a list "800,900"). The table of the tariff is never changed: only part of it is printed.
 */
function renderGrid(api, p) {
  const T = api.tariff, O = api.tools;
  const target = api.target(p), pid = target.pid, info = target.info, mod = T.model(pid);
  const sources = mod.grid ? [{ g: mod.grid, imposed: {} }] : (mod.branches ?? []).map((b) => ({ g: b.grid, imposed: { [b.value.prop]: b.value.id }, branchName: `${T.lib(T.def(pid).properties.find((x) => x.id === b.value.prop).label).toLowerCase()} ${b.value.label}` }));
  if (!sources.length) throw new OqfError('no-grid', `The base price of ${pid} is not a table (it is a formula): use {% price %} or {% example %}.`);
  const fixed0 = api.input('grid', p, target);
  // a cell is the BASE price (the lines `base` of the reader, and those of the choices that the author gave); `price: "total"` asks for the unit total
  const mode = p.price === undefined || p.price === true ? 'base' : String(p.price);
  if (!['base', 'total'].includes(mode)) throw new OqfError('price-unknown', `price "${mode}" unknown (base, total)`);
  const beyond = new Set(); // what the tariff adds to the cells (total mode: what the cells hold besides the base)
  const F = api.F, S = api.S, cellFormat = p.unit ?? p.format ?? 'number';
  if (!['number', 'euros'].includes(cellFormat)) throw new OqfError('format-unknown', `unit "${cellFormat}" unknown (number, euros)`);
  const write = (x) => (cellFormat === 'euros' ? F.euros(x, true) : F.number(x, { decimals: 2, short: true }));
  const axisLabel = (a) => (a.property ? T.lib(a.property.label) : a.id);
  const sliceLabel = (ax, id) => T.valuesOf(ax.property).find((x) => x.id === id)?.label ?? id;
  const step = Number(p.step ?? 500);
  const auto = String(p.dividers ?? '') === 'auto';
  const pending = [];
  for (const t of String(p.dividers ?? '').split(/[,;\s]+/).filter((x) => x && !['auto', 'none', 'aucun'].includes(x))) {
    const mt = t.match(/^([lwh])?(\d+)$/i); if (!mt) throw new OqfError('dividers-invalid', `dividers: "${t}" is not a value (1000, w1000, h1500)`);
    const k = mt[1]?.toLowerCase();
    pending.push([Number(mt[2]), k === 'h' ? 'height' : k === 'l' || k === 'w' ? 'width' : null]);
  }
  const colRules = numberSet(p.column_rules), rowRules = numberSet(p.row_rules), colTint = numberSet(p.column_tint), rowTint = numberSet(p.row_tint);
  const selHeight = readSelection(p.heights, 'heights'), selWidth = readSelection(p.widths, 'widths');
  const selRows = readSelection(p.rows, 'rows'), selColumns = readSelection(p.columns, 'columns');
  const dimSel = { width: selWidth, height: selHeight };
  /** An axis value is kept when the dimension selection and the row/column selection both accept it. */
  const keeps = (ax, v, positional) => (!ax?.role || !dimSel[ax.role] || dimSel[ax.role](v)) && (!positional || positional(v));
  const lookup = (ax, v) => { const vals = [...ax.values].sort((a, b) => a - b); return ax.lookup === 'floor' ? [...vals].reverse().find((x) => x <= v) : ax.lookup === 'exact' ? vals.find((x) => x === v) : vals.find((x) => x >= v); };
  const tables = [], says = new Set(); // says: the choices given by the author that the cells hold
  for (const { g, imposed, branchName } of sources) {
    const fixed = { ...imposed, ...fixed0 };
    // supplier defaults for properties the table does not cover: options.defaultInput = { product|'*': { property: value } }
    for (const [k, v] of Object.entries(api.options.defaultInput?.[pid] ?? api.options.defaultInput?.['*'] ?? {})) if (fixed[k] === undefined && T.def(pid).properties.some((x) => x.id === k) && !g.axes.some((a) => a.prop === k)) fixed[k] = v;
    const dims = g.axes.filter((a) => a.numeric && a.prop);
    const free = g.axes.filter((a) => !a.numeric && a.prop && fixed[a.prop] === undefined);
    if (dims.length > 2) throw new OqfError('grid-dimensions', `The grid of ${pid} has ${dims.length} dimension axes: the tag prints 0, 1 or 2.`);
    let axisRow = null, axisCol = null, sliceRow = null, sliceCol = null, others;
    if (dims.length === 2) { axisRow = dims.find((a) => a.role === 'height') ?? dims[0]; axisCol = dims.find((a) => a !== axisRow && a.role === 'width') ?? dims.find((a) => a !== axisRow); others = free; }
    else if (dims.length === 1) { axisCol = dims[0]; sliceRow = free[0] ?? null; others = free.slice(1); }
    else { if (!free.length) throw new OqfError('grid-empty', `The grid of ${pid} has nothing to print: all its choices are fixed.`); sliceRow = free[0]; sliceCol = free[1] ?? null; others = free.slice(2); }
    const combos = others.reduce((acc, a) => acc.flatMap((c) => T.sliceValues(a).map((v) => ({ ...c, [a.prop]: v }))), [{}]);
    if (combos.length > 12) throw new OqfError('grid-too-many-slices', `${combos.length} tables requested: specify ${others.map((a) => a.prop).join(', ')}.`);
    // columns and rows: { v (numeric mark), id (value given to the reader), head }
    const columnsOf = () => (sliceCol ? T.sliceValues(sliceCol).filter((id) => keeps(null, id, selColumns)).map((id) => ({ v: null, id, head: sliceLabel(sliceCol, id), prop: sliceCol.prop }))
      : axisCol ? axisCol.values.filter((v) => keeps(axisCol, v, selColumns)).map((v) => ({ v, id: v, head: F.number(v, { decimals: 0 }), prop: axisCol.prop })) : [{ v: null, id: null, head: S('price_label'), prop: null }]);
    const rowsOf = () => (axisRow ? axisRow.values.filter((v) => keeps(axisRow, v, selRows)).map((v) => ({ v, id: v, head: F.number(v, { decimals: 0 }), prop: axisRow.prop }))
      : sliceRow ? T.sliceValues(sliceRow).filter((id) => keeps(null, id, selRows)).map((id) => ({ v: null, id, head: sliceLabel(sliceRow, id), prop: sliceRow.prop })) : [{ v: null, id: null, head: S('price_label'), prop: null }]);
    const rulesCol = new Set([...colRules, ...(auto && axisCol ? axisCol.values.filter((v) => v % step === 0) : [])]), rulesRow = new Set([...rowRules, ...(auto && axisRow ? axisRow.values.filter((v) => v % step === 0) : [])]);
    for (const [v, role] of pending) { if (!role || axisRow?.role === role || (axisRow && !axisRow.role)) rulesRow.add(v); if (!role || axisCol?.role === role || (axisCol && !axisCol.role)) rulesCol.add(v); }
    // cells to highlight: "widthxheight" -> the table value the tariff will read (lookup rule of the axis)
    const highlighted = [];
    for (const s of String(p.highlight ?? '').split(/[;|]+/).map((x) => x.trim()).filter(Boolean)) {
      const mx = s.match(/^(\d+)\s*[x×*]\s*(\d+)$/i); if (!mx) throw new OqfError('highlight-invalid', `highlight: "${s}" must be written widthxheight (e.g. 1200x1350)`);
      const [w, h] = [Number(mx[1]), Number(mx[2])];
      const valueOf = (ax) => (ax?.role === 'height' ? h : ax?.role === 'width' ? w : null);
      if (!axisCol) throw new OqfError('highlight-invalid', 'highlight: this table has no dimension axis');
      const rr = axisRow ? lookup(axisRow, valueOf(axisRow) ?? h) : undefined, cc = lookup(axisCol, valueOf(axisCol) ?? w);
      if ((axisRow && rr === undefined) || cc === undefined) throw new OqfError('highlight-outside', `highlight: ${s} is outside the table (the value exceeds the last row or column)`);
      highlighted.push(`${rr ?? ''}|${cc}`);
    }
    const given = Object.keys(fixed).filter((k) => !(k in imposed));
    const nameOf = (l) => (T.def(pid).properties.some((x) => x.id === l.id) ? T.lib(T.def(pid).properties.find((x) => x.id === l.id).label) : l.label);
    for (const combo of combos) {
      const tableInput = { ...fixed, ...combo };
      const included = new Set();
      const rows = rowsOf(), cols = columnsOf();
      if (!cols.length || !rows.length) throw new OqfError('grid-empty', 'widths/heights/rows/columns: no value of the table is in the selection');
      const sliceName = [branchName, ...Object.entries(tableInput).filter(([k]) => g.axes.some((a) => a.prop === k && !a.numeric) && !(imposed[k] !== undefined)).map(([k, v]) => { const pr = T.def(pid).properties.find((x) => x.id === k); return `${T.lib(pr.label).toLowerCase()} ${T.valuesOf(pr).find((y) => y.id === v)?.label ?? v}`; })].filter(Boolean).join(', ');
      const body = rows.map((rw, i) => {
        const ruleBelow = rw.v !== null && rulesRow.has(rw.v) && i < rows.length - 1;
        const cells = cols.map((cl, j) => {
          const vals = { ...tableInput, ...(rw.prop ? { [rw.prop]: rw.id } : {}), ...(cl.prop ? { [cl.prop]: cl.id } : {}) };
          // THE READER computes the cell; an article that the default choices cannot make is priced with a choice that can
          const m = T.makeable(pid, vals), r = { ok: !!m };
          if (m) {
            const res = m.r.res, held = (l) => l.kind === 'base' || given.includes(l.id);
            r.amount = mode === 'total' ? m.r.amount : money(T.basePart(res, given));
            for (const l of res.lines) {
              if (l.kind === 'base' || l.kind === 'eco' || l.visibility === 'hidden' || l.amount == null || !Number(l.amount)) continue;
              if (held(l)) included.add(nameOf(l));
              (mode === 'total' || !held(l) ? beyond : new Set()).add(nameOf(l));
            }
            for (const c of res.components ?? []) if (c.instances.some((i) => Number(i.total))) beyond.add(T.lib(T.def(pid).components.find((d) => d.id === c.id)?.label ?? c.id));
          }
          const extra = m && Object.keys(m.with).length ? m.with : undefined;
          const cls = O.classes('oqf-price oqf-grid__cell', r.ok ? '' : 'oqf-grid__cell--empty', highlighted.includes(`${rw.v ?? ''}|${cl.v}`) ? 'oqf-grid__cell--hl' : '', rulesCol.has(cl.v) && j < cols.length - 1 ? 'oqf-grid__sep-r' : '', ruleBelow ? 'oqf-grid__sep-b' : '', colTint.has(cl.v) ? 'oqf-grid__tint-c' : '', rowTint.has(rw.v) ? 'oqf-grid__tint-r' : '');
          const mark = { 'data-x': cl.v ?? undefined, 'data-y': axisRow ? rw.v : undefined, 'data-row': sliceRow ? rw.id : undefined, 'data-column': sliceCol ? cl.id : undefined };
          return r.ok ? `<td class="${cls}"${O.attrs({ 'data-amount': r.amount, ...mark, 'data-with': extra })}>${O.esc(write(r.amount))}</td>` : `<td class="${cls}"${O.attrs(mark)}>${O.esc(p.empty === true || p.empty === undefined ? '' : p.empty)}</td>`;
        }).join('');
        return `<tr><th class="${O.classes('oqf-grid__row', ruleBelow ? 'oqf-grid__sep-b' : '', rowTint.has(rw.v) ? 'oqf-grid__tint-r' : '')}">${O.esc(rw.head)}</th>${cells}</tr>`;
      }).join('');
      const head = cols.map((cl, j) => `<th class="${O.classes('oqf-grid__head', rulesCol.has(cl.v) && j < cols.length - 1 ? 'oqf-grid__sep-r' : '', colTint.has(cl.v) ? 'oqf-grid__tint-c' : '')}">${O.esc(cl.head)}</th>`).join('');
      const axisColumns = sliceCol ?? axisCol, axisRows = axisRow ?? sliceRow;
      const corner = p.corner !== undefined && p.corner !== true ? String(p.corner) : axisRows && axisColumns ? `${axisLabel(axisRows)} \u00d7 ${axisLabel(axisColumns)}` : axisLabel(axisColumns ?? axisRows);
      const title = p.title === 'none' ? null : (p.title ?? `${info.label}${sliceName ? ', ' + sliceName : ''}`);
      const style = p.color ? ` style="--oqf-tint:${O.esc(cssColor(p.color, '#e6b8b7'))}"` : '';
      for (const n of included) says.add(n);
      tables.push(`<table class="oqf-grid${scaleClass(cols.length, body)}"${style}${O.attrs({ 'data-product': pid, 'data-input': tableInput, 'data-axis-x': axisCol?.prop, 'data-axis-y': axisRow?.prop, 'data-axis-row': sliceRow?.prop, 'data-axis-column': sliceCol?.prop, 'data-price': mode === 'total' ? 'total' : undefined, 'data-includes': mode === 'base' && given.length ? given.join(' ') : undefined })}>${title === null ? '' : `<caption>${O.esc(title)}</caption>`}<thead><tr><th class="oqf-grid__corner">${O.esc(corner)}</th>${head}</tr></thead><tbody>${body}</tbody></table>`);
    }
  }
  const legendAxes = (mod.grid ?? sources[0]).g?.axes ?? sources[0].g.axes;
  const dimAxes = legendAxes.filter((a) => a.numeric && a.prop);
  // the document says what a price holds and what comes on top of it
  const scope = [
    mode === 'total' ? S('grid_total', { list: [...beyond].join(', ') || S('grid_nothing') }) : null,
    mode === 'base' && says.size ? S('grid_includes', { list: [...says].join(', ') }) : null,
    mode === 'base' && beyond.size ? S('grid_beyond', { list: [...beyond].join(', ') }) : null,
  ].filter(Boolean).map((x) => `<p class="oqf-grid-figure__scope">${O.esc(x)}</p>`).join('');
  const sentence = p.legend === true && dimAxes.length ? `<p class="oqf-grid-figure__legend">${O.esc(readingLegend(api, dimAxes))}</p>` : '';
  const dense = p.dense === true || /(^|\s)dense(\s|$)/.test(String(p.class ?? '')) ? 'oqf-grid-figure--dense' : '';
  const zebra = p.zebra === true || p.zebra === 'yes' || p.zebra === 'oui' ? 'oqf-grid-figure--zebra' : '';
  const duo = tables.length > 1 && tables.every((t) => (t.match(/oqf-grid__head/g) ?? []).length <= 12) ? 'oqf-grid-figure--duo' : ''; // small tables: two per page
  return `<figure class="${O.classes('oqf-grid-figure', dense, zebra, duo, api.classFor('grid', p).replace(/(^|\s)dense(?=\s|$)/g, ' ').trim())}"${O.attrs({ 'data-oqf': 'grid' })}>${tables.join('')}${scope}${sentence}</figure>`;
}
