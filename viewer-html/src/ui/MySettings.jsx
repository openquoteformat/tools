import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { Sheet, downloadText, useApp } from './common.jsx';
import { keyOf } from '../edition.js';
import { t, tp } from '../i18n.js';

/** The star of a product: a favourite is shown first here, and printed when the dealer prints its favourites. */
export function Star({ id, label, className = '' }) {
  const { mine } = useApp(), on = mine.marks.favorites.has(id);
  if (mine.locked('marks')) return on ? <span className={`star is-on ${className}`} title={t('my.favorite')}><Icon name="star" size={18} /></span> : null;
  return <button type="button" className={`star${on ? ' is-on' : ''} ${className}`} aria-pressed={on} aria-label={t('my.favoriteOf', { name: label })} title={on ? t('my.unfavorite') : t('my.favorite')} onClick={() => mine.toggle(id, 'favorite')}><Icon name="star" size={18} /></button>;
}

/** A name, kept while it is typed (a short pause, or when the field goes away): closing the panel loses nothing. */
function NameField({ k, original }) {
  const { mine, lang } = useApp(), own = mine.edition.names?.[lang]?.[k] ?? '', [text, setText] = useState(own), pending = useRef(null);
  const keep = () => { const p = pending.current; pending.current = null; if (p) { clearTimeout(p.timer); mine.rename(p.lang, k, p.text); } };
  const last = useRef(keep); last.current = keep;
  useEffect(() => { if (!pending.current) setText(own); }, [own]);
  useEffect(() => () => last.current(), []);
  const type = (v) => { setText(v); clearTimeout(pending.current?.timer); pending.current = { lang, text: v, timer: setTimeout(() => last.current(), 400) }; };
  return <input className="field field--name" value={text} placeholder={original} aria-label={t('my.nameOf', { name: original })} disabled={mine.locked('names')} onChange={(e) => type(e.target.value)} onBlur={keep} />;
}

/** The dealer's own choices: favourites, what is printed, names, and the one file that holds them (Part 5). */
export function MySettings({ onClose, ranges, products, title, onFile }) {
  const { mine, lang } = useApp(), file = useRef(null), e = mine.edition, content = e.print?.content ?? 'all', inRanges = new Set();
  const row = (p) => { inRanges.add(p.id); return (
    <li key={p.id} className="myrow"><Star id={p.id} label={p.label} />
      <label className="myrow__print" title={t('my.printTitle')}><input type="checkbox" checked={mine.marks.marked.has(p.id)} disabled={mine.locked('marks')} onChange={() => mine.toggle(p.id, 'print')} /><span>{t('my.print')}</span></label>
      <NameField k={keyOf.product(p.id)} original={p.label} /></li>); };
  const range = (r) => <li key={r.id} className="mygroup"><div className="mygroup__head"><Icon name="folder" size={15} /><NameField k={keyOf.range(r.id)} original={r.label} /></div><ul>{r.ranges.map(range)}{r.products.map(row)}</ul></li>;
  const tree = ranges.map(range), rest = products.filter((p) => !inRanges.has(p.id));
  return (
    <Sheet title={t('my.title')} onClose={onClose} wide>
      <div className="mine">
        <p className="hint">{t('my.hint')}</p>
        <div className="openmenu__row">
          <button className="btn" onClick={() => downloadText('dealer-settings.json', JSON.stringify(mine.settings, null, 2))}><Icon name="download" size={16} />{t('my.save')}</button>
          <button className="btn btn--ghost" onClick={() => file.current.click()}><Icon name="upload" size={16} />{t('my.load')}</button>
          <input ref={file} type="file" hidden accept=".json" onChange={(ev) => { const f = ev.target.files[0]; ev.target.value = ''; if (f) onFile(f); }} />
        </div>
        {mine.settings.conditions && <p className="hint">{t('my.private')}</p>}
        <fieldset className="mine__print" disabled={mine.locked('print') || mine.locked('print.content')}><legend>{t('my.printWhat')}</legend>
          {['all', 'favorites', 'marked'].map((v) => <label key={v}><input type="radio" name="my-content" checked={content === v} onChange={() => mine.printContent(v)} />{t(`my.content.${v}`)}{v === 'favorites' ? ` (${mine.marks.favorites.size})` : v === 'marked' ? ` (${mine.marks.marked.size})` : ''}</label>)}
        </fieldset>
        <h3>{t('my.names', { lang })}</h3><p className="hint">{t('my.namesHint')}</p>
        {(e.locked ?? []).length > 0 && <p className="hint"><Icon name="lock" size={14} /> {tp('my.locked', e.locked.length)}</p>}
        <div className="mygroup__head"><Icon name="tag" size={15} /><NameField k={keyOf.tariff()} original={title} /></div>
        <ul className="mylist">{tree}{rest.map(row)}</ul>
      </div>
    </Sheet>
  );
}
