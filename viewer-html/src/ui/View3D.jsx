import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { Seg } from './common.jsx';
import { t } from '../i18n.js';

/**
 * The optional 3D plugin (contract: `{ supports(item), mount(element, item, opts) -> { update(item), setView(v), dispose() },
 * thumbnail(item, { width, height }) -> Promise<dataURL> }`). The viewer works without it; with it, a 3D panel follows the configuration.
 */
export function resolvePlugin3d(given) {
  if (given) return given;
  const g = globalThis.OQF3D;
  if (!g) return null;
  try { return typeof g.create3DPlugin === 'function' ? g.create3DPlugin() : g; } catch { return null; }
}

export function View3D({ plugin, result }) {
  const el = useRef(null);
  const inst = useRef(null);
  const [view, setView] = useState('exterior');
  const [open, setOpen] = useState(true);
  const [failed, setFailed] = useState(null);
  useEffect(() => {
    if (!open || !el.current) return undefined;
    try { inst.current = plugin.mount(el.current, result, { view }); setFailed(null); } catch (e) { setFailed(e.message); }
    return () => { try { inst.current?.dispose?.(); } catch { /* already gone */ } inst.current = null; };
  }, [plugin, open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { inst.current?.update?.(result); } catch { /* the plugin shows its own problem */ } }, [result]);
  useEffect(() => { try { inst.current?.setView?.(view); } catch { /* */ } }, [view]);
  return (
    <section className="view3d">
      <header className="view3d__head">
        <button className="view3d__toggle" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="cube" size={16} />{t('3d.title')}<Icon name="down" size={15} className="optgroup__chev" /></button>
        {open && <Seg label={t('3d.side')} value={view} onChange={setView} options={[['exterior', t('3d.exterior')], ['interior', t('3d.interior')]]} />}
      </header>
      {open && (failed ? <p className="msg msg--warn">{t('3d.failed', { m: failed })}</p> : <div className="view3d__stage" ref={el} />)}
    </section>
  );
}
