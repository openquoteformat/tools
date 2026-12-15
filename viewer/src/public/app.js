// The viewer page. No framework: the state is one object, every change posts the input to the server
// (which evaluates it with the reference reader) and the page is redrawn from the answer.
// The page keeps the user's EXPLICIT inputs (S.input) and never rewrites them (specification section 11):
// what is displayed is the value of the result, with the origin of that value.

'use strict';

// ---- UI strings (English) ----
const DICT = {
  en: {
    title: 'OpenQuote Format viewer', tariff: 'Tariff', valid: 'valid', invalid: 'invalid', reload: 'Reload tariff', errors: 'Errors', warnings: 'Warnings',
    notEvaluated: 'The tariff is invalid: nothing is evaluated.', product: 'Product', stage: 'Stage', quote: 'quote', order: 'order',
    quantity: 'Quantity', language: 'Language', market: 'Market', noMarket: '(no market)', notOrderable: 'not orderable in this market', warnMarket: 'warning in this market', languageNote: 'texts written in {l}: {w} of {t}; {f} fall back', wording: 'Wording', technical: 'trade', simple: 'customer', showHidden: 'Show hidden properties',
    reset: 'reset', none: '(none)', add: 'Add', remove: 'Remove', byRule: 'Present by rule of the tariff', notPresent: 'not present', hidden: 'hidden',
    locked: 'locked by the parent', rejectedInput: 'input not used', ignoredInputs: 'Ignored inputs', required: 'required', orderStage: 'order stage',
    assembly_integrated: 'integrated', assembly_supplied: 'supplied', o_input: 'input', o_default: 'default', o_bound: 'bound', o_none: 'none', o_hidden: 'hidden',
    s_ok: 'ok', s_on_request: 'on request', s_blocked: 'blocked', messages: 'Messages', lines: 'Price lines', noLines: 'No line.',
    label: 'Label', kind: 'Kind', code: 'Code', amount: 'Amount', net: 'net', dealer: 'dealer', unitTotal: 'Unit total', total: 'Total', orderCode: 'Order code',
    subtotal: 'Instance unit total', copyInput: 'Copy input (JSON)', copyResult: 'Copy result (JSON)', copied: 'Copied',
    bench: 'Price bench', benchFile: 'Bench file', expectedPrice: 'Expected supplier price', source: 'Source', name: 'Name', addToBench: 'Add to bench',
    onlyOk: 'Only a configuration with status "ok" can be added.', noCases: 'No case yet.', pass: 'PASS', fail: 'FAIL', expected: 'Expected', obtained: 'Obtained',
    gap: 'Gap', ratio: 'Ratio', problems: 'Problems', delete: 'Delete', result: 'Result', cases: 'cases', passed: 'passed', failed: 'failed',
    variant: 'Description', catalogue: 'Catalogue', measures: 'Measures', measure: 'Measure', value: 'Value', ecoTitle: 'Eco-contribution (outside the total)',
    performances: 'Performances', performance: 'Performance', standard: 'Standard', unknownValue: 'not stated', certifications: 'Certifications', validTo: 'valid to', level: 'level',
    scheme: 'Scheme', taxCategory: 'Tax category', unitAmount: 'Unit amount', ecoNote: 'Not included in the unit total or the total.',
    v_default: 'default', v_simple: 'simple (customer)', v_detailed: 'detailed (trade)', v_factory: 'factory', v_supplier: 'supplier', noDescription: 'no description',
    commonRatio: 'Every failing price is the expected price x {r}: a general price change, not as many mistakes.', badPrice: 'Not a price',
  },
};

const S = {
  tariff: null,      // summary of /api/tariff
  input: null,       // the explicit input: { product, stage, quantity, language, values, components }
  audience: 'technical',
  variant: 'default', // the description variant (section 2.6)
  ranges: [],        // the tree of ranges, to browse the catalogue (section 3)
  showHidden: false,
  form: null, result: null, error: null, products: [], langInfo: null,
  bench: null, seq: 0,
};

const t = (k) => DICT.en[k] ?? k;

/** Build a DOM element: h('div', { class: 'x', onclick: fn }, child, [children], 'text'). */
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (['value', 'checked', 'disabled', 'selected', 'type', 'title', 'name', 'step', 'src', 'alt', 'href'].includes(k)) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}

