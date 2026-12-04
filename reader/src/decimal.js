// Exact decimal arithmetic (spec section 2.2), written with BigInt.
// A decimal is an integer mantissa `m` and a scale `s` (number of fraction digits): value = m / 10^s.
// Instances are immutable and always normalised (no trailing zero in the fraction).

const DECIMAL_STRING = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const LITERAL = /^-?[0-9]+(\.[0-9]+)?$/;

/** Division result scale (section 2.2). */
export const DIVISION_SCALE = 12;

const POWERS = []; // 10n ** n, remembered: the scales in use are few
const pow10 = (n) => POWERS[n] ?? (POWERS[n] = 10n ** BigInt(n));

/**
 * Integer rounding of the fraction num/den (den > 0).
 * @param {bigint} num
 * @param {bigint} den
 * @param {'half-up'|'half-even'|'up'|'down'} mode
 * @returns {bigint}
 */
export function divRound(num, den, mode) {
  const q = num / den; // truncates toward zero
  const r = num % den;
  if (r === 0n) return q;
  const neg = num < 0n;
  const floor = neg ? q - 1n : q;
  const ceil = neg ? q : q + 1n;
  if (mode === 'up') return ceil;
  if (mode === 'down') return floor;
  const twice = 2n * (r < 0n ? -r : r);
  const away = neg ? q - 1n : q + 1n;
  if (twice > den) return away;
  if (twice < den) return q;
  if (mode === 'half-up') return away; // ties away from zero
  if (mode === 'half-even') return q % 2n === 0n ? q : away;
  throw new RangeError(`unknown rounding mode '${mode}'`);
}

export class Decimal {
  /**
   * @param {bigint} m mantissa
   * @param {number} [s] scale (>= 0)
   */
  constructor(m, s = 0) {
    while (s > 0 && m % 10n === 0n) {
      m /= 10n;
      s -= 1;
    }
    if (m === 0n) s = 0;
    this.m = m;
    this.s = s;
    Object.freeze(this);
  }

  /** Parse a literal such as `12`, `-0.50`, `007`. Throws on anything else. */
  static parse(text) {
    if (typeof text !== 'string' || !LITERAL.test(text)) throw new RangeError(`not a decimal: ${text}`);
    const neg = text.startsWith('-');
    const body = neg ? text.slice(1) : text;
    const dot = body.indexOf('.');
    const digits = dot < 0 ? body : body.slice(0, dot) + body.slice(dot + 1);
    const s = dot < 0 ? 0 : body.length - dot - 1;
    const m = BigInt(digits);
    return new Decimal(neg ? -m : m, s);
  }

  /** True when `text` is a decimal string as defined in section 2.2. */
  static isDecimalString(text) {
    return typeof text === 'string' && DECIMAL_STRING.test(text);
  }

