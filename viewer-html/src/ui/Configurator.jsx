import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { Sheet, Thumb, useApp } from './common.jsx';
import { controlOf, parseNumber } from '../controls.js';
import { hasPictogram, openingOf, openingPictogram, productPictogram, shapeOf, shapePictogram } from '../pictogram.js';
import { imageOf } from '../model.js';
import { colourOf } from '../colour.js';
import { prettyUnit, formatDecimal } from '../format.js';
import { View3D } from './View3D.jsx';
import { Star } from './MySettings.jsx';
import { translateMessage } from '../i18n-problems.js';
import { t } from '../i18n.js';

const SEV = { error: 'error', warning: 'warn', warn: 'warn', info: 'info' };

function Message({ m }) {
  return <div className={`msg msg--${SEV[m.severity] ?? 'info'}`} role={m.severity === 'error' ? 'alert' : undefined}><Icon name={m.severity === 'error' || m.severity === 'warning' ? 'warn' : 'info'} size={15} /><span>{translateMessage(m).text ?? m.code}</span></div>;
}

/** The picture of one choice value: its image, a colour swatch, or a pictogram of the opening or box shape it stands for. */
function valueVisual(v, prop, mediaSrc, interior) {
  if (v.image) return { src: mediaSrc(v.image) }; // the value's own picture, from its media
  if (v.swatch) return { swatch: v.swatch };
  if (prop.shapeLike) { const s = shapeOf(v.id, v.label); if (s) return { svg: shapePictogram(s, interior) }; }
  const o = prop.openingLike ? openingOf(v.id, v.label) : null;
  if (o) return { svg: openingPictogram(o, interior) };
  return {};
}

/** "+120.00" or "-10.00" next to a value: what choosing it would do to the unit total, as the tariff computes it. */
function DeltaBadge({ path, propId, valueId }) {
  const { priceDelta, summary, uiLang: lang } = useApp();
  const d = priceDelta(path, propId, valueId);
  if (d === null || d === undefined) return null;
  if (d === 'blocked') return <span className="delta-badge delta-badge--blocked" title={t('cfg.blocksTitle')}>{t('cfg.blocked')}</span>;
  if (/^-?0(\.0+)?$/.test(d)) return <span className="delta-badge delta-badge--free">{t('cfg.included')}</span>;
  const neg = d.startsWith('-');
  return <span className={`delta-badge ${neg ? 'delta-badge--down' : ''}`} title={t('cfg.deltaTitle', { d: formatDecimal(d, lang), cur: summary.currency ?? '' })}>{neg ? '' : '+'}{formatDecimal(d, lang)}</span>;
}

/** Why a value is greyed out or flagged by the dealer conditions (section 13.3), and which layer decided it. */
function RestrictionNote({ r }) {
  return <small className={`restrnote restrnote--${r.mode}`}><span className={`layerchip layerchip--${r.by}`}>{t(`layer.${r.by}`)}</span>{r.mode === 'block' ? t('restr.valueBlocked') : t('restr.valueWarned')}{r.text ? ` — ${r.text}` : ''}</small>;
}

function Tile({ v, prop, path, selected, disabled, onPick, interior, restriction }) {
  const { mediaSrc } = useApp();
  const vis = valueVisual(v, prop, mediaSrc, interior);
  const has = vis.src || vis.svg || vis.swatch;
  return (
    <button type="button" role="radio" aria-checked={selected} className={`opt-card${has ? '' : ' opt-card--flat'}${vis.swatch ? ' opt-card--swatch' : ''}`} aria-pressed={selected} disabled={disabled} onClick={onPick} title={restriction?.text ?? (disabled ? t('cfg.unavailable') : v.description ?? undefined)} data-restricted={restriction?.mode}>
      {has && <Thumb {...vis} label={v.label} className={vis.swatch ? 'thumb--swatch' : 'thumb--tile'} />}
      <span className="cap"><i className="radio" /><span className="txt">{v.label}</span></span>
      {restriction && <RestrictionNote r={restriction} />}
      {!selected && !disabled && <DeltaBadge path={path} propId={prop.id} valueId={v.id} />}
    </button>
  );
}

