import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadFactoryPackage, FactoryError } from '../src/index.js';
import { PKG_DIR, SCHEMAS, pkg, validator } from './helpers.js';

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(PKG_DIR, f), 'utf8'));
const ok = (name, doc, where) => { const r = validator(name)(doc); assert.ok(r.ok, `${where}: ${r.errors.join('; ')}`); };

test('the files of the fixture package match the schemas of Part 4', () => {
  ok('factory-manifest', readJson('factory/manifest.json'), 'factory/manifest.json');
  for (const f of pkg.factory.manifest.forms) {
    ok('factory-mapping', readJson(`factory/${f.path}${f.mapping}`), `mapping of ${f.id}`);
    if (f.design) ok('factory-design', readJson(`factory/${f.path}${f.design}`), `design of ${f.id}`);
  }
  for (const t of pkg.factory.manifest.tables) ok('factory-table', readJson(`factory/${t.path}`), `table ${t.id}`);
});

test('loadFactoryPackage reads the tariff, the manifest hash (the hash an order carries), the forms, the tables', () => {
  assert.equal(pkg.tariff.document.tariff.id, 'demo_factory');
  assert.match(pkg.tariffSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(pkg.factory.forms), ['window-reno', 'door-sheet', 'door-fanlight', 'motor-list', 'pergola-sheet']);
  assert.ok(pkg.factory.forms['door-fanlight'].template.includes('oqf-fanlight'));
  assert.ok(pkg.factory.forms['window-reno'].design.columns.length > 0);
  assert.deepEqual(Object.keys(pkg.factory.tables), ['colour_code', 'glass_code', 'lock_code', 'pack_code', 'width_class']);
});

/** A copy of the fixture package in a temporary folder, changed by `change(dir)`. */
function copyPkg(change) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-factory-'));
  fs.cpSync(PKG_DIR, dir, { recursive: true });
  change(dir);
  return dir;
}
const refused = (dir, rule) => assert.throws(() => loadFactoryPackage(dir), (e) => e instanceof FactoryError && e.rule === rule);

test('F1: a file whose hash is not the one of the manifest, a file that is missing, a file of factory/ that is not listed', () => {
  refused(copyPkg((d) => fs.appendFileSync(path.join(d, 'factory/tables/glass_code.json'), ' ')), 'F1');
  refused(copyPkg((d) => fs.rmSync(path.join(d, 'factory/tables/glass_code.json'))), 'F1');
  refused(copyPkg((d) => fs.writeFileSync(path.join(d, 'factory/tables/extra.json'), '{}')), 'F1');
  refused(copyPkg((d) => {
    const m = JSON.parse(fs.readFileSync(path.join(d, 'manifest.json'), 'utf8'));
    m.modules = [];
    fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify(m));
  }), 'F1');
});

test('F2: a path that leaves the package or names another place is refused', () => {
  for (const bad of ['../outside.json', '/etc/passwd', 'https://example.com/t.json', '//example.com/t.json']) {
    const dir = copyPkg((d) => {
      const f = path.join(d, 'factory/manifest.json');
      const m = JSON.parse(fs.readFileSync(f, 'utf8'));
      m.tables[0].path = bad;
      fs.writeFileSync(f, JSON.stringify(m));
      const pm = path.join(d, 'manifest.json');
      const man = JSON.parse(fs.readFileSync(pm, 'utf8'));
      man.files.find((x) => x.path === 'factory/manifest.json').sha256 = pkg.factory ? shaOf(f) : '';
      fs.writeFileSync(pm, JSON.stringify(man));
    });
    refused(dir, 'F2');
  }
});

import { sha256HexSync } from '@openquoteformat/reader/browser';
const shaOf = (file) => sha256HexSync(new Uint8Array(fs.readFileSync(file)));

test('F4: a factory module that targets another tariff than the package carries is refused', () => {
  const dir = copyPkg((d) => {
    const f = path.join(d, 'factory/manifest.json');
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    m.target.tariff = 'another_tariff';
    fs.writeFileSync(f, JSON.stringify(m));
    const pm = path.join(d, 'manifest.json');
    const man = JSON.parse(fs.readFileSync(pm, 'utf8'));
    man.files.find((x) => x.path === 'factory/manifest.json').sha256 = shaOf(f);
    fs.writeFileSync(pm, JSON.stringify(man));
  });
  refused(dir, 'F4');
});

/** A copy of the package whose factory manifest is changed, with the hash of the changed file rewritten in the package manifest. */
function withManifest(change) {
  return copyPkg((d) => {
    const f = path.join(d, 'factory/manifest.json');
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    change(m);
    fs.writeFileSync(f, JSON.stringify(m));
    const pm = path.join(d, 'manifest.json');
    const man = JSON.parse(fs.readFileSync(pm, 'utf8'));
    man.files.find((x) => x.path === 'factory/manifest.json').sha256 = shaOf(f);
    fs.writeFileSync(pm, JSON.stringify(man));
  });
}

