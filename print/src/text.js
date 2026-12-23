// text.js: errors, text helpers and number formats shared by the print library. Browser-safe (no node: import).

/** A "business" error: an unknown code, dimension or option. Carries a stable `code` and optional `details` (suggestions...). */
export class OqfError extends Error {
  /** @param {string} code stable identifier (e.g. "product-unknown") @param {string} message readable text @param {object} [details] */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'OqfError';
    this.code = code;
    this.details = details;
  }
}

/** Number styles by language. `space` goes before a unit (€, mm, %); `lm` is the symbol of the linear metre. */
export const LOCALES = {
  fr: { thousands: '\u202f', decimal: ',', space: '\u00a0', lm: 'ml' },
  en: { thousands: ',', decimal: '.', space: '\u00a0', lm: 'lm' },
  de: { thousands: '.', decimal: ',', space: '\u00a0', lm: 'lfm' },
  nl: { thousands: '.', decimal: ',', space: '\u00a0', lm: 'lm' },
};
/** The style of a language ("fr", "fr-BE", "en-GB", "de"): the English style for a language that is not listed. */
export const localeOf = (language) => LOCALES[String(language ?? 'fr').slice(0, 2).toLowerCase()] ?? LOCALES.en;
let DEFAULT_LOCALE = LOCALES.fr;
/** Document number format of the module-level functions: `thousands` ('' prints "1242,50" like many paper lists) and `euro_space`. No argument: the defaults. */
export function configureFormat(f = {}) {
  DEFAULT_LOCALE = { ...LOCALES.fr, ...(f.thousands !== undefined ? { thousands: f.thousands } : {}), ...(f.euro_space !== undefined ? { space: f.euro_space } : {}) };
}
/** The no-break space currently used before a unit. */
export const unitSpace = () => DEFAULT_LOCALE.space;

/** Escapes a text for HTML (content or attribute). */
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Comparable form of a name: no accent, lower case, every run of non letters/digits becomes "_". "44/2.16.4" -> "44_2_16_4". */
export const normalize = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** Levenshtein distance, used for "did you mean". */
export function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Candidates (texts) sorted from the closest to the farthest from `q`; keeps the first `n`. */
export function closest(q, candidates, n = 5) {
  const nq = normalize(q);
  return [...new Set(candidates)]
    .map((c) => ({ c, s: normalize(c) }))
    .map((x) => ({ ...x, k: x.s.startsWith(nq) || nq.startsWith(x.s) ? 0 : x.s.includes(nq) ? 1 : 2, d: distance(nq, x.s) }))
    .sort((a, b) => a.k - b.k || a.d - b.d)
    .slice(0, n)
    .map((x) => x.c);
}

// ---------------------------------------------------------------------------------------------------------------------
// Number formats. Reader amounts are DECIMAL TEXTS ("1027.76"): never rounded through a float.
// ---------------------------------------------------------------------------------------------------------------------

/** Splits a number (text, number or reader Decimal) into sign, integer digits and decimal digits. */
export function decompose(x) {
  let t = typeof x === 'number' ? (Number.isFinite(x) ? String(x) : 'NaN') : String(x ?? '').trim().replace(',', '.');
  if (/e/i.test(t) && Number.isFinite(Number(t))) t = Number(t).toFixed(10).replace(/0+$/, '');
  const m = t.match(/^([+-]?)(\d+)(?:\.(\d*))?$/);
  if (!m) throw new OqfError('number-invalid', `"${t}" is not a number`);
  return { neg: m[1] === '-', int: m[2].replace(/^0+(?=\d)/, ''), dec: m[3] ?? '' };
}

/** Rounds half up on the digits (no float) to `n` decimals: { neg, int, dec }. */
function round(x, n) {
  const { neg, int, dec } = decompose(x);
  if (dec.length <= n) return { neg, int, dec: dec.padEnd(n, '0') };
  const kept = BigInt(int + dec.slice(0, n)) + (dec[n] >= '5' ? 1n : 0n);
  const s = kept.toString().padStart(n + 1, '0');
  return { neg, int: s.slice(0, s.length - n), dec: s.slice(s.length - n) };
}

