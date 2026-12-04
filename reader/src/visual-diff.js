// Changes of the visual description between two results (specification, Part 1, section 12.2).
//
// A 2D or 3D renderer only needs to redraw what changed. The difference is an RFC 6902 JSON Patch applied to
// the "visual tree" of the previous result, which holds only the `visual` objects of the item and of its instances.

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * The visual tree of a result: `{ visual?, components?: { <id>: [ <tree of each instance> ] } }`.
 * `components` is present when the item has components; an instance without `visual` gives `{}` (or just its own `components`).
 * @param {object} result a result (or an instance of a result)
 */
export function visualTree(result) {
  const tree = {};
  if (result.visual !== undefined) tree.visual = result.visual;
  if (Array.isArray(result.components) && result.components.length > 0) {
    tree.components = Object.fromEntries(result.components.map((c) => [c.id, c.instances.map(visualTree)]));
  }
  return tree;
}

/** JSON Pointer token (RFC 6901). */
const esc = (k) => String(k).replaceAll('~', '~0').replaceAll('/', '~1');

/** Structural diff of two JSON values into `ops`, under the pointer `at`. */
function diff(a, b, at, ops) {
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) ops.push({ op: 'remove', path: `${at}/${esc(k)}` });
    for (const k of Object.keys(b)) {
      if (!Object.hasOwn(a, k)) ops.push({ op: 'add', path: `${at}/${esc(k)}`, value: b[k] });
      else diff(a[k], b[k], `${at}/${esc(k)}`, ops);
    }
  } else if (Array.isArray(a) && Array.isArray(b)) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) diff(a[i], b[i], `${at}/${i}`, ops);
    for (let i = n; i < b.length; i++) ops.push({ op: 'add', path: `${at}/${i}`, value: b[i] }); // appended in order
    for (let i = a.length - 1; i >= n; i--) ops.push({ op: 'remove', path: `${at}/${i}` }); // removed from the end, so that the indexes stay valid
  } else if (JSON.stringify(a) !== JSON.stringify(b)) {
    ops.push({ op: 'replace', path: at, value: b });
  }
}

/**
 * The JSON Patch (RFC 6902, operations add, remove and replace) that turns the visual tree of `previousResult`
 * into that of `nextResult`. Paths are `/visual/...` for the item and `/components/<id>/<index>/visual/...` for an
 * instance (`<index>` counts from 0; deeper instances continue with `/components/<id>/<index>/...`). An instance that
 * appears or disappears is an operation on `/components/<id>/<index>`. An empty array means nothing to redraw.
 * @param {object} previousResult
 * @param {object} nextResult
 * @returns {{ op: 'add'|'remove'|'replace', path: string, value?: unknown }[]}
 */
export function diffVisual(previousResult, nextResult) {
  const ops = [];
  diff(visualTree(previousResult), visualTree(nextResult), '', ops);
  return ops;
}
