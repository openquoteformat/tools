// Message labels with arguments (specification, Part 1, section 2.9): `{path}` placeholders and a subset of ICU MessageFormat.
//
// Two modes, chosen by the text itself:
//   - legacy: no argument of the text has a comma (`{width}` only). A placeholder is `{`, a path, `}` with no space inside; any other
//     `{` and any `}` stand for themselves; there is no escape and no quoting (section 2.3 of the first drafts).
//   - ICU: at least one argument has the form `{path, type...}` (`number`, `plural`, `selectordinal`, `select`). The whole text is then an
//     ICU MessageFormat text: apostrophe quoting as ICU's default mode (`''` is an apostrophe, `'{'` a brace, an apostrophe elsewhere stands
//     for itself), `{ path }` allows spaces, `#` inside a plural is the number. A syntax error is a validation error.
//
// Supported ICU: `{p}`, `{p, number}`, `{p, number, integer|percent}`, `{p, plural, [offset:n] =N {..} zero|one|two|few|many|other {..}}`,
// `{p, selectordinal, ...}` (same selectors, ordinal rules), `{p, select, id {..} other {..}}`. Plural categories come from CLDR through
// `Intl.PluralRules`; a reader in another language uses the plural rules of its ICU library. Dates, times, `choice` and number skeletons are not supported.

const PATH = '[a-z][a-z0-9_]*(?:\\.[a-z][a-z0-9_]*)*';
const LEGACY_ARG = new RegExp(`\\{(${PATH})\\}`, 'g');
const TYPED_ARG = new RegExp(`\\{\\s*${PATH}\\s*,`);

/** Raised for a text that is not valid ICU. */
export class MessageSyntaxError extends Error {
  /** @param {string} message @param {number} [pos] */
  constructor(message, pos) {
    super(pos === undefined ? message : `${message} (at character ${pos})`);
    this.name = 'MessageSyntaxError';
    this.pos = pos;
  }
}

/** True when the text uses an ICU construct (a typed argument): it is then read as ICU. */
export const isIcu = (text) => TYPED_ARG.test(text);

/**
 * Parse a message.
 * @param {string} text
 * @returns {{ mode: 'legacy'|'icu', nodes: object[], args: string[] }} `args`: the paths the message reads, for validation
 * @throws {MessageSyntaxError}
 */
export function parseMessage(text) {
  if (!isIcu(text)) {
    const nodes = [];
    const args = [];
    let last = 0;
    for (const m of text.matchAll(LEGACY_ARG)) {
      if (m.index > last) nodes.push({ t: 'text', s: text.slice(last, m.index) });
      nodes.push({ t: 'arg', path: m[1] });
      args.push(m[1]);
      last = m.index + m[0].length;
    }
    if (last < text.length) nodes.push({ t: 'text', s: text.slice(last) });
    return { mode: 'legacy', nodes, args };
  }
  const p = new Parser(text);
  const nodes = p.message(false, false);
  if (p.i < text.length) throw new MessageSyntaxError("unexpected '}'", p.i);
  return { mode: 'icu', nodes, args: [...new Set(p.args)] };
}

class Parser {
  constructor(s) { this.s = s; this.i = 0; this.args = []; }

  /** A sequence of text and arguments, up to an unmatched `}` (not consumed) or the end. `inPlural`: `#` is the number. */
  message(nested, inPlural) {
    const nodes = [];
    let buf = '';
    const flush = () => { if (buf) { nodes.push({ t: 'text', s: buf }); buf = ''; } };
    const s = this.s;
    while (this.i < s.length) {
      const c = s[this.i];
      if (c === '}') {
        if (!nested) throw new MessageSyntaxError("unexpected '}'", this.i);
        break;
      }
      if (c === '{') { flush(); nodes.push(this.argument(inPlural)); continue; }
      if (c === '#' && inPlural) { flush(); nodes.push({ t: 'hash' }); this.i++; continue; }
      if (c === "'") {
        const n = s[this.i + 1];
        if (n === "'") { buf += "'"; this.i += 2; continue; } // '' is an apostrophe
        if (n === '{' || n === '}' || (n === '#' && inPlural)) { // a quoted run: up to the next single apostrophe, '' inside it is an apostrophe
          this.i++;
          for (;;) {
            if (this.i >= s.length) break; // an unterminated quote runs to the end, as in ICU
            if (s[this.i] === "'") {
              if (s[this.i + 1] === "'") { buf += "'"; this.i += 2; continue; }
              this.i++;
              break;
            }
            buf += s[this.i++];
          }
          continue;
        }
        buf += "'"; this.i++; continue; // an apostrophe that quotes nothing stands for itself
      }
      buf += c; this.i++;
    }
    flush();
    return nodes;
  }

  ws() { while (/\s/.test(this.s[this.i] ?? '')) this.i++; }

  expect(ch) {
    if (this.s[this.i] !== ch) throw new MessageSyntaxError(`expected '${ch}'`, this.i);
    this.i++;
  }