/** Replace the content of an element; unlike replaceChildren, null and false children are skipped. */
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
}

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok) throw Object.assign(new Error(data.error ?? r.statusText), { data });
  return data;
}

// ---- the explicit input ----

/** The input node of an item. `path` is [componentId, index, componentId, index, ...]; [] is the top item. */
function nodeAt(path, create) {
  let n = S.input;
  for (let i = 0; i < path.length && n; i += 2) {
    const list = create ? ((n.components ??= {})[path[i]] ??= []) : n.components?.[path[i]];
    n = list ? (create ? (list[path[i + 1]] ??= {}) : list[path[i + 1]]) : undefined;
  }
  return n;
}
const hasInput = (path, id) => { const v = nodeAt(path, false)?.values; return !!v && Object.hasOwn(v, id); };
function setValue(path, id, value) { (nodeAt(path, true).values ??= {})[id] = value; refresh(); }
function resetValue(path, id) { const v = nodeAt(path, true).values; if (v) delete v[id]; refresh(); }

/** A copy of the input without empty `values` and `components`, and with a default quantity left out. */
function clean(node = S.input) {
  const out = { ...node };
  if (out.values && !Object.keys(out.values).length) delete out.values;
  if (out.components) {
    out.components = Object.fromEntries(Object.entries(out.components).map(([k, list]) => [k, list.map((n) => clean(n))]).filter(([, list]) => list.length));
    if (!Object.keys(out.components).length) delete out.components;
  }
  if (out.quantity === 1 || out.quantity === '1') delete out.quantity;
  return out;
}
/** Which texts are in the language asked for and which fall back (sections 2.3 and 2.8). */
function languageNote() {
  const i = S.langInfo;
  if (!i || i.fallback === 0) return null;
  return h('p', { class: 'muted' }, t('languageNote').replace('{l}', i.tag).replace('{w}', i.written).replace('{t}', i.total).replace('{f}', i.fallback));
}

/** A tag for a range or a product restricted in the market of the input (section 3). */
const marketTag = (x) => (x.mode === 'block' ? h('span', { class: 'tag' }, t('notOrderable')) : x.mode === 'warn' ? h('span', { class: 'tag' }, t('warnMarket')) : null);
const benchInput = () => { const i = clean(); delete i.language; return i; };

function freshInput(product) {
  return { product, stage: S.input?.stage ?? 'quote', quantity: S.input?.quantity ?? 1, language: S.input?.language ?? S.tariff.defaultLanguage, values: {}, components: {} };
}

/** Number typed by the user: a JSON number when it reads back the same, else a decimal string. */
function parseNumber(text) {
  const s = text.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return undefined;
  return String(Number(s)) === s ? Number(s) : s;
}

// ---- loading and evaluating ----

async function loadTariff() {
  S.tariff = await api('GET', '/api/tariff');
  S.products = S.tariff.products ?? [];
  S.ranges = S.tariff.ranges ?? [];
  if (S.tariff.loaded && S.tariff.validation.valid) {
    const known = S.input && S.products.some((p) => p.id === S.input.product);
    if (!known) S.input = freshInput(S.products[0]?.id);
  }
  renderBanner();
  await refresh();
  await refreshBench();
}

async function refresh() {
  const seq = ++S.seq;
  if (!S.input || !S.tariff?.validation?.valid) { S.form = S.result = null; S.error = null; return render(); }
  try {
    const a = await api('POST', '/api/eval', { input: clean(), audience: S.audience, variant: S.variant });
    if (seq !== S.seq) return;
    S.form = a.form; S.result = a.result; S.products = a.products; S.ranges = a.ranges ?? []; S.langInfo = a.language ?? null; S.error = null;
  } catch (e) {
    if (seq !== S.seq) return;
    S.form = S.result = null; S.error = e.message;
  }
  render();
}

async function refreshBench() {
  try { S.bench = await api('GET', '/api/bench'); } catch (e) { S.bench = { error: e.message }; }
  renderBench();
}

function render() { renderBanner(); renderConfig(); renderResult(); renderBench(); }

// ---- banner ----

