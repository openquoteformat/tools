// Shared by the tests of the 0.3 corrections: a small tariff, its orders, and packages written to a temporary folder.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { evaluate, loadTariff } from '../src/index.js';

export const sha = (x) => createHash('sha256').update(x).digest('hex');
export const clone = (x) => structuredClone(x);

/** An awning with a priced colour (default white), a priced LED (default on) and a motor component (default wired). */
export function tariffDoc(oqf = '0.3') {
  return {
    oqf,
    tariff: { id: 't', version: '1', currency: 'EUR', defaultLanguage: 'en', defaultDiscountCode: 'std' },
    supplier: { id: 's', name: 'S' },
    discountCodes: [{ id: 'std' }],
    products: {
      awning: {
        label: 'Awning',
        properties: [
          { id: 'color', type: 'choice', default: ['white', { first: true }], values: [{ id: 'white', price: '10' }, { id: 'grey', price: '20' }, { id: 'black', price: '30' }] },
          { id: 'led', type: 'boolean', default: true, price: '50' },
        ],
        components: [{ id: 'drive', label: 'Drive', accepts: ['motor'], presentWhen: 'true' }],
        lines: [{ id: 'base', kind: 'base', price: '100', taxCategory: 'standard' }],
      },
      motor: {
        label: 'Motor',
        properties: [{ id: 'kind', type: 'choice', default: ['radio', { first: true }], values: [{ id: 'radio', price: '80' }, { id: 'wired', price: '40' }] }],
        lines: [{ id: 'base', kind: 'base', price: '5' }],
      },
    },
  };
}

/** An order of one item of the awning, computed with `tariff`. */
export function orderFor(tariff, values = {}, extra = {}) {
  const input = { product: 'awning', stage: 'order', values };
  return {
    oqf: '0.3',
    order: { id: 'D-1', date: '2026-11-12' },
    supplier: { id: 's' },
    dealer: { id: 'd', name: 'D' },
    tariff: { id: 't', version: '1', ...extra },
    items: [{ line: 1, input, result: evaluate(tariff, input) }],
  };
}

export const load = (doc = tariffDoc()) => loadTariff(doc);

/** Write `files` (path -> text or object) and a manifest listing those of `listed` (default: all); returns the folder. */
export function writePackage(files, { oqf = '0.3', unlisted = [], modules, manifest = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'oqf-pkg-'));
  const list = [];
  for (const [path, content] of Object.entries(files)) {
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    if (!unlisted.includes(path)) list.push({ path, sha256: sha(text) });
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ oqf, tariff: { id: 't', version: '1' }, ...(modules ? { modules } : {}), files: list, ...manifest }));
  return dir;
}
