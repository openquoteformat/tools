// A media path of a tariff opened from a URL stays beside its tariff.json: a received tariff makes the page call nobody else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mediaAddress } from '../src/url.js';

const BASE = 'https://tariffs.test/d/';

test('a file of the package is fetched beside the tariff', () => {
  assert.equal(mediaAddress('media/a.svg', BASE), `${BASE}media/a.svg`);
  assert.equal(mediaAddress('./media/a b.png', BASE), `${BASE}media/a%20b.png`);
});

test('any other address is not requested', () => {
  for (const p of ['https://evil.test/a.svg', 'HTTPS://evil.test/a.svg', 'https:/evil.test/a.svg', '//evil.test/a.svg', '\\\\evil.test\\a.svg', ' https://evil.test/a.svg', 'ht\ttps://evil.test/a.svg',
    'https://tariffs.test.evil.test/d/a.svg', '/a.svg', '../a.svg', 'media/%2e%2e/%2e%2e/a.svg', 'data:image/svg+xml,<svg/>', 'javascript:1']) {
    assert.equal(mediaAddress(p, BASE), null, p);
  }
});

test('the page takes every media address from there', () => {
  const app = readFileSync(join(import.meta.dirname, '../src/ui/App.jsx'), 'utf8');
  assert.match(app, /doc\?\.base \? mediaAddress\(p, doc\.base\)/);
  assert.ok(!/new URL\([^)]*doc\.base\)/.test(app));
});
