// system-files.test.js: a file that an operating system adds by itself (a hidden file, Thumbs.db) does not make a package invalid and is never read
// (Part 1 section 1.1), even when the manifest of the forms, a settings file or a template names it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFactoryPackage } from '../src/index.js';
import { createPlanner } from '../src/planner.js';
import { renderPlan } from '../src/render.js';
import { checkFactory } from '../src/check.js';
import { validateFactory, collectSources } from '../src/rules.js';
import { rewriteManifest } from '../scripts/package-manifest.mjs';

const EXAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'spec', 'examples', 'entrance-door');
const REQ = { locale: 'en', generatedOn: '2026-12-18' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-sys-'));
let n = 0;
const copy = () => { const dir = path.join(tmp, `p${++n}`); fs.cpSync(EXAMPLE, dir, { recursive: true }); return dir; };
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const SYSTEM = ['factory/.DS_Store', 'factory/forms/door-sheet/._main.liquid', 'factory/data/._x.json', 'factory/forms/door-sheet/Thumbs.db', 'factory/.cache/a.json', 'factory/desktop.ini'];

test('system files that the manifest does not list are accepted, ignored and never read; F1 does not report them', async () => {
  const dir = copy();
  for (const f of SYSTEM) write(dir, f, 'TOPSECRET http://example.com/x'); // not JSON: reading one would fail
  const pkg = loadFactoryPackage(dir);
  assert.ok(!collectSources(pkg).some((s) => s.text.includes('TOPSECRET')));
  assert.deepEqual((await validateFactory(pkg)).violations, []);
  const order = JSON.parse(fs.readFileSync(path.join(dir, 'factory', 'examples', 'order-doors.json'), 'utf8'));
  const { makePlan } = await createPlanner();
  const report = await checkFactory({ order, pkg, request: REQ });
  assert.deepEqual(report.hashes.bad, []);
  const r = await renderPlan(makePlan(order, pkg, REQ), pkg, { out: path.join(tmp, `out${n}`) }).catch((e) => e);
  if (r.documents) assert.ok(!fs.readFileSync(r.documents[0].html, 'utf8').includes('TOPSECRET'));
  else assert.fail(r.message);
});

test('a hidden file that is not listed is not read, even when the package names it', async () => {
  const named = copy();
  write(named, 'factory/forms/door-sheet/.hidden.liquid', 'TOPSECRET');
  write(named, 'factory/forms/door-sheet/.hidden.css', '.TOPSECRET {}');
  const main = 'factory/forms/door-sheet/main.liquid';
  write(named, main, `${fs.readFileSync(path.join(named, main), 'utf8')}\n{% render ".hidden" %}\n`);
  const settings = 'factory/forms/door-sheet/settings.json';
  write(named, settings, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(named, settings), 'utf8')), css: ['.hidden.css'] }));
  rewriteManifest(named);
  assert.ok(!JSON.parse(fs.readFileSync(path.join(named, 'manifest.json'), 'utf8')).files.some((f) => f.path.includes('hidden')), 'the manifest writer lists no system file');
  const pkg = loadFactoryPackage(named);
  const order = JSON.parse(fs.readFileSync(path.join(named, 'factory', 'examples', 'order-doors.json'), 'utf8'));
  const { makePlan } = await createPlanner();
  const r = await renderPlan(makePlan(order, pkg, REQ), pkg, { out: path.join(tmp, `out${++n}`) });
  assert.ok(!fs.readFileSync(r.documents[0].html, 'utf8').includes('TOPSECRET'));
  assert.ok(r.errors.some((e) => e.code === 'template-missing'), JSON.stringify(r.errors));

  const template = copy();
  const fm = JSON.parse(fs.readFileSync(path.join(template, 'factory/manifest.json'), 'utf8'));
  fm.forms.find((f) => f.id === 'door-sheet').template = '.main.liquid';
  write(template, 'factory/forms/door-sheet/.main.liquid', 'TOPSECRET');
  write(template, 'factory/manifest.json', JSON.stringify(fm, null, 2));
  rewriteManifest(template);
  assert.throws(() => loadFactoryPackage(template), (e) => e.rule === 'F1' && /not listed/.test(e.message));
});
