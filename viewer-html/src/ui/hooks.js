import { useEffect, useRef, useState } from 'react';
import { tweenAt } from './tween.js';

export function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function useMedia(query) {
  const [m, setM] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, [query]);
  return m;
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A number that eases from its previous value to the new one; `text` is always the exact final text once settled. */
export function useTween(target, ms = 320) {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  const last = useRef(target); // the value really on screen, where an interrupted tween restarts from
  useEffect(() => {
    const a = Number(from.current), b = Number(target);
    if (reduced() || !Number.isFinite(a) || !Number.isFinite(b) || a === b) { from.current = last.current = target; setShown(target); return undefined; }
    let raf;
    const t0 = performance.now();
    const step = (t) => {
      if (t - t0 < ms) { last.current = String(tweenAt(a, b, t - t0, ms).toFixed(2)); setShown(last.current); raf = requestAnimationFrame(step); }
      else { from.current = last.current = target; setShown(target); }
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = last.current; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  return shown;
}

/** Close on Escape. */
export function useEscape(fn, on = true) {
  useEffect(() => {
    if (!on) return undefined;
    const f = (e) => { if (e.key === 'Escape') fn(); };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [fn, on]);
}