/**
 * The number formats of one style. Every function works on exact decimal texts (no float).
 * @param {{thousands: string, decimal: string, space: string, lm: string}} L style (see LOCALES)
 */
export function createFormats(L) {
  /** Number in the document style: `decimals` digits after the decimal mark; `short` drops ",00"; groups of thousands separated. */
  const number = (x, { decimals = 2, short = false } = {}) => {
    const a = round(x, decimals);
    const int = a.int.replace(/\B(?=(\d{3})+(?!\d))/g, L.thousands);
    const zeros = /^0*$/.test(a.dec);
    const dec = decimals > 0 && !(short && zeros) ? L.decimal + a.dec : '';
    const zero = /^0*$/.test(a.int + a.dec);
    return (a.neg && !zero ? '\u2212' : '') + int + dec; // a real minus sign, never "-0,00"
  };
  /** "1027.76" -> "1 027,76 €"; `short`: "790 €" when the cents are zero. */
  const euros = (x, short = false) => number(x, { decimals: 2, short }) + L.space + '\u20ac';
  /** Price per square metre: "98,00 €/m²". */
  const per_m2 = (x, short = false) => number(x, { decimals: 2, short }) + L.space + '\u20ac/m\u00b2';
  /** Price per linear metre: "12,50 €/ml" (French) or "12.50 €/lm" (English). */
  const per_lm = (x, short = false) => number(x, { decimals: 2, short }) + L.space + '\u20ac/' + L.lm;
  /** Millimetres: "1 200 mm". */
  const mm = (x) => number(x, { decimals: 0 }) + L.space + 'mm';
  /** Millimetres to metres: 1200 -> "1,2 m", 1250 -> "1,25 m" (up to 3 decimals, useless zeros removed). */
  const m = (x) => {
    const a = round(x, 0);
    const total = BigInt(a.int) * (a.neg ? -1n : 1n);
    const abs = total < 0n ? -total : total;
    const dec = (abs % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
    return (total < 0n ? '\u2212' : '') + (abs / 1000n).toString() + (dec ? L.decimal + dec : '') + L.space + 'm';
  };
  /** Percentage: 10 -> "10 %", 7.5 -> "7,5 %". */
  const percent = (x) => number(x, { decimals: decompose(x).dec.replace(/0+$/, '').length }) + L.space + '%';
  /** The formats offered to `format:` (price tag) and as filters. */
  const FORMATS = { euros, per_m2, per_lm, mm, m, percent, number: (x) => number(x, { decimals: 2, short: true }) };
  return { number, euros, per_m2, per_lm, mm, m, percent, FORMATS, space: L.space, lm: L.lm };
}
// module-level functions: the default style (changed by configureFormat); used where no language is known
export const number = (x, o) => createFormats(DEFAULT_LOCALE).number(x, o);
export const euros = (x, s) => createFormats(DEFAULT_LOCALE).euros(x, s);
export const per_m2 = (x, s) => createFormats(DEFAULT_LOCALE).per_m2(x, s);
export const per_lm = (x, s) => createFormats(DEFAULT_LOCALE).per_lm(x, s);
export const mm = (x) => createFormats(DEFAULT_LOCALE).mm(x);
export const m = (x) => createFormats(DEFAULT_LOCALE).m(x);
export const percent = (x) => createFormats(DEFAULT_LOCALE).percent(x);
export const FORMATS = { euros, per_m2, per_lm, mm, m, percent, number: (x) => number(x, { decimals: 2, short: true }) };

/** Decimal amount -> integer number of cents (exact comparison of two amounts). */
export const cents = (x) => { const a = round(x, 2); return (a.neg ? -1n : 1n) * BigInt(a.int + a.dec); };
