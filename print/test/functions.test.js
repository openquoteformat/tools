// Every function of functions.json: its examples render to their expected output (English and French), and both name tables work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FUNCTIONS } from '../src/catalogue.js';
import { hasSpec, opened, EXAMPLES } from './support.js';

for (const lang of ['en', 'fr']) {
  for (const f of FUNCTIONS) {
    for (const ex of f.examples ?? []) {
      test(`example ${f.type} ${f.name}/${ex.id} renders as expected (${lang})`, { skip: !hasSpec }, async () => {
        const name = path.basename(ex.package);
        const node = await opened(name, { language: lang });
        let got = await node.render(ex.template, ex.context ?? {});
        // an amount of the reader that goes through a format filter is a MARKED element (P9: every printed amount stays checkable); a catalogue
        // example that expects the bare text is compared without that mark (the marking itself is tested in behaviour.test.js)
        const want = ex.output && (typeof ex.output === 'string' ? ex.output : ex.output[lang]);
        if (want !== undefined && !want.includes('<')) got = got.replace(/<span class="oqf-price" data-oqf="filter"[^>]*>([^<]*)<\/span>/g, '$1');
        if (ex.outputContains) for (const part of ex.outputContains) assert.ok(got.includes(part), `missing ${part}`);
        else assert.equal(got, typeof ex.output === 'string' ? ex.output : ex.output[lang]);
      });
    }
  }
}