function renderBanner() {
  const b = document.getElementById('banner');
  const tf = S.tariff;
  document.title = t('title');
  if (!tf) return fill(b, h('strong', {}, t('title')));
  const v = tf.validation;
  const issue = (i) => h('li', {}, i.path ? h('code', {}, i.path, ': ') : null, i.message);
  fill(b, 
    h('strong', {}, t('title')),
    tf.loaded ? h('span', {}, `${t('tariff')} ${tf.id} ${tf.version}`) : null,
    tf.supplier ? h('span', { class: 'muted' }, tf.supplier) : null,
    tf.supplierCertifications?.length ? certificationBadges(tf.supplierCertifications) : null,
    h('span', { class: `badge ${v.valid ? 'ok' : 'blocked'}` }, v.valid ? t('valid') : t('invalid')),
    h('button', { onclick: () => loadTariff().catch(showFatal) }, t('reload')),
    v.errors.length ? h('div', { class: 'issues bad' }, t('errors'), h('ul', {}, v.errors.map(issue))) : null,
    v.warnings.length ? h('details', { class: 'issues muted' }, h('summary', {}, `${t('warnings')} (${v.warnings.length})`), h('ul', {}, v.warnings.map(issue))) : null,
  );
}

function showFatal(e) { fill(document.getElementById('config'), h('p', { class: 'err' }, e.message)); }

// ---- left column: the configuration ----

function renderConfig() {
  const box = document.getElementById('config');
  const tf = S.tariff;
  if (!tf?.validation.valid) return fill(box, h('p', { class: 'err' }, t('notEvaluated')));
  const sel = (label, options, value, onchange) => h('label', {}, label, h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([v, text]) => h('option', { value: v, selected: v === value }, text))));
  const controls = h('div', { class: 'controls' },
    sel(t('product'), S.products.map((p) => [p.id, `${p.label} (${p.id})`]), S.input.product, (v) => { S.input = freshInput(v); refresh(); }),
    sel(t('stage'), [['quote', t('quote')], ['order', t('order')]], S.input.stage ?? 'quote', (v) => { S.input.stage = v; refresh(); }),
    h('label', {}, t('quantity'), h('input', { value: String(S.input.quantity ?? 1), size: 5, onchange: (e) => { const q = parseNumber(e.target.value); S.input.quantity = q === undefined ? 1 : q; refresh(); } })),
    // a language is any tag (section 2.7), not only the listed ones; a market is a country code, listed ones first
    tagInput(t('language'), 'langs', tf.languages, S.input.language, (v) => { S.input.language = v; refresh(); }),
    tagInput(t('market'), 'markets', tf.markets ?? [], S.input.market ?? '', (v) => { if (v === '') delete S.input.market; else S.input.market = v; refresh(); }),
    sel(t('wording'), [['technical', t('technical')], ['simple', t('simple')]], S.audience, (v) => { S.audience = v; refresh(); }),
    sel(t('variant'), ['default', 'simple', 'detailed', 'factory', 'supplier'].map((v) => [v, t(`v_${v}`)]), S.variant, (v) => { S.variant = v; refresh(); }),
    h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: S.showHidden, onchange: (e) => { S.showHidden = e.target.checked; renderConfig(); } }), t('showHidden')),
  );
  fill(box, controls, languageNote(), rangeTree(), S.error ? h('p', { class: 'err' }, S.error) : null, S.form ? itemForm(S.form, []) : null);
}

/** A text field with suggestions: the listed tags, but any text may be typed (the reader refuses a wrong one, the error is shown). */
function tagInput(label, id, options, value, onchange) {
  return h('label', {}, label, h('input', { list: `dl-${id}`, value: value ?? '', size: 8, onchange: (e) => onchange(e.target.value.trim()) }),
    h('datalist', { id: `dl-${id}` }, options.map((o) => h('option', { value: o }))));
}

/**
 * The catalogue as a tree of ranges (section 3): a range holds products or sub-ranges, as deep as the tariff goes.
 * Choosing a product starts a fresh input for it. Nothing is shown for a tariff without ranges.
 */
