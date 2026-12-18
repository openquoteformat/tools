// Rewrites manifest.json of a fixture package (the hashes of every file). Run after editing a file of it: node test/fixtures/build.mjs [pkg | render-pkg]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256HexSync } from '@openquoteformat/reader/browser';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), process.argv[2] ?? 'pkg');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name)).split(path.sep).join('/')]));
const files = walk(dir).filter((f) => f !== 'manifest.json').sort();
const manifest = {
  oqf: '0.3',
  tariff: { id: 'demo_factory', version: '2026.1' },
  modules: ['factory'],
  files: files.map((f) => ({ path: f, sha256: sha256HexSync(new Uint8Array(fs.readFileSync(path.join(dir, f)))) })),
};
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifest.json: ${files.length} files`);
