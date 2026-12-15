// Keys of translatable texts (specification, Part 1, section 2.8): grammar, and the index of the texts of a tariff.
//
// A key is a stable path to a text, mirroring the structure of the tariff document with ids (never array indices):
//   tariff.label                              discountCodes.<code>.label              ranges.<range>.label | .description
//   products.<p>.label | description | orderCode        blocks.<b>.<members of a block>
//   <p>.steps.<s>.label | description   <p>.groups.<g>.label | description                    <p>.properties.<id>.label | description | price.unavailable
//   <p>.properties.<id>.values.<value>.label | description | price.unavailable
//   <p>.components.<id>.label | description               <p>.lines.<id>.label | description | price.unavailable
//   <p>.markets.message | <range>.markets.message | <p>.lines.<id>.markets.message ... (the message of a market restriction)
//   <p>.rules.<id>.message                                <p>.measures.<id>.label
//   <p>.performances.<id>.label | description             <p>.certifications.<id>.label
//   supplier.certifications.<id>.label                    ranges.<r>.certifications.<id>.label
//   tables.<table>.rows.<row key>.<column>                (the label column of a `valuesFrom`)
//   basketLines.<id>.label | description | price.unavailable          basketRules.<id>.message        (the lines and rules of a basket, section 9.9)
// A segment that is not an identifier (a value id, a range id, a discount code, a row key) is escaped: `~` is `~0`, `.` is `~1`.
// A suffix `.simple` or `.technical` names a wording of a label; a description has `.description` (the default variant) and
// `.description.<variant>`.

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Escape a segment that may contain a dot. */
export const esc = (s) => String(s).replace(/~/g, '~0').replace(/\./g, '~1');

const ID = '[a-z][a-z0-9_]{0,63}';
const SEG = '(?:[^.~]|~[01])+'; // an escaped segment
const WORDING = '(?:\\.(?:simple|technical))?';
const VARIANT = `(?:\\.(?!default$)${ID})?`;
const member = (m) => `(?:${m})`;

// The shapes of a key, as (kind, regex). `kind`: label (a text with wordings), message (a label with arguments, section 2.9), description (variants).
const container = (root, isProduct) => {
  const c = `${root}\\.${ID}`;
  const inner = [
    ['label', `${c}\\.groups\\.${ID}\\.label`], ['description', `${c}\\.groups\\.${ID}\\.description`],
    ['label', `${c}\\.steps\\.${ID}\\.label`], ['description', `${c}\\.steps\\.${ID}\\.description`],
    ['label', `${c}\\.properties\\.${ID}\\.label`], ['description', `${c}\\.properties\\.${ID}\\.description`], ['message', `${c}\\.properties\\.${ID}\\.price\\.unavailable`],
    ['message', `${c}\\.properties\\.${ID}\\.valuesFrom\\.price\\.unavailable`],
    ['label', `${c}\\.properties\\.${ID}\\.values\\.${SEG}\\.label`], ['description', `${c}\\.properties\\.${ID}\\.values\\.${SEG}\\.description`], ['message', `${c}\\.properties\\.${ID}\\.values\\.${SEG}\\.price\\.unavailable`],
    ['label', `${c}\\.components\\.${ID}\\.label`], ['description', `${c}\\.components\\.${ID}\\.description`],
    ['label', `${c}\\.lines\\.${ID}\\.label`], ['description', `${c}\\.lines\\.${ID}\\.description`], ['message', `${c}\\.lines\\.${ID}\\.price\\.unavailable`],
    ['message', `${c}\\.rules\\.${ID}\\.message`],
    ['label', `${c}\\.measures\\.${ID}\\.label`],
    ['label', `${c}\\.performances\\.${ID}\\.label`], ['description', `${c}\\.performances\\.${ID}\\.description`],
    ['label', `${c}\\.certifications\\.${ID}\\.label`],
    ['message', `${c}\\.properties\\.${ID}\\.values\\.${SEG}\\.markets\\.message`], ['message', `${c}\\.components\\.${ID}\\.markets\\.message`], ['message', `${c}\\.lines\\.${ID}\\.markets\\.message`],
  ];
  return [...inner, ...(isProduct ? [['label', `${c}\\.label`], ['description', `${c}\\.description`], ['message', `${c}\\.orderCode`], ['message', `${c}\\.markets\\.message`]] : [])];
};
const SHAPES = [
  ['label', 'tariff\\.label'],
  ['label', `discountCodes\\.${SEG}\\.label`],
  ['label', `supplier\\.certifications\\.${ID}\\.label`],
  ['label', `ranges\\.${SEG}\\.label`], ['description', `ranges\\.${SEG}\\.description`], ['label', `ranges\\.${SEG}\\.certifications\\.${ID}\\.label`], ['message', `ranges\\.${SEG}\\.markets\\.message`],
  ['label', `tables\\.${ID}\\.rows\\.${SEG}\\.${ID}`],
  ['label', `basketLines\\.${ID}\\.label`], ['description', `basketLines\\.${ID}\\.description`], ['message', `basketLines\\.${ID}\\.price\\.unavailable`], ['message', `basketRules\\.${ID}\\.message`],
  ...container('products', true),
  ...container('blocks', false),
].map(([kind, re]) => [kind, new RegExp(`^${re}${kind === 'description' ? VARIANT : WORDING}$`)]);

