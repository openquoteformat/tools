// Files from a drag and drop (folders included) or a file input, as the objects `filesFromList` reads.

/** Read every file under a dropped directory entry. */
async function walkEntry(entry, out) {
  if (entry.isFile) {
    const file = await new Promise((ok, ko) => entry.file(ok, ko));
    out.push({ name: file.name, webkitRelativePath: entry.fullPath.replace(/^\//, ''), arrayBuffer: () => file.arrayBuffer() });
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    for (;;) { // readEntries returns its results in batches
      const batch = await new Promise((ok, ko) => reader.readEntries(ok, ko));
      if (!batch.length) break;
      for (const e of batch) await walkEntry(e, out);
    }
  }
}

/** @param {DataTransfer} dt */
export async function filesFromDrop(dt) {
  const entries = [...(dt.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dt.files];
  const out = [];
  for (const e of entries) await walkEntry(e, out);
  // a lone dropped file keeps its own name (a single tariff.json or a zip)
  return out.length === 1 && !entries[0].isDirectory ? [dt.files[0]] : out;
}
