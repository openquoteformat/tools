import { Component, createContext, useContext, useEffect, useRef } from 'react';
import { Icon } from './icons.jsx';
import { formatMoney, formatDecimal } from '../format.js';
import { useEscape, useTween } from './hooks.js';
import { t } from '../i18n.js';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

/** An amount with its currency; `big` animates between values. */
export function Money({ value, big = false, plain = false }) {
  const { summary, uiLang: lang } = useApp();
  const shown = useTween(value ?? '');
  const text = formatMoney(big ? shown : value, summary?.currency, lang);
  return <span className={`money${big ? ' money--big' : ''}`} data-exact={value ?? ''}>{plain ? text : text}</span>;
}
export const Num = ({ value }) => formatDecimal(value, useApp().uiLang);

export function StatusBadge({ status }) {
  const label = ['ok', 'on-request', 'blocked'].includes(status) ? t(`status.${status}`) : status;
  return <span className={`badge badge--${status}`}><i />{label}</span>;
}

/** An image, a pictogram (SVG markup), a colour swatch, or a quiet placeholder with the initials. */
export function Thumb({ src, svg, swatch, label = '', className = '', alt = '' }) {
  const initials = String(label).replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <span className={`thumb ${className}`}>
      {src ? <img src={src} alt={alt} loading="lazy" /> : svg ? <span className="thumb__svg" dangerouslySetInnerHTML={{ __html: svg }} /> : swatch ? <span className="thumb__swatch" style={{ background: swatch }} /> : <span className="thumb__ph" aria-hidden="true">{initials || <Icon name="cube" size={22} />}</span>}
    </span>
  );
}

/** Choice list container: a bottom sheet on a phone, a centred dialog with a mouse (CSS decides). */
export function Sheet({ title, onClose, children, wide = false }) {
  const ref = useRef(null);
  useEscape(onClose);
  useEffect(() => {
    const prev = document.activeElement;
    document.body.classList.add('no-scroll');
    ref.current?.querySelector('input,button,[tabindex]')?.focus({ preventScroll: true });
    return () => { document.body.classList.remove('no-scroll'); prev?.focus?.(); };
  }, []);
  return (
    <div className="sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`sheet${wide ? ' sheet--wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="sheet__grab" aria-hidden="true" />
        <div className="sheet__head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label={t('common.close')}><Icon name="x" /></button></div>
        <div className="sheet__body">{children}</div>
      </div>
    </div>
  );
}

export function Switch({ checked, disabled, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="switch" onClick={() => onChange(!checked)}><i /></button>
  );
}

export function Seg({ options, value, onChange, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

export function Empty({ icon = 'search', title, children }) {
  return <div className="empty"><Icon name={icon} size={30} /><h3>{title}</h3>{children && <p>{children}</p>}</div>;
}

export function Copy({ text, label = t('common.copy'), done = t('common.copied'), className = 'btn btn--ghost btn--sm' }) {
  const ref = useRef(null);
  return (
    <button className={className} ref={ref} onClick={async () => {
      try { await navigator.clipboard.writeText(text); } catch { const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
      const b = ref.current; if (b) { b.dataset.done = '1'; b.querySelector('span').textContent = done; setTimeout(() => { b.dataset.done = ''; b.querySelector('span').textContent = label; }, 1300); }
    }}><Icon name="copy" size={15} /><span>{label}</span></button>
  );
}

export function downloadText(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Catches an error of the part of the page below it and shows it instead of a blank screen. */
export class Boundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { this.props.onError?.(error, this.props.context); }
  componentDidUpdate(prev) { if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="alert alert--error" role="alert">
        <Icon name="warn" />
        <div><strong>{t('boundary.stopped', { context: this.props.context ? t('boundary.while', { context: this.props.context }) : '' })}</strong><br />{this.state.error.message}<br /><small>{t('boundary.rest')}</small></div>
      </div>
    );
  }
}
