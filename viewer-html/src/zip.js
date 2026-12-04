// A small zip reader for the browser: stored (0) and deflate (8) entries, through the native DecompressionStream.
// No dependency. Reads the central directory, so it works on any zip a normal tool writes (zip64 is not supported).

const u16 = (d, o) => d.getUint16(o, true);
const u32 = (d, o) => d.getUint32(o, true);

/** Inflate raw deflate bytes with the browser's (or Node's) DecompressionStream. */
async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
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
  const names = new TextDecoder('utf-8');
  for (let n = 0; n < count; n++) {
    if (u32(view, p) !== 0x02014b50) throw new Error('corrupt zip (bad central directory entry)');
    const flags = u16(view, p + 8);
    const method = u16(view, p + 10);
    const csize = u32(view, p + 20);
    const nameLen = u16(view, p + 28), extraLen = u16(view, p + 30), commentLen = u16(view, p + 32);
    const local = u32(view, p + 42);
    const name = names.decode(bytes.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue; // a directory entry
    if (flags & 1) throw new Error(`${name}: encrypted entries are not supported`);
    if (u32(view, local) !== 0x04034b50) throw new Error(`${name}: corrupt zip (bad local header)`);
    const start = local + 30 + u16(view, local + 26) + u16(view, local + 28);
    const raw = bytes.subarray(start, start + csize);
    if (method === 0) out.set(name, raw.slice());
    else if (method === 8) out.set(name, await inflateRaw(raw));
    else throw new Error(`${name}: compression method ${method} is not supported (use stored or deflate)`);
  }
  return out;
}
