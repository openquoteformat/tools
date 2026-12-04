import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { Thumb, Empty, Money, useApp } from './common.jsx';
import { imageOf } from '../model.js';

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
    <button className={`pcard${p.mode === 'block' ? ' is-blocked' : ''}`} data-card onClick={() => onPick(p.id)}>
      <Thumb src={img ? mediaSrc(img) : shot} svg={shot ? null : pict} label={p.label} className="thumb--card" alt="" />
      <span className="pcard__text">
        <strong>{p.label}</strong>
        <span className="mono pcard__id">{p.id}</span>
        {desc && <span className="pcard__desc">{desc}</span>}
        <span className="pcard__badges">
          {from?.options > 0 && <span className="chip chip--plain">{from.options} options</span>}
          {from?.components > 0 && <span className="chip chip--plain">+ {from.components} sub-product{from.components === 1 ? '' : 's'}</span>}
          {via && <span className="chip chip--via"><Icon name="search" size={12} />{via}</span>}
          {p.mode === 'block' && <span className="chip chip--warn">Not orderable in this market</span>}
          {p.mode === 'warn' && <span className="chip chip--warn">Warning in this market</span>}
        </span>
      </span>
      <span className="pcard__price">
        {from?.total && from.status === 'ok' ? <><small>from</small><strong><Money value={from.total} plain /></strong></> : <small>{from?.status === 'on-request' ? 'price on request' : from?.status === 'blocked' ? 'not available' : ''}</small>}
        <span className="pcard__go">Configure <Icon name="chevron" size={14} /></span>
      </span>
    </button>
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
        <span className="rcard__meta">{r.ranges.length ? `${r.ranges.length} range${r.ranges.length === 1 ? '' : 's'} · ` : ''}{n} product{n === 1 ? '' : 's'}</span>
        {r.description && <span className="pcard__desc">{r.description}</span>}
        {r.mode === 'block' && <span className="chip chip--warn">Not orderable in this market</span>}
      </span>
      <Icon name="chevron" className="rcard__go" />
    </button>
  );
}

export function Tree({ ranges, path, setPath, unranged, onPick, current }) {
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
            {r.products.map((p) => <li key={p.id}><button className={`tree__item tree__item--product${current === p.id ? ' is-active' : ''}`} onClick={() => onPick(p.id)}><span>{p.label}</span></button></li>)}
          </ul>
        )}
      </li>
    );
  });
  return (
    <nav className="tree" aria-label="Ranges">
      <button className={`tree__item tree__item--root${path.length === 0 ? ' is-active' : ''}`} onClick={() => setPath([])}><Icon name="list" size={15} /><span>All products</span></button>
      <ul>{walk(ranges, [])}{unranged.length > 0 && unranged.map((p) => <li key={p.id}><button className={`tree__item tree__item--product${current === p.id ? ' is-active' : ''}`} onClick={() => onPick(p.id)}><span>{p.label}</span></button></li>)}</ul>
    </nav>
  );
}

export function Catalogue({ catalogue, path, setPath, query, setQuery, results, onPick, unranged }) {
  const { summary } = useApp();
  const { node, trail } = useMemo(() => find(catalogue.ranges, path), [catalogue, path]);
  const grid = useGridKeys();
  const inRanges = new Set();
  const collect = (rs) => rs.forEach((r) => { r.products.forEach((p) => inRanges.add(p.id)); collect(r.ranges); });
  collect(catalogue.ranges);
  const free = catalogue.products.filter((p) => !inRanges.has(p.id));
  const atRoot = path.length === 0;
  return (
    <div className="catalogue">
      <div className="catalogue__bar">
        <label className="search">
          <Icon name="search" />
          <input type="search" id="catalogue-search" placeholder="Search products and options   ( / )" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search products and options" />
          {query && <button className="icon-btn" onClick={() => setQuery('')} aria-label="Clear search"><Icon name="x" size={16} /></button>}
        </label>
        <nav className="crumbs" aria-label="Breadcrumb">
          <button onClick={() => setPath([])} disabled={atRoot && !query}>Catalogue</button>
          {trail.map((r, i) => <span key={r.id}><Icon name="chevron" size={13} /><button onClick={() => setPath(path.slice(0, i + 1))} aria-current={i === trail.length - 1}>{r.label}</button></span>)}
        </nav>
      </div>
      {query.trim() ? (
        results.length ? (
          <div className="grid" ref={grid.ref} onKeyDown={grid.onKeyDown}>
            <p className="grid__title">{results.length} product{results.length === 1 ? '' : 's'} match “{query.trim()}”</p>
            {results.map((p) => <ProductCard key={p.id} p={p} via={p.via} onPick={onPick} />)}
          </div>
        ) : <Empty title="Nothing matches">No product, option or value contains “{query.trim()}”. Try fewer words.</Empty>
      ) : (
        <div className="grid" ref={grid.ref} onKeyDown={grid.onKeyDown}>
          {node.description && !atRoot && <p className="grid__intro">{node.description}</p>}
          {(atRoot ? catalogue.ranges : node.ranges).map((r) => <RangeCard key={r.id} r={r} onOpen={(id) => setPath([...path, id])} />)}
          {(atRoot ? free : node.products).map((p) => <ProductCard key={p.id} p={p} onPick={onPick} />)}
          {!(atRoot ? catalogue.ranges.length + free.length : node.ranges.length + node.products.length) && <Empty icon="folder" title="Nothing here">This tariff has no product for the selected market.</Empty>}
        </div>
      )}
    </div>
  );
}
