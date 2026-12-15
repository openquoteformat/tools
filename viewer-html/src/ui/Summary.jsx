import { Fragment, useMemo, useState } from 'react';
import { Icon } from './icons.jsx';
import { Money, StatusBadge, Copy, downloadText, Num, useApp } from './common.jsx';
import { applyConditions } from '../../../reader/src/browser.js';
import { conditionsFrom } from '../model.js';
import { benefitValue, contextOf, enabledDocs, enabledLayers, endingBefore, inForce, layerOf, LAYER_ORDER, pickLabel, readAgreement, readConditions, showDate, tryCode } from '../agreements.js';
import { prettyUnit } from '../format.js';
import { translateMessage } from '../i18n-problems.js';
import { t, tp } from '../i18n.js';

const KIND_ICON = { base: 'cube', option: 'plus', fee: 'tag', eco: 'leaf' };
const SEV_ORDER = { error: 0, warning: 1, warn: 1, info: 2 };

/** A reason of the reader (the trace of section 13.1) in words. */
const reasonText = (r) => (String(r).startsWith('best-of') ? t('agr.reason.best-of') : t(`agr.reason.${r}`));

/** What the agreements did to a line: the dealer sees all, the customer only what the supplier marked as visible and that applied. */
function Benefits({ items, mode }) {
  const shown = mode === 'customer' ? items.filter((b) => b.status === 'applied' && b.visibility === 'customer') : items;
  if (!shown.length) return null;
  return (
    <ul className="benefits">
      {shown.map((b, i) => (
        <li key={i} className={`benefit benefit--${b.status}`}>
          <Icon name={b.status === 'applied' ? 'tag' : 'warn'} size={13} />
          <b>{b.label ?? b.advantage}</b>
          {b.effect !== 'message' && <span className="mono">{benefitValue(b)}</span>}
          {b.effect === 'message' && <span>{benefitValue(b)}</span>}
          {mode !== 'customer' && b.status === 'applied' && b.purchaseBefore !== undefined && <small className="mono">{b.purchaseBefore} → {b.purchaseAfter}</small>}
          {mode !== 'customer' && b.status === 'refused' && <small>{reasonText(b.reason)}</small>}
        </li>
      ))}
    </ul>
  );
}

