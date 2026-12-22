// The limits of this reader (Part 0, section 8). They are written here and nowhere else. Browser-safe.

export const LIMITS = Object.freeze({
  /** Nested levels: folders, JSON values, expressions, and chains of references (`use`, computed values). Section 8 asks for 100 at least. */
  depth: 256,
  /** Files of a package (at least 10 000). */
  files: 10_000,
  /** Bytes of a package once decompressed, and of any single document (200 MB at least). */
  bytes: 200 * 1024 * 1024,
});

/**
 * Walk parsed JSON level by level, without recursion: `members` is the number of object members, or -1 when there are more than
 * `LIMITS.depth` nested objects and arrays (the walk stops there, so a cycle in a program's object ends too).
 */
export function measure(value) {
  let members = 0;
  let level = value !== null && typeof value === 'object' ? [value] : [];
  for (let depth = 1; level.length; depth++) {
    if (depth > LIMITS.depth) return { members: -1 };
    const below = [];
    for (const x of level) {
      if (Array.isArray(x)) {
        for (const y of x) if (y !== null && typeof y === 'object') below.push(y);
      } else {
        for (const k in x) {
          members++;
          const y = x[k];
          if (y !== null && typeof y === 'object') below.push(y);
        }
      }
    }
    level = below;
  }
  return { members };
}

/** True when `value` holds more than `LIMITS.depth` nested objects and arrays. */
export const isTooDeep = (value) => measure(value).members === -1;

/**
 * The first name of `next` (a Map: name -> names it refers to) that starts a chain longer than `LIMITS.depth`, or null. Without
 * recursion; a cycle is left to the rules that report it.
 */
export function longChain(next) {
  const length = new Map(); // name -> length of the longest chain from it
  const open = new Set();
  for (const start of next.keys()) {
    const stack = [start];
    while (stack.length) {
      const id = stack[stack.length - 1];
      if (length.has(id)) {
        stack.pop();
        continue;
      }
      const refs = (next.get(id) ?? []).filter((r) => next.has(r));
      if (!open.has(id)) {
        open.add(id);
        const todo = refs.filter((r) => !length.has(r) && !open.has(r));
        if (todo.length) {
          for (const r of todo) stack.push(r);
          continue;
        }
      }
      const n = 1 + refs.reduce((max, r) => Math.max(max, length.get(r) ?? 0), 0);
      if (n > LIMITS.depth) return id;
      length.set(id, n);
      open.delete(id);
      stack.pop();
    }
  }
  return null;
}

/** True for the error a JavaScript engine throws when the call stack is full. */
export const isStackOverflow = (e) => e instanceof Error && /call stack|too much recursion/i.test(e.message);

/** The message for nesting that the explicit limits did not catch (a chain of chains): never a bare stack overflow. */
export const STACK_MESSAGE = `over the limit of nested references: the call stack is full (limit of ${LIMITS.depth} levels per chain)`;

/** Run `fn`; a full call stack becomes the error `fail(message)` builds. */
export function noOverflow(fn, fail) {
  try {
    return fn();
  } catch (e) {
    if (!isStackOverflow(e)) throw e;
    throw fail(STACK_MESSAGE);
  }
}
