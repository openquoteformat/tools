// Number and money formatting without floating point (amounts are decimal strings), and the "what changed" diff of two forms.

/** Separators of a locale, from Intl. */
function separators(lang) {
  try {
    const parts = new Intl.NumberFormat(lang).formatToParts(1234.5);
    return { group: parts.find((p) => p.type === 'group')?.value ?? ',', decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.' };
  } catch { return { group: ',', decimal: '.' }; }
}

/** "12345.5" -> "12 345.50"-style text in the locale; strings that are not decimal numbers come back unchanged. */
export function formatDecimal(value, lang = 'en') {
  if (value === null || value === undefined || value === '') return '—';
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!m) return String(value);
  const { group, decimal } = separators(lang);
  const int = m[2].replace(/\B(?=(\d{3})+(?!\d))/g, group === ' ' || group === ' ' ? ' ' : group);
  return `${m[1] ? '−' : ''}${int}${m[3] ? decimal + m[3] : ''}`;
}

/** An amount with its currency symbol after it (the number stays exact). */
export function formatMoney(value, currency, lang = 'en') {
  const n = formatDecimal(value, lang);
  if (n === '—' || !currency) return n;
  let sym = currency;
  try { sym = new Intl.NumberFormat(lang, { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? currency; } catch { /* keep the code */ }
  return `${n} ${sym}`;
}

/** Exact difference of two decimal strings (b - a) as a decimal string, or null when one is not a decimal. */
export function decimalDiff(a, b) {
  const parse = (s) => {
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(s));
    return m ? { neg: m[1] === '-', int: m[2], frac: m[3] ?? '' } : null;
  };
  const x = parse(a), y = parse(b);
  if (!x || !y) return null;
  const scale = Math.max(x.frac.length, y.frac.length);
  const big = (p) => (p.neg ? -1n : 1n) * BigInt(p.int + p.frac.padEnd(scale, '0'));
  const d = big(y) - big(x);
  const neg = d < 0n;
  const s = (neg ? -d : d).toString().padStart(scale + 1, '0');
  const out = scale ? `${s.slice(0, -scale)}.${s.slice(-scale)}` : s;
  return (neg ? '-' : '') + out;
}

/**
 * What changed between two forms (the item and its instances): the unit total and the price lines by id,
 * so the page can flash them. Lines are matched by path + id.
 * @returns {{ unitDelta: string|null, changed: Set<string> }}
 */
export function whatChanged(prev, next, exclude = null) {
  const changed = new Set(); // price lines: "path/lineId"
  const props = new Set(); // properties whose value or visibility moved: "a.0.b.1/propId" (same shape as the form's keys)
  if (!prev || !next || prev.product !== next.product) return { unitDelta: null, changed, props };
  const walk = (a, b, path, dot) => {
    const old = new Map((a?.lines ?? []).map((l) => [l.id, l.amount]));
    for (const l of b.lines ?? []) if (old.get(l.id) !== l.amount) changed.add(`${path}/${l.id}`);
    for (const l of a?.lines ?? []) if (!(b.lines ?? []).some((x) => x.id === l.id)) changed.add(`${path}/${l.id}`);
    const before = new Map((a?.properties ?? []).map((p) => [p.id, p]));
    for (const p of b.properties ?? []) {
      const q = before.get(p.id);
      const key = `${dot}/${p.id}`;
      if (q && (q.visible !== p.visible || JSON.stringify(q.value) !== JSON.stringify(p.value)) && key !== exclude) props.add(key);
    }
    for (const c of b.components ?? []) for (const [i, inst] of c.instances.entries()) {
      walk(a?.components?.find((x) => x.id === c.id)?.instances?.[i], inst, `${path}/${c.id}.${i}`, `${dot ? `${dot}.` : ''}${c.id}.${inst.inputIndex ?? i}`);
    }
  };
  walk(prev, next, '', '');
  const unitDelta = prev.unitTotal !== null && next.unitTotal !== null && prev.unitTotal !== next.unitTotal ? decimalDiff(prev.unitTotal, next.unitTotal) : null;
  return { unitDelta, changed, props };
}

// UN/ECE unit codes the format uses (Recommendation 20), shown as people write them.
const UNITS = { MMT: 'mm', CMT: 'cm', MTR: 'm', KGM: 'kg', GRM: 'g', MTK: 'm²', MTQ: 'm³', LTR: 'L', C62: 'pcs', H87: 'pcs', PCE: 'pcs', P1: '%', CEL: '°C', DEG: '°', MIN: 'min', HUR: 'h', DAY: 'd', WTT: 'W', KWT: 'kW', VLT: 'V', AMP: 'A', NMB: 'no.' };
export const prettyUnit = (u) => (u ? UNITS[u] ?? u : u);
