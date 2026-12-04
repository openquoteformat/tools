// The bench file: a conformance document { "oqf": "0.1", "cases": [ ... ] } (specification section 14).
// Created at the first addition. Written through a temporary file so a crash never leaves half a file.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/** An error that the server turns into a JSON answer with this HTTP status. */
export function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

/** Read the bench document; a missing file is an empty bench. */
export function readBench(file) {
  if (!existsSync(file)) return { oqf: '0.1', cases: [] };
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw fail(400, `the bench file is not valid JSON (${e.message})`);
  }
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.cases)) throw fail(400, "the bench file has no 'cases' array");
  return doc;
}

function writeBench(file, doc) {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  renameSync(tmp, file);
}

/** "1 234,50" or "1234.5" -> "1234.50"-like text with a dot; null when it is not a decimal number. */
export function parsePrice(text) {
  const t = String(text ?? '').replace(/[\s  €]/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(t) ? t : null;
}

/** Append a case; its id comes from the name, else `case-<n>`, and is made unique. Returns the id. */
export function addCase(file, { input, expected, source, name }) {
  const price = parsePrice(expected);
  if (price === null) throw fail(400, `'${expected}' is not a price`);
  if (!input || typeof input !== 'object' || typeof input.product !== 'string') throw fail(400, "the input needs a 'product'");
  const doc = readBench(file);
  const ids = new Set(doc.cases.map((c) => c?.id));
  const slug = String(name ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  let id = slug || `case-${doc.cases.length + 1}`;
  for (let n = 2; ids.has(id); n++) id = `${slug || `case-${doc.cases.length + 1}`}-${n}`;
  const entry = { id };
  if (String(name ?? '').trim() !== '') entry.description = String(name).trim();
  entry.input = input;
  entry.expect = { status: 'ok', unitTotal: price };
  if (String(source ?? '').trim() !== '') entry['x-source'] = String(source).trim();
  doc.cases.push(entry);
  writeBench(file, doc);
  return id;
}

/** Remove a case by id. */
export function deleteCase(file, id) {
  const doc = readBench(file);
  const i = doc.cases.findIndex((c) => c?.id === id);
  if (i < 0) throw fail(404, `no case '${id}' in the bench`);
  doc.cases.splice(i, 1);
  writeBench(file, doc);
}
