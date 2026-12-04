// A swatch colour for a choice value, when the tariff carries colour data: a hex or RAL number in the value's own members,
// its `data` (a table row), or a "RAL 7016" in its label or id. Otherwise null: the page draws a neutral tile.

// RAL Classic colours often used for joinery, shutters and gates (approximate sRGB values, for display only).
const RAL = {
  1013: '#e3d9c6', 1015: '#e6d2b5', 1019: '#a48f7a', 3000: '#a72920', 3003: '#8d1d2c', 3004: '#6c1c24', 5003: '#1d3461', 5010: '#0e4c8a', 5014: '#6d839a',
  6005: '#2f4538', 6009: '#27352a', 6021: '#89ac76', 7001: '#8c969c', 7004: '#9a9b9b', 7015: '#4f5358', 7016: '#383e42', 7021: '#2f3234', 7022: '#4b4a47',
  7030: '#8b8c7a', 7035: '#cbd0cc', 7037: '#7d7f7d', 7038: '#b4b8b0', 7039: '#6c6b64', 7040: '#9da3a6', 7043: '#4e5451', 8003: '#7e4b27', 8014: '#4a3526',
  8016: '#4c2f26', 8017: '#45322e', 9001: '#fdf4e3', 9002: '#e7ebda', 9003: '#f4f4f4', 9005: '#0e0e10', 9006: '#a5a8a6', 9007: '#8f8f8c', 9010: '#f7f9ef', 9016: '#f6f6f6', 9017: '#2a292a', 9018: '#cfd3cd',
};
const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;

const fromRal = (n) => RAL[Number(n)] ?? null;

/** @param {object} raw the value as written in the tariff @param {{id:string,label:string}} v @returns {string|null} a CSS colour */
export function swatchOf(raw, v) {
  const tryHex = (x) => (typeof x === 'string' && HEX.test(x.trim()) ? `#${x.trim().replace('#', '')}` : null);
  const cands = [raw?.color, raw?.colour, raw?.hex, raw?.visual?.color, raw?.data?.hex, raw?.data?.color];
  for (const c of cands) {
    if (c && typeof c === 'object') { const h = tryHex(c.hex) ?? fromRal(c.ral); if (h) return h; }
    const h = tryHex(c); if (h) return h;
  }
  const ral = raw?.ral ?? raw?.data?.ral;
  if (ral !== undefined && fromRal(ral)) return fromRal(ral);
  const m = /\bRAL\s*(\d{4})\b/i.exec(`${v?.label ?? ''} ${v?.id ?? ''}`);
  return m ? fromRal(m[1]) : null;
}

/** A colour value of a `visual` (`{ ral }` or `{ hex }`, or a bare "ral9016" / "#383e42" text) as a CSS colour, or null. */
export function colourOf(c) {
  if (!c) return null;
  if (typeof c === 'string') {
    const m = /^ral\s*(\d{4})$/i.exec(c.trim());
    if (m) return fromRal(m[1]);
    return HEX.test(c.trim()) ? `#${c.trim().replace('#', '')}` : null;
  }
  if (typeof c === 'object') return (typeof c.hex === 'string' && HEX.test(c.hex.trim()) ? `#${c.hex.trim().replace('#', '')}` : null) ?? fromRal(c.ral);
  return null;
}