  word(re, what) {
    const m = re.exec(this.s.slice(this.i));
    if (!m || m.index !== 0) throw new MessageSyntaxError(`expected ${what}`, this.i);
    this.i += m[0].length;
    return m[0];
  }

  argument(inPlural) {
    const start = this.i;
    this.expect('{');
    this.ws();
    const path = this.word(new RegExp(PATH), 'a name (a path of section 8.4)');
    this.args.push(path);
    this.ws();
    if (this.s[this.i] === '}') { this.i++; return { t: 'arg', path }; }
    this.expect(',');
    this.ws();
    const type = this.word(/[a-z]+/, 'an argument type');
    this.ws();
    if (type === 'number') {
      let style = null;
      if (this.s[this.i] === ',') {
        this.i++;
        this.ws();
        style = this.word(/[a-z]+/, 'a number style');
        if (style !== 'integer' && style !== 'percent') throw new MessageSyntaxError(`unsupported number style '${style}' (integer or percent)`, this.i);
        this.ws();
      }
      this.expect('}');
      return { t: 'number', path, style };
    }
    if (type !== 'plural' && type !== 'selectordinal' && type !== 'select') throw new MessageSyntaxError(`unsupported argument type '${type}' (number, plural, selectordinal, select)`, this.i);
    this.expect(',');
    this.ws();
    let offset = 0;
    if (type !== 'select' && this.s.startsWith('offset:', this.i)) {
      this.i += 7;
      this.ws();
      offset = Number(this.word(/[0-9]+/, 'an offset'));
      this.ws();
    }
    const branches = [];
    while (this.s[this.i] !== '}') {
      if (this.i >= this.s.length) throw new MessageSyntaxError(`'{${path}, ${type}' is not closed`, start);
      const sel = type === 'select' ? this.word(/[A-Za-z0-9_-]+/, 'a selector') : this.word(/=[0-9]+|zero|one|two|few|many|other/, "a plural selector ('=N', zero, one, two, few, many, other)");
      if (branches.some((b) => b.sel === sel)) throw new MessageSyntaxError(`selector '${sel}' twice`, this.i);
      this.ws();
      this.expect('{');
      const nodes = this.message(true, type !== 'select' || inPlural);
      this.expect('}');
      this.ws();
      branches.push({ sel, nodes });
    }
    this.i++;
    if (!branches.some((b) => b.sel === 'other')) throw new MessageSyntaxError(`'{${path}, ${type}}' needs an 'other' branch`, start);
    return { t: type, path, offset, branches };
  }
}

/**
 * Format a parsed message.
 * @param {string|{mode: string, nodes: object[]}} message text or result of `parseMessage`
 * @param {(path: string) => unknown} read the value of a path: a Decimal, a text, a boolean, null
 * @param {string} [locale] BCP 47 tag of the text, for plural rules and number formats
 * @param {(v: unknown) => string} canonical canonical text of a value (section 2.3)
 * @param {(v: unknown) => number|null} toNumber
 * @param {(v: unknown) => boolean} isNumber
 */
export function formatMessage(message, read, locale, canonical, toNumber, isNumber) {
  const parsed = typeof message === 'string' ? parseMessage(message) : message;
  const loc = safeLocale(locale);
  const out = (nodes, hash) => nodes.map((n) => {
    switch (n.t) {
      case 'text': return n.s;
      case 'hash': return hash;
      case 'arg': return canonical(read(n.path));
      case 'number': {
        const v = read(n.path);
        if (!isNumber(v)) return '';
        const opts = n.style === 'integer' ? { maximumFractionDigits: 0 } : n.style === 'percent' ? { style: 'percent', maximumFractionDigits: 20 } : { maximumFractionDigits: 20 };
        return new Intl.NumberFormat(loc, opts).format(toNumber(v));
      }
      case 'select': {
        const v = canonical(read(n.path));
        return out((n.branches.find((b) => b.sel === v) ?? n.branches.find((b) => b.sel === 'other')).nodes, hash);
      }
      default: { // plural, selectordinal
        const v = read(n.path);
        if (!isNumber(v)) return out(n.branches.find((b) => b.sel === 'other').nodes, ''); // no number: the 'other' branch, `#` empty
        const num = toNumber(v);
        const shown = num - n.offset;
        const exact = n.branches.find((b) => b.sel[0] === '=' && Number(b.sel.slice(1)) === num);
        const cat = new Intl.PluralRules(loc, { type: n.t === 'plural' ? 'cardinal' : 'ordinal' }).select(shown);
        const b = exact ?? n.branches.find((x) => x.sel === cat) ?? n.branches.find((x) => x.sel === 'other');
        return out(b.nodes, new Intl.NumberFormat(loc, { maximumFractionDigits: 20 }).format(shown));
      }
    }
  }).join('');
  return out(parsed.nodes, '');
}

/** A locale that `Intl` accepts, else English. */
function safeLocale(locale) {
  try {
    return locale ? Intl.getCanonicalLocales(locale)[0] : 'en';
  } catch {
    return 'en';
  }
}