test('F4: the reserved names are refused with their own message: group, writers, send, the script role item', () => {
  const msg = (re) => (e) => e instanceof FactoryError && e.rule === 'F4' && re.test(e.message);
  assert.throws(() => loadFactoryPackage(withManifest((m) => { m.forms[0].group = 'windows'; })), msg(/'group' is reserved/));
  assert.throws(() => loadFactoryPackage(withManifest((m) => { m.writers = []; })), msg(/'writers' is reserved/));
  assert.throws(() => loadFactoryPackage(withManifest((m) => { m.send = {}; })), msg(/'send' is reserved/));
  assert.throws(() => loadFactoryPackage(withManifest((m) => { m.scripts = [{ id: 'x', role: 'item', path: 'scripts/x.js' }]; })), msg(/role 'item' is reserved/));
});

test('the schemas are run on the manifest, the mappings, the tables and the designs when they are found', () => {
  assert.throws(() => loadFactoryPackage(withManifest((m) => { m['not-allowed'] = 1; })), (e) => e.rule === 'F4' && /factory-manifest\.schema\.json/.test(e.message));
  assert.doesNotThrow(() => loadFactoryPackage(withManifest((m) => { m['not-allowed'] = 1; }), { schemas: false }), 'with the schemas off only the explicit checks remain');
  const badMapping = copyPkg((d) => {
    const f = path.join(d, 'factory/forms/window-reno/mapping.json');
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    m.slots.qty.scope = 'everywhere';
    fs.writeFileSync(f, JSON.stringify(m));
    const pm = path.join(d, 'manifest.json');
    const man = JSON.parse(fs.readFileSync(pm, 'utf8'));
    man.files.find((x) => x.path === 'factory/forms/window-reno/mapping.json').sha256 = shaOf(f);
    fs.writeFileSync(pm, JSON.stringify(man));
  });
  assert.throws(() => loadFactoryPackage(badMapping), (e) => e.rule === 'F4' && /mapping of form 'window-reno'/.test(e.message));
});

test('F4 in the planner too: a package built by hand with a reserved name, a table without perPage, or the wrong tariff version is refused', async () => {
  const { makePlan } = await import('../src/index.js');
  const { pkgWith, sampleOrder } = await import('./helpers.js');
  const refuse = (change, re) => assert.throws(() => makePlan(sampleOrder(), pkgWith(change), { locale: 'en' }), (e) => e instanceof FactoryError && e.rule === 'F4' && re.test(e.message));
  refuse((f) => { f.manifest.forms[0].group = 'g'; }, /'group' is reserved/);
  refuse((f) => { f.manifest.writers = []; }, /'writers' is reserved/);
  refuse((f) => { f.manifest.send = {}; }, /'send' is reserved/);
  refuse((f) => { f.manifest.scripts = [{ id: 'x', role: 'item', path: 'x.js' }]; }, /role 'item' is reserved/);
  refuse((f) => { delete f.manifest.forms[0].entries.perPage; }, /perPage/);
  refuse((f) => { f.manifest.forms[1].entries.perPage = 5; }, /no entries\.perPage/);
  refuse((f) => { delete f.manifest.forms[0].design; }, /exactly one of 'design' and 'template'/);
  refuse((f) => { f.manifest.forms[0].follows = 'door-sheet'; }, /exactly one of 'serves' and 'follows'/);
  refuse((f) => { f.manifest.target.versions = '>=2027'; }, /not in target\.versions/);
  assert.doesNotThrow(() => makePlan(sampleOrder(), pkgWith((f) => { f.manifest.target.versions = '>=2026.1 <2027'; }), { locale: 'en' }));
  assert.doesNotThrow(() => makePlan(sampleOrder(), pkgWith((f) => { delete f.manifest.target.versions; }), { locale: 'en' }), 'no range: all versions');
});

test('the bundled schemas are byte-identical to spec/schemas/0.3 (when the spec is next to the tools)', { skip: !fs.existsSync(path.join(SCHEMAS, 'factory-plan.schema.json')) }, () => {
  const bundled = path.join(PKG_DIR, '..', '..', '..', 'schemas');
  const files = fs.readdirSync(bundled).filter((f) => f.endsWith('.schema.json'));
  assert.ok(files.includes('factory-plan.schema.json') && files.includes('tariff.schema.json'));
  for (const f of files) assert.deepEqual(fs.readFileSync(path.join(bundled, f)), fs.readFileSync(path.join(SCHEMAS, f)), `${f} differs from the spec`);
});

test('a schemas folder that is given and does not exist throws, also through OQF_SCHEMAS; schemas: false is the only way to skip', () => {
  assert.throws(() => loadFactoryPackage(PKG_DIR, { schemas: '/nonexistent/schemas' }), (e) => e instanceof FactoryError && /does not exist/.test(e.message));
  process.env.OQF_SCHEMAS = '/nonexistent/schemas';
  try {
    assert.throws(() => loadFactoryPackage(PKG_DIR), /does not exist/);
  } finally {
    delete process.env.OQF_SCHEMAS;
  }
  assert.doesNotThrow(() => loadFactoryPackage(PKG_DIR, { schemas: false }));
  assert.doesNotThrow(() => loadFactoryPackage(PKG_DIR, { schemas: SCHEMAS }));
});
