// A file of the package opened on its own, at the address of the viewer, runs no script: every type that is served says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createViewerServer } from '../src/server.js';

const EXAMPLES = path.join(import.meta.dirname, '../../../spec/examples');

test('every file of /media/ is served sandboxed, with no script', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-viewer-media-'));
  fs.writeFileSync(path.join(dir, 'tariff.json'), fs.readFileSync(path.join(EXAMPLES, 'pergola/tariff.json')));
  const names = ['a.svg', 'a.SVG', 'a.png', 'a.jpg', 'a.jpeg', 'a.gif', 'a.webp'];
  for (const n of names) fs.writeFileSync(path.join(dir, n), '<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/api/bench")</script></svg>');
  const server = createViewerServer({ tariffPath: path.join(dir, 'tariff.json'), benchPath: path.join(dir, 'bench.json') });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    for (const n of names) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/media/${n}`);
      await res.arrayBuffer();
      assert.equal(res.status, 200, n);
      const csp = (res.headers.get('content-security-policy') ?? '').split(';').map((s) => s.trim());
      assert.ok(csp.includes('sandbox') && csp.includes("default-src 'none'") && !csp.some((d) => d.startsWith('script-src')), `${n}: ${csp}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', n);
    }
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
