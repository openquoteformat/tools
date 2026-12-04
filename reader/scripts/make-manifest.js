// Regenerates manifest.json of a fixture package: node make-manifest.js <dir> <tariff id> <version>
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, id, version] = process.argv.slice(2);
const files = [];
const walk = (d, rel = '') => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(join(d, e.name), r);
    else if (r !== 'manifest.json') files.push({ path: r, sha256: createHash('sha256').update(readFileSync(join(dir, r))).digest('hex') });
  }
};
walk(dir);
files.sort((a, b) => a.path.localeCompare(b.path));
writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ oqf: '0.1', tariff: { id, version }, files }, null, 2) + '\n');