  /**
   * Convert a JSON number through its shortest decimal form (section 2.2). An exponent, if the
   * shortest form has one (`1e21`, `1.5e-7`), is expanded: the value is the exact decimal it denotes.
   * @param {number} n
   */
  static fromNumber(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) throw new RangeError(`not a finite number: ${n}`);
    const t = String(n);
    const e = /^(-?)([0-9]+)(?:\.([0-9]+))?e([+-]?[0-9]+)$/i.exec(t);
    if (!e) return Decimal.parse(t);
    const [, sign, int, frac = '', exp] = e;
    const shift = Number(exp) - frac.length; // value = (int frac) x 10^shift
    const digits = BigInt(int + frac);
    const m = sign ? -digits : digits;
    return shift >= 0 ? new Decimal(m * pow10(shift), 0) : new Decimal(m, -shift);
  }

  /**
   * A JSON number or a decimal string -> Decimal, else null.
   * @param {unknown} x
   * @returns {Decimal|null}
   */
  static tryFrom(x) {
    if (x instanceof Decimal) return x;
    try {
      if (typeof x === 'number') return Decimal.fromNumber(x);
      if (typeof x === 'string' && DECIMAL_STRING.test(x)) return Decimal.parse(x);
    } catch {
      return null;
    }
    return null;
  }

  static fromInt(n) {
    return new Decimal(BigInt(n), 0);
  }

  get sign() {
    return this.m < 0n ? -1 : this.m > 0n ? 1 : 0;
  }

  isZero() {
    return this.m === 0n;
  }

  isInteger() {
    return this.s === 0;
  }

  neg() {
    return new Decimal(-this.m, this.s);
  }

  abs() {
    return this.m < 0n ? this.neg() : this;
  }

  /** @param {Decimal} o */
  add(o) {
    const s = Math.max(this.s, o.s);
    return new Decimal(this.m * pow10(s - this.s) + o.m * pow10(s - o.s), s);
  }

  /** @param {Decimal} o */
  sub(o) {
    return this.add(o.neg());
  }

  /** @param {Decimal} o */
  mul(o) {
    return new Decimal(this.m * o.m, this.s + o.s);
  }

  /**
   * Division rounded half-up (ties away from zero) to 12 decimals; null when dividing by zero.
   * @param {Decimal} o
   * @returns {Decimal|null}
   */
  div(o) {
    if (o.m === 0n) return null;
    let num = this.m * pow10(o.s + DIVISION_SCALE);
    let den = o.m * pow10(this.s);
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    return new Decimal(divRound(num, den, 'half-up'), DIVISION_SCALE);
  }

  /** Multiply by 10^n (exact; n may be negative). */
  shift(n) {
    return n >= 0 ? new Decimal(this.m * pow10(n), this.s) : new Decimal(this.m, this.s - n);
  }

  /** @param {Decimal} o @returns {-1|0|1} */
  cmp(o) {
    const s = Math.max(this.s, o.s);
    const a = this.m * pow10(s - this.s);
    const b = o.m * pow10(s - o.s);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  eq(o) {
    return this.cmp(o) === 0;
  }

  lt(o) {
    return this.cmp(o) < 0;
  }

  le(o) {
    return this.cmp(o) <= 0;
  }

  gt(o) {
    return this.cmp(o) > 0;
  }

  ge(o) {
    return this.cmp(o) >= 0;
  }

  /**
   * Round to a multiple of `step` (> 0).
   * @param {Decimal} [step]
   * @param {'half-up'|'half-even'|'up'|'down'} [mode]
   * @returns {Decimal|null} null when step <= 0
   */
  round(step = new Decimal(1n), mode = 'half-up') {
    if (step.m <= 0n) return null;
    const num = this.m * pow10(step.s);
    const den = step.m * pow10(this.s);
    const k = divRound(num, den, mode);
    return new Decimal(k * step.m, step.s);
  }

  /** True when this value is an integer multiple of step (> 0). */
  isMultipleOf(step) {
    if (step.m <= 0n) return false;
    const num = this.m * pow10(step.s);
    const den = step.m * pow10(this.s);
    return num % den === 0n;
  }

  /** Canonical text (section 2.2). */
  toString() {
    const neg = this.m < 0n;
    const digits = (neg ? -this.m : this.m).toString();
    if (this.s === 0) return (neg ? '-' : '') + digits;
    const padded = digits.padStart(this.s + 1, '0');
    const int = padded.slice(0, padded.length - this.s);
    const frac = padded.slice(padded.length - this.s);
    return (neg ? '-' : '') + int + '.' + frac;
  }

  /**
   * Text with exactly `d` decimals, rounded half-up (ties away from zero).
   * @param {number} d
   */
  toFixed(d) {
    const scaled = d >= this.s ? this.m * pow10(d - this.s) : divRound(this.m, pow10(this.s - d), 'half-up');
    const neg = scaled < 0n;
    const digits = (neg ? -scaled : scaled).toString();
    if (d === 0) return (neg ? '-' : '') + digits;
    const padded = digits.padStart(d + 1, '0');
    return (neg ? '-' : '') + padded.slice(0, padded.length - d) + '.' + padded.slice(padded.length - d);
  }

  /** Number of significant digits of the normalised mantissa. */
  get digits() {
    return (this.m < 0n ? -this.m : this.m).toString().length;
  }

  /** JSON form used in results: a JSON number up to 15 significant digits, else a decimal string. */
  toJSON() {
    return this.digits <= 15 ? Number(this.toString()) : this.toString();
  }
}

export const ZERO = new Decimal(0n);
export const ONE = new Decimal(1n);
export const HUNDRED = new Decimal(100n);
