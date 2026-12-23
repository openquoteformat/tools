// access.js: access to the tariff through the reader (evaluate, effectiveDefinition, choiceValues, labelText).
// No price is computed here: every amount comes from `reader.evaluate`.
import { OqfError, normalize, closest, cents, mm } from './text.js';
import { shownTariff, dealerName } from './names.js';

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
export function createAccess(source, L, opt) {
  const pkg = shownTariff(source, L, { language: opt.language, names: opt.names }); // definitions and labels; the evaluations ask `source`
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
    const mine = dealerName(opt.names, key, L, language, defaultLanguage, doc.tariff?.languages); if (mine !== null) return mine;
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
  const inputKey = (values) => JSON.stringify(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)));
  /** Evaluates a product for an input (cached, unless `keep` is false). The amount is the decimal `unitTotal` of the reader. */
  T.evaluate = (pid, values, keep = true) => {
    const key = pid + '|' + inputKey(values);
    if (evalMemo.has(key)) return evalMemo.get(key);
    const { components, ...own } = values; // `components` is the reader's input for the components (see componentsInput), not a property
    const res = L.evaluate(source, { product: pid, values: own, ...(components ? { components } : {}), ...(opt.language ? { language: opt.language } : {}) });
    const ok = res.status === 'ok' && !(res.rejected?.length) && res.unitTotal != null;
    const r = { res, ok, amount: ok ? String(res.unitTotal) : null };
    if (keep) evalMemo.set(key, r);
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
  /**
   * The article at `values`, with a choice that the tariff accepts when the defaults give none (a default not allowed at these dimensions, a
   * required choice without value): { r: the evaluation, with: the choices added }, or null when no choice (up to 3 of them) makes it.
   * Among the fewest choices that work, the one with the smallest base price.
   */
  const makeableMemo = new Map();
  T.makeable = (pid, values) => {
    const key = pid + '|' + JSON.stringify(values);
    if (makeableMemo.has(key)) return makeableMemo.get(key);
    let found = null, level = [{}], left = 200;
    const seen = new Set(['{}']);
    for (let depth = 0; depth <= 3 && !found && level.length && left > 0; depth++) {
      const next = [];
      for (const extra of level) {
        if (left-- <= 0) break;
        const r = T.evaluate(pid, { ...values, ...extra });
        if (r.ok) { const b = T.basePart(r.res); if (b !== null && (!found || b < found.base)) found = { r, with: extra, base: b }; continue; }
        if (found || depth === 3) continue;
        for (const st of r.res.properties) {
          if (!st.visible || st.id in values || st.id in extra) continue;
          const prop = T.def(pid).properties.find((p) => p.id === st.id);
          for (const v of prop?.type === 'choice' ? st.allowed ?? [] : prop?.type === 'boolean' ? [!st.value] : []) {
            const more = { ...extra, [st.id]: v }, k = JSON.stringify(Object.entries(more).sort());
            if (!seen.has(k)) { seen.add(k); next.push(more); }
          }
        }
      }
      level = next;
    }
    makeableMemo.set(key, found);
    return found;
  };
  /** In cents: the lines of kind `base` of a result, plus those whose id is in `included`; null when there is no base line. */
  T.basePart = (res, included = []) => {
    if (!res.lines.some((l) => l.kind === 'base' && l.amount != null)) return null;
    return res.lines.filter((l) => l.amount != null && (l.kind === 'base' || (l.kind !== 'eco' && included.includes(l.id)))).reduce((n, l) => n + cents(l.amount), 0n);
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
    // the reader puts aside a choice that this configuration does not offer (hidden, or not allowed) and prices the rest: that price is not its price
    const state = r.res.properties.find((p) => p.id === prop.id);
    if (!state?.visible || String(state.value) !== String(valueId)) return { available: false, depends: true, reason: 'it depends on the dimensions or on another choice' };
    const line = r.res.lines.find((l) => l.id === prop.id);
    if (line) return { available: true, amount: String(line.amount), line };
    const without = T.evaluate(pid, input);
    if (!without.ok) { // nothing to compare with: only a value that carries no price is known to add nothing
      const value = prop.type === 'choice' ? T.valuesOf(prop).find((v) => v.id === valueId) : prop;
      return value?.price === undefined ? { available: true, amount: '0.00', line: null } : { available: false, depends: true, reason: 'its supplement depends on another choice' };
    }
    // a supplement is counted from the base price, not from the configuration by default: the line that the default value of this property adds is taken off
    const own = without.res.lines.find((l) => l.id === prop.id);
    // a value with no price of its own that leaves the base price as it is adds nothing (a percentage counted on the default option is not its price)
    const chosen = prop.type === 'choice' ? T.valuesOf(prop).find((v) => v.id === valueId) : null;
    if (own && chosen && !Number(chosen.price?.amount ?? chosen.price ?? 0) && T.basePart(r.res) === T.basePart(without.res)) return { available: true, amount: '0.00', line: null };
    const d = cents(r.amount) - cents(without.amount) + (own?.amount != null ? cents(own.amount) : 0n);
    const a = d < 0n ? -d : d;
    return { available: true, amount: (d < 0n ? '-' : '') + (a / 100n).toString() + '.' + (a % 100n).toString().padStart(2, '0'), line: null, difference: true, offset: own ? prop.id : undefined };
  };
  /**
   * The smallest price of an article that can be made. Two properties or components are linked when one expression that bears on the price reads
   * both (a price table, a condition, a formula, a rule). What nothing links only adds its own amount and is minimised apart; in a linked set one
   * property is fixed at each of its values in turn, which cuts the set into smaller ones. When that is still too long, an error: never a price
   * that may not be the smallest. A number is tried at its default, at its minimum, at the values of its table and at the thresholds that the
   * tariff compares it with (`width >= 1350`); then the number found is lowered as far as the article can still be made.
   */
  const smallestMemo = new Map();
  // shared by every search on a product (one per value of its options): the best values of a linked set, and how far each input is from an article.
  // The full results of the reader are not kept: a product can need tens of thousands of evaluations, and their memory slows everything down
  const solvedOf = new Map(), scoresOf = new Map(), kindsOf = new Map();
  const shared = (store, pid) => store.get(pid) ?? store.set(pid, new Map()).get(pid);
  T.smallest = (pid, fixed = {}, stack = []) => {
    const key = pid + '|' + JSON.stringify(fixed);
    if (smallestMemo.has(key)) return smallestMemo.get(key);
    const def = T.def(pid), mod = T.model(pid);
    const grids = mod.grid ? [mod.grid] : (mod.branches ?? []).map((b) => b.grid);
    const axes = new Map();
    for (const g of grids) for (const a of g.axes) if (a.prop) axes.set(a.prop, new Set([...(axes.get(a.prop) ?? []), ...(a.numeric ? a.values : T.sliceValues(a))]));
    // variables that one expression reads together are linked
    const nodes = new Set([...def.properties, ...(def.components ?? [])].map((x) => x.id));
    const linked = new Map([...nodes].map((id) => [id, new Set()]));
    const words = (node) => (JSON.stringify(node, (k, v) => (k === 'label' || k === 'description' || k === 'message' || k === 'id' ? undefined : v)) ?? '').match(/[\w-]+/g) ?? [];
    // a computed value or a measure stands for what it reads
    const via = new Map([...(def.computed ?? []).map((c) => [c.id, c]), ...Object.entries(def.measures ?? {})]);
    const refs = (entry, seen = new Set()) => words(entry).flatMap((w) => (nodes.has(w) ? [w] : via.has(w) && !seen.has(w) ? refs(via.get(w), new Set([...seen, w])) : []));
    // what is only shown (drawing, order code, performances, marks, warnings) links no price
    const unpriced = new Set(['label', 'description', 'visual', 'orderCode', 'performances', 'measures', 'certifications', 'groups', 'computed', 'x-sources', 'product']);
    for (const [member, list] of Object.entries(def)) {
      if (unpriced.has(member)) continue;
      for (const entry of Array.isArray(list) ? list : [list]) {
        if (member === 'rules' && (entry.effect === 'info' || entry.effect === 'warn')) continue;
        const own = nodes.has(entry?.id) ? [entry.id] : [];
        const ids = [...new Set([...own, ...refs(entry)])];
        for (const x of ids) for (const y of ids) if (x !== y) linked.get(x).add(y);
      }
    }
    // the values where a condition on a number changes: where each stretch of numbers starts (the smallest number of a stretch is its cheapest)
    const expressions = JSON.stringify(def, (k, v) => (k === 'label' || k === 'description' || k === 'message' || k === 'visual' ? undefined : v)).replace(/\\"/g, "'");
    const thresholds = (prop) => {
      const step = prop.step ?? 1, found = new Set(), mirror = { '<': '>', '>': '<', '<=': '>=', '>=': '<=', '==': '==', '!=': '!=' };
      const note = (op, n) => {
        const starts = { '<': [n], '>=': [n], '>': [n + step], '<=': [n + step] }[op] ?? [n, n + step];
        for (const v of starts.map((x) => Math.ceil(x / step) * step)) if (v >= (prop.min ?? -Infinity) && v <= (prop.max ?? Infinity)) found.add(v);
      };
      const id = `(?<![\\w.-])${prop.id.replace(/[^\w]/g, '\\$&')}(?![\\w.-])`, op = '\\s*(<=|>=|==|!=|<|>)\\s*', num = '(\\d+(?:\\.\\d+)?)';
      for (const m of expressions.matchAll(new RegExp(id + op + num, 'g'))) note(m[1], Number(m[2]));
      for (const m of expressions.matchAll(new RegExp(`(?<![\\w.])${num}${op}${id}`, 'g'))) note(mirror[m[2]], Number(m[1]));
      return [...found];
    };
    const text = (x, skip) => JSON.stringify(x, (k, v) => (['label', 'description', 'message', 'visual', 'orderCode'].includes(k) || skip?.(v) ? undefined : v)) ?? '';
    // What tells the values of a choice apart, for the price: two values of the same kind differ only by their label and their fixed amount. A value that
    // an expression or a table names is alone in its kind. The values read from the rows of a table are compared on the columns that an expression reads
    const kinds = shared(kindsOf, pid);
    const kindOf = (prop) => {
      if (kinds.has(prop.id)) return kinds.get(prop.id);
      const doc = pkg.document, from = prop.valuesFrom, own = from && doc.tables?.[from.table];
      const used = [def, doc.products, doc.blocks, doc.tables];
      const named = new Set(text(used, (v) => v === prop || (own && v === own)).match(/[\w-]+/g));
      // a column is read as `colour.surcharge` or `row.surcharge`, or by a function on the table: `lookup(ral, colour, surcharge)`
      const said = from ? text(used) : '', read = new Set([...said.matchAll(/\.\s*([A-Za-z_]\w*)/g)].map((m) => m[1]));
      if (from) for (const m of said.matchAll(new RegExp(`\\(\\s*${from.table.replace(/[^\w]/g, '\\$&')}\\s*,([^"]*)`, 'g'))) for (const w of m[1].match(/\w+/g) ?? []) read.add(w);
      const out = new Map();
      for (const v of L.choiceValues(pkg, prop)) {
        const fixedAmount = v.price === undefined || /^\d+(\.\d+)?$/.test(String(v.price?.amount ?? v.price));
        const { id, label, description, price, ...rest } = v.raw ?? { id: v.id };
        let k = v.id;
        if (named.has(String(v.id)) || prop.default === v.id) k = v.id;
        else if (v.row) k = JSON.stringify(['row', Object.entries(v.row).filter(([c]) => read.has(c)), v.price ?? null, v.allowedWhen ?? null]);
        else if (fixedAmount && v.raw) k = JSON.stringify([rest, typeof v.price === 'object' && v.price ? { ...v.price, amount: undefined } : v.price === undefined ? null : 0]);
        out.set(v.id, k);
      }
      kinds.set(prop.id, out);
      return out;
    };
    // a value whose condition reads nothing of the article is allowed always or never: the reader is asked once
    const never = (prop, v) => {
      const condition = v.allowedWhen ?? v.raw?.allowedWhen;
      if (typeof condition !== 'string' || refs([condition]).length || (def.computed ?? []).some((c) => words([condition]).includes(c.id))) return false;
      const allowed = T.evaluate(pid, {}).res.properties?.find((x) => x.id === prop.id)?.allowed;
      return Array.isArray(allowed) && !allowed.includes(v.id);
    };
    const variables = [];
    const add = (id, set, values) => variables.push({ id, set, values, get: (input) => input[id] ?? input.components?.[id] });
    const solved = shared(solvedOf, pid), scores = shared(scoresOf, pid); // the best values of a set depend only on the values linked to it: found once
    const property = (id) => (input, v) => { if (v === undefined) delete input[id]; else input[id] = v; };
    for (const prop of def.properties) {
      if (fixed[prop.id] !== undefined) continue;
      let values;
      if (axes.has(prop.id)) values = [...new Set([...axes.get(prop.id), ...(prop.type === 'number' ? [prop.min, ...thresholds(prop)].filter((v) => typeof v === 'number') : [])])];
      else if (prop.type === 'choice') {
        // values that behave alike: the cheapest stands for them
        const alike = new Map();
        for (const v of L.choiceValues(pkg, prop)) {
          if (never(prop, v)) continue;
          const k = kindOf(prop).get(v.id);
          const was = alike.get(k);
          if (!was || Number(v.price?.amount ?? v.price ?? 0) < Number(was.price?.amount ?? was.price ?? 0)) alike.set(k, v);
        }
        values = [...alike.values()].map((v) => v.id);
        if (!values.length) continue;
      } else if (prop.type === 'boolean') values = [false, true];
      else if (prop.type === 'number' && typeof prop.min === 'number') values = [...new Set([undefined, prop.min, ...thresholds(prop)])];
      else continue;
      add(prop.id, property(prop.id), values);
    }
    for (const comp of def.components ?? []) {
      if (fixed.components?.[comp.id] !== undefined) continue;
      const min = comp.min ?? 0, decided = comp.presentWhen !== undefined;
      const options = [!decided && min === 0 ? [] : undefined];
      for (const product of comp.accepts ?? []) {
        if (stack.includes(product)) continue;
        const inner = T.smallest(product, {}, [...stack, pid])?.full; // every choice written: the article may give this component other defaults
        const { components, ...values } = inner ?? {};
        const entries = [{ product }, ...(inner ? [{ product, values, ...(components ? { components } : {}) }] : [])];
        // a small number of a component (leaves, slats) is judged inside the article, which gives its dimensions: every value is tried there
        if (inner) for (const prop of T.def(product).properties) {
          const step = prop.step ?? 1, count = prop.type === 'number' ? Math.floor((prop.max - prop.min) / step) + 1 : NaN;
          if (count > 1 && count <= 12) for (let i = 0; i < count; i++) entries.push({ product, values: { ...values, [prop.id]: prop.min + i * step }, ...(components ? { components } : {}) });
        }
        for (const e of entries) options.push(Array(decided ? 1 : Math.max(1, min)).fill(e));
      }
      const set = (input, v) => { const all = { ...input.components }; if (v === undefined) delete all[comp.id]; else all[comp.id] = v; input.components = all; };
      add(comp.id, set, options);
    }
    const tooMany = () => new OqfError('price-unavailable', `The smallest price of ${pid} cannot be computed safely in a reasonable time. Give some choices, or write the price of a configuration with price.`);
    let best = null, tries = 0;
    const until = Date.now() + 60000;
    // how far an input is from an article: nothing wrong (0) and its amount, or the number of things wrong
    const score = (input) => {
      const id = inputKey(input), was = scores.get(id);
      if (was) return was;
      if (++tries > 150000 || Date.now() > until) throw tooMany();
      const r = T.evaluate(pid, input, false);
      const s = r.ok ? { wrong: 0, amount: r.amount } : { wrong: 1 + (r.res.rejected?.length ?? 0) + (r.res.messages ?? []).filter((m) => m.severity === 'error').length };
      scores.set(id, s);
      return s;
    };
    const better = (a, b) => a.wrong < b.wrong || (a.wrong === 0 && b.wrong === 0 && cents(a.amount) < cents(b.amount));
    // the sets of variables that nothing links to each other, among `list`
    const parts = (list) => {
      const left = new Map(list.map((v) => [v.id, v])), out = [];
      for (const v of list) {
        if (!left.delete(v.id)) continue;
        const part = [v];
        for (let i = 0; i < part.length; i++) for (const id of linked.get(part[i].id)) { const w = left.get(id); if (w) { left.delete(id); part.push(w); } }
        out.push(part);
      }
      return out;
    };
    const solve = (list, start) => {
      let here = start;
      // the sets do not bear on each other: one pass is enough, except when something was wrong (a set cannot be judged by its amount while
      // another one still makes the article impossible)
      const sets = parts(list);
      for (let pass = 0, again = true; again && pass < 3; pass++) {
        const before = here;
        for (const part of sets) {
          const inside = new Set(part.map((v) => v.id));
          const around = [...new Set(part.flatMap((v) => [...linked.get(v.id)]))].filter((id) => !inside.has(id)).sort();
          const known = JSON.stringify([[...inside].sort(), around.map((id) => [id, here.input[id] ?? here.input.components?.[id] ?? null])]);
          const done = solved.get(known);
          if (done) {
            const input = { ...here.input };
            for (const v of part) v.set(input, done.get(v.id));
            const next = { input, s: score(input) };
            if (!next.s.wrong) { if (better(next.s, here.s)) here = next; continue; }
          }
          const degree = (v) => part.filter((w) => linked.get(v.id).has(w.id)).length;
          const pivot = [...part].sort((a, b) => degree(b) - degree(a) || a.values.length - b.values.length)[0];
          const rest = part.filter((v) => v !== pivot);
          let top = here;
          for (const v of pivot.values) {
            const input = { ...here.input }; pivot.set(input, v);
            let next = { input, s: score(input) };
            if (rest.length) next = solve(rest, next);
            if (better(next.s, top.s)) top = next;
          }
          here = top;
          if (part.length > 1 && !top.s.wrong) solved.set(known, new Map(part.map((v) => [v.id, v.get(top.input)])));
        }
        again = sets.length > 1 && !!before.s.wrong && here !== before;
      }
      return here;
    };
    // the input printed is the shortest that gives this price: a choice that the defaults make anyway is not written
    const shortest = (found, amount) => {
      const input = { ...found, ...(found.components ? { components: { ...found.components } } : {}) };
      const drop = (from, k) => {
        if (from[k] === undefined) return;
        const { [k]: was, ...rest } = from, r = T.evaluate(pid, from === input.components ? { ...input, components: rest } : rest);
        if (r.ok && cents(r.amount) === cents(amount)) delete from[k];
      };
      for (const k of Object.keys(input)) if (k !== 'components' && !(k in fixed) && !axes.has(k)) drop(input, k);
      if (input.components) for (const k of Object.keys(input.components)) if (!(k in (fixed.components ?? {}))) drop(input.components, k);
      if (input.components && !Object.keys(input.components).length) delete input.components;
      return input;
    };
    // no article is cheaper than the cheapest of all: when that one takes the value asked for at the same price, there is nothing to search
    let least = null;
    if (Object.keys(fixed).length) try { least = T.smallest(pid, {}, stack); } catch (e) { if (e.code !== 'price-unavailable') throw e; } // too long without a choice: the choice asked for may be enough
    if (least && !fixed.components) {
      const input = { ...least.full, ...fixed }, s = score(input);
      if (!s.wrong && cents(s.amount) === cents(least.amount)) { best = { amount: s.amount, input: shortest(input, s.amount), full: input }; smallestMemo.set(key, best); return best; }
    }
    // one value asked for: a value of the same kind and amount, already searched, has the same cheapest article (the reader confirms its price)
    const [asked, other] = Object.keys(fixed), prop = !other && def.properties.find((x) => x.id === asked && x.type === 'choice');
    if (prop) {
      const values = L.choiceValues(pkg, prop), mine = values.find((v) => v.id === fixed[asked]);
      if (mine && never(prop, mine)) { smallestMemo.set(key, null); return null; }
      const amountOf = (v) => String(v.price?.amount ?? v.price ?? 0), kind = kindOf(prop);
      const twin = mine && values.find((v) => kind.get(v.id) === kind.get(mine.id) && amountOf(v) === amountOf(mine));
      if (twin && twin.id !== mine.id) {
        const r = T.smallest(pid, { [asked]: twin.id }, stack);
        const input = r && { ...r.full, ...fixed }, s = r && score(input);
        if (r && !s.wrong && cents(s.amount) === cents(r.amount)) { best = { amount: s.amount, input: shortest(input, s.amount), full: input }; smallestMemo.set(key, best); return best; }
      }
    }
    let end = solve(variables, { input: { ...fixed }, s: score({ ...fixed }) });
    // a limit reached through a computed value (`bay_width >= 450`) is no threshold of the number itself: lower the number until the article is refused
    if (!end.s.wrong) for (const prop of def.properties) {
      if (prop.type !== 'number' || typeof prop.min !== 'number' || fixed[prop.id] !== undefined) continue;
      const now = Number(end.input[prop.id] ?? T.evaluate(pid, end.input).res.properties.find((p) => p.id === prop.id)?.value);
      const step = prop.step ?? 1;
      let refused = -1, made = Math.round((now - prop.min) / step);
      while (made - refused > 1) {
        const middle = Math.floor((made + refused) / 2), input = { ...end.input, [prop.id]: prop.min + middle * step }, s = score(input);
        if (s.wrong) refused = middle; else { made = middle; if (better(s, end.s)) end = { input, s }; }
      }
    }
    if (!end.s.wrong) best = { amount: end.s.amount, input: shortest(end.input, end.s.amount), full: end.input };
    smallestMemo.set(key, best);
    return best;
  };
  /** True when no other choice or number moves the total of this article: its price is an amount, not a price "from". */
  T.singlePrice = (pid, { amount, input }, fixed = {}) => {
    const def = T.def(pid);
    if (def.components?.length) return false;
    return def.properties.every((prop) => {
      if (fixed[prop.id] !== undefined) return true;
      const values = prop.type === 'choice' ? T.valuesOf(prop).map((v) => v.id) : prop.type === 'boolean' ? [false, true] : prop.type === 'number' ? [prop.min, prop.max].filter((v) => typeof v === 'number') : [];
      return values.every((v) => { const x = T.evaluate(pid, { ...input, [prop.id]: v }); return !x.ok || cents(x.amount) === cents(amount); });
    });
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