/**
 * The shape of a key: `{ kind }` when the key follows the grammar, null otherwise. It does not say whether the tariff has that text
 * (see `known` in `buildIndex`): a key that follows the grammar and names nothing in the tariff is a warning, a key that does not follow it is an error.
 */
export function keyShape(key) {
  if (typeof key !== 'string') return null;
  for (const [kind, re] of SHAPES) if (re.test(key)) return { kind };
  return null;
}

/** Remove the wording or variant suffix of a key: `{ slot, suffix }` where `slot` is the key of the text slot. */
function splitSuffix(key, kind) {
  if (kind === 'description') {
    const m = /^(.*\.description)(?:\.([a-z][a-z0-9_]*))?$/.exec(key);
    return m ? { slot: m[1], suffix: m[2] ?? null } : { slot: key, suffix: null };
  }
  const m = /^(.*)\.(simple|technical)$/.exec(key);
  // `tables.t.rows.r.simple` could be a column called `simple`: the slot is tried first by the caller
  return m ? { slot: m[1], suffix: m[2] } : { slot: key, suffix: null };
}

/**
 * The slots of a tariff document: every text that can be translated, with its key. A slot exists when the item it belongs to exists, whether
 * or not the document has a text there (a long description may live only in a catalogue).
 * @param {any} doc merged tariff document
 * @returns {{ slots: Map<string, {key: string, kind: 'label'|'message'|'description', raw: unknown, owner: object|null}>, owners: Map<object, string> }}
 *   `owners` maps an item of the document (a property, a line...) to the key of the item (without the member)
 */
