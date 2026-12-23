import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { Thumb, Empty, Money, useApp } from './common.jsx';
import { imageOf } from '../model.js';
import { Star } from './MySettings.jsx';
import { t, tp } from '../i18n.js';

const count = (r) => r.products.length + r.ranges.reduce((a, x) => a + count(x), 0);
const find = (ranges, path) => { let cur = { ranges, products: [], label: null }; const trail = []; for (const id of path) { const n = cur.ranges.find((r) => r.id === id); if (!n) break; trail.push(n); cur = n; } return { node: cur, trail }; };

/** Roving arrow-key focus between the cards of a grid. */
function useGridKeys() {
  const ref = useRef(null);
  const onKeyDown = (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = [...ref.current.querySelectorAll('[data-card]')];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    let j = i;
    if (e.key === 'ArrowRight') j = i + 1; else if (e.key === 'ArrowLeft') j = i - 1; else if (e.key === 'Home') j = 0; else if (e.key === 'End') j = items.length - 1;
    else { // up and down: the card whose centre is nearest in the next row
      const r = items[i].getBoundingClientRect(), dir = e.key === 'ArrowDown' ? 1 : -1;
      let best = null;
      items.forEach((it, k) => { const b = it.getBoundingClientRect(); const dy = (b.top - r.top) * dir; if (dy > 4) { const d = dy * 4 + Math.abs(b.left - r.left); if (!best || d < best.d) best = { k, d }; } });
      if (best) j = best.k;
    }
    items[Math.max(0, Math.min(items.length - 1, j))]?.focus();
  };
  return { ref, onKeyDown };
}

function ProductCard({ p, onPick, via }) {
  const { tariff, summary, lang, mediaSrc, pictogram, describeProduct, thumb3d, fromPrice } = useApp();
  const raw = tariff.document.products[p.id];
  const img = imageOf(raw?.media);
  const pict = img ? null : pictogram(p.id);
  const desc = describeProduct(p.id);
  const from = fromPrice(p.id);
  const [shot, setShot] = useState(null);
  useEffect(() => { let on = true; if (!img) Promise.resolve(thumb3d(p.id)).then((u) => { if (on && u) setShot(u); }); return () => { on = false; }; }, [p.id, img, thumb3d]);
  return (
    <div className="pcard-wrap">
    <button className={`pcard${p.mode === 'block' ? ' is-blocked' : ''}`} data-card onClick={() => onPick(p.id)}>
      <Thumb src={img ? mediaSrc(img) : shot} svg={shot ? null : pict} label={p.label} className="thumb--card" alt="" />
      <span className="pcard__text">
        <strong>{p.label}</strong>
        <span className="mono pcard__id">{p.id}</span>
        {desc && <span className="pcard__desc">{desc}</span>}
        <span className="pcard__badges">
          {from?.options > 0 && <span className="chip chip--plain">{tp('cat.options', from.options)}</span>}
          {from?.components > 0 && <span className="chip chip--plain">{tp('cat.sub', from.components)}</span>}
          {via && <span className="chip chip--via"><Icon name="search" size={12} />{via}</span>}
          {p.mode === 'block' && <span className="chip chip--warn">{t('cat.notOrderable')}</span>}
          {p.mode === 'warn' && <span className="chip chip--warn">{p.restriction ? t('cat.warnRestricted') : t('cat.warnMarket')}</span>}
          {p.restriction && <span className={`layerchip layerchip--${p.restriction.by}`}>{t(`layer.${p.restriction.by}`)}</span>}
        </span>
        {p.restriction?.text && <span className="pcard__why">{p.restriction.text}</span>}
      </span>
      <span className="pcard__price">
        {from?.total && from.status === 'ok' ? <><small>{t('cat.from')}</small><strong><Money value={from.total} plain /></strong></> : <small>{from?.status === 'on-request' ? t('cat.onRequest') : from?.status === 'blocked' ? t('cat.unavailable') : ''}</small>}
        <span className="pcard__go">{t('cat.configure')} <Icon name="chevron" size={14} /></span>
      </span>
    </button>
    <Star id={p.id} label={p.label} className="star--card" />
    </div>
  );
}

const firstProduct = (r) => r.products[0]?.id ?? r.ranges.map(firstProduct).find(Boolean) ?? null;

function RangeCard({ r, onOpen }) {
  const { tariff, mediaSrc, rangeIdx, pictogram } = useApp();
  const raw = rangeIdx.get(r.id);
  const img = imageOf(raw?.media);
  const n = count(r);
  return (
    <button className="rcard" data-card onClick={() => onOpen(r.id)}>
      <Thumb src={img && mediaSrc(img)} svg={img ? null : pictogram(firstProduct(r))} label={r.label} className="thumb--range" />
      <span className="rcard__text">
        <strong>{r.label}</strong>
        <span className="rcard__meta">{r.ranges.length ? tp('cat.ranges', r.ranges.length) : ''}{tp('cat.products', n)}</span>
        {r.description && <span className="pcard__desc">{r.description}</span>}
        {r.mode === 'block' && <span className="chip chip--warn">{t('cat.notOrderable')}</span>}
        {r.restriction && <span className={`layerchip layerchip--${r.restriction.by}`}>{t(`layer.${r.restriction.by}`)}</span>}
        {r.restriction?.text && <span className="pcard__why">{r.restriction.text}</span>}
      </span>
      <Icon name="chevron" className="rcard__go" />
    </button>
  );
}

