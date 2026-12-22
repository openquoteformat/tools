// Regenerates manifest.json of a fixture package: node make-manifest.js <dir> [<tariff id> <version>]
// The specification version is that of tariff.json (at least what a module needs), and `modules` names the folders print/ and factory/.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, id, version] = process.argv.slice(2);
const tariff = JSON.parse(readFileSync(join(dir, 'tariff.json'), 'utf8'));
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
const modules = ['print', 'factory'].filter((m) => files.some((f) => f.path.startsWith(`${m}/`)));
const oqf = [tariff.oqf, modules.includes('print') ? '0.2' : null, modules.includes('factory') ? '0.3' : null].filter(Boolean).sort().pop();
const manifest = { oqf, tariff: { id: id ?? tariff.tariff.id, version: version ?? tariff.tariff.version }, ...(oqf !== '0.1' && modules.length ? { modules } : {}), files };
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
