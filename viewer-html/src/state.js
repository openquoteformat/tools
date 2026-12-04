// The URL hash: which example, product, language, market and values are shown, so a view can be shared or restored.
//   #example=window&product=pvc_1&lang=fr-BE&market=BE&q=2&v.width=1500&c.left_screen.0=screen_zip&v.left_screen.0.width=900
import { parseNumber } from './controls.js';

const scalar = (v) => (v === 'true' ? true : v === 'false' ? false : parseNumber(v) ?? v);

function walk(prefix, node, out) {
  for (const [k, v] of Object.entries(node.values ?? {})) out.push([`v.${prefix}${k}`, String(v)]);
  for (const [cid, list] of Object.entries(node.components ?? {})) {
    list.forEach((inst, i) => {
      if (inst?.product) out.push([`c.${prefix}${cid}.${i}`, inst.product]);
      walk(`${prefix}${cid}.${i}.`, inst ?? {}, out);
    });
  }
}

/** @param {{ example?: string, url?: string, variant?: string, input?: object }} s */
export function encodeState(s) {
  const p = [];
  if (s.example) p.push(['example', s.example]);
  if (s.url) p.push(['url', s.url]);
  const i = s.input;
  if (i) {
    p.push(['product', i.product]);
    if (i.language) p.push(['lang', i.language]);
    if (i.market) p.push(['market', i.market]);
    if (i.stage && i.stage !== 'quote') p.push(['stage', i.stage]);
    if (i.quantity && String(i.quantity) !== '1') p.push(['q', String(i.quantity)]);
    walk('', i, p);
  }
  if (s.variant && s.variant !== 'default') p.push(['variant', s.variant]);
  if (s.view && s.view !== 'catalogue') p.push(['view', s.view]);
  return p.map(([k, v]) => `${encodeURIComponent(k).replace(/%2E/g, '.')}=${encodeURIComponent(v)}`).join('&');
}

/** @returns {{ example?: string, url?: string, variant?: string, input?: object }} */
export function decodeState(hash) {
  const q = new URLSearchParams(hash.replace(/^[#?]/, ''));
  const out = {};
  if (q.get('example')) out.example = q.get('example');
  if (q.get('url')) out.url = q.get('url');
  if (q.get('variant')) out.variant = q.get('variant');
  if (q.get('view')) out.view = q.get('view');
  if (q.get('product')) {
    const input = { product: q.get('product'), stage: q.get('stage') ?? 'quote', quantity: q.get('q') ? scalar(q.get('q')) : 1, values: {}, components: {} };
    if (q.get('lang')) input.language = q.get('lang');
    if (q.get('market')) input.market = q.get('market');
    const at = (segs) => { // the node of [comp, idx, comp, idx...]
      let n = input;
      for (let i = 0; i < segs.length; i += 2) {
        const list = ((n.components ??= {})[segs[i]] ??= []);
        n = list[Number(segs[i + 1])] ??= { values: {} };
      }
      return n;
    };
    for (const [k, v] of q) {
      if (k.startsWith('c.')) { const segs = k.slice(2).split('.'); const idx = segs.pop(); const cid = segs.pop(); at(segs); const list = at(segs).components ??= {}; (list[cid] ??= [])[Number(idx)] = { ...(list[cid]?.[Number(idx)] ?? {}), product: v, values: list[cid]?.[Number(idx)]?.values ?? {} }; }
    }
    for (const [k, v] of q) {
      if (!k.startsWith('v.')) continue;
      const segs = k.slice(2).split('.');
      const prop = segs.pop();
      (at(segs).values ??= {})[prop] = scalar(v);
    }
    out.input = input;
  }
  return out;
}
