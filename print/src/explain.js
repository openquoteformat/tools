// explain.js: plain-words explanation of prices, written from the price forms of the tariff (no guessing: a formula points to an example).
const UNITS = { MMT: 'mm', CMT: 'cm', LTR: 'l', MTK: 'm²', MTR: null, C62: 'piece', MTQ: 'm³', KGM: 'kg', HUR: 'hour' }; // UN/ECE unit codes -> symbol (null: depends on the language)
const plainNumber = (s) => (typeof s === 'string' || typeof s === 'number' ? /^-?\d+(\.\d+)?$/.test(String(s)) : false); // "98.00" is a written amount

/**
 * Sentence of a price form: { text, kind, amount? }. `ctx`: { F (number formats), S (strings), quantityLabel(id), tableLabel(id), plain }.
 * `plain` writes the form without a leading sign ("38.00 € per m²"), otherwise a supplement ("+ 38.00 € per m²").
 */
export function formInWords(prix, ctx) {
  const r = listForm(prix, ctx);
  // an amount written in words is a list amount: in a document of sale prices it is not printed; a percentage is right only when every line has the same factor (Part 5 §9.3)
  if (ctx.sale && (['amount', 'rate'].includes(r.kind) || (r.kind === 'percent' && (!ctx.sale.percent || prix.minAmount != null)))) return { ...r, text: ctx.S('variable'), hidden: true };
  return r;
}
function listForm(prix, ctx) {
  const { F, S } = ctx, sp = F.space, pl = ctx.plain === true;
  const sign = (x) => (pl ? (Number(x) < 0 ? '− ' : '') : Number(x) >= 0 ? '+ ' : '− ');
  const unitSymbol = (u) => (u === 'MTR' ? F.lm : (UNITS[u] ?? S('per_unit')));
  const per = (u) => (!u ? S('per_unit') : u in UNITS ? S(`per_${u}`) : S('per_code', { per: u })); // no unit: per unit; a unit without words: its code
  if (prix === undefined || prix === null) return { text: S('included'), kind: 'included' };
  if (typeof prix === 'string' || typeof prix === 'number')
    return plainNumber(prix) ? { text: sign(prix) + F.euros(String(prix).replace('-', '')), kind: 'amount', amount: String(prix) } : { text: S('formula'), kind: 'formula' };
  if (prix.onRequest) return { text: S('on_request'), kind: 'on-request' };
  const min = prix.minAmount != null && plainNumber(prix.minAmount) ? `, ${S('minimum_amount', { min: F.euros(String(prix.minAmount)) })}` : '';
  if (prix.amount !== undefined) return plainNumber(prix.amount) ? { text: sign(prix.amount) + F.euros(String(prix.amount).replace('-', '')) + min, kind: 'amount', amount: String(prix.amount) } : { text: S('formula_amount'), kind: 'formula' };
  if (prix.rate !== undefined) {
    const u = unitSymbol(prix.unit);
    const q = typeof prix.quantity === 'string' ? (ctx.quantityLabel?.(prix.quantity) ?? null) : null;
    const num = (x) => F.number(x, { decimals: Math.min(3, (String(x).split('.')[1] ?? '').replace(/0+$/, '').length) }); // 0.5 -> 0,5 ; 1 -> 1
    const step = prix.quantityStep != null && plainNumber(prix.quantityStep) ? `, ${q ? S('step', { label: q, step: num(prix.quantityStep), unit: u }) : S('step_plain', { step: num(prix.quantityStep), unit: u })}` : '';
    const mini = prix.minQuantity != null && plainNumber(prix.minQuantity) ? `, ${S('minimum', { min: `${num(prix.minQuantity)} ${u}` })}` : '';
    if (!plainNumber(prix.rate)) return { text: S('formula_rate', { per: per(prix.unit) }), kind: 'formula' };
    return { text: `${sign(prix.rate)}${F.number(String(prix.rate).replace('-', ''), { decimals: 2 })}${sp}€ ${per(prix.unit)}${step}${mini}${min}`, kind: 'rate', rate: String(prix.rate) };
  }
  if (prix.percent !== undefined) {
    const of = prix.of === 'previous' ? S('of_previous') : prix.of === 'lower' ? S('of_lower') : Array.isArray(prix.of) ? S('of_list', { list: prix.of.join(', ') }) : S('of_base');
    if (!plainNumber(prix.percent)) return { text: S('formula_percent', { of }), kind: 'formula' };
    return { text: `${sign(prix.percent)}${F.percent(String(prix.percent).replace('-', ''))} ${of}${min}`, kind: 'percent' };
  }
  if (prix.grid) return { text: S('table', { name: ctx.tableLabel?.(prix.grid) ?? prix.grid }), kind: 'table' };
  return { text: S('computed'), kind: 'formula' };
}

/** The sentence(s) that explain the BASE price of a product: one paragraph. */
export function explainProduct(T, pid, ctx) {
  const { S } = ctx, mod = T.model(pid), out = [];
  const quantityLabel = ctx.quantityLabel;
  if (mod.grid) {
    const dims = mod.grid.axes.filter((a) => a.numeric);
    const name = (a) => (a.role ? S(`role_${a.role}`) : a.property ? T.lib(a.property.label).toLowerCase() : a.id);
    const names = dims.map(name);
    const joined = names.length > 1 ? `${names.slice(0, -1).join(', ')} ${S('and')} ${names.at(-1)}` : names[0];
    const lookups = new Set(dims.map((a) => a.lookup));
    const rule = lookups.size === 1 ? S(`lookup_${[...lookups][0] === 'floor' ? 'floor' : [...lookups][0] === 'exact' ? 'exact' : 'ceil'}`) : '';
    out.push([dims.length ? S('grid_by', { names: joined }) : S('grid_choices'), dims.length ? rule : ''].filter(Boolean).join(' '));
  } else if (mod.base) {
    const f = formInWords(mod.base.price, { ...ctx, quantityLabel, plain: true });
    out.push(f.hidden ? S('computed') : f.kind === 'formula' ? S('base_formula') : S('base_amount', { amount: f.text }));
  } else out.push(S('no_base'));
  return out;
}
