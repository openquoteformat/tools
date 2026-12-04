import { useMemo, useState } from 'react';
import { Icon } from './icons.jsx';
import { Money, StatusBadge, Copy, downloadText, Num, useApp } from './common.jsx';
import { applyConditions } from '../../../reader/src/browser.js';
import { conditionsFrom } from '../model.js';
import { prettyUnit } from '../format.js';

const KIND_ICON = { base: 'cube', option: 'plus', fee: 'tag', eco: 'leaf' };
const SEV_ORDER = { error: 0, warning: 1, warn: 1, info: 2 };

function Lines({ node, priced, path, changes, stamp, dealer }) {
  const { summary, lang } = useApp();
  return (
    <>
      {node.lines.length > 0 && (
        <table className="lines">
          <thead><tr><th>Line</th><th>Code</th><th className="num">Amount</th>{dealer && <><th className="num">Purchase</th><th className="num">Sale</th></>}</tr></thead>
          <tbody>
            {node.lines.map((l, i) => {
              const p = priced?.lines?.[i];
              const flash = changes.has(`${path}/${l.id}`);
              return (
                <tr key={`${l.id}-${flash ? stamp : ''}`} className={flash ? 'is-changed' : ''}>
                  <td><Icon name={KIND_ICON[l.kind] ?? 'cube'} size={14} className="lineicon" />{l.label ?? l.id}{l.net && <span className="tag">net</span>}{l.visibility === 'dealer' && <span className="tag">dealer</span>}{l.scheme && <span className="tag">{l.scheme}</span>}{l.taxCategory && <span className="tag" title="Tax category">{l.taxCategory}</span>}</td>
                  <td className="mono">{l.discountCode}</td>
                  <td className="num"><Num value={l.amount} /></td>
                  {dealer && <><td className="num"><Num value={p?.purchase} /></td><td className="num"><Num value={p?.sale} /></td></>}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {node.components.flatMap((c) => c.instances.map((inst, i) => (
        <div className="res-inst" key={`${c.id}.${i}`}>
          <h4><span className="res-inst__name">{c.label}</span> <span className="mono">{inst.product}</span> <StatusBadge status={inst.status} /></h4>
          <Lines node={inst} priced={priced?.components?.find((x) => x.id === c.id)?.instances?.[i]} path={`${path}/${c.id}.${i}`} changes={changes} stamp={stamp} dealer={dealer} />
          <p className="res-inst__sub">Instance unit total <strong><Money value={inst.unitTotal} /></strong></p>
        </div>
      )))}
    </>
  );
}

function Conditions({ rows, setRows }) {
  const { summary } = useApp();
  const codes = summary.discountCodes;
  return (
    <details className="panel panel--conditions">
      <summary><Icon name="tag" size={16} />Dealer conditions<small>optional</small></summary>
      <p className="hint">A discount in percent and a coefficient per discount code, applied line by line to the lines above. The tariff itself states none of this.</p>
      {summary.supplier?.id ? (
        <table className="cond">
          <thead><tr><th>Code</th><th>Discount %</th><th>Coefficient</th></tr></thead>
          <tbody>{codes.map((c) => (
            <tr key={c.id}><td>{c.label} <span className="mono">{c.id}</span></td>
              <td><input className="field field--sm" inputMode="decimal" aria-label={`Discount for ${c.id}`} value={rows[c.id]?.discount ?? ''} onChange={(e) => setRows({ ...rows, [c.id]: { ...rows[c.id], discount: e.target.value } })} placeholder="0" /></td>
              <td><input className="field field--sm" inputMode="decimal" aria-label={`Coefficient for ${c.id}`} value={rows[c.id]?.coefficient ?? ''} onChange={(e) => setRows({ ...rows, [c.id]: { ...rows[c.id], coefficient: e.target.value } })} placeholder="1" /></td></tr>
          ))}</tbody>
        </table>
      ) : <p className="hint">This tariff has no supplier id, so conditions cannot be applied.</p>}
    </details>
  );
}

export function Summary({ form, result, changes, input, onAdd, addLabel = 'Copy configured item' }) {
  const { tariff, summary, lang, condRows, setCondRows } = useApp();
  const [err, setErr] = useState(null);
  const conditions = useMemo(() => conditionsFrom(summary.supplier?.id, condRows), [summary, condRows]);
  const priced = useMemo(() => {
    if (!conditions) return null;
    try { setErr(null); return applyConditions(tariff, result, conditions); } catch (e) { setErr(e.message); return null; }
  }, [tariff, result, conditions]);
  const msgs = useMemo(() => {
    const all = [];
    const walk = (n, who) => { for (const m of n.messages) all.push({ ...m, who }); for (const c of n.components) for (const i of c.instances) walk(i, i.label); };
    walk(form, null);
    return all.sort((a, b) => (SEV_ORDER[a.severity] ?? 3) - (SEV_ORDER[b.severity] ?? 3));
  }, [form]);
  const dealer = !!priced;
  const stamp = changes.stamp;
  return (
    <aside className="summary" aria-label="Price summary">
      <div className="titleblock">
        <div className="titleblock__main">
          <span className="cell-label">Total excl. tax</span>
          <Money value={form.total} big />
          <span className="delta-slot">{changes.unitDelta && <span key={stamp} className={`delta ${changes.unitDelta.startsWith('-') ? 'delta--down' : 'delta--up'}`}>{changes.unitDelta.startsWith('-') ? '' : '+'}<Num value={changes.unitDelta} /> {summary.currency}</span>}</span>
        </div>
        <div className="titleblock__cell"><span className="cell-label">Status</span><StatusBadge status={form.status} /></div>
        <div className="titleblock__cell"><span className="cell-label">Unit total</span><Money value={form.unitTotal} /></div>
        <div className="titleblock__cell"><span className="cell-label">Quantity</span><strong>{form.quantity}</strong></div>
        <div className="titleblock__cell titleblock__cell--wide"><span className="cell-label">Order code</span><span className="mono">{form.orderCode ?? '—'}</span></div>
        {dealer && <div className="titleblock__cell titleblock__cell--wide"><span className="cell-label">Dealer sale total</span><Money value={priced.saleTotal} /></div>}
      </div>

      <button className="btn btn--block btn--cta" onClick={onAdd} disabled={form.status === 'blocked'}><Icon name="cart" size={17} />{addLabel}</button>

      {msgs.length > 0 && (
        <ul className="msglist">
          {msgs.map((m, i) => <li key={i} className={`msg msg--${m.severity === 'warning' ? 'warn' : m.severity}`}><Icon name={m.severity === 'error' ? 'warn' : m.severity === 'warning' ? 'warn' : 'info'} size={15} /><span>{m.who ? <b>{m.who}: </b> : null}{m.text ?? m.code}{m.on ? <small className="mono"> [{m.on}]</small> : null}</span></li>)}
        </ul>
      )}
      {err && <div className="msg msg--error"><Icon name="warn" size={15} /><span>{err}</span></div>}

      <section className="panel" aria-label="Price lines">
        <h3>Price lines</h3>
        {form.lines.length === 0 && form.components.every((c) => c.instances.length === 0) ? <p className="hint">No price line yet.</p> : <Lines node={form} priced={priced} path="" changes={changes.changed} stamp={stamp} dealer={dealer} />}
      </section>

      {form.eco?.length > 0 && (
        <section className="panel"><h3>Eco-contribution <small>outside the total</small></h3>
          <div className="chips">{form.eco.map((e) => <span key={e.scheme} className="pchip pchip--eco" title={`${e.scheme}${e.taxCategory ? `, ${e.taxCategory} tax` : ''}: unit ${e.unitAmount}`}><Icon name="leaf" size={13} /><b className="mono">{e.scheme}</b><span><Num value={e.total} /> {summary.currency}</span></span>)}</div>
        </section>
      )}
      {form.measures?.length > 0 && (
        <section className="panel"><h3>Measures</h3>
          <dl className="kv">{form.measures.map((m) => <div key={m.id}><dt>{m.label}</dt><dd>{m.value === null ? '—' : <><Num value={String(m.value)} /> {prettyUnit(m.unit)}</>}{m.total !== null && m.total !== m.value ? <small> (total <Num value={String(m.total)} /> {prettyUnit(m.unit)})</small> : null}</dd></div>)}</dl>
        </section>
      )}
      {form.performances?.length > 0 && (
        <section className="panel"><h3>Performances</h3>
          <div className="chips">{form.performances.map((p) => (
            <span key={p.id} className={`pchip${p.value === null ? ' pchip--none' : ''}`} title={[p.description, p.standard].filter(Boolean).join(' · ')}>
              <b>{p.label}</b><span>{p.value === null ? 'not stated' : <>{typeof p.value === 'number' ? <Num value={String(p.value)} /> : p.value}{p.unitText || p.unit ? ` ${p.unitText ?? prettyUnit(p.unit)}` : ''}</>}</span>
            </span>))}</div>
        </section>
      )}
      {form.certifications?.length > 0 && (
        <section className="panel"><h3>Certifications</h3>
          <div className="certs">{form.certifications.map((c) => <span key={c.id} className="cert" title={[c.label, c.reference, c.level && `level ${c.level}`, c.validTo && `valid to ${c.validTo}`].filter(Boolean).join(' · ')}><b>{c.scheme}</b>{c.level && <i>{c.level}</i>}</span>)}</div>
        </section>
      )}

      <Conditions rows={condRows} setRows={setCondRows} />

      <div className="summary__actions">
        <Copy text={JSON.stringify(input, null, 2)} label="Copy input" />
        <Copy text={JSON.stringify(result, null, 2)} label="Copy result" />
        <button className="btn btn--ghost btn--sm" onClick={() => downloadText(`${form.product}-result.json`, JSON.stringify(result, null, 2))}><Icon name="download" size={15} />Download</button>
      </div>
    </aside>
  );
}

/** The phone bar: the total and the status, opening the full summary. */
export function SummaryBar({ form, changes, onOpen }) {
  const { summary } = useApp();
  return (
    <button className="summarybar" onClick={onOpen} aria-label="Open the price summary">
      <span className="summarybar__price"><span className="cell-label">Total excl. tax</span><Money value={form.total} big /></span>
      {changes.unitDelta && <span key={changes.stamp} className={`delta ${changes.unitDelta.startsWith('-') ? 'delta--down' : 'delta--up'}`}>{changes.unitDelta.startsWith('-') ? '' : '+'}<Num value={changes.unitDelta} /></span>}
      <StatusBadge status={form.status} />
      <Icon name="chevron" size={18} />
    </button>
  );
}