function rangeTree() {
  if (!S.ranges.length) return null;
  const node = (r) => h('details', { open: r.ranges.length > 0 || r.products.some((p) => p.id === S.input.product) },
    h('summary', { title: r.description ?? '' }, r.label, r.display ? h('span', { class: 'tag' }, r.display) : null, marketTag(r)),
    r.description ? h('p', { class: 'muted' }, r.description) : null,
    r.products.length ? h('ul', { class: 'plain' }, r.products.map((p) => h('li', {}, h('button', { class: p.id === S.input.product ? 'on' : '', onclick: () => { S.input = freshInput(p.id); refresh(); } }, p.label), marketTag(p)))) : null,
    r.ranges.map(node));
  return h('div', { class: 'catalogue' }, h('h3', {}, t('catalogue')), S.ranges.map(node));
}

/** A description (section 2.6) as a muted paragraph; nothing when the item has none for the variant. */
const descText = (d, cls = 'muted') => (d ? h('div', { class: cls }, d) : null);

const mediaImg = (m) => (m ? h('img', { src: `/media/${m.path.split('/').map(encodeURIComponent).join('/')}`, alt: m.label ?? '' }) : null);

/** The form of one item (the product, or an instance of a component): its properties, then its components. */
function itemForm(node, path) {
  const wrap = h('div', { class: 'item' });
  wrap.append(descText(node.description));
  // properties, grouped as the tariff groups them: the ungrouped ones first, then each group in declared order
  const buckets = new Map([[null, []]]);
  for (const g of node.groups) buckets.set(g.id, []);
  for (const p of node.properties) {
    if (!p.visible && !S.showHidden) continue;
    if (!buckets.has(p.group)) buckets.set(p.group, []);
    buckets.get(p.group).push(p);
  }
  for (const [gid, props] of buckets) {
    if (!props.length) continue;
    if (gid !== null) wrap.append(h('h3', {}, node.groups.find((g) => g.id === gid)?.label ?? gid));
    for (const p of props) wrap.append(propRow(node, p, path));
  }
  for (const c of node.components) wrap.append(componentBox(c, path));
  if (node.ignored.length) wrap.append(h('p', { class: 'muted' }, `${t('ignoredInputs')}: `, node.ignored.map((x) => h('code', {}, x, ' '))));
  return wrap;
}

function propRow(node, p, path) {
  const rejected = node.rejected.find((r) => r.property === p.id);
  const locked = p.origin === 'bound';
  const off = !p.visible || locked;
  const name = h('div', { class: 'name' }, p.label, p.required ? h('span', { class: 'bad' }, ' *') : null,
    h('br'), h('small', {}, p.id, p.unit ? ` · ${p.unit}` : '', p.stage === 'order' ? ` · ${t('orderStage')}` : '',
      p.min !== null || p.max !== null ? ` · ${p.min ?? ''}…${p.max ?? ''}` : ''),
    descText(p.description, 'muted small')); // the description of the variant chosen (section 2.6)
  const tags = [
    p.visible ? h('span', { class: `tag o-${p.origin}` }, t(`o_${p.origin}`)) : h('span', { class: 'tag' }, t('hidden')),
    locked ? h('span', { class: 'tag o-bound' }, t('locked')) : null,
    rejected ? h('span', { class: 'tag bad', title: JSON.stringify(rejected.value) }, `${t('rejectedInput')}: ${JSON.stringify(rejected.value)}`) : null,
    hasInput(path, p.id) && !locked ? h('button', { onclick: () => resetValue(path, p.id) }, t('reset')) : null,
  ];
  const messages = node.messages.filter((m) => m.on === p.id).map((m) => h('div', { class: `note sev-${m.severity}` }, messageText(m)));
  return h('div', { class: `prop${p.visible ? '' : ' hidden'}` }, name, h('div', { class: 'ctl' }, mediaImg(p.media), control(p, path, off), tags), messages);
}

