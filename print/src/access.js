// access.js: access to the tariff through the reader (evaluate, effectiveDefinition, choiceValues, labelText).
// No price is computed here: every amount comes from `reader.evaluate`.
import { OqfError, normalize, closest, cents, mm } from './text.js';

/** Dimension roles: official name -> names a property can have (identifier or start of label). French names are accepted. */
export const ROLES = {
  width: ['width', 'largeur', 'w', 'larg'],
  height: ['height', 'hauteur', 'h', 'haut'],
  depth: ['depth', 'projection', 'profondeur', 'avancee', 'prof'],
  length: ['length', 'longueur', 'long'],
};
/** Role of a property (width, height...) from its identifier or label, or null. */
export const roleOf = (id, label) => Object.keys(ROLES).find((r) => ROLES[r].includes(normalize(id)) || ROLES[r].includes(normalize(label))) ?? null;
/** Role asked under any name ("largeur" -> "width"). */
export const roleNamed = (name) => Object.keys(ROLES).find((r) => ROLES[r].includes(normalize(name))) ?? null;

/** Builds the access object. `L` is the reader module (index.js or browser.js). */
export function createAccess(pkg, L, opt) {
  const doc = pkg.document;
  const defaultLanguage = doc.tariff?.defaultLanguage ?? 'en';
  const language = opt.language ?? defaultLanguage;
  const lib = (label, audience = 'simple') => (label == null ? '' : L.labelText(label, language, defaultLanguage, audience));
  const T = { pkg, doc, L, language, lib };
  const evalMemo = new Map();

  // ---- products ---------------------------------------------------------------------------------------------------
  /** orderCode template "VR37-{width}x{height}" -> { prefix, regex, names }. */
  const codePattern = (template) => {
    const names = [], parts = [], escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let last = 0;
    for (const x of template.matchAll(/\{([A-Za-z_][\w.]*)\}/g)) { parts.push({ lit: escape(template.slice(last, x.index)), name: x[1] }); names.push(x[1]); last = x.index + x[0].length; }
    const tail = escape(template.slice(last));
    // the placeholders after the first are optional (nested): "VR37-1200x1500" names the product and its dimensions, "VR37-1200x1500-MR" the whole code
    const build = (i) => (i >= parts.length ? '' : i === 0 ? `${parts[0].lit}([^\\s]+?)${build(1)}` : `(?:${parts[i].lit}([^\\s]+?)${build(i + 1)})?`);
    const prefix = template.split('{')[0].replace(/[-_x\s]+$/i, '');
    return { prefix: prefix || template, regex: new RegExp('^' + (parts.length ? build(0) : '') + tail + '$', 'i'), names };
  };

  const infos = new Map();
  /** Product card: id, labels, article codes (the first one is "the" code). */
  T.info = (pid) => {
    if (infos.has(pid)) return infos.get(pid);
    const p = doc.products[pid];
    const simple = lib(p.label, 'simple'), tech = lib(p.label, 'technical');
    const codes = [];
    let pattern = null;
    if (p.orderCode != null) { pattern = codePattern(lib(p.orderCode, 'technical')); codes.push(pattern.prefix); } // 1. the tariff orderCode
    const inLabel = tech.match(/\(([^()]+)\)\s*$/);
    if (inLabel) codes.push(inLabel[1]); // 2. code in brackets at the end of the technical label
    codes.push(pid); // 3. fallback: the identifier
    const info = { id: pid, code: codes[0], codes: [...new Set(codes)], label: simple || pid, technical_label: tech || simple || pid, pattern, source: p.orderCode != null ? 'orderCode' : inLabel ? 'label' : 'id' };
    infos.set(pid, info);
    return info;
  };
  T.ids = () => Object.keys(doc.products ?? {});

  /** Looks `name` up in `items` through `names(item)` (the first name is the identifier): exact, then start, then contained; never a guess. */
  T.find = (items, name, names, kind, scope = '') => {
    const q = normalize(name);
    const norm = items.map((it) => ({ it, n: names(it).map(normalize).filter(Boolean) }));
    const stages = [(x) => x.n[0] === q, (x) => x.n.includes(q), (x) => x.n.some((n) => n.startsWith(q)), (x) => x.n.some((n) => n.includes(q))];
    if (q) for (const stage of stages) {
      const r = norm.filter(stage);
      if (r.length === 1) return r[0].it;
      if (r.length > 1) throw new OqfError(`${kind}-ambiguous`, `${kind} "${name}" is ambiguous${scope}: ${r.slice(0, 6).map((x) => names(x.it)[0]).join(', ')}${r.length > 6 ? '...' : ''}. Be more precise.`, { candidates: r.map((x) => names(x.it)[0]) });
    }
    const near = closest(name, items.map((it) => names(it)[0]));
    throw new OqfError(`${kind}-unknown`, `${kind} "${name}" unknown${scope}. Close values: ${near.join(', ') || '(none)'}.`, { suggestions: near });
  };

  /** Product by identifier, article code or label. Returns its card. */
  T.product = (name) => {
    if (name && typeof name === 'object' && name.id && doc.products[name.id]) return T.info(name.id);
    return T.info(T.find(T.ids(), name ?? '', (pid) => { const i = T.info(pid); return [pid, ...i.codes, i.label, i.technical_label]; }, 'product'));
  };

  // ---- effective definition, properties, values -------------------------------------------------------------------
  T.def = (pid) => L.effectiveDefinition(pkg, pid);
  /** Values of a choice property: [{ id, label, code, price, raw }]. */
  /** Label of a value taken from a table row (`valuesFrom`): the translation of the row key (section 2.8) when the catalogues have one. */
  const rowLabel = (prop, v) => {
    const vf = prop.valuesFrom, table = vf && doc.tables?.[vf.table];
    if (!v.row || !table?.key || typeof vf.label !== 'string' || !pkg.catalogues || typeof L.fallbackChain !== 'function') return null;
    const esc = (x) => String(x).replace(/~/g, '~0').replace(/\./g, '~1');
    const key = `tables.${vf.table}.rows.${esc(v.row[table.key])}.${vf.label}`;
    for (const tag of L.fallbackChain(language, defaultLanguage)) { const t = pkg.catalogues.get(String(tag).toLowerCase(), key); if (t !== undefined) return t; }
    return null;
  };
  T.valuesOf = (prop) => (prop.type === 'choice' ? L.choiceValues(pkg, prop).map((v) => ({ id: v.id, label: rowLabel(prop, v) ?? lib(v.label, 'simple'), code: v.code ?? null, price: v.price, raw: v.raw })) : []);
  /** Property of a product by identifier, label or role ("width"). */
  T.property = (pid, name) => {
    const def = T.def(pid);
    const role = roleNamed(name);
    if (role) { const p = def.properties.find((x) => roleOf(x.id, lib(x.label)) === role); if (p) return p; }
    return T.find(def.properties, name, (p) => [p.id, lib(p.label, 'simple'), lib(p.label, 'technical')], 'property', ` for product ${pid}`);
  };
  /** Value of a choice property by identifier, code or label. */
  T.value = (pid, prop, name) => T.find(T.valuesOf(prop), name, (v) => [v.id, v.code ?? '', v.label], 'value', ` for ${pid}.${prop.id}`);

  /** An assignment "property = text" -> [propertyId, value for the reader]. */
  T.assign = (pid, name, x) => {
    const prop = T.property(pid, name);
    if (prop.type === 'choice') return [prop.id, T.value(pid, prop, x).id];
    if (prop.type === 'number') {
      const n = Number(String(x).replace(/[\s  ]/g, '').replace(',', '.'));
      if (!Number.isFinite(n)) throw new OqfError('value-invalid', `"${x}" is not a number for ${pid}.${prop.id}`);
      return [prop.id, n];
    }
    if (prop.type === 'boolean') return [prop.id, ['true', 'yes', 'oui', '1', 'vrai'].includes(normalize(x))];
    return [prop.id, String(x)];
  };

  /** The reader input from the parameters of a function: every key that is not in `reserved` is a property. */
  T.input = (pid, params, reserved) => {
    const v = {};
    for (const [k, x] of Object.entries(params)) {
      if (reserved.has(k) || x === undefined || x === null || x === '') continue;
      if (k === 'options' || k === 'input') continue;
      const [id, val] = T.assign(pid, k, x); v[id] = val;
    }
    for (const key of ['options', 'input']) for (const [k, x] of readAssignments(params[key])) { const [id, val] = T.assign(pid, k, x); v[id] = val; }
    if (params.components !== undefined && params.components !== true && params.components !== '') v.components = T.componentsInput(pid, params.components);
    return v;
  };
  /**
   * The choices made inside the components of a product, "front_wheel.rim=carbon,rear_wheel.tyre.model=road" -> the reader input
   * `{ front_wheel: [{ values: { rim: 'carbon' } }], ... }` (first instance of each component). A component named alone ("front_wheel=wheel")
   * chooses the product of its instance. Written in `data-input` under the key `components`, so that the check can replay it.
   */
  T.componentsInput = (pid, text) => {
    const root = {};
    for (const [path, x] of readAssignments(text)) {
      let node = root, cur = pid; const segs = path.split('.');
      for (let i = 0; i < segs.length; i++) {
        const comp = T.def(cur).components.find((c) => c.id === segs[i]);
        if (comp) {
          const inst = ((node.components ??= {})[comp.id] ??= [{}])[0];
          if (i === segs.length - 1) { inst.product = T.product(x).id; break; }
          node = inst; cur = inst.product ?? (Array.isArray(comp.accepts) ? comp.accepts[0] : null);
          if (!cur) throw new OqfError('component-unknown', `component "${comp.id}" of ${pid} accepts no product`);
        } else {
          if (i !== segs.length - 1) throw new OqfError('component-unknown', `"${segs[i]}" is not a component of ${cur} (components: ${T.def(cur).components.map((c) => c.id).join(', ') || 'none'})`);
          const [id, val] = T.assign(cur, segs[i], x); (node.values ??= {})[id] = val;
        }
      }
    }
    return root.components ?? {};
  };

  // ---- structure of the base price table ----------------------------------------------------------------------------
  const models = new Map();
  /** The base price table of a product: axes (dimension or slice), linked properties. `grid` is null when the base price is not a table. */
  T.model = (pid) => {
    if (models.has(pid)) return models.get(pid);
    const def = T.def(pid);
    const base = def.lines.find((l) => l.kind === 'base');
    const model = { pid, grid: null, base };
    const makeAxes = (table, linked) => table.axes.map((ax, i) => {
      const at = linked[i];
      let prop = def.properties.find((p) => p.id === at);
      let derived = false;
      if (!prop && def.computed?.some((c) => c.id === at)) { prop = def.properties.find((p) => p.type === 'choice' && p.id === ax.id); derived = !!prop; } // axis linked to a computed value: the choice of the same name gives one table per value
      const numeric = ax.type !== 'text' && ax.values.every((x) => typeof x === 'number');
      return { id: ax.id, values: ax.values, lookup: ax.lookup ?? 'exact', linked: at, prop: prop?.id ?? null, property: prop ?? null, derived, numeric, role: prop ? roleOf(prop.id, lib(prop.label)) : roleOf(ax.id, '') };
    });
    if (base && base.price && typeof base.price === 'object' && base.price.grid && doc.tables?.[base.price.grid]) {
      model.grid = { table: base.price.grid, axes: makeAxes(doc.tables[base.price.grid], base.price.at ?? []), unavailable: base.price.unavailable };
    } else if (base && base.price && typeof base.price.amount === 'string' && /\bgrid\(/.test(base.price.amount)) {
      // base price written as an expression: "match leaves.nb { 1 => grid(g_1, height, width); ... }": each branch is a table
      const sc = base.price.amount.match(/match\s+([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\{/);
      const branches = [];
      for (const b of base.price.amount.matchAll(/([\w.-]+)\s*=>\s*grid\(\s*([\w-]+)\s*,\s*([\w.]+)\s*(?:,\s*([\w.]+)\s*)?\)/g)) {
        const table = doc.tables?.[b[2]]; if (!table) continue;
        let value = null;
        if (sc) { const pc = def.properties.find((p) => p.id === sc[1]); const v = pc ? T.valuesOf(pc).find((x) => String(x.raw?.data?.[sc[2]]) === b[1]) : null; if (pc && v) value = { prop: pc.id, id: v.id, label: v.label }; }
        branches.push({ key: b[1], table: b[2], value, grid: { table: b[2], axes: makeAxes(table, [b[3], b[4]].filter(Boolean)), unavailable: base.price.unavailable } });
      }
      if (branches.length && branches.every((b) => b.value)) model.branches = branches; // otherwise: a formula that no table can show
    }
    models.set(pid, model);
    return model;
  };
  /** Values of a slice axis (a choice linked to the table): those of the property that appear on the table axis. */
  T.sliceValues = (ax) => { const v = T.valuesOf(ax.property).map((x) => x.id); return ax.derived ? v : v.filter((x) => ax.values.includes(x)); };

  // ---- evaluation (the reader) ---------------------------------------------------------------------------------------
  /** Evaluates a product for an input (cached). The amount is the decimal `unitTotal` of the reader. */
  T.evaluate = (pid, values) => {
    const key = pid + '|' + JSON.stringify(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)));
    if (evalMemo.has(key)) return evalMemo.get(key);
    const { components, ...own } = values; // `components` is the reader's input for the components (see componentsInput), not a property
    const res = L.evaluate(pkg, { product: pid, values: own, ...(components ? { components } : {}), ...(opt.language ? { language: opt.language } : {}) });
    const ok = res.status === 'ok' && !(res.rejected?.length) && res.unitTotal != null;
    const r = { res, ok, amount: ok ? String(res.unitTotal) : null };
    evalMemo.set(key, r);
    return r;
  };
  /** Why an evaluation gave no price (reader messages + range check of the dimensions). */
  T.whyNoPrice = (pid, values, r) => {
    const reasons = [];
    const g = T.model(pid).grid;
    if (g) for (const ax of g.axes) if (ax.numeric && ax.prop && values[ax.prop] != null) {
      const v = values[ax.prop], max = Math.max(...ax.values), min = Math.min(...ax.values);
      if (v > max) reasons.push(`${ax.role ?? ax.prop} ${mm(v)}: beyond the table (maximum ${mm(max)})`);
      else if (ax.lookup === 'floor' && v < min) reasons.push(`${ax.role ?? ax.prop} ${mm(v)}: below the table (minimum ${mm(min)})`);
    }
    const said = reasons.length > 0;
    for (const mes of r.res.messages ?? []) if ((mes.code === 'price-unavailable' && mes.on === 'base') || (mes.severity === 'error' && mes.code !== 'price-unavailable' && !(said && mes.code === 'out-of-range'))) reasons.push(mes.text);
    for (const x of r.res.rejected ?? []) reasons.push(`value refused by the tariff: ${x.property ?? x.id ?? JSON.stringify(x)}`);
    return [...new Set(reasons)].join('; ') || 'the tariff gives no price for this input';
  };
  /** Price of a product for an input; throws a visible error when there is none. */
  T.price = (pid, values) => {
    const r = T.evaluate(pid, values);
    if (!r.ok) throw new OqfError('price-unavailable', `No price for ${pid} (${JSON.stringify(values)}): ${T.whyNoPrice(pid, values, r)}.`, { input: values });
    return r;
  };

  /**
   * A product with no table: its total for `fixed`. When the reader says a choice is required and has no default (message `required`), the smallest total
   * over the values of that choice (enumeration, depth first; a choice that appears after another is enumerated in turn). The chosen values are returned in `input`,
   * so that the check replays the same evaluation.
   */
  T.cheapestChoice = (pid, fixed, depth = 0) => {
    const r = T.evaluate(pid, fixed);
    if (r.ok) return { amount: r.amount, input: fixed };
    const need = (r.res.messages ?? []).find((m) => m.code === 'required' && m.on && fixed[m.on] === undefined);
    const prop = need && r.res.properties.find((p) => p.id === need.on);
    if (!prop || !prop.allowed?.length || depth >= 4) return null;
    let best = null;
    for (const v of prop.allowed) { const c = T.cheapestChoice(pid, { ...fixed, [prop.id]: v }, depth + 1); if (c && (best === null || cents(c.amount) < cents(best.amount))) best = c; }
    return best;
  };
  /** Smallest base price: minimum of the reader `unitTotal` over every cell of the table (`fixed` properties restrict the search). */
  T.minimum = (pid, fixed = {}, forceGrid = null) => {
    const mod = T.model(pid), g = forceGrid ?? mod.grid;
    if (!g && mod.branches) {
      let best = null;
      for (const b of mod.branches) { const r = T.minimum(pid, { ...fixed, [b.value.prop]: b.value.id }, b.grid); if (r && (best === null || cents(r.amount) < cents(best.amount))) best = r; }
      return best;
    }
    if (!g) return T.cheapestChoice(pid, fixed);
    const lists = [];
    for (const ax of g.axes) {
      if (!ax.prop) continue;
      if (fixed[ax.prop] !== undefined) lists.push([ax.prop, [fixed[ax.prop]]]);
      else if (ax.numeric) lists.push([ax.prop, ax.values]);
      else lists.push([ax.prop, T.sliceValues(ax)]);
    }
    let best = null;
    const walk = (i, current) => {
      if (i === lists.length) {
        const r = T.evaluate(pid, { ...fixed, ...current });
        if (r.ok && (best === null || cents(r.amount) < cents(best.amount))) best = { amount: r.amount, input: { ...fixed, ...current } };
        return;
      }
      for (const v of lists[i][1]) walk(i + 1, { ...current, [lists[i][0]]: v });
    };
    walk(0, {});
    return best;
  };

  // ---- options: supplement and form of the price --------------------------------------------------------------------
  /** Supplement of an option value for an input: the price line of the property in the reader evaluation; failing that
   *  (the price sits on another line) the difference of the two totals computed by the reader. */
  T.supplement = (pid, prop, valueId, input) => {
    const withIt = { ...input, [prop.id]: valueId };
    const r = T.evaluate(pid, withIt);
    if (!r.ok) return { available: false, reason: T.whyNoPrice(pid, withIt, r) };
    const line = r.res.lines.find((l) => l.id === prop.id);
    if (line) return { available: true, amount: String(line.amount), line };
    const without = T.evaluate(pid, input);
    if (!without.ok) return { available: true, amount: '0.00', line: null };
    const d = cents(r.amount) - cents(without.amount);
    const a = d < 0n ? -d : d;
    return { available: true, amount: (d < 0n ? '-' : '') + (a / 100n).toString() + '.' + (a % 100n).toString().padStart(2, '0'), line: null, difference: true };
  };
  /** Reference dimensions to evaluate a constant option: the cheapest cell of the table. */
  T.reference = (pid) => T.minimum(pid, {})?.input ?? {};

  return T;
}

/** Splits a text at the top-level commas (outside quotes, brackets). */
export function splitTop(text) {
  const parts = [];
  let depth = 0, quote = null, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts.map((s) => s.trim()).filter(Boolean);
}

/** "a=b,c=d" -> [['a','b'],['c','d']]; an object is accepted too. */
export function readAssignments(x) {
  if (x == null || x === '') return [];
  if (typeof x === 'object' && !Array.isArray(x)) return Object.entries(x);
  return splitTop(String(x)).map((s) => { const i = s.indexOf('='); if (i < 1) throw new OqfError('options-invalid', `"${s}": write property=value`); return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; });
}

/** Selection on axis values: a range "800-1500", a list "800,900,1000" or an array -> test function; undefined when nothing is asked.
 *  Numbers compare as numbers; text axes (slices) compare as texts. */
export function readSelection(x, name) {
  if (x == null || x === '' || x === true) return undefined;
  const items = Array.isArray(x) ? x.map(String) : null;
  if (!items) {
    const t = String(x).trim();
    const range = t.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/);
    if (range) { const [a, b] = [Number(range[1]), Number(range[2])]; return (v) => Number(v) >= a && Number(v) <= b; }
    const list = t.split(/[,;\s]+/).filter(Boolean);
    if (!list.length) throw new OqfError('selection-invalid', `${name}: "${t}" is neither a range "800-1500" nor a list "800,900"`);
    return (v) => list.includes(String(v));
  }
  return (v) => items.includes(String(v));
}
