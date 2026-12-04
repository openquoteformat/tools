// Evaluation of a configuration (section 11): passes, property state, components, messages,
// price lines and the result (section 12).

import {
  asTariff,
  choiceValues,
  compiledTables,
  defaultLanguage,
  effectiveDefinition,
  labelResolved,
  labelText,
  roundingOf,
} from './definition.js';
import { Decimal, HUNDRED, ONE } from './decimal.js';
import { evalExpr, isTrue, placeholderText, resolvePath, valuesEqual } from './evaluator.js';
import { countryProblem, tagProblem } from './i18n.js';
import { esc } from './keys.js';
import { formatMessage, parseMessage } from './icu.js';
import { effect, extend, productEffect } from './markets.js';
import { toExpr } from './expr.js';
import { gridCell } from './tables.js';
import { validateTariff, formatIssue } from './validate.js';

const MAX_PASSES = 16;
const PRICE_KEYS = ['amount', 'rate', 'percent', 'grid', 'onRequest'];
const VISUAL_LITERALS = ['type', 'supplier', 'model']; // members of `visual` that are texts, not expressions (section 12.1)

/** Raised when the tariff is invalid (a reader MUST refuse it) or the input cannot be evaluated at all. */
export class EvaluationError extends Error {
  /** @param {string} message @param {{path: string, message: string}[]} [issues] */
  constructor(message, issues = []) {
    super(message);
    this.name = 'EvaluationError';
    this.issues = issues;
  }
}