function control(p, path, off) {
  const set = (v) => setValue(path, p.id, v);
  if (p.type === 'boolean') return h('input', { type: 'checkbox', checked: p.value === true, disabled: off, onchange: (e) => set(e.target.checked) });
  if (p.type === 'number') {
    return h('input', { value: p.value === null ? '' : String(p.value), disabled: off, size: 10, title: p.integer ? 'integer' : '',
      onchange: (e) => { const raw = e.target.value.trim(); if (raw === '') return resetValue(path, p.id); const n = parseNumber(raw); if (n === undefined) { e.target.classList.add('err'); return; } set(n); } });
  }
  if (p.type === 'text') return h('input', { value: p.value ?? '', disabled: off, maxlength: p.maxLength, onchange: (e) => set(e.target.value) });
  // choice: every value is shown; the values that are not allowed are disabled
  const ok = (v) => (p.allowed ?? []).includes(v.id);
  if (p.values.length <= 3) {
    const name = `r-${path.join('-')}-${p.id}`;
    const radio = (v, label, img) => h('label', {}, h('input', { type: 'radio', name, checked: (p.value ?? null) === v, disabled: off || (v !== null && !ok({ id: v })), onchange: () => set(v) }), mediaImg(img), label);
    return h('span', { class: 'radios ctl' }, radio(null, t('none')), p.values.map((v) => radio(v.id, v.label, v.media)));
  }
  return h('select', { disabled: off, onchange: (e) => set(e.target.value === '' ? null : e.target.value) },
    h('option', { value: '', selected: p.value === null }, t('none')),
    p.values.map((v) => h('option', { value: v.id, selected: p.value === v.id, disabled: !ok(v) }, v.label)));
}

function componentBox(c, path) {
  const box = h('fieldset', { class: 'comp' }, h('legend', {}, c.label, c.userPlaced ? ` (${c.instances.length}/${c.max ?? '∞'})` : ''));
  if (!c.userPlaced) box.append(h('p', { class: 'muted' }, c.instances.length ? t('byRule') : `${t('byRule')}: ${t('notPresent')}`));
  for (const inst of c.instances) {
    const here = [...path, c.id, inst.inputIndex];
    box.append(h('div', { class: 'inst' },
      h('div', { class: 'inst-head' }, h('span', {}, mediaImg(inst.media), ` ${inst.label} `, h('span', { class: 'muted' }, `(${inst.product})`)),
        c.userPlaced ? h('button', { onclick: () => { nodeAt(path, true).components[c.id].splice(inst.inputIndex, 1); refresh(); } }, t('remove')) : null),
      itemForm(inst, here)));
  }
  if (c.userPlaced && (c.max === null || c.instances.length < c.max)) {
    const pick = h('select', {}, c.accepts.map((a) => h('option', { value: a.id }, `${a.label} (${a.id})`)));
    box.append(h('div', { class: 'controls' }, pick, h('button', { onclick: () => { ((nodeAt(path, true).components ??= {})[c.id] ??= []).push({ product: pick.value }); refresh(); } }, t('add'))));
  }
  return box;
}

// ---- right column: the result ----

const messageText = (m) => `${m.text ?? m.code}${m.on ? ` [${m.on}]` : ''}`;
const money = (x) => (x === null || x === undefined ? '—' : x);

function renderResult() {
  const box = document.getElementById('result');
  if (!S.form) return fill(box, h('h2', {}, t('result')), S.error ? h('p', { class: 'err' }, S.error) : null);
  const f = S.form;
  fill(box, 
    h('h2', {}, t('result')),
    resultNode(f, true),
    h('table', {}, h('tbody', {},
      h('tr', { class: 'total' }, h('td', {}, t('unitTotal')), h('td', { class: 'num' }, money(f.unitTotal))),
      h('tr', { class: 'total' }, h('td', {}, `${t('total')} (× ${f.quantity})`), h('td', { class: 'num' }, money(f.total))),
      f.orderCode ? h('tr', {}, h('td', {}, t('orderCode')), h('td', { class: 'num' }, f.orderCode)) : null)),
    h('div', { class: 'row-actions' },
      h('button', { onclick: (e) => copy(e.target, JSON.stringify(clean(), null, 2)) }, t('copyInput')),
      h('button', { onclick: (e) => copy(e.target, JSON.stringify(S.result, null, 2)) }, t('copyResult'))),
  );
}

