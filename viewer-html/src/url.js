// Opening a tariff from an https URL: a tariff.json (with the files it names, fetched beside it) or a package .zip.
// `fetchImpl` is injected so the logic can be tested.
import { parseJson } from '../../reader/src/definition.js';
import { pathProblem } from '../../reader/src/package-rules.js';
import { readZip } from './zip.js';

const enc = new TextEncoder();

/** A message a person can act on for a failed fetch. */
export class UrlError extends Error {}

/** Resolve a typed address against the page; only https is allowed (the page's security policy refuses the rest). */
export function resolveUrl(text, base) {
  let u;
  try { u = new URL(text.trim(), base); } catch { throw new UrlError(`'${text}' is not a web address.`); }
  if (u.protocol !== 'https:') throw new UrlError('Only https:// addresses can be opened (this page does not read http:// or local files by address; drop the file instead).');
  return u;
}

async function get(fetchImpl, url, what) {
  let r;
  try { r = await fetchImpl(url, { credentials: 'omit' }); } catch {
    throw new UrlError(`Could not read ${what}. Either the address is wrong, or the server does not allow other web pages to read it (CORS: it must answer with "Access-Control-Allow-Origin: *"). GitHub Pages and raw.githubusercontent.com do. Download the file and drop it here instead.`);
  }
  if (!r.ok) throw new UrlError(`${what}: the server answered ${r.status}${r.statusText ? ` ${r.statusText}` : ''}.`);
  return r;
}

/**
 * @param {string} address
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<{ files: Map<string, Uint8Array>, base: string }>} `base`: the directory URL the media paths are relative to ('' for a zip)
 */
export async function loadFromUrl(address, fetchImpl, pageBase = 'https://example.invalid/') {
  const url = resolveUrl(address, pageBase);
  const r = await get(fetchImpl, url.href, url.href);
  const bytes = new Uint8Array(await r.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK"
  if (isZip) {
    try { return { files: await readZip(bytes), base: '' }; } catch (e) { throw new UrlError(`${url.href}: ${e.message}`); }
  }
  const files = new Map([['tariff.json', bytes]]);
  let doc;
  try { doc = parseJson(new TextDecoder().decode(bytes), url.href); } catch (e) { throw new UrlError(`${e.message}.`); }
  const dir = new URL('.', url).href;
  const sibling = async (rel, optional) => {
    try {
      const x = await fetchImpl(new URL(rel, dir).href, { credentials: 'omit' });
      if (!x.ok) { if (optional) return; throw new UrlError(`${rel}: the server answered ${x.status}.`); }
      files.set(rel, new Uint8Array(await x.arrayBuffer()));
    } catch (e) { if (!optional) throw e instanceof UrlError ? e : new UrlError(`Could not read ${rel} beside the tariff.`); }
  };
  // the files the tariff names: included files and translation catalogues; the conformance cases are optional
  const wanted = [...(Array.isArray(doc?.include) ? doc.include : []), ...Object.values(doc?.tariff?.translations ?? {})].filter((p) => !pathProblem(p) && !p.includes(':'));
  await Promise.all([...wanted.map((p) => sibling(p, false)), sibling('cases.json', true), sibling('conformance/cases.json', true)]);
  return { files, base: dir };
}

/**
 * The address of a media file of a tariff opened from `base` (the folder URL of its tariff.json), or null. A media path is relative to the
 * package: one that names another address (`https://…`, `//host`, backslashes, `..`) is never requested, so a received tariff calls nobody.
 */
export function mediaAddress(path, base) {
  let u;
  try { u = new URL(path, base); } catch { return null; }
  return u.href.startsWith(base) ? u.href : null;
}

export { enc };
