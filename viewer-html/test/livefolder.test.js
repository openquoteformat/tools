import test from 'node:test';
import assert from 'node:assert/strict';
import { readDirectory, changedPaths, manifestFor } from '../src/livefolder.js';
import { assemblePackage } from '../src/package.js';

/** A fake FileSystemDirectoryHandle from a nested object: strings are files, objects are folders. */
const fake = (tree, mtime = () => 1000) => ({
  kind: 'directory',
  async *entries() {
    for (const [name, v] of Object.entries(tree)) {
      if (typeof v === 'string') yield [name, { kind: 'file', getFile: async () => ({ lastModified: mtime(name), size: v.length, arrayBuffer: async () => new TextEncoder().encode(v).buffer }) }];
      else yield [name, { ...fake(v, mtime), name }];
    }
  },
});

test('live folder: reads nested files, skips hidden folders, stamps every file', async () => {
  const { files, stamps } = await readDirectory(fake({ 'tariff.json': '{}', translations: { 'fr.json': '{"a":1}' }, '.git': { x: 'no' }, node_modules: { y: 'no' } }));
  assert.deepEqual([...files.keys()].sort(), ['tariff.json', 'translations/fr.json']);
  assert.deepEqual([...stamps.keys()].sort(), ['tariff.json', 'translations/fr.json']);
  const stat = await readDirectory(fake({ 'a.json': 'x' }), { read: false });
  assert.equal(stat.files.size, 0);
  assert.equal(stat.stamps.size, 1);
});
test('live folder: changedPaths sees modified, added and removed files', () => {
  const a = new Map([['t.json', '1:5'], ['x.json', '1:1']]);
  assert.deepEqual(changedPaths(a, new Map([['t.json', '2:5'], ['x.json', '1:1']])), ['t.json']);
  assert.deepEqual(changedPaths(a, new Map([['t.json', '1:5'], ['new.json', '1:1']])), ['new.json', 'x.json']);
  assert.deepEqual(changedPaths(a, a), []);
});
test('live folder: the manifest a folder needs lists every file but itself, sorted, with SHA-256', async () => {
  const files = new Map([['tariff.json', new TextEncoder().encode('{}')], ['manifest.json', new TextEncoder().encode('old')], ['translations/a.json', new TextEncoder().encode('{}')]]);
  const m = await manifestFor(files, { oqf: '0.1', tariff: { id: 't', version: '2' } });
  assert.deepEqual(m.files.map((f) => f.path), ['tariff.json', 'translations/a.json']);
  assert.equal(m.files[0].sha256, '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a');
  assert.deepEqual(m.tariff, { id: 't', version: '2' });
});
test('live folder: with hashes not checked, a stale manifest is no warning', async () => {
  const doc = { oqf: '0.1', tariff: { id: 't', version: '1', label: 'T' }, products: {} };
  const files = new Map([['tariff.json', new TextEncoder().encode(JSON.stringify(doc))], ['manifest.json', new TextEncoder().encode(JSON.stringify({ oqf: '0.1', tariff: { id: 't', version: '1' }, files: [{ path: 'tariff.json', sha256: '0'.repeat(64) }] }))]]);
  assert.equal((await assemblePackage(files)).tariff, null); // a finished package: the hash refuses it
  assert.equal((await assemblePackage(files, { checkHashes: false })).packageWarnings.length, 0);
});
