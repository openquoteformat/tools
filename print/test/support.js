// Shared helpers of the tests: fictitious packages come from ../spec/examples (CC0), never from private data.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open } from '../src/node.js';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EXAMPLES = path.resolve(HERE, '../../../spec/examples');
/** True when the sibling spec checkout exists (tests that need it skip cleanly otherwise). */
export const hasSpec = fs.existsSync(path.join(EXAMPLES, 'roller-shutter'));
/** A package directory when it has a manifest, else its tariff.json file (both are accepted by the reader). */
export const pkgDir = (name) => (fs.existsSync(path.join(EXAMPLES, name, 'manifest.json')) ? path.join(EXAMPLES, name) : path.join(EXAMPLES, name, 'tariff.json'));
const cache = new Map();
/** An opened package (cached by name+language): { liquid, api, render, pages }. */
export async function opened(name = 'roller-shutter', options = {}) {
  const key = name + JSON.stringify(options, (k, v) => (typeof v === 'function' ? 'fn' : v));
  if (!cache.has(key)) cache.set(key, await open(pkgDir(name), options));
  return cache.get(key);
}
/** A fresh instance (its own error list): for tests that count errors or change the mode. */
export const fresh = (name = 'roller-shutter', options = {}) => open(pkgDir(name), options);
/** Attributes of an opening tag: { name: value } (double or single quotes, entities undone). */
export const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], (m[2] ?? m[3]).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')]));
/** The opening tags of the elements that carry `data-amount`: [{ ...attributes }]. */
export const amounts = (html) => [...html.matchAll(/<(?:span|td)\b[^>]*data-amount="[^"]*"[^>]*>/g)].map((m) => attrs(m[0]));