function Lines({ node, priced, path, changes, stamp, dealer, mode = dealer ? 'dealer' : 'list' }) {
  const { summary, lang } = useApp();
  return (
    <>
      {node.lines.length > 0 && (
        <table className="lines">
          <thead><tr><th>{t('sum.line')}</th><th>{t('sum.code')}</th><th className="num">{t('sum.amount')}</th>{mode === 'dealer' && <th className="num">{t('sum.purchase')}</th>}{mode !== 'list' && <th className="num">{t('sum.sale')}</th>}</tr></thead>
          <tbody>
            {node.lines.map((l, i) => {
              const p = priced?.lines?.[i];
              const flash = changes.has(`${path}/${l.id}`);
              return (
                <Fragment key={`${l.id}-${flash ? stamp : ''}`}>
                <tr className={flash ? 'is-changed' : ''}>
                  <td><Icon name={KIND_ICON[l.kind] ?? 'cube'} size={14} className="lineicon" />{l.label ?? l.id}{l.net && <span className="tag">{t('sum.net')}</span>}{l.visibility === 'dealer' && <span className="tag">{t('sum.dealer')}</span>}{l.scheme && <span className="tag">{l.scheme}</span>}{l.taxCategory && <span className="tag" title={t('sum.taxCategory')}>{l.taxCategory}</span>}</td>
                  <td className="mono">{l.discountCode}</td>
                  <td className="num"><Num value={l.amount} /></td>
                  {mode === 'dealer' && <td className="num"><Num value={p?.purchase} /></td>}
                  {mode !== 'list' && <td className="num"><Num value={p?.sale} /></td>}
                </tr>
                {mode === 'dealer' && p?.layers?.length > 0 && <tr className="layerrow"><td colSpan={5}><LayerTrace layers={p.layers} /></td></tr>}
                {mode !== 'list' && p?.benefits?.length > 0 && <tr className="benefitrow"><td colSpan={mode === 'dealer' ? 5 : 4}><Benefits items={p.benefits} mode={mode} /></td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {node.components.flatMap((c) => c.instances.map((inst, i) => (
        <div className="res-inst" key={`${c.id}.${i}`}>
          <h4><span className="res-inst__name">{c.label}</span> <span className="mono">{inst.product}</span>{c.assembly && <span className="tag tag--assembly" title={t(`sum.assemblyTitle.${c.assembly}`)}>{t(`sum.assembly.${c.assembly}`)}</span>}{Number(inst.quantity) > 1 && <span className="tag">{t('sum.perUnit', { n: inst.quantity })}</span>} <StatusBadge status={inst.status} /></h4>
          <Lines node={inst} priced={priced?.components?.find((x) => x.id === c.id)?.instances?.[i]} path={`${path}/${c.id}.${i}`} changes={changes} stamp={stamp} dealer={dealer} mode={mode} />
          <p className="res-inst__sub">{t('sum.instanceTotal')}<strong><Money value={inst.unitTotal} /></strong></p>
        </div>
      )))}
    </>
  );
}

/** The trace of the layers of conditions on a line (section 13.4): which layer gave which discount and which coefficient, and the purchase after it. */
function LayerTrace({ layers }) {
  return (
    <ol className="layertrace">
      {layers.map((e, i) => (
        <li key={i} className={`layertrace__step layer--${e.layer}`}>
          <span className={`layerchip layerchip--${e.layer}`}>{t(`layer.${e.layer}`)}</span>
          <span className="mono">{e.discounts.length ? e.discounts.map((d) => `−${d} %`).join(' ') : '—'}</span>
          {e.coefficient && <span className="mono">×{e.coefficient}</span>}
          <b className="mono"><Num value={e.purchase} /></b>
        </li>
      ))}
    </ol>
  );
}

/** "supplier", "dealer"... as a small coloured chip: who decided a restriction or gave a discount (sections 13.3, 13.4). */
const LayerChip = ({ by }) => <span className={`layerchip layerchip--${by}`}>{t(`layer.${by}`)}</span>;

/** Every restriction of the dealer conditions that reaches the item, in one list: the product, its options and their values (section 13.3). */
function Restrictions({ form, msgs }) {
  const rows = [];
  for (const m of msgs) if (m.code === 'restricted' && !m.on) rows.push({ key: `p/${m.restriction}`, what: t('restr.product'), mode: m.mode, by: m.by, text: m.text });
  const walk = (node, who) => {
    for (const p of node.properties ?? []) {
      for (const r of p.restrictions ?? []) {
        const v = r.value === undefined ? null : p.values?.find((x) => x.id === r.value);
        rows.push({ key: `${who ?? ''}/${p.id}/${r.value ?? ''}/${r.restriction}`, what: `${who ? `${who} · ` : ''}${p.label}${r.value !== undefined ? ` · ${v?.label ?? r.value}` : ''}`, mode: r.mode, by: r.by, text: r.text });
      }
    }
    for (const c of node.components ?? []) for (const i of c.instances ?? []) walk(i, i.label);
  };
  walk(form, null);
  if (!rows.length) return null;
  return (
    <section className="panel panel--restrictions" aria-label={t('restr.title')}>
      <h3>{t('restr.title')} <small>{tp('restr.count', rows.length)}</small></h3>
      <ul className="restrlist">
        {rows.map((r) => (
          <li key={r.key} className={`restr restr--${r.mode}`}>
            <span className={`restr__mode restr__mode--${r.mode}`}>{t(`restr.mode.${r.mode}`)}</span>
            <span className="restr__what">{r.what}</span>
            <LayerChip by={r.by} />
            {r.text && <small className="restr__text">{r.text}</small>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The dealer conditions as layers (sections 13.3, 13.4): the files of the package (`conditions/`) or loaded, each on or off, with its period. */
function Layers({ planned }) {
  const { tariff, uiLang, agr, setAgr } = useApp();
  const [note, setNote] = useState(null);
  const layers = agr.layers ?? [];
  const patch = (l) => setAgr({ ...agr, layers: l });
  const load = async (list) => {
    const next = [...layers];
    const msgs = [];
    for (const f of list) {
      const r = readConditions(f.name, await f.text(), tariff);
      if (r.error) { msgs.push(t('layers.loadError', { file: f.name, m: r.error })); continue; }
      const i = next.findIndex((x) => x.file === f.name);
      const entry = { ...r.entry, loaded: true };
      if (i >= 0) next[i] = entry; else next.push(entry);
    }
    patch(next);
    setNote(msgs.length ? msgs.join(' ') : null);
  };
  const period = (d) => (d.validFrom && d.validTo ? t('agr.validFromTo', { from: showDate(d.validFrom, uiLang), to: showDate(d.validTo, uiLang) }) : d.validTo ? t('agr.validUntil', { d: showDate(d.validTo, uiLang) }) : d.validFrom ? t('agr.validFrom', { d: showDate(d.validFrom, uiLang) }) : t('layers.always'));
  const sorted = layers.map((l, i) => ({ l, i })).sort((a, b) => LAYER_ORDER.indexOf(layerOf(a.l.doc)) - LAYER_ORDER.indexOf(layerOf(b.l.doc)) || a.i - b.i);
  return (
    <details className="panel panel--layers" open={layers.length > 0}>
      <summary><Icon name="tag" size={16} />{t('layers.title')}<small>{tp('layers.count', layers.length)}</small></summary>
      <p className="hint">{t('layers.hint')}</p>
      {layers.length === 0 && <p className="hint">{t('layers.none')}</p>}
      <ul className="agrlist">
        {sorted.map(({ l, i }) => {
          const d = l.doc;
          const ok = inForce(d, planned);
          const codes = Object.entries(d.codes).map(([k, r]) => `${k === '*' ? t('layers.allCodes') : k} ${(r.discounts ?? []).map((x) => `−${x} %`).join(' ') || '—'}${r.coefficient !== undefined ? ` ×${r.coefficient}` : ''}`);
          return (
            <li key={l.file} className={`agr layer layer--${layerOf(d)}`} data-layer={layerOf(d)}>
              <label className="agr__head">
                <input type="checkbox" checked={l.on} onChange={(e) => patch(layers.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} aria-label={t('layers.use', { name: d.id ?? l.file })} />
                <LayerChip by={layerOf(d)} />
                <span className="agr__name">{d.id ?? l.file}</span>
                {l.on && <span className={`agr__status agr__status--${ok ? 'active' : 'inactive'}`}>{ok ? t('layers.inForce') : t('layers.notInForce', { d: showDate(planned, uiLang) })}</span>}
                {l.loaded && <button type="button" className="btn btn--ghost btn--sm agr__x" onClick={() => patch(layers.filter((_, j) => j !== i))} aria-label={t('agr.remove', { name: d.id ?? l.file })}><Icon name="x" size={14} /></button>}
              </label>
              <small className="agr__sub">{period(d)} · <span className="mono">{l.file}</span></small>
              <small className="agr__sub mono">{codes.join(' · ')}</small>
              {(d.restrictions ?? []).length > 0 && <small className="agr__sub">{tp('layers.restrictions', d.restrictions.length)}</small>}
            </li>
          );
        })}
      </ul>
      <label className="btn btn--ghost btn--sm agr__load"><Icon name="upload" size={15} />{t('layers.load')}<input type="file" accept=".json,application/json" multiple hidden onChange={(e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) load(f); }} /></label>
      {note && <div className="msg msg--warn" role="status"><Icon name="warn" size={15} /><span>{note}</span></div>}
    </details>
  );
}

function Conditions({ rows, setRows }) {
  const { summary } = useApp();
  const codes = summary.discountCodes;
  return (
    <details className="panel panel--conditions">
      <summary><Icon name="tag" size={16} />{t('sum.dealerConditions')}<small>{t('sum.optional')}</small></summary>
      <p className="hint">{t('sum.conditionsHint')}</p>
      {summary.supplier?.id ? (
        <table className="cond">
          <thead><tr><th>{t('sum.code')}</th><th>{t('sum.discountPct')}</th><th>{t('sum.coefficient')}</th></tr></thead>
          <tbody>{codes.map((c) => (
            <tr key={c.id}><td>{c.label} <span className="mono">{c.id}</span></td>
              <td><input className="field field--sm" inputMode="decimal" aria-label={t('sum.discountFor', { id: c.id })} value={rows[c.id]?.discount ?? ''} onChange={(e) => setRows({ ...rows, [c.id]: { ...rows[c.id], discount: e.target.value } })} placeholder="0" /></td>
              <td><input className="field field--sm" inputMode="decimal" aria-label={t('sum.coefFor', { id: c.id })} value={rows[c.id]?.coefficient ?? ''} onChange={(e) => setRows({ ...rows, [c.id]: { ...rows[c.id], coefficient: e.target.value } })} placeholder="1" /></td></tr>
          ))}</tbody>
        </table>
      ) : <p className="hint">{t('sum.noSupplier')}</p>}
    </details>
  );
}


/** The supplier agreements panel (Part 1 section 13.1): the documents, a code to type, the planned order date and its warning, the view. */
function Agreements({ result, trace, ctx, planned, today, alerts }) {
  const { tariff, lang, uiLang, agr, setAgr } = useApp();
  const [code, setCode] = useState('');
  const [note, setNote] = useState(null); // { ok, text }
  const patch = (x) => setAgr({ ...agr, ...x });
  const name = (d) => pickLabel(d.agreement.label, uiLang, d.agreement.id);
  const rowOf = (id) => trace?.find((x) => x.id === id);
  const validity = (d) => {
    const { validFrom: a, validTo: b } = d.agreement;
    return a && b ? t('agr.validFromTo', { from: showDate(a, uiLang), to: showDate(b, uiLang) }) : b ? t('agr.validUntil', { d: showDate(b, uiLang) }) : a ? t('agr.validFrom', { d: showDate(a, uiLang) }) : '';
  };
  const addCode = () => {
    const r = tryCode(tariff, result, agr, code, ctx, uiLang);
    if (r.status === 'empty') return;
    if (r.status === 'refused') return setNote({ ok: false, text: t('agr.code.refused', { reason: reasonText(r.reason) }) });
    if (agr.codes.includes(r.code)) return setNote({ ok: true, text: t('agr.code.again') });
    patch({ codes: [...agr.codes, r.code] });
    setCode('');
    setNote({ ok: true, text: r.note ? t('agr.code.acceptedNote', { names: r.names.join(', '), reason: reasonText(r.note) }) : t('agr.code.accepted', { names: r.names.join(', ') }) });
  };
  const loadFiles = async (list) => {
    const docs = [...agr.docs];
    const msgs = [];
    for (const f of list) {
      const r = readAgreement(f.name, await f.text(), tariff);
      if (r.error) { msgs.push(t('agr.loadError', { file: f.name, m: r.error })); continue; }
      const i = docs.findIndex((d) => d.doc.agreement.id === r.entry.doc.agreement.id);
      if (i >= 0) docs[i] = r.entry; else docs.push(r.entry);
    }
    patch({ docs });
    setNote(msgs.length ? { ok: false, text: msgs.join(' ') } : null);
  };
  const choiceAdvs = agr.docs.filter((d) => d.on).flatMap((d) => d.doc.advantages.filter((a) => a.activation?.mode === 'dealer-choice').map((a) => ({ d: d.doc, a })));
  return (
    <details className="panel panel--agreements" open={agr.docs.length > 0}>
      <summary><Icon name="tag" size={16} />{t('agr.title')}<small>{tp('agr.count', agr.docs.length)}</small></summary>
      <p className="hint">{t('agr.hint')}</p>
      {agr.docs.length === 0 && <p className="hint">{t('agr.none')}</p>}
      <ul className="agrlist">
        {agr.docs.map((e, i) => {
          const d = e.doc;
          const row = rowOf(d.agreement.id);
          return (
            <li key={d.agreement.id} className="agr">
              <label className="agr__head">
                <input type="checkbox" checked={e.on} onChange={(ev) => patch({ docs: agr.docs.map((x, j) => (j === i ? { ...x, on: ev.target.checked } : x)) })} aria-label={t('agr.use', { name: name(d) })} />
                <span className="agr__name">{name(d)}</span>
                <span className="tag">{t('agr.version', { v: d.agreement.version })}</span>
                {e.on && row && <span className={`agr__status agr__status--${row.status}`}>{row.status === 'active' ? t('agr.status.active') : t('agr.status.inactive', { reason: reasonText(row.reason) })}</span>}
                <button type="button" className="btn btn--ghost btn--sm agr__x" onClick={() => patch({ docs: agr.docs.filter((_, j) => j !== i) })} aria-label={t('agr.remove', { name: name(d) })}><Icon name="x" size={14} /></button>
              </label>
              <small className="agr__sub">{validity(d)}{validity(d) ? ' · ' : ''}<span className="mono">{e.file}</span></small>
              {e.on && row?.status === 'active' && (
                <ul className="agr__advs">
                  {d.advantages.map((a) => {
                    const applied = row.applied.includes(a.id);
                    const ref = row.refused.find((x) => x.advantage === a.id);
                    const off = row.inactive.find((x) => x.advantage === a.id);
                    const st = applied ? 'applied' : ref ? 'refused' : 'inactive';
                    const per = a.period ? (a.period.from && a.period.to ? t('agr.validFromTo', { from: showDate(a.period.from, uiLang), to: showDate(a.period.to, uiLang) }) : a.period.to ? t('agr.validUntil', { d: showDate(a.period.to, uiLang) }) : t('agr.validFrom', { d: showDate(a.period.from, uiLang) })) : null;
                    return <li key={a.id} className={`agradv agradv--${st}`}><span>{pickLabel(a.label, uiLang, a.id)}</span>{per && <small className="agradv__period">{per}</small>}<small>{applied ? t('agr.adv.applied') : ref ? t('agr.adv.refused', { reason: reasonText(ref.reason) }) : reasonText(off?.reason ?? 'no-target')}</small></li>;
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      <label className="btn btn--ghost btn--sm agr__load"><Icon name="upload" size={15} />{t('agr.load')}<input type="file" accept=".json,application/json" multiple hidden onChange={(e) => { const l = [...e.target.files]; e.target.value = ''; if (l.length) loadFiles(l); }} /></label>

      <div className="agr__row">
        <label className="mini agr__code"><span>{t('agr.code.label')}</span>
          <span className="agr__codebox"><input className="field field--sm" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addCode(); }} placeholder={t('agr.code.placeholder')} autoCapitalize="characters" spellCheck="false" /><button type="button" className="btn btn--sm" onClick={addCode} disabled={!code.trim() || agr.docs.length === 0}>{t('agr.code.add')}</button></span>
        </label>
      </div>
      {note && <div className={`msg ${note.ok ? '' : 'msg--warn'}`} role="status"><Icon name={note.ok ? 'check' : 'warn'} size={15} /><span>{note.text}</span></div>}
      {agr.codes.length > 0 && <div className="chips">{agr.codes.map((c) => <span key={c} className="pchip"><b className="mono">{c}</b><button type="button" className="agr__chipx" onClick={() => patch({ codes: agr.codes.filter((x) => x !== c) })} aria-label={t('agr.code.remove', { c })}><Icon name="x" size={12} /></button></span>)}</div>}

      <div className="agr__row agr__row--2">
        <label className="mini"><span>{t('agr.dealer')}</span><input className="field field--sm" value={agr.dealer} onChange={(e) => patch({ dealer: e.target.value })} placeholder="D-0042" spellCheck="false" /></label>
        <label className="mini"><span>{t('agr.groups')}</span><input className="field field--sm" value={agr.groups} onChange={(e) => patch({ groups: e.target.value })} placeholder="gold" spellCheck="false" /></label>
      </div>
      {choiceAdvs.length > 0 && <div className="agr__choices"><span className="cell-label">{t('agr.chosen')}</span>{choiceAdvs.map(({ d, a }) => <label key={`${d.agreement.id}/${a.id}`} className="mini--check"><input type="checkbox" checked={agr.choices.includes(a.id)} onChange={(e) => patch({ choices: e.target.checked ? [...agr.choices, a.id] : agr.choices.filter((x) => x !== a.id) })} />{pickLabel(a.label, uiLang, a.id)}</label>)}</div>}

      <fieldset className="agr__date">
        <legend>{t('agr.date.title')}</legend>
        <p className="hint">{t('agr.date.hint')}</p>
        <div className="agr__row agr__row--2">
          <label className="mini"><span>{t('agr.date.on')}</span><input className="field field--sm" type="date" value={planned} onChange={(e) => patch({ date: e.target.value })} /></label>
          <label className="mini"><span>{t('agr.date.delay')}</span><input className="field field--sm field--num" type="number" min="0" max="365" value={agr.delay} onChange={(e) => patch({ delay: Math.max(0, Number(e.target.value) || 0), date: '' })} /></label>
        </div>
        <p className="hint">{t('agr.date.today', { d: showDate(today, uiLang) })}</p>
      </fieldset>
      {alerts.map((a) => <div key={`${a.agreement}/${a.advantage}`} className="msg msg--warn" role="alert"><Icon name="warn" size={15} /><span>{t('agr.alert', { name: a.name, end: showDate(a.end, uiLang), date: showDate(planned, uiLang) })}</span></div>)}

      <div className="agr__view">
        <span className="cell-label">{t('agr.view')}</span>
        <div className="seg" role="group" aria-label={t('agr.view')}>
          <button type="button" aria-pressed={!agr.customer} onClick={() => patch({ customer: false })}>{t('agr.view.dealer')}</button>
          <button type="button" aria-pressed={agr.customer} onClick={() => patch({ customer: true })}>{t('agr.view.customer')}</button>
        </div>
        <p className="hint">{t('agr.view.hint')}</p>
      </div>
    </details>
  );
}

export function Summary({ form, result, changes, input, onAdd, addLabel = t('add.copy') }) {
  const { tariff, summary, lang, uiLang, condRows, setCondRows, agr, today, planned } = useApp(); // `planned`: the day the order is launched at the supplier (section 13.2)
  const [err, setErr] = useState(null);
  // the layers of conditions that are on (section 13.4) win over the simple form; one list gives the trace per layer
  const layersOn = useMemo(() => enabledLayers(agr.layers), [agr.layers]);
  const formConditions = useMemo(() => conditionsFrom(summary.supplier?.id, condRows), [summary, condRows]);
  const conditions = layersOn.length ? layersOn : formConditions;
  const docs = useMemo(() => enabledDocs(agr), [agr]);
  const ctx = useMemo(() => contextOf(agr, { date: planned, market: result.market ?? undefined }), [agr, planned, result.market]);
  const priced = useMemo(() => {
    if (!conditions && docs.length === 0) return null;
    // with layers, the date always goes to the reader: a layer out of its period is refused, never applied quietly (section 13.4)
    try { setErr(null); return applyConditions(tariff, result, conditions, docs.length ? { ...ctx, agreements: docs } : layersOn.length ? { date: planned } : undefined); } catch (e) { setErr(e.message); return null; }
  }, [tariff, result, conditions, docs, ctx, layersOn, planned]);
  const alerts = useMemo(() => {
    try { return endingBefore(tariff, result, agr, { today, planned, market: result.market ?? undefined }, uiLang); } catch { return []; }
  }, [tariff, result, agr, today, planned, uiLang]);
  const msgs = useMemo(() => {
    const all = [];
    const walk = (n, who) => { for (const m of n.messages) all.push({ ...m, who }); for (const c of n.components) for (const i of c.instances) walk(i, i.label); };
    walk(form, null);
    return all.sort((a, b) => (SEV_ORDER[a.severity] ?? 3) - (SEV_ORDER[b.severity] ?? 3));
  }, [form]);
  const mode = !priced ? 'list' : agr.customer ? 'customer' : 'dealer'; // what the lines show: list amounts, or purchase and sale, or the sale price only
  const dealer = mode === 'dealer';
  const stamp = changes.stamp;
  return (
    <aside className="summary" aria-label={t('summary.sheet')}>
      <div className="titleblock">
        <div className="titleblock__main">
          <span className="cell-label">{t('sum.totalExclTax')}</span>
          <Money value={form.total} big />
          <span className="delta-slot">{changes.unitDelta && <span key={stamp} className={`delta ${changes.unitDelta.startsWith('-') ? 'delta--down' : 'delta--up'}`}>{changes.unitDelta.startsWith('-') ? '' : '+'}<Num value={changes.unitDelta} /> {summary.currency}</span>}</span>
        </div>
        <div className="titleblock__cell"><span className="cell-label">{t('sum.status')}</span><StatusBadge status={form.status} /></div>
        <div className="titleblock__cell"><span className="cell-label">{t('sum.unitTotal')}</span><Money value={form.unitTotal} /></div>
        <div className="titleblock__cell"><span className="cell-label">{t('sum.quantity')}</span><strong>{form.quantity}</strong></div>
        <div className="titleblock__cell titleblock__cell--wide"><span className="cell-label">{t('sum.orderCode')}</span><span className="mono">{form.orderCode ?? '—'}</span></div>
        {dealer && priced.purchaseByLayer?.map((e, i) => <div key={i} className="titleblock__cell titleblock__cell--wide titleblock__cell--layer" data-layer={e.layer}><span className="cell-label">{t('sum.afterLayer', { layer: t(`layer.${e.layer}`) })}</span><Money value={e.purchaseTotal} /></div>)}
        {dealer && <div className="titleblock__cell titleblock__cell--wide"><span className="cell-label">{t('sum.purchaseTotal')}</span><Money value={priced.purchaseTotal} /></div>}
        {mode !== 'list' && <div className="titleblock__cell titleblock__cell--wide"><span className="cell-label">{t('sum.saleTotal')}</span><Money value={priced.saleTotal} /></div>}
      </div>

      <button className="btn btn--block btn--cta" onClick={onAdd} disabled={form.status === 'blocked'}><Icon name="cart" size={17} />{addLabel}</button>

      {msgs.length > 0 && (
        <ul className="msglist">
          {msgs.map((m, i) => <li key={i} className={`msg msg--${m.severity === 'warning' ? 'warn' : m.severity}`}><Icon name={m.severity === 'error' ? 'warn' : m.severity === 'warning' ? 'warn' : 'info'} size={15} /><span>{m.who ? <b>{m.who}: </b> : null}{translateMessage(m).text ?? m.code}{m.on ? <small className="mono"> [{m.on}]</small> : null}</span>{m.code === 'restricted' && m.by && <LayerChip by={m.by} />}</li>)}
        </ul>
      )}
      {err && <div className="msg msg--error"><Icon name="warn" size={15} /><span>{err}</span></div>}

      <Restrictions form={form} msgs={msgs} />

      <section className="panel" aria-label={t('sum.priceLines')}>
        <h3>{t('sum.priceLines')}</h3>
        {form.lines.length === 0 && form.components.every((c) => c.instances.length === 0) ? <p className="hint">{t('sum.noLine')}</p> : <Lines node={form} priced={priced} path="" changes={changes.changed} stamp={stamp} dealer={dealer} mode={mode} />}
      </section>

      {form.eco?.length > 0 && (
        <section className="panel"><h3>{t('sum.eco')} <small>{t('sum.outsideTotal')}</small></h3>
          <div className="chips">{form.eco.map((e) => <span key={e.scheme} className="pchip pchip--eco" title={t('sum.ecoTitle', { scheme: e.scheme, tax: e.taxCategory ? t('sum.ecoTax', { tax: e.taxCategory }) : '', unit: e.unitAmount })}><Icon name="leaf" size={13} /><b className="mono">{e.scheme}</b><span><Num value={e.total} /> {summary.currency}</span></span>)}</div>
        </section>
      )}
      {form.measures?.length > 0 && (
        <section className="panel"><h3>{t('sum.measures')}</h3>
          <dl className="kv">{form.measures.map((m) => <div key={m.id}><dt>{m.label}</dt><dd>{m.value === null ? '—' : <><Num value={String(m.value)} /> {prettyUnit(m.unit)}</>}{m.total !== null && m.total !== m.value ? <small>{t('sum.totalOf')}<Num value={String(m.total)} /> {prettyUnit(m.unit)})</small> : null}</dd></div>)}</dl>
        </section>
      )}
      {form.performances?.length > 0 && (
        <section className="panel"><h3>{t('sum.performances')}</h3>
          <div className="chips">{form.performances.map((p) => (
            <span key={p.id} className={`pchip${p.value === null ? ' pchip--none' : ''}`} title={[p.description, p.standard].filter(Boolean).join(' · ')}>
              <b>{p.label}</b><span>{p.value === null ? t('sum.notStated') : <>{typeof p.value === 'number' ? <Num value={String(p.value)} /> : p.value}{p.unitText || p.unit ? ` ${p.unitText ?? prettyUnit(p.unit)}` : ''}</>}</span>
            </span>))}</div>
        </section>
      )}
      {form.certifications?.length > 0 && (
        <section className="panel"><h3>{t('sum.certifications')}</h3>
          <div className="certs">{form.certifications.map((c) => <span key={c.id} className="cert" title={[c.label, c.reference, c.level && t('sum.level', { l: c.level }), c.validTo && t('sum.validTo', { d: c.validTo })].filter(Boolean).join(' · ')}><b>{c.scheme}</b>{c.level && <i>{c.level}</i>}</span>)}</div>
        </section>
      )}

      <Layers planned={planned} />
      {layersOn.length === 0 && <Conditions rows={condRows} setRows={setCondRows} />}
      <Agreements result={result} trace={priced?.agreements} ctx={ctx} planned={planned} today={today} alerts={alerts} />

      <div className="summary__actions">
        <Copy text={JSON.stringify(input, null, 2)} label={t('sum.copyInput')} />
        <Copy text={JSON.stringify(result, null, 2)} label={t('sum.copyResult')} />
        <button className="btn btn--ghost btn--sm" onClick={() => downloadText(`${form.product}-result.json`, JSON.stringify(result, null, 2))}><Icon name="download" size={15} />{t('common.download')}</button>
      </div>
    </aside>
  );
}

/** The phone bar: the total and the status, opening the full summary. */
export function SummaryBar({ form, changes, onOpen }) {
  const { summary } = useApp();
  return (
    <button className="summarybar" onClick={onOpen} aria-label={t('sum.openSummary')}>
      <span className="summarybar__price"><span className="cell-label">{t('sum.totalExclTax')}</span><Money value={form.total} big /></span>
      {changes.unitDelta && <span key={changes.stamp} className={`delta ${changes.unitDelta.startsWith('-') ? 'delta--down' : 'delta--up'}`}>{changes.unitDelta.startsWith('-') ? '' : '+'}<Num value={changes.unitDelta} /></span>}
      <StatusBadge status={form.status} />
      <Icon name="chevron" size={18} />
    </button>
  );
}
