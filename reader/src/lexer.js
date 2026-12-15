// Lexer for the expression language (section 8.2).

export class ExprError extends Error {
  /** @param {string} message @param {number} [pos] */
  constructor(message, pos) {
    super(pos === undefined ? message : `${message} (at position ${pos})`);
    this.name = 'ExprError';
    this.pos = pos;
  }
}

/** Words that can never be identifiers and are keywords of the grammar. */
export const KEYWORDS = new Set(['true', 'false', 'null', 'if', 'then', 'else', 'match', 'in', 'and', 'or', 'not']);

/**
 * Reserved words of section 2.1: keywords plus the words with a special meaning in paths
 * (`measure` starts the path of a measure, section 4.4).
 */
export const RESERVED = new Set([...KEYWORDS, 'parent', 'row', 'quantity', 'position', 'index', 'measure', 'performance', 'market', 'item']);

const TWO_CHAR = new Set(['==', '!=', '<=', '>=', '=>', '..']);
const ONE_CHAR = new Set(['+', '-', '*', '/', '<', '>', '(', ')', '{', '}', '[', ']', ',', ';', '.']);

/**
 * @typedef {{ type: 'num'|'text'|'name'|'kw'|'op'|'eof', value: string, pos: number }} Token
 */

/**
 * @param {string} src
 * @returns {Token[]}
 */
export function tokenize(src) {
  const tokens = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    const start = i;
    if (c >= '0' && c <= '9') {
      while (i < n && src[i] >= '0' && src[i] <= '9') i++;
      // a fraction needs a digit after the dot (so `1..5` is `1`, `..`, `5`)
      if (src[i] === '.' && src[i + 1] >= '0' && src[i + 1] <= '9') {
        i++;
        while (i < n && src[i] >= '0' && src[i] <= '9') i++;
      }
      tokens.push({ type: 'num', value: src.slice(start, i), pos: start });
      continue;
    }
    if (c === "'") {
      i++;
      let out = '';
      for (;;) {
        if (i >= n) throw new ExprError('unterminated text', start);
        const ch = src[i];
        if (ch === "'") {
          i++;
          break;
        }
        if (ch === '\\') {
          const nx = src[i + 1];
          if (nx === "'" || nx === '\\') {
            out += nx;
            i += 2;
            continue;
          }
          throw new ExprError('invalid escape in text (only \\\' and \\\\ exist)', i);
        }
        out += ch;
        i++;
      }
      tokens.push({ type: 'text', value: out, pos: start });
      continue;
    }
    if (c >= 'a' && c <= 'z') {
      while (i < n && /[a-z0-9_]/.test(src[i])) i++;
      const word = src.slice(start, i);
      tokens.push({ type: KEYWORDS.has(word) ? 'kw' : 'name', value: word, pos: start });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR.has(two)) {
      tokens.push({ type: 'op', value: two, pos: start });
      i += 2;
      continue;
    }
    if (ONE_CHAR.has(c)) {
      tokens.push({ type: 'op', value: c, pos: start });
      i++;
      continue;
    }
    throw new ExprError(`unexpected character '${c}'`, i);
  }
  tokens.push({ type: 'eof', value: '', pos: n });
  return tokens;
}
