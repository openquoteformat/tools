// units.js: the units of an order (Part 4 section 3.3): an ordered item and, recursively, each instance of each of its components.
// A unit has a path (`1`, `1/left_screen/0`) and the values of its properties; `unitScope` gives the plain scope in which the expressions
// of the module (`when`, `expr`, `check`) are read. Pure: no node: import.

/** The text of a scalar the way a plan writes it: a decimal string for a number (shortest form, no exponent), `true`/`false`, the text itself. */
export function scalarText(v, Decimal) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Decimal.fromNumber(v).toString();
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  if (v instanceof Decimal) return v.toString();
  return null;
}

/**
 * product id -> the ids of the ranges that contain it, the innermost first.
 * A range node has `products` and/or nested `ranges`; the id of a group contains the products of everything under it.
 * @param {any} tariff a loaded tariff or its document
 * @returns {Map<string, string[]>}
 */
export function productRanges(tariff) {
  const doc = tariff.document ?? tariff;
  const out = new Map();
  const visit = (node) => {
    const own = new Set(Array.isArray(node.products) ? node.products : []);
    for (const child of Array.isArray(node.ranges) ? node.ranges : []) for (const p of visit(child)) own.add(p);
    if (typeof node.id === 'string') for (const p of own) out.set(p, [...(out.get(p) ?? []), node.id]);
    return own;
  };
  for (const top of Array.isArray(doc.ranges) ? doc.ranges : []) visit(top);
  return out;
}

/** product id -> the first range, in the order of the document, whose own `products` lists it (`item.range`, Part 4 section 3.3). */
function firstRanges(doc) {
  const out = new Map();
  const visit = (node) => {
    for (const p of Array.isArray(node.products) ? node.products : []) if (typeof node.id === 'string' && !out.has(p)) out.set(p, node.id);
    for (const child of Array.isArray(node.ranges) ? node.ranges : []) visit(child);
  };
  for (const top of Array.isArray(doc.ranges) ? doc.ranges : []) visit(top);
  return out;
}

const PRICED_ROOT = ['basket', 'purchaseTotal', 'agreements'];
const PRICED_RESULT = ['lines', 'unitTotal', 'total', 'eco', 'steps'];
const drop = (obj, names) => Object.fromEntries(Object.entries(obj).filter(([k]) => !names.includes(k)));

/** A result without its amounts, its instances included. */
function resultWithoutAmounts(res) {
  if (res === null || typeof res !== 'object') return res;
  const out = drop(res, PRICED_RESULT);
  if (Array.isArray(out.components)) out.components = out.components.map((c) => (Array.isArray(c?.instances) ? { ...c, instances: c.instances.map(resultWithoutAmounts) } : c));
  return out;
}

/** The order that a script or a template is given (Part 4 section 7.2): a copy without any amount. */
export function orderWithoutAmounts(order) {
  const out = drop(order, PRICED_ROOT);
  if (Array.isArray(out.items)) out.items = out.items.map((i) => (i?.result === undefined ? i : { ...i, result: resultWithoutAmounts(i.result) }));
  return structuredClone(out);
}

/**
 * The units of an order, in the order of their `line`, an item before its instances, the instances in the order of the components and of their rank.
 * @param {any} order the order document
 * @param {any} tariff a loaded tariff
 * @returns {{ path: string, level: 'item'|'instance', product: string, ranges: string[], range: string|null, line: number, mark: string|null, quantity: number,
 *   market: string|null, parent: string|null, component: string|null, orderCode: string|null, values: Record<string, any>, visible: Record<string, boolean> }[]}
 */
export function buildUnits(order, tariff) {
  const rangesOf = productRanges(tariff);
  const rangeOf = firstRanges(tariff.document ?? tariff);
  const out = [];
  const items = [...(order.items ?? [])].sort((a, b) => a.line - b.line);
  const addUnit = (res, path, parent, component, item) => {
    const values = {};
    const visible = {};
    for (const p of res.properties ?? []) {
      visible[p.id] = p.visible === true;
      values[p.id] = p.visible === true && p.value !== undefined ? p.value : null;
    }
    const ranges = rangesOf.get(res.product) ?? [];
    out.push({
      path,
      level: parent === null ? 'item' : 'instance',
      product: res.product,
      ranges,
      range: rangeOf.get(res.product) ?? null,
      line: item.line,
      mark: item.mark ?? null, // an instance has no mark of its own: the mark of the ordered item
      quantity: Number(res.quantity ?? item.input?.quantity ?? 1),
      market: res.market ?? null,
      parent,
      component,
      orderCode: res.orderCode ?? null,
      values,
      visible,
    });
    for (const comp of res.components ?? []) {
      (comp.instances ?? []).forEach((inst, i) => addUnit(inst, `${path}/${comp.id}/${i}`, path, comp.id, item));
    }
  };
  for (const item of items) addUnit(item.result, String(item.line), null, null, item);
  return out;
}

/**
 * The plain scope of a unit for the expressions of the module (Part 4 section 3.3): the properties by their id (null when not visible),
 * `quantity`, `market`, `parent.x`, `c.x` (the first instance of the component `c`), `item.product|range|mark|line|quantity`.
 * @param {ReturnType<typeof buildUnits>[number]} unit
 * @param {ReturnType<typeof buildUnits>} units all the units (to find the parent and the instances)
 * @param {Map<string, object>} [cache]
 * @returns {object}
 */
export function unitScope(unit, units, cache = new Map()) {
  const hit = cache.get(unit.path);
  if (hit && hit.quantity === unit.quantity) return hit;
  const byPath = new Map(units.map((u) => [u.path, u]));
  const scope = {
    ...unit.values,
    quantity: unit.quantity,
    market: unit.market,
    item: { product: unit.product, range: unit.range, mark: unit.mark, line: unit.line, quantity: unit.quantity },
  };
  if (unit.parent !== null) scope.parent = unitScope(byPath.get(unit.parent), units, cache);
  const byComponent = new Map();
  for (const u of units) {
    if (u.parent === unit.path) {
      if (!byComponent.has(u.component)) byComponent.set(u.component, []);
      byComponent.get(u.component).push(u);
    }
  }
  // the instances are read lazily: a getter, so that a parent and its children do not build one another for ever
  for (const [id, list] of byComponent) {
    Object.defineProperty(scope, id, { enumerable: true, get: () => list.map((u) => unitScope(u, units, cache)) });
  }
  cache.set(unit.path, scope);
  return scope;
}

/** Read a dotted path (`width`, `parent.colour`, `c.code`, `item.product`) in a plain scope, as the expression language does; undefined reads null. */
export function readScopePath(scope, path) {
  let cur = scope;
  for (const seg of path.split('.')) {
    if (Array.isArray(cur)) cur = cur[0];
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, seg)) return null;
    cur = cur[seg];
  }
  if (Array.isArray(cur)) return null;
  return cur === undefined ? null : typeof cur === 'object' ? null : cur;
}
