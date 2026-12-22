// What JSON.parse accepts and Part 0, section 8 refuses: two members of an object with the same name (RFC 7493), and values
// nested too deeply. Without recursion. Browser-safe.
//
// A document without problem is only counted: JSON.parse keeps one of two members with the same name, so the text then writes
// more member names than the value holds. The text is read in full only to name the problem.

import { LIMITS, measure } from './limits.js';

/** The end of the string that opens at `i` (the index of its closing quote). */
function stringEnd(text, i) {
  let end = text.indexOf('"', i + 1);
  while (end !== -1) {
    let back = end - 1;
    while (text.charCodeAt(back) === 92) back--; // backslashes before the quote: an odd number escapes it
    if ((end - back) % 2 === 1) return end;
    end = text.indexOf('"', end + 1);
  }
  return text.length;
}

const pathOf = (stack) => stack.slice(0, -1).map((f) => (f.names ? `.${f.name}` : `[${f.index}]`)).join('').replace(/^\./, '');

/** The number of member names written in a valid JSON text: the strings followed by a colon. */
function namesWritten(text) {
  let names = 0;
  let i = text.indexOf('"');
  while (i !== -1) {
    let j = stringEnd(text, i) + 1;
    let c = text.charCodeAt(j);
    while (c === 32 || c === 10 || c === 13 || c === 9) c = text.charCodeAt(++j);
    if (c === 58) names++; // :
    i = text.indexOf('"', j);
  }
  return names;
}

/**
 * The first problem of a JSON text that JSON.parse accepted as `value`, or null.
 * @param {string} text @param {unknown} value
 * @returns {null|{ path: string, message: string, offset: number }} `path`: the object or array concerned ('' for the root)
 */
export function jsonProblem(text, value) {
  const { members } = measure(value);
  if (members !== -1 && members === namesWritten(text)) return null;
  const stack = []; // open containers: { names: Set, name } for an object, { index } for an array
  let key = false; // the next string is a member name
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) { // "
      const end = stringEnd(text, i);
      if (key) {
        const frame = stack[stack.length - 1];
        const raw = text.slice(i + 1, end);
        const name = raw.includes('\\') ? JSON.parse(text.slice(i, end + 1)) : raw; // "a" and "\u0061" are the same name
        frame.name = name;
        if (frame.names.has(name)) {
          const path = pathOf(stack);
          return { path, offset: i, message: `duplicate member ${JSON.stringify(name)}${path ? ` in ${path}` : ''}: an object has no two members with the same name` };
        }
        frame.names.add(name);
        key = false;
      }
      i = end;
    } else if (c === 123 || c === 91) { // { [
      if (stack.length === LIMITS.depth) return { path: pathOf(stack), offset: i, message: `over the limit of ${LIMITS.depth} levels of nested JSON values` };
      stack.push(c === 123 ? { names: new Set(), name: '' } : { index: 0 });
      key = c === 123;
    } else if (c === 125 || c === 93) { // } ]
      stack.pop();
      key = false;
    } else if (c === 44) { // ,
      const frame = stack[stack.length - 1];
      if (frame?.names) key = true;
      else if (frame) frame.index++;
    }
  }
  return null;
}