export function buildIndex(doc) {
  const slots = new Map();
  const owners = new Map();
  const slot = (key, kind, raw, owner = null) => slots.set(key, { key, kind, raw, owner });
  const own = (obj, key) => { if (isObj(obj)) owners.set(obj, key); };
  const list = (x) => (Array.isArray(x) ? x.filter((e) => isObj(e) && typeof e.id === 'string') : []);

  const certs = (items, base) => { for (const c of list(items)) { const k = `${base}.certifications.${c.id}`; own(c, k); slot(`${k}.label`, 'label', c.label, c); } };
  const marketMsg = (item, key) => slot(`${key}.markets.message`, 'message', isObj(item.markets) ? item.markets.message : undefined, item);
  const unavailable = (price, key, owner) => slot(`${key}.price.unavailable`, 'message', isObj(price) ? price.unavailable : undefined, owner);

  const tariff = isObj(doc?.tariff) ? doc.tariff : {};
  slot('tariff.label', 'label', tariff.label, tariff);
  for (const d of list(doc?.discountCodes)) { const k = `discountCodes.${esc(d.id)}`; own(d, k); slot(`${k}.label`, 'label', d.label, d); }
  if (isObj(doc?.supplier)) { own(doc.supplier, 'supplier'); certs(doc.supplier.certifications, 'supplier'); }
  const ranges = (rs, ) => {
    for (const r of list(rs)) {
      const k = `ranges.${esc(r.id)}`;
      own(r, k);
      slot(`${k}.label`, 'label', r.label, r);
      slot(`${k}.description`, 'description', r.description, r);
      marketMsg(r, k);
      certs(r.certifications, k);
      ranges(r.ranges);
    }
  };
  ranges(doc?.ranges);
  // the lines and the rules of a basket (section 9.9)
  for (const l of list(doc?.basketLines)) { const k = `basketLines.${l.id}`; own(l, k); slot(`${k}.label`, 'label', l.label, l); slot(`${k}.description`, 'description', l.description, l); unavailable(l.price, k, l); }
  for (const r of list(doc?.basketRules)) { const k = `basketRules.${r.id}`; own(r, k); slot(`${k}.message`, 'message', r.message, r); }

  const rowTables = new Set(); // [table, column] pairs to read, from valuesFrom
  const walk = (c, base, isProduct) => {
    own(c, base);
    if (isProduct) {
      slot(`${base}.label`, 'label', c.label, c);
      slot(`${base}.description`, 'description', c.description, c);
      slot(`${base}.orderCode`, 'message', c.orderCode, c);
      marketMsg(c, base);
    }
    for (const g of list(c.groups)) { const k = `${base}.groups.${g.id}`; own(g, k); slot(`${k}.label`, 'label', g.label, g); slot(`${k}.description`, 'description', g.description, g); }
    for (const g of list(c.steps)) { const k = `${base}.steps.${g.id}`; own(g, k); slot(`${k}.label`, 'label', g.label, g); slot(`${k}.description`, 'description', g.description, g); }
    for (const p of list(c.properties)) {
      const k = `${base}.properties.${p.id}`;
      own(p, k);
      slot(`${k}.label`, 'label', p.label, p);
      slot(`${k}.description`, 'description', p.description, p);
      unavailable(p.price, k, p);
      for (const v of Array.isArray(p.values) ? p.values.filter((e) => isObj(e) && typeof e.id === 'string') : []) {
        const vk = `${k}.values.${esc(v.id)}`;
        own(v, vk);
        slot(`${vk}.label`, 'label', v.label, v);
        slot(`${vk}.description`, 'description', v.description, v);
        unavailable(v.price, vk, v);
        marketMsg(v, vk);
      }
      if (isObj(p.valuesFrom)) {
        unavailable(p.valuesFrom.price, `${k}.valuesFrom`, p.valuesFrom);
        if (typeof p.valuesFrom.table === 'string' && typeof p.valuesFrom.label === 'string') rowTables.add(`${p.valuesFrom.table}\u0000${p.valuesFrom.label}`);
      }
    }
    for (const x of list(c.components)) { const k = `${base}.components.${x.id}`; own(x, k); slot(`${k}.label`, 'label', x.label, x); slot(`${k}.description`, 'description', x.description, x); marketMsg(x, k); }
    for (const l of list(c.lines)) { const k = `${base}.lines.${l.id}`; own(l, k); slot(`${k}.label`, 'label', l.label, l); slot(`${k}.description`, 'description', l.description, l); unavailable(l.price, k, l); marketMsg(l, k); }
    for (const r of list(c.rules)) { const k = `${base}.rules.${r.id}`; own(r, k); slot(`${k}.message`, 'message', r.message, r); }
    if (isObj(c.measures)) for (const [id, m] of Object.entries(c.measures)) { const k = `${base}.measures.${id}`; own(m, k); slot(`${k}.label`, 'label', isObj(m) ? m.label : undefined, m); }
    if (isObj(c.performances)) for (const [id, m] of Object.entries(c.performances)) { const k = `${base}.performances.${id}`; own(m, k); slot(`${k}.label`, 'label', isObj(m) ? m.label : undefined, m); slot(`${k}.description`, 'description', isObj(m) ? m.description : undefined, m); }
    certs(c.certifications, base);
  };
  for (const [id, p] of Object.entries(isObj(doc?.products) ? doc.products : {})) if (isObj(p)) walk(p, `products.${id}`, true);
  for (const [id, b] of Object.entries(isObj(doc?.blocks) ? doc.blocks : {})) if (isObj(b)) walk(b, `blocks.${id}`, false);
  // the label column of the rows tables read by a `valuesFrom`: one slot per row
  for (const tc of rowTables) {
    const [tid, col] = tc.split('\u0000');
    const t = doc?.tables?.[tid];
    if (!isObj(t) || t.type !== 'rows' || !Array.isArray(t.columns) || typeof t.key !== 'string') continue;
    const ki = t.columns.findIndex((c) => c?.id === t.key);
    const ci = t.columns.findIndex((c) => c?.id === col);
    if (ki < 0 || ci < 0 || !Array.isArray(t.rows)) continue;
    for (const row of t.rows) if (Array.isArray(row) && (typeof row[ki] === 'string' || typeof row[ki] === 'number')) slot(`tables.${tid}.rows.${esc(String(row[ki]))}.${col}`, 'label', row[ci], null);
  }
  return { slots, owners };
}

/**
 * Whether a key names a text of the tariff: the slot (after the wording or variant suffix) exists in the index.
 * @returns {{ slot: object, suffix: string|null }|null}
 */
export function locate(index, key) {
  const shape = keyShape(key);
  if (!shape) return null;
  const direct = index.slots.get(key); // a table column may be called `simple`
  if (direct) return { slot: direct, suffix: null };
  const { slot, suffix } = splitSuffix(key, shape.kind);
  const s = index.slots.get(slot);
  return s && s.kind === shape.kind ? { slot: s, suffix } : null;
}