/** `quantity` of an input or of an instance: absent (1) or a number greater than 0 (section 11.1). */
function quantityOf(raw, what) {
  if (raw === undefined) return ONE;
  const q = Decimal.tryFrom(raw);
  if (!q || q.sign <= 0) throw new EvaluationError(`${what} must be a number greater than zero`);
  return q;
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const num = (v) => (v instanceof Decimal ? v : null);

/** Runtime value -> JSON value of a result. */
export function valueToJson(v) {
  if (v instanceof Decimal) return v.toJSON();
  if (v === undefined) return null;
  return v;
}

/** Stable text key of a runtime value, to detect changes between passes. */
function valueKey(v) {
  if (v === null || v === undefined) return 'n';
  if (v instanceof Decimal) return `d${v.toString()}`;
  return `${typeof v}:${v}`;
}

/**
 * Evaluate a configuration.
 * @param {import('./definition.js').Tariff|object} tariffLike
 * @param {object} input section 11.1
 * @param {{ catalogues?: object[] }} [options] `catalogues`: translation layers for this evaluation, which win over those of the package (section 2.8); they change texts only
 * @returns {object} the configured item (section 12)
 * @throws {EvaluationError}
 */
export function evaluate(tariffLike, input, options = {}) {
  const base = asTariff(tariffLike);
  assertEvaluable(base, input);
  return evaluateIn(base.withCatalogues(options.catalogues ?? []), input, null); // the checks above ran on the tariff alone: texts never change them
}

/** The checks that come first in every evaluation: the tariff is valid (section 15) and the input names a product. Shared with the compiled mode. */
export function assertEvaluable(base, input) {
  const v = validateTariff(base);
  if (!v.valid) {
    throw new EvaluationError(`the tariff is invalid (${v.errors.length} error(s)); first: ${formatIssue(v.errors[0])}`, v.errors);
  }
  if (!isObj(input) || typeof input.product !== 'string') throw new EvaluationError("input needs a 'product'");
}

/** The default evaluation of an expression member: parse (cached), then walk the tree. */
const interpret = (member, scope) => evalExpr(toExpr(member), scope);

/**
 * The evaluation proper, on a tariff that has its catalogues. `engine` is null for the interpreter, or the hooks of a compiled
 * tariff (compile.js): `ev(member, scope)`, `tables`, `gridCell`, `plan(def)`, `resolver(catalogues, lang)`, `parse(text)`, `plainLabel(label)`.
 * They change how fast things are found, never what is found.
 * @param {import('./definition.js').Tariff} tariff
 * @param {object} input
 * @param {object|null} engine
 */
export function evaluateIn(tariff, input, engine) {
  if (input.language !== undefined && tagProblem(input.language)) throw new EvaluationError(`input.language: ${tagProblem(input.language)}`);
  if (input.market !== undefined && input.market !== null && countryProblem(input.market)) throw new EvaluationError(`input.market: ${countryProblem(input.market)}`);
  if (!Object.hasOwn(tariff.document.products, input.product)) throw new EvaluationError(`unknown product '${input.product}'`);
  const stage = input.stage ?? 'quote';
  if (stage !== 'quote' && stage !== 'order') throw new EvaluationError("stage is 'quote' or 'order'");
  const quantity = quantityOf(input.quantity, 'quantity');
  const doc = tariff.document;
  const lang = input.language ?? defaultLanguage(tariff);
  const ctx = {
    tariff,
    engine,
    ev: engine ? engine.ev : interpret,
    gridCell: engine ? engine.gridCell : gridCell,
    tables: engine ? engine.tables : compiledTables(tariff),
    rounding: roundingOf(tariff),
    defaultLang: defaultLanguage(tariff),
    languages: Array.isArray(doc.tariff.languages) ? doc.tariff.languages : [],
    lang,
    market: input.market === undefined ? (tariff.document.tariff.defaultMarket ?? null) : input.market, // section 2.7: the input, else the default market, else none
    catalogues: tariff.catalogues,
    owners: tariff.index().owners,
    stage,
  };
  ctx.resolve = engine ? engine.resolver(tariff.catalogues, lang, ctx.defaultLang, ctx.languages) : null;
  ctx.trMemo = ctx.resolve ? ctx.resolve.tr : undefined;
  const item = new Item(ctx, input.product, input, null, new Map(), quantity);
  item.run();
  return {
    oqf: doc.oqf,
    tariff: { id: doc.tariff.id, version: doc.tariff.version },
    ...(ctx.market !== null ? { market: ctx.market } : {}),
    ...item.result,
  };
}

/**
 * One item being evaluated (a product with its input, optional parent). It is also the scope that
 * expressions are evaluated in (see the scope contract in evaluator.js).
 */
class Item {
  constructor(ctx, productId, inp, parent, bindings, quantity) {
    this.ctx = ctx;
    this.tables = ctx.tables;
    this.productId = productId;
    this.inp = isObj(inp) ? inp : {};
    this.parent = parent ? parent.childView() : null;
    this.bindings = bindings;
    this.quantity = quantity;
    this.row = null;
    this.def = effectiveDefinition(ctx.tariff, productId);
    const plan = ctx.engine ? ctx.engine.plan(this.def) : null; // compiled mode: the lookups of the definition, built once
    this.plan = plan;
    this.compById = plan ? plan.compById : new Map(this.def.components.map((c) => [c.id, c]));
    this.positionText = null; // position of the component that holds this item (set by the parent)
    this.indexValue = 1; // rank of this item in its component, from 1
    this.computedById = plan ? plan.computedById : new Map(this.def.computed.map((c) => [c.id, c]));
    this.instMap = new Map();
    this.inProgress = new Set();
    this.compMeta = new Map();
    this.ignored = [];
    this.messages = [];
    this.rejected = [];
    // property states
    this.props = this.def.properties.map((pr, idx) => ({ def: pr, idx, id: pr.id, state: null, bound: undefined }));
    this.propById = new Map(this.props.map((p) => [p.id, p]));
    this.cur = new Map();
  }

  // ---- scope contract
  kindOf(name) {
    if (this.plan) return this.plan.kinds.get(name) ?? null; // the same answer, found in one step
    if (this.propById.has(name)) return 'property';
    if (this.computedById.has(name)) return 'computed';
    if (this.def.constants.has(name)) return 'constant';
    if (name === 'quantity') return 'quantity';
    if (name === 'market') return 'market';
    if (this.compById.has(name) || this.def.bases.has(name)) return 'component';
    return null;
  }

  /** `position` and `index` (sections 6, 8.4): the context of a component member, else those of this item. */
  special(name) {
    if (name === 'position') return this.posCtx ? this.posCtx.position : (this.positionText ?? null);
    return Decimal.fromInt(this.posCtx ? this.posCtx.index : this.indexValue);
  }

  /** The scope in which a member of a component (`bind`, `presentWhen`, `visibleWhen`) is evaluated: the parent, where `position` and `index` name the component. */
  compScope(comp, index = 1) {
    return Object.create(this, { posCtx: { value: { position: comp.position ?? null, index } } });
  }

  /** Ids of the components a name stands for: itself, or all the positions of a base id (in declared order). */
  compIds(name) {
    if (this.compById.has(name)) return [name];
    return this.def.bases.get(name)?.ids ?? [];
  }

  /** The instances of a component, or of all the positions of a base id, in order (section 8.6 aggregates). */
  allInstances(name) {
    return this.compIds(name).flatMap((id) => this.instances(id));
  }

  /** Seen from a child at the quote stage, an order-stage property of the parent has no value (section 8.4). */
  hiddenFromChild(name) {
    return this.blockInstances === true && this.ctx.stage === 'quote' && this.propById.get(name)?.def.stage === 'order';
  }

  get(name) {
    if (this.hiddenFromChild(name)) return null;
    if (this.propById.has(name)) return this.cur.get(name) ?? null;
    const c = this.computedById.get(name);
    if (c) return this.ctx.ev(c.expr, this);
    if (this.def.constants.has(name)) return this.def.constants.get(name);
    if (name === 'quantity') return this.quantity;
    if (name === 'market') return this.ctx.market; // a text (ISO 3166-1 alpha-2) or null: constant for the whole evaluation (section 2.7)
    return null;
  }

  /** `measure.<id>` (section 4.4): the unit value of a measure, components included. A child never sees the measures of its parent, which add up its own instances. */
  measureValue(id) {
    if (this.blockInstances) return null;
    return this.measureMap?.get(id)?.value ?? null;
  }

  /** `performance.<id>` (section 4.5): the value of a performance of this item itself. A child never sees the performances of its parent, which are computed after its instances. */
  performanceValue(id) {
    if (this.blockInstances) return null;
    return this.performanceMap?.get(id)?.value ?? null;
  }

  selectedValue(name) {
    if (this.hiddenFromChild(name)) return null;
    return this.propById.get(name)?.state?.selected ?? null;
  }

  /**
   * The parent as a child sees it: same values, but every `c.<name>` read finds no instance
   * (an instance never depends on another one); count() and present() still work.
   */
  childView() {
    this.view ??= Object.create(this, { blockInstances: { value: true } });
    return this.view;
  }

  instances(cid) {
    if (this.blockInstances || !this.compById.has(cid)) return [];
    if (this.instMap.has(cid)) return this.instMap.get(cid);
    if (this.inProgress.has(cid)) return [];
    this.inProgress.add(cid);
    const list = this.buildInstances(this.compById.get(cid));
    this.inProgress.delete(cid);
    this.instMap.set(cid, list);
    return list;
  }

  /** `count(c)` while the passes are running (section 11.2). */
  countOf(name) {
    const ids = this.compIds(name);
    if (ids.length !== 1 || ids[0] !== name) return ids.reduce((n, id) => n + this.countOf(id), 0);
    const cid = name;
    if (this.instMap.has(cid)) return this.instMap.get(cid).length;
    const comp = this.compById.get(cid);
    if (!comp || !this.cond(comp.visibleWhen, true, this.compScope(comp)) || this.marketEffectOf(this.compSource(comp))?.mode === 'hide') return 0;
    if (comp.presentWhen !== undefined) return this.cond(comp.presentWhen, false, this.compScope(comp)) ? 1 : 0;
    return Math.min(this.userInstances(comp).length, comp.max ?? 1);
  }

  /** Evaluate a condition member: true only when the value is `true`. */
  /**
   * A combination rule fires when every property of `of` has a value and the tuple of values is
   * forbidden, or is not among the allowed ones (section 10.1). In a tuple, null stands for any value.
   */
  combinationFires(c) {
    const current = c.of.map((id) => this.cur.get(id) ?? null);
    if (current.some((v) => v === null)) return false;
    const same = (cell, v) => cell === null || valuesEqual(typeof cell === 'number' ? Decimal.tryFrom(cell) : cell, v);
    const matches = (tuple) => tuple.every((cell, k) => same(cell, current[k]));
    return c.forbidden !== undefined ? c.forbidden.some(matches) : !c.allowed.some(matches);
  }

  cond(member, whenAbsent, scope = this) {
    if (member === undefined) return whenAbsent;
    return isTrue(this.ctx.ev(member, scope));
  }

  withRow(row) {
    return row ? Object.create(this, { row: { value: row } }) : this;
  }

  // ---- text (sections 2.3, 2.8, 2.9)
  /** The translation key of an item of the document (a property, a line...), without the member; for a component with positions, that of the base. */
  keyOf(obj) {
    const owners = this.ctx.owners;
    const k = owners.get(obj);
    if (k !== undefined) return k;
    const base = obj?.of !== undefined ? this.def.bases.get(obj.of)?.item : undefined;
    return base ? owners.get(base) : undefined;
  }

  /** The text of a label in the requested language, with the catalogues (section 2.8): `member` of `obj` (`label`), or `{ key }` for a text with no item. */
  resolved(label, key) {
    if (this.ctx.resolve) return this.ctx.resolve(label, key); // compiled mode: the answer is remembered
    const { lang, defaultLang, languages, catalogues } = this.ctx;
    return labelResolved(label, lang, defaultLang, 'technical', languages, key === undefined ? undefined : { catalogues, key });
  }

  text(label, fallback = '', key) {
    const t = this.resolved(label, key).text;
    return t === '' ? fallback : t;
  }

  /** The text of `obj[member]` (a label), by the key of `obj`. */
  tr(obj, member, fallback = '') {
    const memo = this.ctx.trMemo; // compiled mode: the text of a member of an item, found once per language and catalogues
    if (memo !== undefined && obj !== null && typeof obj === 'object') {
      let byMember = memo.get(obj);
      if (byMember === undefined) memo.set(obj, (byMember = new Map()));
      let t = byMember.get(member);
      if (t === undefined) {
        const key = this.keyOf(obj);
        t = this.resolved(obj[member], key === undefined ? undefined : `${key}.${member}`).text;
        byMember.set(member, t);
      }
      return t === '' ? fallback : t;
    }
    const k = this.keyOf(obj);
    return this.text(obj?.[member], fallback, k === undefined ? undefined : `${k}.${member}`);
  }

  /** The label of a value of a choice (section 5.1): the value of the property, or the row of the table of a `valuesFrom`. */
  valueLabel(pr, cv) {
    const vf = pr.valuesFrom;
    let key;
    if (vf && cv.row) {
      const table = this.ctx.tables[vf.table];
      const rowKey = table?.key ? cv.row[table.key] : undefined;
      if (rowKey !== undefined && rowKey !== null && typeof vf.label === 'string') key = `tables.${vf.table}.rows.${esc(rowKey instanceof Decimal ? rowKey.toString() : String(rowKey))}.${vf.label}`;
    } else if (this.keyOf(pr) !== undefined) key = `${this.keyOf(pr)}.values.${esc(cv.id)}.label`;
    return this.text(cv.label, cv.id, key);
  }

  /**
   * A message label with its arguments replaced (sections 2.3 and 2.9): the text of the requested language (with the catalogues), read as
   * legacy placeholders or as ICU, in the scope `scope` (this item, or a row of a table).
   */
  expand(label, key, scope = this, vars = undefined) {
    const r = this.resolved(label, key);
    // `vars`: extra names of the message (the `positions` of a component, section 3.1), read before the scope
    const read = (path) => (vars && Object.hasOwn(vars, path) ? vars[path] : resolvePath(path.split('.'), scope));
    return formatMessage(this.ctx.engine ? this.ctx.engine.parse(r.text) : r.text, read, r.tag ?? this.ctx.lang, placeholderText, (v) => Number(v.toString()), (v) => v instanceof Decimal);
  }

  /** `expand` for the member `member` of `obj`. */
  expandOf(obj, member, scope = this) {
    const k = this.keyOf(obj);
    return this.expand(obj[member], k === undefined ? undefined : `${k}.${member}`, scope);
  }

  // ---- markets (sections 2.7 and 3)
  /** The restriction of an item (a value, a line, a component) in the market of the evaluation: null, or `{ mode, message, node }`. */
  marketEffectOf(item) {
    if (this.ctx.market === null || !isObj(item) || !isObj(item.markets)) return null;
    const own = extend([], this.def.product, this.ctx.tariff.document);
    const chain = extend(own, item, this.ctx.tariff.document);
    return effect([chain.at(-1)], this.ctx.market);
  }

  /** The built-in message of a restriction `e` (`not-sold-in-market` for `block`, `market-warning` for `warn`), about `what`, on `on`. */
  marketMessage(e, what, on, vars = undefined, instances = undefined) {
    const market = this.ctx.market;
    const k = this.keyOf(e.node);
    const own = e.message !== undefined ? this.expand(e.message, k === undefined ? undefined : `${k}.markets.message`, this, vars) : '';
    const inst = instances ? { instances } : {};
    if (e.mode === 'warn') return { code: 'market-warning', severity: 'warning', ...(on ? { on } : {}), ...inst, text: own || `${what} needs attention in market '${market}'.` };
    return { code: 'not-sold-in-market', severity: 'error', ...(on ? { on } : {}), ...inst, text: own || `${what} is not sold in market '${market}'.` };
  }

  /**
   * A restricted component (`block` or `warn`) has ONE message, whatever its instances and positions (section 3.1): the instance `index` of
   * `comp` (an expanded component for a component with positions) is noted here, the message is written by `writeMarketMessages`.
   */
  noteMarketComponent(comp, me, index) {
    const base = comp.of ?? comp.id;
    this.marketComps ??= new Map();
    let n = this.marketComps.get(base);
    if (!n) {
      n = { me, comp, ids: [], positions: [], ranks: [], msg: {} };
      this.marketComps.set(base, n);
      this.messages.push(n.msg); // the place of the message; filled in once every instance is known
    }
    if (comp.of === undefined) n.ranks.push(index);
    else if (index === 1) {
      n.ids.push(comp.id);
      n.positions.push(comp.position);
    }
  }

  /** Fills the messages of the restricted components: `on` is the id written in the tariff, `instances` the expanded ids or the ranks. */
  writeMarketMessages() {
    for (const [base, n] of this.marketComps ?? []) {
      const positioned = n.positions.length > 0;
      const list = positioned ? n.positions.join(', ') : '';
      const label = `${this.tr(n.comp, 'label', base)}${positioned ? ` (${list})` : ''}`;
      const m = this.marketMessage(n.me, label, base, { positions: list }, positioned ? n.ids : n.ranks);
      // the default text names the component and its positions, then what the market does to it
      if (n.me.message === undefined) m.text = `${label}: ${n.me.mode === 'warn' ? `requires a derogation in ${this.ctx.market}` : `not sold in ${this.ctx.market}`}`;
      for (const k of Object.keys(n.msg)) delete n.msg[k];
      Object.assign(n.msg, m);
    }
  }

  // ---- components
  /** The accepted instances of the user input for a user-placed component. */
  userInstances(comp) {
    const given = Array.isArray(this.inp.components?.[comp.id]) ? this.inp.components[comp.id] : [];
    const out = [];
    given.forEach((inst, i) => {
      const product = isObj(inst) ? (inst.product ?? comp.accepts[0]) : null;
      if (product !== null && comp.accepts.includes(product)) out.push({ ...inst, product });
      else if (this.reportIgnoredComponents) this.ignored.push(`components.${comp.id}[${i}]`);
    });
    return out;
  }

  /** The component as written in the document (a component with positions is expanded: the restriction is that of the base). */
  compSource(comp) {
    return comp.of !== undefined ? (this.def.bases.get(comp.of)?.item ?? comp) : comp;
  }

  buildInstances(comp) {
    if (!this.cond(comp.visibleWhen, true, this.compScope(comp)) || this.marketEffectOf(this.compSource(comp))?.mode === 'hide') {
      this.compMeta.set(comp.id, { visible: false });
      return [];
    }
    this.reportIgnoredComponents = true;
    let list;
    if (comp.presentWhen !== undefined) {
      if (!this.cond(comp.presentWhen, false, this.compScope(comp))) list = [];
      else {
        // the input lists at most one instance: the others are ignored; if the first names a product that
        // is not accepted it is ignored too, and the first of `accepts` is used
        const entries = Array.isArray(this.inp.components?.[comp.id]) ? this.inp.components[comp.id] : [];
        const first = entries[0];
        const usable = isObj(first) && (first.product === undefined || comp.accepts.includes(first.product));
        if (entries.length > 0 && !usable) this.ignored.push(`components.${comp.id}[0]`);
        for (let i = 1; i < entries.length; i++) this.ignored.push(`components.${comp.id}[${i}]`);
        list = [usable ? { ...first, product: first.product ?? comp.accepts[0] } : { product: comp.accepts[0] }];
      }
      this.compMeta.set(comp.id, { visible: true, tariffDecided: true });
    } else {
      const accepted = this.userInstances(comp);
      const max = comp.max ?? 1;
      this.compMeta.set(comp.id, { visible: true, given: accepted.length, min: comp.min ?? 0, max });
      list = accepted.slice(0, max);
    }
    this.reportIgnoredComponents = false;
    return list.map((inst, i) => this.makeChild(comp, inst, i + 1));
  }

  makeChild(comp, inst, index) {
    const bindings = new Map();
    const scope = this.compScope(comp, index);
    for (const [k, b] of Object.entries(comp.bind ?? {})) {
      bindings.set(k, { value: this.ctx.ev(b.expr, scope), locked: b.locked === true });
    }
    const me = this.marketEffectOf(this.compSource(comp)); // `block` and `warn`: the instances stay, the message says so
    if (me) this.noteMarketComponent(comp, me, index);
    const child = new Item(this.ctx, inst.product, inst, this, bindings, quantityOf(inst.quantity, `quantity of an instance of '${comp.id}'`));
    child.positionText = comp.position ?? null;
    child.indexValue = index;
    child.run();
    return child;
  }

  // ---- properties (section 11.3)
  typedInput(ps) {
    if (!ps.hasInput) return undefined;
    return ps.input;
  }

  readInputs() {
    const values = isObj(this.inp.values) ? this.inp.values : {};
    for (const [k, raw] of Object.entries(values)) {
      const ps = this.propById.get(k);
      if (!ps) {
        this.ignored.push(k);
        continue;
      }
      let v;
      // an explicit null means "empty, on purpose" (11.3); a boolean is never empty, so for it null is the wrong type
      if (raw === null && ps.def.type !== 'boolean') {
        ps.hasInput = true;
        ps.input = null;
        ps.rawInput = null;
        continue;
      }
      switch (ps.def.type) {
        case 'choice':
          v = typeof raw === 'string' ? raw : undefined; // the value of a choice is always a text (section 5.1)
          break;
        case 'number':
          v = Decimal.tryFrom(raw) ?? undefined;
          break;
        case 'boolean':
          v = typeof raw === 'boolean' ? raw : undefined;
          break;
        default:
          v = typeof raw === 'string' ? raw : undefined;
      }
      if (v === undefined) this.ignored.push(k);
      else {
        ps.hasInput = true;
        ps.input = v;
        ps.rawInput = raw;
      }
    }
  }

  /** The value a binding gives (null when it gives none). No conversion: a number is not a value id. */
  boundValue(ps, b) {
    const v = b.value;
    return v === undefined ? null : v;
  }

  typeOk(type, v) {
    switch (type) {
      case 'choice':
      case 'text':
        return typeof v === 'string';
      case 'number':
        return v instanceof Decimal;
      default:
        return typeof v === 'boolean';
    }
  }

  /** Problem with a number or text value against the bounds of its property, or null. */
  rangeProblem(ps, v) {
    const pr = ps.def;
    if (pr.type === 'text') return typeof v === 'string' && Array.from(v).length > (pr.maxLength ?? 255) ? 'maxLength' : null;
    if (pr.type !== 'number' || !(v instanceof Decimal)) return null;
    const min = pr.min === undefined ? null : num(this.ctx.ev(pr.min, this));
    const max = pr.max === undefined ? null : num(this.ctx.ev(pr.max, this));
    if (min && v.lt(min)) return 'min';
    if (max && v.gt(max)) return 'max';
    if (pr.integer === true && !v.isInteger()) return 'integer';
    const step = pr.step === undefined ? null : Decimal.tryFrom(pr.step);
    if (step && step.sign > 0 && !v.sub(min ?? new Decimal(0n)).isMultipleOf(step)) return 'step';
    return null;
  }

  /** Candidates of section 5.5 (plus an unlocked binding, which counts as the first one). */
  defaultValue(ps, allowedIds) {
    const pr = ps.def;
    const ok = (v) => {
      if (v === null || v === undefined) return false;
      if (pr.type === 'choice') return typeof v === 'string' && allowedIds.includes(v);
      return this.typeOk(pr.type, v);
    };
    if (ps.bound && !ps.bound.locked) {
      const v = this.boundValue(ps, ps.bound);
      if (ok(v)) return { has: true, value: v };
    }
    const cands = pr.default === undefined ? [] : Array.isArray(pr.default) ? pr.default : [pr.default];
    for (const c of cands) {
      if (!isObj(c)) {
        const v = this.literal(pr, c);
        if (ok(v)) return { has: true, value: v };
        continue;
      }
      if (!this.cond(c.when, true)) continue;
      let v;
      if (Object.hasOwn(c, 'first')) v = pr.type === 'choice' ? (allowedIds[0] ?? null) : null;
      else if (Object.hasOwn(c, 'expr')) v = this.ctx.ev(c.expr, this);
      else v = this.literal(pr, c.value);
      if (ok(v)) return { has: true, value: v };
    }
    return { has: false, value: null };
  }

  literal(_pr, x) {
    return typeof x === 'number' ? Decimal.tryFrom(x) : x;
  }

  /** State of one property for the current values (section 11.3). */
  computeState(ps) {
    const pr = ps.def;
    const st = { visible: false, value: null, origin: 'hidden', allowed: null, selected: null, bindingRejected: false, rejectedInput: false };
    if (!this.cond(pr.visibleWhen, true)) {
      if (pr.type === 'choice') st.allowed = [];
      return st;
    }
    st.visible = true;
    let values = [];
    let allowedIds = [];
    if (pr.type === 'choice') {
      values = choiceValues(this.ctx.tariff, pr);
      // a value restricted to other markets with the mode `hide` is not allowed (section 3); `block` and `warn` keep it and say so when it is selected
      const allowed = values.filter((cv) => this.cond(cv.allowedWhen, true, this.withRow(cv.row)) && this.marketEffectOf(cv)?.mode !== 'hide');
      allowedIds = allowed.map((cv) => cv.id);
      st.allowed = allowedIds;
    }
    const bound = ps.bound;
    if (bound?.locked) {
      if (ps.hasInput) st.rejectedInput = true;
      const v = this.boundValue(ps, bound);
      const none = pr.type === 'boolean' ? false : null;
      st.origin = 'bound';
      if (v === null) st.value = none; // "no value", for every type: no message, `required` still applies
      else if (pr.type === 'choice' ? typeof v === 'string' && allowedIds.includes(v) : this.typeOk(pr.type, v)) {
        st.value = v; // a number or a text of the right type keeps the bound value, even out of bounds
        if (this.rangeProblem(ps, v)) st.bindingRejected = true;
      } else {
        st.bindingRejected = true; // wrong type, or a value that is not allowed
        st.origin = 'none';
        st.value = none;
      }
    } else if (ps.hasInput && (pr.type !== 'choice' || ps.input === null || allowedIds.includes(ps.input))) {
      st.value = ps.input;
      st.origin = 'input';
    } else {
      if (ps.hasInput) st.rejectedInput = true; // a choice value that is not allowed
      const d = this.defaultValue(ps, allowedIds);
      if (d.has) {
        st.value = d.value;
        st.origin = 'default';
      } else {
        st.value = pr.type === 'boolean' ? false : null;
        st.origin = 'none';
      }
    }
    if (pr.type === 'choice' && st.value !== null) {
      const cv = values.find((x) => x.id === st.value);
      // `p.label` is read in the default language and never from a catalogue: no expression depends on the language of the display (section 2.8)
      if (cv) st.selected = { cv, code: cv.code, label: this.ctx.engine ? this.ctx.engine.plainLabel(cv.label, this.ctx) : labelText(cv.label, this.ctx.defaultLang, this.ctx.defaultLang, 'technical', this.ctx.languages), data: cv.data };
    }
    return st;
  }

  /**
   * Compiled mode: the same passes, but a property whose state cannot have changed is not computed again. `deps[i]` lists the
   * properties that property `i` reads (through its expressions and the computed values they use), or is null when it also reads
   * components (then it is always computed again, as the interpreter does). A property is computed in the first pass, and later
   * only when one of the properties it reads has a new value since it was last computed: its state is a function of those values.
   * `version[j]` counts the changes of the value of property `j` (the first computation counts as one: the selected value of a
   * choice that others read exists only from then on).
   */
  runPassesIncremental(deps) {
    const n = this.props.length;
    const version = new Array(n).fill(0);
    const seen = new Array(n).fill(null); // versions of the properties read, at the last computation
    let settled = false;
    for (let pass = 1; pass <= MAX_PASSES; pass++) {
      let changed = false;
      for (let i = 0; i < n; i++) {
        const ps = this.props[i];
        const d = deps[i];
        if (pass > 1 && d !== null && d.every((j, k) => version[j] === seen[i][k])) continue; // nothing it reads has changed
        seen[i] = d === null ? null : d.map((j) => version[j]);
        const before = valueKey(this.cur.get(ps.id));
        const st = this.computeState(ps);
        const sig = `${st.visible}|${valueKey(st.value)}|${st.allowed ? st.allowed.join('\u0001') : ''}`;
        if (ps.sig !== sig) changed = true;
        ps.sig = sig;
        ps.state = st;
        this.cur.set(ps.id, st.value);
        if (pass === 1 || valueKey(st.value) !== before) version[i]++;
      }
      if (!changed) {
        settled = true;
        break;
      }
    }
    return settled;
  }

  runPasses() {
    if (this.plan?.deps) return this.runPassesIncremental(this.plan.deps);
    let settled = false;
    for (let pass = 1; pass <= MAX_PASSES; pass++) {
      let changed = false;
      for (const ps of this.props) {
        const st = this.computeState(ps);
        const sig = `${st.visible}|${valueKey(st.value)}|${st.allowed ? st.allowed.join('\u0001') : ''}`;
        if (ps.sig !== sig) changed = true;
        ps.sig = sig;
        ps.state = st;
        this.cur.set(ps.id, st.value);
      }
      if (!changed) {
        settled = true;
        break;
      }
    }
    return settled;
  }

  // ---- the eight steps of section 11.2
  run() {
    const { ctx } = this;
    // 2. start values
    this.readInputs();
    for (const ps of this.props) {
      ps.bound = this.bindings.get(ps.id);
      let v = null;
      if (ps.bound?.locked) {
        const b = this.boundValue(ps, ps.bound);
        if (b !== null && this.typeOk(ps.def.type, b)) v = b;
      } else if (ps.hasInput) v = ps.input;
      if (v === null && ps.def.type === 'boolean') v = false;
      this.cur.set(ps.id, v);
    }
    // 3. passes
    const settled = this.runPasses();
    // 4. components
    for (const comp of this.def.components) this.instances(comp.id);
    this.writeMarketMessages(); // one message per restricted component, naming its instances (section 3.1)
    this.computeMeasures(); // after the instances, before the rules and the lines (they read `measure.<id>`)
    this.computePerformances(); // right after the measures (they may read them), before the rules and the lines (they read `performance.<id>`)
    this.computeCertifications(); // last: a `when` may read the measures and the performances
    // 5. messages
    const msgs = this.messages;
    const error = (code, on, text) => msgs.push({ code, severity: 'error', ...(on ? { on } : {}), text });
    if (!settled) error('unstable', undefined, 'The evaluation did not settle after 16 passes.');
    // the restrictions to some markets (section 3) that hold the product: ranges, product, tariff.markets
    const pe = productEffect(ctx.tariff, this.productId, ctx.market);
    if (pe) {
      const m = this.marketMessage({ ...pe, node: pe.node }, `The product '${this.productId}'`, undefined);
      msgs.push(m);
      if (pe.mode === 'hide') this.hidden = true; // blocked, and flagged so that a program can skip it
    }
    for (const ps of this.props) {
      const st = ps.state;
      if (!st.visible) continue;
      const pr = ps.def;
      const name = this.tr(pr, 'label', pr.id);
      if (st.bindingRejected) error('binding-rejected', pr.id, `The value given to '${name}' by the parent is not acceptable.`);
      const required = typeof pr.required === 'boolean' ? pr.required : this.cond(pr.required, false);
      if (required && st.value === null && (ctx.stage === 'order' || pr.stage !== 'order')) error('required', pr.id, `'${name}' is required.`);
      if (st.value !== null && st.origin !== 'bound' && this.rangeProblem(ps, st.value)) {
        error('out-of-range', pr.id, `The value of '${name}' is out of range.`);
      }
      const me = st.selected ? this.marketEffectOf(st.selected.cv) : null;
      if (me) msgs.push(this.marketMessage(me, `The value '${this.valueLabel(pr, st.selected.cv)}' of '${name}'`, pr.id));
      if (st.rejectedInput) this.rejected.push({ property: pr.id, value: ps.rawInput });
    }
    for (const comp of this.def.components) {
      const meta = this.compMeta.get(comp.id);
      if (meta && meta.visible && !meta.tariffDecided && (meta.given < meta.min || meta.given > meta.max)) {
        error('component-count', comp.id, `'${this.tr(comp, 'label', comp.id)}': ${meta.given} instance(s), expected ${meta.min} to ${meta.max}.`);
      }
    }
    for (const r of this.def.rules) {
      if (!(r.combination !== undefined ? this.combinationFires(r.combination) : this.cond(r.when, false))) continue;
      const m = { code: 'rule', rule: r.id, severity: { forbid: 'error', warn: 'warning', info: 'info', request: 'request' }[r.effect] };
      if (r.on !== undefined) m.on = r.on;
      m.text = this.expandOf(r, 'message');
      if (r.showOnQuote === true) m.showOnQuote = true;
      msgs.push(m);
    }
    // 6. lines
    this.buildLines();
    // 7. extras, 8. status
    const children = this.def.components.flatMap((c) => this.instMap.get(c.id) ?? []);
    const blocked = msgs.some((m) => m.severity === 'error') || children.some((c) => c.result.status === 'blocked');
    // section 11.2 step 8: blocked, else on-request, else ok
    const onRequest = !blocked && (msgs.some((m) => m.severity === 'request') || children.some((c) => c.result.status === 'on-request'));
    const prod = this.def.product;
    const dec = ctx.rounding.decimals;
    const money = (d) => (d === null ? null : d.toFixed(dec));
    const ecoList = this.ecoList;
    this.result = {
      product: this.productId,
      stage: ctx.stage,
      quantity: this.quantity.toJSON(),
      status: blocked ? 'blocked' : onRequest ? 'on-request' : 'ok',
      ...(this.hidden ? { hidden: true } : {}),
      properties: this.props.map((ps) => {
        const o = { id: ps.id, visible: ps.state.visible, value: valueToJson(ps.state.value), origin: ps.state.origin };
        if (ps.def.type === 'choice') o.allowed = ps.state.allowed;
        return o;
      }),
      components: this.def.components.map((c) => ({ id: c.id, ...(c.position !== undefined ? { of: c.of, position: c.position } : {}), instances: (this.instMap.get(c.id) ?? []).map((ch) => ch.result) })),
      messages: msgs,
      lines: this.lines.map((l) => ({ ...l, amount: l.amount.toFixed(dec) })),
      unitTotal: money(this.unitTotal),
      total: money(this.total),
    };
    // eco-contribution per scheme, outside unitTotal and total (section 9.7); measures (section 4.4)
    if (ecoList.length) this.result.eco = ecoList.map((e) => ({ scheme: e.scheme, ...(e.taxCategory !== undefined ? { taxCategory: e.taxCategory } : {}), unitAmount: money(e.unitAmount), total: money(e.total) }));
    if (this.measureList.length) this.result.measures = this.measureList.map((m) => ({ id: m.id, unit: m.unit, value: valueToJson(m.value), total: valueToJson(m.total) }));
    // performances (section 4.5) and certifications (section 4.6) of the item itself, present only when there is an entry
    if (this.performanceList.length) this.result.performances = this.performanceList.map((p) => ({ id: p.id, value: valueToJson(p.value), ...p.members }));
    if (this.certificationList.length) this.result.certifications = this.certificationList;
    if (prod.orderCode !== undefined) this.result.orderCode = this.expand(prod.orderCode, `products.${this.productId}.orderCode`);
    if (this.def.visual !== undefined) this.result.visual = this.visualRoot(this.def.visual);
    this.result.ignored = this.ignored;
    this.result.rejected = this.rejected;
  }

  /**
   * The `visual` object of the item. Its members `type`, `supplier` and `model` are literal texts (section 12.1);
   * everything else is walked: a string is an expression, objects and arrays are walked.
   */
  visualRoot(x) {
    return Object.fromEntries(Object.entries(x).map(([k, e]) => [k, VISUAL_LITERALS.includes(k) && typeof e === 'string' ? e : this.visual(e)]));
  }

  visual(x) {
    if (typeof x === 'string') return valueToJson(this.ctx.ev(x, this));
    if (Array.isArray(x)) return x.map((e) => this.visual(e));
    if (isObj(x)) return Object.fromEntries(Object.entries(x).map(([k, e]) => [k, this.visual(e)]));
    return x;
  }

  // ---- measures (section 4.4)
  /**
   * The measures of the item: its own (in effective order), then those that only its instances define (first appearance).
   * Unit value = own value (0 when the item does not define it) + the totals of the instances; total = unit value x quantity.
   * A value that is not a number makes the value and the total `null`.
   */
  computeMeasures() {
    this.measureMap = new Map();
    this.measureList = [];
    const own = this.def.measures;
    const children = this.def.components.flatMap((c) => this.instMap.get(c.id) ?? []);
    const ids = [...own.keys()];
    for (const ch of children) for (const m of ch.measureList) if (!ids.includes(m.id)) ids.push(m.id);
    // the entries are filled in order; while a value is computed, `measure.<id>` is still null (a measure never reads a measure, section 15)
    for (const id of ids) {
      const def = own.get(id);
      let unit = def?.unit;
      let value = def ? num(this.ctx.ev(def.value, this)) : new Decimal(0n);
      for (const ch of children) {
        const m = ch.measureMap.get(id);
        if (!m) continue;
        unit ??= m.unit;
        value = value === null || m.total === null ? null : value.add(m.total);
      }
      const entry = { id, unit, value, total: value === null ? null : value.mul(this.quantity) };
      this.measureList.push(entry);
    }
    // published only now, so that the lines and the rules read the complete values
    for (const m of this.measureList) this.measureMap.set(m.id, m);
  }

  // ---- performances (section 4.5)
  /**
   * The performances of the item, in effective order. The value is a number or a text; anything else is `null`.
   * Nothing is added up: an instance reports its own performances. While a value is computed `performance.<id>` is still
   * null (a performance never reads a performance, section 15); the values are published once all are computed.
   */
  computePerformances() {
    this.performanceMap = new Map();
    this.performanceList = [];
    for (const [id, def] of this.def.performances) {
      const v = this.ctx.ev(def.value, this);
      const value = v instanceof Decimal || typeof v === 'string' ? v : null;
      // unit, unitText and standard are copied when the tariff writes them (they are texts, the label is not in the result)
      const members = {};
      for (const k of ['unit', 'unitText', 'standard']) if (def[k] !== undefined) members[k] = def[k];
      this.performanceList.push({ id, value, members });
    }
    for (const p of this.performanceList) this.performanceMap.set(p.id, p);
  }

  // ---- certifications (section 4.6)
  /**
   * The certifications of the item that apply: those of the effective definition whose `when` is absent or true,
   * in effective order. `label` is the text of the requested language (technical wording, else simple, section 2.3).
   * `media`, `url` are not in the result. Nothing here reads the clock: `validTo` is only copied.
   */
  computeCertifications() {
    this.certificationList = [];
    for (const [id, c] of this.def.certifications) {
      if (!this.cond(c.when, true)) continue;
      const entry = { id, scheme: c.scheme };
      if (c.label !== undefined) entry.label = this.tr(c, 'label', id);
      for (const k of ['reference', 'level', 'validTo']) if (c[k] !== undefined) entry[k] = c[k];
      this.certificationList.push(entry);
    }
  }

  // ---- price lines (section 9)
  buildLines() {
    const { rounding } = this.ctx;
    this.lines = [];
    let unavailable = false;
    const lineDefs = this.def.lines;
    const kindOf = (l) => l.kind ?? 'fee';
    const levelOf = (m) => (isObj(m) && Number.isInteger(m.level) ? m.level : 0);
    const candidates = [];
    for (const l of lineDefs.filter((x) => kindOf(x) === 'base')) candidates.push({ source: 'line', l });
    for (const ps of this.props) if (ps.state.visible) candidates.push({ source: 'property', ps });
    for (const l of lineDefs.filter((x) => kindOf(x) === 'fee')) candidates.push({ source: 'line', l });
    for (const l of lineDefs.filter((x) => kindOf(x) === 'eco')) candidates.push({ source: 'line', l });
    // 1. which lines exist, in result order (section 9.3)
    /** @type {{idx: number, id: string, kind: string, label?: string, priceMember: any, scope: any, code: any, visibility: string, showZero: boolean, level: number, amount?: Decimal|null}[]} */
    const items = [];
    for (const c of candidates) {
      let it;
      if (c.source === 'line') {
        const l = c.l;
        if (!this.cond(l.when, true)) continue;
        const me = this.marketEffectOf(l); // a restriction to some markets (section 3): `hide` removes the line, `block` and `warn` keep it and say so
        if (me?.mode === 'hide') continue;
        if (me) this.messages.push(this.marketMessage(me, `The line '${l.id}'`, l.id));
        it = { ukey: this.keyOf(l) === undefined ? undefined : `${this.keyOf(l)}.price.unavailable`, id: l.id, kind: kindOf(l), label: l.label === undefined ? undefined : this.tr(l, 'label'), priceMember: l.price, scope: this, code: l.discountCode, visibility: l.visibility ?? 'customer', showZero: l.showZero === true, net: l.net === true, scheme: l.scheme, taxCategory: l.taxCategory };
      } else {
        const { ps } = c;
        const pr = ps.def;
        const v = ps.state.value;
        if (v === null || v === false || (v instanceof Decimal && v.isZero())) continue; // section 9.1: not null, not false, not the number zero
        const sel = ps.state.selected;
        let priceMember;
        let scope = this;
        if (pr.price !== undefined) priceMember = pr.price;
        else if (sel && sel.cv.price !== undefined) {
          priceMember = sel.cv.price;
          scope = this.withRow(sel.cv.row);
        }
        if (priceMember === undefined) continue;
        const pk = this.keyOf(pr);
        const ukey = pk === undefined ? undefined : pr.price !== undefined ? `${pk}.price.unavailable` : pr.valuesFrom ? `${pk}.valuesFrom.price.unavailable` : `${pk}.values.${esc(sel.cv.id)}.price.unavailable`;
        const pname = this.tr(pr, 'label', pr.id);
        it = { ukey, id: pr.id, kind: 'option', label: sel ? `${pname}: ${this.valueLabel(pr, sel.cv)}` : pname, priceMember, scope, code: sel?.cv.discountCode ?? pr.discountCode, visibility: pr.lineVisibility ?? 'customer', showZero: false, net: (sel && sel.cv.net !== undefined ? sel.cv.net : pr.net) === true, taxCategory: sel?.cv.taxCategory ?? pr.taxCategory };
      }
      it.idx = items.length;
      it.level = levelOf(it.priceMember);
      items.push(it);
    }
    // 2. amounts, by increasing level, then in result order (section 9.3)
    const byLevel = [...items].sort((a, b) => a.level - b.level || a.idx - b.idx);
    for (const it of byLevel) {
      it.onRequest = isObj(it.priceMember) && it.priceMember.onRequest === true;
      const raw = this.price(it.priceMember, it.scope, it, items);
      it.amount = raw === null ? null : raw.round(rounding.step, rounding.mode);
    }
    // 3. the lines, in result order. The eco lines are collected per scheme and stay out of the totals (section 9.7)
    const eco = new Map(); // scheme -> { scheme, taxCategory, amount: Decimal|null }
    const noteEco = (it, amount) => {
      if (it.kind !== 'eco') return;
      const e = eco.get(it.scheme) ?? { scheme: it.scheme, taxCategory: undefined, amount: new Decimal(0n) };
      eco.set(it.scheme, e);
      e.taxCategory ??= it.taxCategory;
      e.amount = e.amount === null || amount === null ? null : e.amount.add(amount); // an unavailable line makes the scheme unavailable
    };
    for (const it of items) {
      if (it.onRequest) {
        if (it.kind === 'eco') noteEco(it, null);
        else unavailable = true;
        this.messages.push({ code: 'price-on-request', severity: 'request', on: it.id, text: `The price of line '${it.id}' is on request.` });
        continue;
      }
      if (it.amount === null) {
        if (it.kind === 'eco') noteEco(it, null);
        else unavailable = true;
        const label = isObj(it.priceMember) ? it.priceMember.unavailable : undefined; // section 9.2: the text of the message
        this.messages.push({ code: 'price-unavailable', severity: 'error', on: it.id, text: label === undefined ? `The price of line '${it.id}' is unavailable.` : it.scope.expand(label, it.ukey, it.scope) });
        continue;
      }
      if (it.amount.isZero() && !it.showZero) continue;
      const line = { id: it.id, kind: it.kind };
      if (it.label !== undefined) line.label = it.label;
      line.amount = it.amount;
      line.discountCode = it.code ?? this.def.discountCode ?? this.ctx.tariff.document.tariff.defaultDiscountCode;
      line.visibility = it.visibility;
      if (it.net) line.net = true;
      if (it.kind === 'eco') line.scheme = it.scheme;
      if (it.taxCategory !== undefined) line.taxCategory = it.taxCategory;
      noteEco(it, it.amount);
      this.lines.push(line);
    }
    // totals: the lines other than eco, plus the totals of the instances
    let sum = new Decimal(0n);
    for (const l of this.lines) if (l.kind !== 'eco') sum = sum.add(l.amount);
    const children = this.def.components.flatMap((comp) => this.instMap.get(comp.id) ?? []);
    for (const ch of children) {
      if (ch.total === null) unavailable = true;
      else sum = sum.add(ch.total);
    }
    this.unitTotal = unavailable ? null : sum;
    this.total = unavailable ? null : sum.mul(this.quantity).round(rounding.step, rounding.mode);
    // eco per scheme: own lines, then the eco totals of the instances (section 9.7)
    for (const ch of children) {
      for (const ce of ch.ecoList) {
        const e = eco.get(ce.scheme) ?? { scheme: ce.scheme, taxCategory: undefined, amount: new Decimal(0n) };
        eco.set(ce.scheme, e);
        e.taxCategory ??= ce.taxCategory;
        e.amount = e.amount === null || ce.total === null ? null : e.amount.add(ce.total);
      }
    }
    this.ecoList = [...eco.values()].map((e) => ({ scheme: e.scheme, taxCategory: e.taxCategory, unitAmount: e.amount, total: e.amount === null ? null : e.amount.mul(this.quantity).round(rounding.step, rounding.mode) }));
  }

  /** Amount (not yet rounded) of a price member (section 9.2), or null. */
  price(member, scope, line, items) {
    let raw;
    const ev = (m) => (m === undefined ? undefined : this.ctx.ev(m, scope));
    if (isObj(member) && PRICE_KEYS.some((k) => Object.hasOwn(member, k))) {
      if (Object.hasOwn(member, 'onRequest')) return null; // no amount (the caller reports price-on-request)
      if (Object.hasOwn(member, 'amount')) raw = num(ev(member.amount));
      else if (Object.hasOwn(member, 'rate')) raw = this.rateAmount(member, ev);
      else if (Object.hasOwn(member, 'percent')) raw = this.percentAmount(member, ev, line, items);
      else {
        const t = this.tables[member.grid];
        raw = t ? this.ctx.gridCell(t, member.at.map((a) => ev(a))) : null;
      }
      if (member.minAmount !== undefined && raw !== null) {
        const m = num(ev(member.minAmount));
        raw = m === null ? null : raw.lt(m) ? m : raw;
      }
    } else raw = num(ev(member));
    return raw;
  }

  rateAmount(member, ev) {
    const r = num(ev(member.rate));
    let q = num(ev(member.quantity));
    if (r === null || q === null) return null;
    if (member.quantityStep !== undefined) {
      const s = num(ev(member.quantityStep));
      if (s === null || s.sign <= 0) return null;
      q = q.round(s, 'up');
    }
    if (member.minQuantity !== undefined) {
      const m = num(ev(member.minQuantity));
      if (m === null) return null;
      if (m.gt(q)) q = m;
    }
    return r.mul(q);
  }

  percentAmount(member, ev, line, items) {
    const p = num(ev(member.percent));
    if (p === null) return null;
    const of = member.of;
    let refs;
    // an eco line is never part of a percent base (section 9.2)
    const notEco = items.filter((l) => l.kind !== 'eco');
    if (of === 'base') refs = notEco.filter((l) => l.kind === 'base');
    else if (of === 'previous') refs = notEco.filter((l) => l.idx < line.idx);
    else if (of === 'lower') refs = notEco.filter((l) => l.level < line.level);
    else refs = notEco.filter((l) => of.includes(l.id));
    if (refs.some((l) => l.level > line.level)) return null; // not yet computed: lines are computed by increasing level (section 9.3)
    let sum = new Decimal(0n);
    for (const l of refs) {
      if (l.amount === null || l.amount === undefined) return null; // a line it refers to is unavailable
      sum = sum.add(l.amount);
    }
    const f = p.div(HUNDRED);
    return f === null ? null : f.mul(sum);
  }
}