/** Status, messages and lines of an item, then its component instances indented below. */
function resultNode(n, top) {
  const status = h('span', { class: `badge ${n.status}` }, t(`s_${n.status.replace('-', '_')}`));
  const lines = n.lines.length
    ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('label')), h('th', {}, t('kind')), h('th', {}, t('code')), h('th', { class: 'num' }, t('amount')))),
      h('tbody', {}, n.lines.map((l) => h('tr', {}, h('td', {}, l.label ?? l.id, l.net ? h('span', { class: 'tag' }, t('net')) : null, l.visibility === 'dealer' ? h('span', { class: 'tag' }, t('dealer')) : null,
          l.scheme ? h('span', { class: 'tag' }, l.scheme) : null, l.taxCategory ? h('span', { class: 'tag', title: t('taxCategory') }, l.taxCategory) : null),
        h('td', {}, l.kind), h('td', {}, l.discountCode), h('td', { class: 'num' }, l.amount))))))
    : h('p', { class: 'muted' }, t('noLines'));
  const wrap = h('div', { class: top ? '' : 'res-inst' },
    top ? null : h('h3', {}, n.label, ` (${n.product})`),
    status,
    n.messages.length ? h('ul', { class: 'msgs' }, n.messages.map((m) => h('li', { class: `sev-${m.severity}` }, `${m.severity}: ${messageText(m)}`))) : null,
    lines,
    measuresTable(n),
    performancesTable(n),
    certificationBadges(n.certifications, true),
    ecoTable(n),
    top ? null : h('p', {}, `${t('subtotal')}: `, h('strong', {}, money(n.unitTotal))));
  for (const c of n.components) for (const inst of c.instances) wrap.append(h('div', {}, h('div', { class: 'muted' }, c.label, c.assembly ? h('span', { class: 'tag' }, t(`assembly_${c.assembly}`)) : null), resultNode(inst, false)));
  return wrap;
}

/** The measures of an item (section 4.4): own value, and total with the components, times the quantity. */
function measuresTable(n) {
  if (!n.measures?.length) return null;
  return h('div', { class: 'table-wrap' }, h('h3', {}, t('measures')), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('measure')), h('th', { class: 'num' }, t('value')), h('th', { class: 'num' }, t('total')))),
    h('tbody', {}, n.measures.map((m) => h('tr', {}, h('td', {}, m.label, ' ', h('span', { class: 'muted' }, m.id)),
      h('td', { class: 'num' }, m.value === null ? '—' : `${m.value} ${m.unit}`), h('td', { class: 'num' }, m.total === null ? '—' : `${m.total} ${m.unit}`))))));
}

/** A performance value with its unit: a number or a text, `null` when the tariff does not state it for this configuration. */
function performanceValue(p) {
  if (p.value === null) return h('span', { class: 'muted' }, t('unknownValue'));
  const unit = p.unit ?? p.unitText;
  return unit && typeof p.value === 'number' ? `${p.value} ${p.unitText ?? p.unit}` : String(p.value);
}

/** The performances of an item (section 4.5): the item's own, stated characteristics, shown apart from the options. */
function performancesTable(n) {
  if (!n.performances?.length) return null;
  return h('div', { class: 'table-wrap perf' }, h('h3', {}, t('performances')), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('performance')), h('th', { class: 'num' }, t('value')), h('th', {}, t('standard')))),
    h('tbody', {}, n.performances.map((p) => h('tr', {}, h('td', { title: p.description ?? '' }, p.label, ' ', h('span', { class: 'muted' }, p.id)),
      h('td', { class: 'num' }, performanceValue(p)), h('td', { class: 'muted' }, p.standard ?? ''))))));
}

/** Certifications as badges (section 4.6): the logo when the tariff has one, else the scheme as text; the details are in the tooltip. */
function certificationBadges(list, withTitle = false) {
  if (!list?.length) return null;
  const badge = (c) => {
    const detail = [c.label, c.reference, c.level ? `${t('level')} ${c.level}` : null, c.validTo ? `${t('validTo')} ${c.validTo}` : null].filter(Boolean).join(' · ');
    const inner = c.logo ? h('img', { src: `/media/${c.logo.path.split('/').map(encodeURIComponent).join('/')}`, alt: c.scheme }) : null;
    return h('span', { class: 'cert', title: detail }, inner, h('span', { class: 'cert-scheme' }, c.scheme), c.level ? h('span', { class: 'muted' }, c.level) : null);
  };
  return h('div', { class: 'certs' }, withTitle ? h('h3', {}, t('certifications')) : null, h('div', { class: 'cert-row' }, list.map(badge)));
}

