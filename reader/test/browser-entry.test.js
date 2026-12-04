// The browser entry (src/browser.js) must not reach any Node-only module, and must work on a parsed object.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTariff, evaluate, describe, diffVisual } from '../src/browser.js';

const src = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');

/** Every module reachable from `file` through static `import ... from './x.js'` / `export ... from`. */
function graph(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/(?:import|export)[^'"]*?from\s+'([^']+)'/g)) if (m[1].startsWith('.')) graph(resolve(dirname(file), m[1]), seen);
  return seen;
}

test('browser entry reaches no node: module', () => {
  for (const f of graph(resolve(src, 'browser.js'))) assert.doesNotMatch(readFileSync(f, 'utf8'), /from\s+'node:/, f);
});

test('browser entry loads an object, evaluates, describes and diffs', () => {
  const doc = JSON.parse(readFileSync(resolve(src, '../../../spec/examples/pergola/tariff.json'), 'utf8'));
  const t = loadTariff(doc);
  const a = evaluate(t, { product: 'bioclim_px' });
  const b = evaluate(t, { product: 'bioclim_px', values: { lighting: 'led' } });
  assert.equal(a.status, 'ok');
  assert.deepEqual(diffVisual(a, b).map((o) => o.path), ['/visual/led']);
  assert.ok(describe(doc.products.bioclim_px, 'simple', 'en', t));
});