/** Many values: a button that opens a searchable list; colours open a swatch grid grouped by surcharge. */
function Picker({ prop, c, path, onPick, interior }) {
  const { mediaSrc, priceDelta, uiLang } = useApp();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const cur = c.options.find((o) => o.selected);
  const curVis = cur ? valueVisual(prop.values.find((v) => v.id === cur.id), prop, mediaSrc, interior) : {};
  const list = c.options.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()) || o.id.toLowerCase().includes(q.toLowerCase()));
  const swatches = c.options.length > 0 && c.options.every((o) => prop.values.find((v) => v.id === o.id)?.swatch);
  const pick = (id) => { onPick(id); setOpen(false); };
  let body;
  if (swatches) { // the colours of a tariff: those that cost nothing first, the others (surcharge) after
    const rows = list.map((o) => ({ o, v: prop.values.find((v) => v.id === o.id), d: open ? priceDelta(path, prop.id, o.id) : null }));
    const free = rows.filter((r) => r.o.selected || !r.d || /^-?0(\.0+)?$/.test(r.d));
    const extra = rows.filter((r) => !free.includes(r));
    const grid = (rs) => <div className="swatch-grid">{rs.map(({ o, v, d }) => (
      <button key={o.id} type="button" role="option" aria-selected={o.selected} disabled={o.disabled} className={`swatch-btn${o.selected ? ' is-selected' : ''}`} onClick={() => pick(o.id)} title={o.label}>
        <i style={{ background: v.swatch }} /><span>{o.label}</span>{d && d !== 'blocked' && !/^-?0(\.0+)?$/.test(d) && <small>{d.startsWith('-') ? '' : '+'}{formatDecimal(d, uiLang)}</small>}{d === 'blocked' && <small title={t('cfg.blocksTitle')}>{t('cfg.blocked')}</small>}
      </button>))}</div>;
    body = <>{free.length > 0 && <><p className="grid-title">{extra.length ? t('cfg.standard') : t('cfg.colours')}</p>{grid(free)}</>}{extra.length > 0 && <><p className="grid-title">{t('cfg.surcharge')}</p>{grid(extra)}</>}</>;
  } else {
    body = (
      <ul className="picklist" role="listbox" aria-label={prop.label}>
        {list.map((o) => {
          const vis = valueVisual(prop.values.find((v) => v.id === o.id), prop, mediaSrc, interior);
          return (
            <li key={o.id}>
              <button role="option" aria-selected={o.selected} disabled={o.disabled} className={`pick${o.selected ? ' is-selected' : ''}`} onClick={() => pick(o.id)}>
                {(vis.src || vis.svg || vis.swatch) ? <Thumb {...vis} label={o.label} className="thumb--mini" /> : <span className="thumb thumb--mini thumb--none" />}
                <span className="pick__text"><span>{o.label}</span><small className="mono">{o.id}</small>{o.restriction ? <RestrictionNote r={o.restriction} /> : o.disabled && <small className="pick__why">{t('cfg.unavailable')}</small>}</span>
                {o.selected && <Icon name="check" />}
              </button>
            </li>
          );
        })}
        {!list.length && <li className="pick__empty">{t('cfg.noValue', { q })}</li>}
      </ul>
    );
  }
  return (
    <>
      <button type="button" className="picker" disabled={c.disabled} onClick={() => { setQ(''); setOpen(true); }} aria-haspopup="dialog">
        {cur && (curVis.src || curVis.svg || curVis.swatch) && <Thumb {...curVis} label={cur.label} className="thumb--mini" />}
        <span className={cur ? '' : 'picker__none'}>{cur ? cur.label : t('cfg.choose')}</span>
        <Icon name="down" size={16} />
      </button>
      {open && (
        <Sheet title={prop.label} onClose={() => setOpen(false)} wide={swatches}>
          {c.options.length > 8 && <label className="search search--sheet"><Icon name="search" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('cfg.searchValues', { n: c.options.length })} aria-label={t('cfg.searchValuesLabel')} /></label>}
          {!prop.required && !q && <button className="pick" onClick={() => pick(null)} aria-selected={c.value === null}><span className="pick__none">{t('cfg.none')}</span>{c.value === null && <Icon name="check" />}</button>}
          {body}
        </Sheet>
      )}
    </>
  );
}