/** The eco-contribution of an item per scheme (section 9.7), apart from the totals, with the tax category (section 9.8). */
function ecoTable(n) {
  if (!n.eco?.length) return null;
  return h('div', { class: 'table-wrap eco' }, h('h3', {}, t('ecoTitle')), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('scheme')), h('th', {}, t('taxCategory')), h('th', { class: 'num' }, t('unitAmount')), h('th', { class: 'num' }, t('total')))),
    h('tbody', {}, n.eco.map((e) => h('tr', {}, h('td', {}, e.scheme), h('td', {}, e.taxCategory ?? ''), h('td', { class: 'num' }, money(e.unitAmount)), h('td', { class: 'num' }, money(e.total)))))),
    h('p', { class: 'muted' }, t('ecoNote')));
}

async function copy(button, text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = h('textarea', {}, text); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  const old = button.textContent; button.textContent = t('copied'); setTimeout(() => { button.textContent = old; }, 1200);
}

// ---- bench ----

function renderBench() {
  const box = document.getElementById('bench');
  const b = S.bench;
  const price = h('input', { size: 10, placeholder: '1234,50' });
  const source = h('input', { size: 22 });
  const name = h('input', { size: 18 });
  const canAdd = S.form?.status === 'ok';
  const msg = h('span', { class: 'err' });
  const add = h('button', { disabled: !canAdd, title: canAdd ? '' : t('onlyOk'), onclick: async () => {
    try {
      S.bench = await api('POST', '/api/bench', { input: benchInput(), expected: price.value, source: source.value, name: name.value });
      renderBench();
    } catch (e) { msg.textContent = e.message; }
  } }, t('addToBench'));
  const head = [h('h2', {}, t('bench')), h('div', { class: 'bench-form' },
    h('label', {}, t('expectedPrice'), price), h('label', {}, t('source'), source), h('label', {}, t('name'), name), add, msg)];
  if (!b || b.error) return fill(box, ...head, b ? h('p', { class: 'err' }, b.error) : null);
  const rows = b.rows.map((r) => h('tr', { class: 'case', onclick: () => loadCase(r) },
    h('td', { class: r.ok ? 'pass' : 'fail' }, r.ok ? t('pass') : t('fail')),
    h('td', {}, r.id, r.description && r.description !== r.id ? h('div', { class: 'muted' }, r.description) : null),
    h('td', { class: 'num' }, r.expected ?? ''), h('td', { class: 'num' }, r.obtained ?? ''), h('td', { class: 'num' }, r.gap ?? ''),
    h('td', { class: 'num' }, r.ratio === undefined ? '' : r.ratio.toFixed(4)),
    h('td', { class: 'bad' }, r.problems.join(' | ')), h('td', {}, r.source ?? ''),
    h('td', {}, h('button', { onclick: async (e) => { e.stopPropagation(); try { S.bench = await api('DELETE', `/api/bench/${encodeURIComponent(r.id)}`); renderBench(); } catch (err) { msg.textContent = err.message; } } }, t('delete')))));
  fill(box, ...head,
    h('p', { class: 'muted' }, `${t('benchFile')}: ${b.file} · ${b.rows.length} ${t('cases')}, ${b.passed} ${t('passed')}, ${b.failed} ${t('failed')}`),
    b.commonRatio !== null ? h('p', { class: 'badge s-on-request' }, t('commonRatio').replace('{r}', b.commonRatio)) : null,
    b.rows.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['', t('name'), t('expected'), t('obtained'), t('gap'), t('ratio'), t('problems'), t('source'), ''].map((x, i) => h('th', { class: i >= 2 && i <= 5 ? 'num' : '' }, x)))), h('tbody', {}, rows))) : h('p', { class: 'muted' }, t('noCases')));
}

/** Load the input of a bench case in the form. */
function loadCase(r) {
  if (!r.input) return;
  S.input = { ...freshInput(r.input.product), ...structuredClone(r.input) };
  S.input.values ??= {}; S.input.components ??= {};
  refresh();
}

loadTariff().catch(showFatal);
