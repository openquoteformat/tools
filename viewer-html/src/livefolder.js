// Working-folder mode: open a package folder through the File System Access API (Chromium, Edge), watch it, and reload on change.
// The pure parts (reading a directory handle, comparing stamps, the manifest a folder would need) take plain objects and are tested
// with a fake handle. Every browser call that can fail (IndexedDB, permissions) is wrapped by the caller.

export const supportsFolderPicker = () => typeof globalThis.showDirectoryPicker === 'function';

const skip = (name) => name.startsWith('.') || name === 'node_modules';

/** Every file of a directory handle: `{ files: Map(path, bytes), stamps: Map(path, "lastModified:size") }`. Hidden folders are skipped. */
export async function readDirectory(handle, { read = true } = {}) {
  const files = new Map();
  const stamps = new Map();
  const walk = async (dir, prefix) => {
    for await (const [name, entry] of dir.entries()) {
      if (skip(name)) continue;
      const path = prefix + name;
      if (entry.kind === 'directory') await walk(entry, `${path}/`);
      else {
        const f = await entry.getFile();
        stamps.set(path, `${f.lastModified}:${f.size}`);
        if (read) files.set(path, new Uint8Array(await f.arrayBuffer()));
      }
    }
  };
  await walk(handle, '');
  return { files, stamps };
}

/** The paths that were added, removed or modified between two stamp maps (sorted). */
export function changedPaths(before, after) {
  const out = [];
  for (const [p, s] of after) if (before.get(p) !== s) out.push(p);
  for (const p of before.keys()) if (!after.has(p)) out.push(p);
  return out.sort();
}

async function sha256(bytes) {
  const h = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * The manifest this folder would need: every file but manifest.json with its SHA-256, sorted, as `make-manifest` writes it.
 * @param {Map<string, Uint8Array>} files
 * @param {object} tariffDoc the parsed tariff.json (for `tariff.id` and `tariff.version`)
 */
export async function manifestFor(files, tariffDoc) {
  const list = [];
  for (const p of [...files.keys()].filter((x) => x !== 'manifest.json').sort((a, b) => a.localeCompare(b))) list.push({ path: p, sha256: await sha256(files.get(p)) });
  return { oqf: tariffDoc?.oqf ?? '0.1', tariff: { id: tariffDoc?.tariff?.id, version: tariffDoc?.tariff?.version }, files: list };
}

// ---- remembering the last folder (IndexedDB holds the handle) ----
const open = () => new Promise((ok, ko) => { const r = indexedDB.open('oqf-viewer-folders', 1); r.onupgradeneeded = () => r.result.createObjectStore('handles'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
const run = async (mode, fn) => { const db = await open(); return new Promise((ok, ko) => { const tx = db.transaction('handles', mode); const req = fn(tx.objectStore('handles')); tx.oncomplete = () => ok(req?.result); tx.onerror = () => ko(tx.error); }); };
export const rememberFolder = (handle) => run('readwrite', (s) => s.put(handle, 'last')).catch(() => {});
export const recallFolder = () => run('readonly', (s) => s.get('last')).catch(() => null);

/** Ask for read access again (the browser may show a prompt; it needs a user gesture). */
export async function ensureAccess(handle) {
  const opts = { mode: 'read' };
  if ((await handle.queryPermission?.(opts)) === 'granted') return true;
  return (await handle.requestPermission?.(opts)) === 'granted';
}