/** A number: a field with a stepper (− / +), its unit, and a slider when it has bounds. */
function NumberField({ prop, c, onSet, onReset }) {
  const [text, setText] = useState(c.value);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(c.value); setBad(false); }, [c.value]);
  const commit = (raw) => {
    if (raw.trim() === '') { setBad(false); return onReset(); }
    const n = parseNumber(raw);
    if (n === undefined) return setBad(true);
    setBad(false); if (String(n) !== String(c.value)) onSet(n);
  };
  useEffect(() => { if (text === c.value) return undefined; const t = setTimeout(() => commit(text), 350); return () => clearTimeout(t); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = c.step ?? (c.unit === 'MMT' ? 10 : 1);
  const bump = (dir) => {
    const cur = Number(c.value === '' ? (c.min ?? 0) : c.value);
    let n = Math.round((cur + dir * step) * 1e6) / 1e6;
    if (c.min !== null) n = Math.max(c.min, n);
    if (c.max !== null) n = Math.min(c.max, n);
    onSet(n);
  };
  const slider = c.min !== null && c.max !== null && c.max > c.min && (c.max - c.min) / step <= 20000;
  return (
    <div className="numfield">
      <div className={`numfield__box${bad ? ' is-error' : ''}`}>
        <button type="button" className="stepper" aria-label={t('cfg.decrease', { label: prop.label })} disabled={c.disabled} onClick={() => bump(-1)}>−</button>
        <input className="field field--num" inputMode="decimal" value={text} disabled={c.disabled} aria-invalid={bad} aria-label={prop.label}
          onChange={(e) => setText(e.target.value)} onBlur={() => commit(text)} onKeyDown={(e) => { if (e.key === 'Enter') commit(text); if (e.key === 'ArrowUp') { e.preventDefault(); bump(1); } if (e.key === 'ArrowDown') { e.preventDefault(); bump(-1); } }} />
        <button type="button" className="stepper" aria-label={t('cfg.increase', { label: prop.label })} disabled={c.disabled} onClick={() => bump(1)}>+</button>
        {c.unit && <span className="numfield__unit">{prettyUnit(c.unit)}</span>}
      </div>
      {slider && <input type="range" className="range" min={c.min} max={c.max} step={step} disabled={c.disabled} value={Number(c.value === '' ? c.min : c.value)} aria-label={t('cfg.slider', { label: prop.label })} onChange={(e) => setText(e.target.value)} />}
      {bad && <span className="hint hint--error">{t('cfg.notNumber')}</span>}
    </div>
  );
}

const Control = memo(function Control({ prop, c, path, onSet, onReset, interior }) {
  if (c.kind === 'boolean') return null; // drawn by Field as a card
  if (c.kind === 'number') return <NumberField prop={prop} c={c} onSet={onSet} onReset={onReset} />;
  if (c.kind === 'text') return <input className="field" value={c.value} maxLength={c.maxLength ?? undefined} disabled={c.disabled} aria-label={prop.label} onChange={(e) => onSet(e.target.value)} />;
  if (c.kind === 'select') return <Picker prop={prop} c={c} path={path} onPick={onSet} interior={interior} />;
  return (
    <div className="select-grid" role="radiogroup" aria-label={prop.label}>
      {c.options.map((o) => <Tile key={o.id} v={prop.values.find((v) => v.id === o.id)} prop={prop} path={path} selected={o.selected} disabled={o.disabled} restriction={o.restriction} onPick={() => onSet(o.id)} interior={interior} />)}
    </div>
  );
});

function Field({ node, prop, path, actions, changed, interior }) {
  const c = controlOf(prop);
  const p = useMemo(() => {
    if (prop.type !== 'choice') return prop;
    const half = Math.max(2, prop.values.length / 2);
    const words = /hinge|hand|swing|opening|leaf/i.test(`${prop.id} ${prop.label}`);
    return {
      ...prop,
      openingLike: prop.values.filter((v) => openingOf(v.id, v.label)?.opening).length >= half || (words && prop.values.length >= 2 && prop.values.every((v) => openingOf(v.id, v.label))),
      shapeLike: prop.values.filter((v) => shapeOf(v.id, v.label)).length >= half,
    };
  }, [prop]);
  const rejected = node.rejected.find((r) => r.property === prop.id);
  const msgs = node.messages.filter((m) => m.on === prop.id);
  const explicit = actions.has(path, prop.id);
  const locked = prop.origin === 'bound';
  const bool = c.kind === 'boolean';
  const cls = `field-row${changed ? ' is-changed' : ''}${prop.visible ? '' : ' is-hidden'}${msgs.some((m) => m.severity === 'error') || rejected ? ' has-error' : ''}${bool ? ' field-row--bool' : ''}`;
  const tags = (
    <span className="field-row__tags">
      {locked && <span className="tag tag--lock" title={t('cfg.byParent')}><Icon name="lock" size={12} />{t('cfg.setByParent')}</span>}
      {!locked && prop.visible && prop.origin === 'default' && <span className="tag">{t('cfg.default')}</span>}
      {!prop.visible && <span className="tag">{t('cfg.hidden')}</span>}
      {prop.stage === 'order' && <span className="tag">{t('cfg.orderStage')}</span>}
      {explicit && !locked && <button type="button" className="reset" onClick={() => actions.reset(path, prop.id)} title={t('cfg.resetTitle')}><Icon name="reset" size={13} />{t('cfg.reset')}</button>}
    </span>
  );
  return (
    <div className={cls} data-prop={prop.id}>
      {bool ? (
        <div className="boolcard" onClick={() => !c.disabled && actions.set(path, prop.id, !c.checked)}>
          <div className="boolcard__text"><span className="field-row__label">{prop.label}</span>{prop.description && <p className="field-row__desc">{prop.description}</p>}</div>
          {tags}
          <button type="button" role="switch" aria-checked={c.checked} aria-label={prop.label} disabled={c.disabled} className="switch" onClick={(e) => { e.stopPropagation(); actions.set(path, prop.id, !c.checked); }}><i /></button>
        </div>
      ) : (
        <>
          <div className="field-row__head">
            <label className="field-row__label">{prop.label}{prop.required && <b title={t('cfg.required')} aria-label={t('cfg.requiredLabel')}> *</b>}</label>
            {tags}
          </div>
          {prop.description && <p className="field-row__desc">{prop.description}</p>}
          <Control prop={p} c={c} path={path} interior={interior} onSet={(v) => actions.set(path, prop.id, v)} onReset={() => actions.reset(path, prop.id)} />
          {(prop.type === 'number' && (prop.min !== null || prop.max !== null)) && <span className="hint">{t('cfg.range', { min: prop.min ?? '…', max: prop.max ?? '…' })}{prop.unit ? ` ${prettyUnit(prop.unit)}` : ''}{prop.step ? t('cfg.step', { n: prop.step }) : ''}</span>}
        </>
      )}
      {c.restriction && <div className={`msg ${c.restriction.mode === 'block' ? 'msg--error' : 'msg--warn'} msg--restricted`}><Icon name="warn" size={15} /><span>{c.restriction.mode === 'block' ? t('restr.propBlocked') : t('restr.propWarned')}{c.restriction.text ? ` — ${c.restriction.text}` : ''}</span><span className={`layerchip layerchip--${c.restriction.by}`}>{t(`layer.${c.restriction.by}`)}</span></div>}
      {rejected && <div className="msg msg--error" role="alert"><Icon name="warn" size={15} /><span>{t('cfg.rejected', { v: JSON.stringify(rejected.value) })}</span></div>}
      {msgs.map((m, i) => <Message key={i} m={m} />)}
    </div>
  );
}

/** Is this group complete? Every visible required property has a value; and does it hold an error? */
function groupState(props, node) {
  const required = props.filter((p) => p.required && p.visible);
  const done = required.every((p) => p.value !== null && p.value !== '' && p.value !== undefined);
  const error = props.some((p) => node.rejected.some((r) => r.property === p.id) || node.messages.some((m) => m.on === p.id && m.severity === 'error'));
  return { done, error, touched: props.some((p) => p.origin === 'input') };
}

function Group({ gid, title, count, state, children }) {
  const [open, setOpen] = useState(true);
  return (
    <section className={`optgroup${open ? '' : ' is-closed'}`} id={`step-${gid}`}>
      <button type="button" className="optgroup__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={`stepmark${state.error ? ' is-error' : state.done ? ' is-done' : ''}`} aria-hidden="true">{state.error ? '!' : state.done ? <Icon name="check" size={13} /> : ''}</span>
        <span>{title}</span><em>{count}</em><Icon name="down" size={16} className="optgroup__chev" />
      </button>
      {open && <div className="optgroup__body">{children}</div>}
    </section>
  );
}

/** The steps of the product: its groups and components, with a tick when complete. A click scrolls to the step. */
function StepRail({ steps }) {
  const [active, setActive] = useState(steps[0]?.id);
  useEffect(() => {
    const f = () => {
      let cur = steps[0]?.id;
      for (const s of steps) { const el = document.getElementById(`step-${s.id}`); if (el && el.getBoundingClientRect().top < 190) cur = s.id; }
      setActive(cur);
    };
    f(); addEventListener('scroll', f, { passive: true });
    return () => removeEventListener('scroll', f);
  }, [steps]);
  if (steps.length < 2) return null;
  return (
    <nav className="steprail" aria-label={t('cfg.steps')}>
      {steps.map((s, i) => (
        <button key={s.id} className={`step${active === s.id ? ' is-active' : ''}${s.done ? ' is-done' : ''}${s.error ? ' is-error' : ''}`} onClick={() => document.getElementById(`step-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          <span className="step__dot">{s.error ? '!' : s.done ? <Icon name="check" size={12} /> : i + 1}</span><span className="step__label">{s.label}</span>
        </button>
      ))}
    </nav>
  );
}

export function ItemForm({ node, path, actions, changedProps, showHidden, depth = 0 }) {
  const interior = colourOf(node.visual?.interiorColor) ?? null;
  const buckets = new Map([[null, []]]);
  for (const g of node.groups) buckets.set(g.id, []);
  for (const p of node.properties) {
    if (!p.visible && !showHidden) continue;
    if (!buckets.has(p.group)) buckets.set(p.group, []);
    buckets.get(p.group).push(p);
  }
  const itemMsgs = node.messages.filter((m) => !m.on && (m.severity === 'error' || m.severity === 'warning')); // information stays in the summary
  return (
    <div className="itemform">
      {itemMsgs.map((m, i) => <Message key={i} m={m} />)}
      {[...buckets].map(([gid, props]) => {
        if (!props.length) return null;
        const fields = props.map((p) => <Field key={p.id} node={node} prop={p} path={path} actions={actions} changed={changedProps.has(`${path.join('.')}/${p.id}`)} interior={interior} />);
        return gid === null ? <div key="_" className="group-plain">{fields}</div> : <Group key={gid} gid={`${path.join('-')}${gid}`} title={node.groups.find((g) => g.id === gid)?.label ?? gid} count={props.length} state={groupState(props, node)}>{fields}</Group>;
      })}
      {node.components.map((c) => <ComponentBox key={c.id} c={c} path={path} actions={actions} changedProps={changedProps} showHidden={showHidden} depth={depth} />)}
      {node.ignored.length > 0 && <p className="hint">{t('cfg.ignored')}{node.ignored.map((x) => <code key={x}>{x} </code>)}</p>}
    </div>
  );
}

function ComponentBox({ c, path, actions, changedProps, showHidden, depth }) {
  const { mediaSrc } = useApp();
  const [pick, setPick] = useState(c.accepts[0]?.id);
  return (
    <section className={`subproduct subproduct--d${Math.min(depth, 2)}`} id={`step-${path.join('-')}${c.id}`}>
      <header className="subproduct__head">
        <Icon name="cube" size={18} />
        <h3>{c.label}</h3>
        {c.assembly && <span className="chip" title={t(`sum.assemblyTitle.${c.assembly}`)}>{t(`sum.assembly.${c.assembly}`)}</span>}
        {c.userPlaced ? <span className="chip">{t('cfg.count', { n: c.instances.length, max: c.max ?? '∞' })}</span> : <span className="chip">{c.instances.length ? t('cfg.addedByRule') : t('cfg.notPresent')}</span>}
      </header>
      {c.description && <p className="field-row__desc">{c.description}</p>}
      {c.instances.map((inst) => {
        const here = [...path, c.id, inst.inputIndex];
        return (
          <details key={inst.inputIndex} className="instance" open>
            <summary>
              <Thumb svg={productPictogram(inst.visual, 40)} src={inst.media && mediaSrc(inst.media.path)} label={inst.label} className="thumb--mini" />
              <span className="instance__name">{inst.label}</span><span className="mono instance__id">{inst.product}</span>
              {c.userPlaced && <button type="button" className="btn btn--ghost btn--sm" onClick={(e) => { e.preventDefault(); actions.remove(path, c.id, inst.inputIndex); }}>{t('cfg.remove')}</button>}
            </summary>
            <ItemForm node={inst} path={here} actions={actions} changedProps={changedProps} showHidden={showHidden} depth={depth + 1} />
          </details>
        );
      })}
      {c.userPlaced && (c.max === null || c.instances.length < c.max) && (
        <div className="subproduct__add">
          {c.accepts.length > 1 && <select className="field" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t('cfg.productToAdd', { label: c.label })}>{c.accepts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>}
          <button type="button" className="btn btn--ghost" onClick={() => actions.add(path, c.id, pick ?? c.accepts[0].id)}><Icon name="plus" size={16} />{t('cfg.add', { label: c.accepts.length === 1 ? c.accepts[0].label : c.label })}</button>
        </div>
      )}
    </section>
  );
}

/** The large live picture at the top: the product drawn from its visual, updated on every change (3D in the 3D build). */
// what the 3D plugin draws: the visual and the components, recursively
const drawable = (f) => ({ visual: f.visual ?? null, components: (f.components ?? []).map((c) => ({ id: c.id, instances: c.instances.map(drawable) })) });

function Hero({ form, visual, input }) {
  const { mediaSrc, capture3d } = useApp();
  const own = Array.isArray(form.media) ? imageOf(form.media) : form.media?.path ?? null; // the product's own picture
  const svg = productPictogram(visual, 120);
  // no 2D drawing for this family (car, bicycle, furniture...): a 3D capture of the configuration, redone after each change
  const [shot, setShot] = useState(null);
  const want = !own && visual && !hasPictogram(visual);
  const key = want ? JSON.stringify(drawable({ ...form, visual })) : '';
  useEffect(() => {
    if (!want) { setShot(null); return undefined; }
    let on = true;
    const timer = setTimeout(() => { Promise.resolve(capture3d?.(drawable({ ...form, visual }))).then((u) => { if (on && u) setShot(u); }); }, 250);
    return () => { on = false; clearTimeout(timer); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const dims = ['width', 'height', 'projection', 'depth'].map((k) => (visual?.[k] ? `${k === 'width' ? '↔' : k === 'height' ? '↕' : '⇲'} ${visual[k]} mm` : null)).filter(Boolean);
  return (
    <header className="hero">
      <div className="hero__stage">
        {own ? <img src={mediaSrc(own)} alt="" /> : shot ? <img className="hero__shot" src={shot} alt={form.label} /> : svg ? <span key={svg.length + (visual?.width ?? 0)} className="hero__svg" dangerouslySetInnerHTML={{ __html: svg }} /> : <span className="thumb__ph">{form.label.slice(0, 2).toUpperCase()}</span>}
        {dims.length > 0 && <span className="hero__dims mono">{dims.join('   ')}</span>}
      </div>
      <div className="hero__text">
        <h1>{form.label} <Star id={form.product} label={form.label} /></h1>
        <p className="mono product-head__id">{form.product}{form.visualType ? ` · ${form.visualType}` : ''}</p>
        {form.description && <p className="product-head__desc">{form.description}</p>}
      </div>
    </header>
  );
}

export function Configurator({ form, visual, result, plugin3d, input, actions, changedProps, showHidden, setShowHidden, onBack, crumbs }) {
  const steps = useMemo(() => {
    const out = [];
    const bucket = new Map();
    for (const p of form.properties) if (p.visible) { const k = p.group ?? null; if (!bucket.has(k)) bucket.set(k, []); bucket.get(k).push(p); }
    for (const g of form.groups) if (bucket.has(g.id)) out.push({ id: g.id, label: g.label, ...groupState(bucket.get(g.id), form) });
    for (const c of form.components) out.push({ id: c.id, label: c.label, done: c.instances.length > 0 || !c.userPlaced, error: false });
    return out;
  }, [form]);
  return (
    <div className="configurator">
      <nav className="crumbs" aria-label={t('crumbs.label')}>
        <button onClick={onBack}><Icon name="list" size={14} />{t('crumbs.catalogue')}</button>
        {crumbs.map((c) => <span key={c.id}><Icon name="chevron" size={13} /><button onClick={c.go}>{c.label}</button></span>)}
        <span><Icon name="chevron" size={13} /><span aria-current="page">{form.label}</span></span>
      </nav>
      <Hero form={form} visual={visual} input={input} />
      {plugin3d && (plugin3d.supports?.(result) !== false ? <View3D plugin={plugin3d} result={result} /> : <p className="msg view3d__na"><Icon name="cube" size={16} />{t('3d.na')}</p>)}
      <div className="product-opts">
        <label className="mini"><span>{t('cfg.quantity')}</span><input className="field field--sm" inputMode="numeric" value={input.quantity ?? 1} onChange={(e) => { const n = parseNumber(e.target.value); if (n !== undefined && n > 0) actions.top({ quantity: n }); }} /></label>
        <label className="mini"><span>{t('cfg.stage')}</span>
          <select className="field field--sm" value={input.stage ?? 'quote'} onChange={(e) => actions.top({ stage: e.target.value })}><option value="quote">{t('cfg.stageQuote')}</option><option value="order">{t('cfg.stageOrder')}</option></select></label>
        <label className="mini mini--check"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /><span>{t('cfg.showHidden')}</span></label>
      </div>
      <StepRail steps={steps} />
      <ItemForm node={form} path={[]} actions={actions} changedProps={changedProps} showHidden={showHidden} />
    </div>
  );
}
