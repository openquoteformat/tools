// A small zip reader for the browser: stored (0) and deflate (8) entries, through the native DecompressionStream.
// No dependency. Reads the central directory, so it works on any zip a normal tool writes (zip64 is not supported).
// An archive comes from anyone: paths, duplicates, symbolic links and limits are refused as Part 0, section 8 asks.

import { LIMITS } from '../../reader/src/limits.js';
import { entryProblem, fileKey, folderDepthProblem, pathProblem, sizeProblem } from '../../reader/src/package-rules.js';

const u16 = (d, o) => d.getUint16(o, true);
const u32 = (d, o) => d.getUint32(o, true);

/** Inflate raw deflate bytes with the browser's (or Node's) DecompressionStream, and stop past `budget` bytes: the sizes an archive declares are not trusted. */
async function inflateRaw(bytes, budget) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const chunks = [];
  let size = 0;
  for (const reader = stream.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > budget) {
      await reader.cancel();
      throw new Error(sizeProblem(0, LIMITS.bytes + 1));
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** True when an extra field gives the entry another name (0x7075, the Unicode path that some extractors prefer). */
function renamed(extra, name) {
  for (let i = 0; i + 4 <= extra.length; i += 4 + (extra[i + 2] | (extra[i + 3] << 8))) {
    const size = extra[i + 2] | (extra[i + 3] << 8);
    if (extra[i] === 0x75 && extra[i + 1] === 0x70 && !sameBytes(extra.subarray(i + 9, i + 4 + size), name)) return true;
  }
  return false;
}

/**
 * Read a zip archive.
 * @param {ArrayBuffer|Uint8Array} data
 * @returns {Promise<Map<string, Uint8Array>>} path (with `/`) to content; directories are left out
 */
export async function readZip(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // end of central directory record: signature 0x06054b50, searched from the end (a comment may follow it)
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(view, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file (end of central directory not found)');
  const count = u16(view, eocd + 10);
  let p = u32(view, eocd + 16);
  const out = new Map();
  const keys = new Map(); // the file a system writes -> the name of the entry
  const names = new TextDecoder('utf-8');
  let total = 0;
  const check = (problem) => { if (problem) throw new Error(problem); };
  for (let n = 0; n < count; n++) {
    if (u32(view, p) !== 0x02014b50) throw new Error('corrupt zip (bad central directory entry)');
    const flags = u16(view, p + 8);
    const method = u16(view, p + 10);
    const csize = u32(view, p + 20);
    const nameLen = u16(view, p + 28), extraLen = u16(view, p + 30), commentLen = u16(view, p + 32);
    const local = u32(view, p + 42);
    const rawName = bytes.subarray(p + 46, p + 46 + nameLen);
    const name = names.decode(rawName);
    const extra = bytes.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
    const link = bytes[p + 5] === 3 && ((u32(view, p + 38) >>> 16) & 0o170000) === 0o120000; // made by unix: the file type is in the mode
    const usize = u32(view, p + 24);
    p += 46 + nameLen + extraLen + commentLen;
    check(pathProblem(name));
    check(entryProblem(name.replace(/\/$/, ''))); // no `.`, `..` or empty segment
    check(folderDepthProblem(name));
    if (link) throw new Error(`${name}: a symbolic link is not allowed in a package`);
    if (name.endsWith('/')) continue; // a directory entry
    if (out.has(name)) throw new Error(`the archive has two entries with the path ${name}`);
    const key = fileKey(name);
    if (keys.has(key)) throw new Error(`the archive has two entries that a system writes to the same file: ${keys.get(key)} and ${name}`);
    keys.set(key, name);
    check(sizeProblem(out.size + 1, total + usize));
    if (flags & 1) throw new Error(`${name}: encrypted entries are not supported`);
    if (u32(view, local) !== 0x04034b50) throw new Error(`${name}: corrupt zip (bad local header)`);
    const localName = bytes.subarray(local + 30, local + 30 + u16(view, local + 26));
    const start = local + 30 + localName.length + u16(view, local + 28);
    if (!sameBytes(localName, rawName) || renamed(extra, rawName) || renamed(bytes.subarray(local + 30 + localName.length, start), rawName)) throw new Error(`${name}: the archive gives this entry two different names`);
    const raw = bytes.subarray(start, start + csize);
    let content;
    if (method === 0) content = raw.slice();
    else if (method === 8) content = await inflateRaw(raw, LIMITS.bytes - total);
    else throw new Error(`${name}: compression method ${method} is not supported (use stored or deflate)`);
    total += content.length;
    check(sizeProblem(0, total));
    out.set(name, content);
  }
  if (p + 4 <= bytes.length && u32(view, p) === 0x02014b50) throw new Error('corrupt zip (the central directory holds more entries than it declares)');
  return out;
}