export function Tree({ ranges, path, setPath, unranged, onPick, current }) {
  const { mine } = useApp();
  const walk = (list, prefix) => list.map((r) => {
    const here = [...prefix, r.id];
    const open = path.length >= here.length && here.every((x, i) => path[i] === x);
    const active = path.length === here.length && open;
    return (
      <li key={r.id}>
        <button className={`tree__item${active ? ' is-active' : ''}`} aria-current={active} onClick={() => setPath(here)}>
          <Icon name="chevron" size={14} className={`tree__chev${open ? ' is-open' : ''}`} />
          <span>{r.label}</span><em>{count(r)}</em>
        </button>
        {open && (r.ranges.length > 0 || r.products.length > 0) && (
          <ul>
            {walk(r.ranges, here)}
            {r.products.map((p) => <li key={p.id}><button className={`tree__item tree__item--product${current === p.id ? ' is-active' : ''}`} onClick={() => onPick(p.id)}><span>{p.label}</span>{mine.marks.favorites.has(p.id) && <Icon name="star" size={13} className="tree__star" />}</button></li>)}
          </ul>
        )}
      </li>
    );
  });
  return (
    <nav className="tree" aria-label={t('cat.rangesNav')}>
      <button className={`tree__item tree__item--root${path.length === 0 ? ' is-active' : ''}`} onClick={() => setPath([])}><Icon name="list" size={15} /><span>{t('cat.all')}</span></button>
      <ul>{walk(ranges, [])}{unranged.length > 0 && unranged.map((p) => <li key={p.id}><button className={`tree__item tree__item--product${current === p.id ? ' is-active' : ''}`} onClick={() => onPick(p.id)}><span>{p.label}</span></button></li>)}</ul>
    </nav>
  );
}

export function Catalogue({ catalogue, path, setPath, query, setQuery, results, onPick, unranged }) {
  const { mine } = useApp();
  const { node, trail } = useMemo(() => find(catalogue.ranges, path), [catalogue, path]);
  const grid = useGridKeys();
  const inRanges = new Set();
  const collect = (rs) => rs.forEach((r) => { r.products.forEach((p) => inRanges.add(p.id)); collect(r.ranges); });
  collect(catalogue.ranges);
  const free = catalogue.products.filter((p) => !inRanges.has(p.id));
  const atRoot = path.length === 0;
  // the favourites of the dealer come first: all of them at the root, those of a range in the range
  const favourites = catalogue.products.filter((p) => mine.marks.favorites.has(p.id)), first = (l) => [...l.filter((p) => mine.marks.favorites.has(p.id)), ...l.filter((p) => !mine.marks.favorites.has(p.id))];
  return (
    <div className="catalogue">
      <div className="catalogue__bar">
        <label className="search">
          <Icon name="search" />
          <input type="search" id="catalogue-search" placeholder={t('cat.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('cat.search')} />
          {query && <button className="icon-btn" onClick={() => setQuery('')} aria-label={t('cat.clear')}><Icon name="x" size={16} /></button>}
        </label>
        <nav className="crumbs" aria-label={t('crumbs.label')}>
          <button onClick={() => setPath([])} disabled={atRoot && !query}>{t('crumbs.catalogue')}</button>
          {trail.map((r, i) => <span key={r.id}><Icon name="chevron" size={13} /><button onClick={() => setPath(path.slice(0, i + 1))} aria-current={i === trail.length - 1}>{r.label}</button></span>)}
        </nav>
      </div>
      {query.trim() ? (
        results.length ? (
          <div className="grid" ref={grid.ref} onKeyDown={grid.onKeyDown}>
            <p className="grid__title">{tp('cat.match', results.length, { q: query.trim() })}</p>
            {results.map((p) => <ProductCard key={p.id} p={p} via={p.via} onPick={onPick} />)}
          </div>
        ) : <Empty title={t('cat.nothingMatches')}>{t('cat.nothingMatchesBody', { q: query.trim() })}</Empty>
      ) : (
        <div className="grid" ref={grid.ref} onKeyDown={grid.onKeyDown}>
          {node.description && !atRoot && <p className="grid__intro">{node.description}</p>}
          {atRoot && favourites.length > 0 && <><p className="grid__title grid__title--fav"><Icon name="star" size={16} />{tp('my.favorites', favourites.length)}</p>{favourites.map((p) => <ProductCard key={`f-${p.id}`} p={p} onPick={onPick} />)}<p className="grid__title">{t('my.everything')}</p></>}
          {(atRoot ? catalogue.ranges : node.ranges).map((r) => <RangeCard key={r.id} r={r} onOpen={(id) => setPath([...path, id])} />)}
          {first(atRoot ? free : node.products).map((p) => <ProductCard key={p.id} p={p} onPick={onPick} />)}
          {!(atRoot ? catalogue.ranges.length + free.length : node.ranges.length + node.products.length) && <Empty icon="folder" title={t('cat.nothingHere')}>{t('cat.nothingHereBody')}</Empty>}
        </div>
      )}
    </div>
  );
}
