// Rewrites `manifest.json` of an example package after a file was edited: every listed file gets its current hash, every file of factory/ is listed,
// `factory` is in `modules`. The other members (`oqf`, `tariff`, `modules` already there, the files of print/) are kept as they are.
// usage: node scripts/package-manifest.mjs <package folder> [...]
import fs from 'node:fs';
import path from 'node:path';
import { sha256HexSync } from '@openquoteformat/reader/browser';
import { isSystemFile } from '../src/package.js';

const walk = (root, dir = root) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(root, path.join(dir, e.name)) : [path.relative(root, path.join(dir, e.name)).split(path.sep).join('/')]));

/** Rewrite the manifest of one package folder; returns the number of files listed. */
export function rewriteManifest(dir) {
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  const listed = new Set((manifest.files ?? []).map((f) => f.path).filter((p) => !p.startsWith("factory/"))); // the files of factory/ are listed again from the disk
  for (const f of walk(dir)) if (f.startsWith('factory/') && !isSystemFile(f)) listed.add(f);
  manifest.modules = [...new Set([...(manifest.modules ?? []), 'factory'])].sort((a, b) => (a === 'print' ? -1 : b === 'print' ? 1 : 0));
  manifest.files = [...listed].sort().map((p) => ({ path: p, sha256: sha256HexSync(new Uint8Array(fs.readFileSync(path.join(dir, p)))) }));
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  return manifest.files.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  for (const dir of process.argv.slice(2)) console.log(`${dir}: ${rewriteManifest(path.resolve(dir))} files`);
}
