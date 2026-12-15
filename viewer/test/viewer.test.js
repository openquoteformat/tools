// Tests of the viewer server: it is started on port 0 and called over HTTP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createViewerServer } from '../src/server.js';

const examples = join(fileURLToPath(import.meta.url), '../../../../spec/examples');
const tmp = mkdtempSync(join(tmpdir(), 'oqf-view-'));
const servers = [];

/** Start a viewer on port 0; returns a small client. */
async function start(tariffPath, extra = {}) {
  const server = createViewerServer({ tariffPath, benchPath: join(tmp, `bench-${servers.length}.json`), ...extra });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  servers.push(server);
  const port = server.address().port;
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  /** A raw request: the path is sent as written (fetch would normalise `..`). */
  const raw = (path) => new Promise((ok, ko) => {
    request({ host: '127.0.0.1', port, path }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); }).on('error', ko).end();
  });
  return { call, raw, port, benchPath: join(tmp, `bench-${servers.length - 1}.json`) };
}

after(() => { for (const s of servers) s.close(); rmSync(tmp, { recursive: true, force: true }); });

let pergola;
let shutter;
before(async () => {
  pergola = await start(join(examples, 'pergola/tariff.json'));
  shutter = await start(join(examples, 'roller-shutter/tariff.json'));
});

const SCREENS = { product: 'bioclim_px', values: { width: 4500, lighting: 'led', front_closure: 'screen' }, components: { left_screen: [{ product: 'screen_zip', values: { fabric: 's1_black' } }] } };

test('the page and its files are served', async () => {
  for (const p of ['/', '/app.js', '/style.css']) {
    const r = await fetch(`http://127.0.0.1:${pergola.port}${p}`);
    assert.equal(r.status, 200, p);
  }
});

test('the tariff summary', async () => {
  const { status, json } = await pergola.call('GET', '/api/tariff');
  assert.equal(status, 200);
  assert.equal(json.id, 'demo_outdoor');
  assert.equal(json.version, '2026.1');
  assert.deepEqual(json.languages, ['en', 'fr']);
  assert.equal(json.validation.valid, true);
  assert.deepEqual(json.products.map((p) => p.id).sort(), ['bioclim_px', 'screen_zip']);
  assert.ok(json.supplier.length > 0);
  const rs = await shutter.call('GET', '/api/tariff');
  assert.equal(rs.json.validation.valid, true);
});

test('the default pergola costs 8310.00', async () => {
  const { status, json } = await pergola.call('POST', '/api/eval', { input: { product: 'bioclim_px' } });
  assert.equal(status, 200);
  assert.equal(json.result.unitTotal, '8310.00');
  assert.equal(json.form.unitTotal, '8310.00');
  assert.equal(json.form.status, 'ok');
});

test('the pergola with screens costs 13595.00', async () => {
  const { json } = await pergola.call('POST', '/api/eval', { input: SCREENS });
  assert.equal(json.result.unitTotal, '13595.00');
  const left = json.form.components.find((c) => c.id === 'left_screen');
  assert.equal(left.instances.length, 1);
  assert.equal(left.instances[0].inputIndex, 0);
  assert.equal(left.instances[0].unitTotal, '1575.00');
  const front = json.form.components.find((c) => c.id === 'front_screen');
  assert.equal(front.userPlaced, false);
  assert.equal(front.instances.length, 1);
});

test('the form description carries labels, allowed values and components', async () => {
  const { json } = await pergola.call('POST', '/api/eval', { input: { product: 'bioclim_px', language: 'en' }, audience: 'simple' });
  const f = json.form;
  assert.equal(f.label, 'Pergola whose roof slats turn');
  const projection = f.properties.find((p) => p.id === 'projection');
  assert.equal(projection.label, 'Depth from the wall');
  assert.equal(projection.min, 2000);
  assert.equal(projection.max, 4500);
  assert.equal(projection.unit, 'MMT');
  const lighting = f.properties.find((p) => p.id === 'lighting');
  assert.deepEqual(lighting.values.map((v) => v.id), ['none', 'led']);
  assert.deepEqual(lighting.allowed, ['none', 'led']);
  assert.equal(lighting.values[1].label, 'Lighting all around the roof');
  const tech = (await pergola.call('POST', '/api/eval', { input: { product: 'bioclim_px' }, audience: 'technical' })).json.form;
  assert.equal(tech.properties.find((p) => p.id === 'projection').label, 'Projection');
  const left = f.components.find((c) => c.id === 'left_screen');
  assert.deepEqual(left.accepts.map((a) => a.id), ['screen_zip']);
  assert.equal(left.max, 1);
  assert.equal(left.userPlaced, true);
  // a screen inside the pergola: its width is bound (locked), and it has its own form
  const inst = (await pergola.call('POST', '/api/eval', { input: SCREENS })).json.form.components[0].instances[0];
  assert.equal(inst.properties.find((p) => p.id === 'width').origin, 'bound');
  assert.deepEqual(inst.properties.find((p) => p.id === 'operation').values.map((v) => v.id), ['crank', 'motor_radio']);
});

test('evaluation errors are JSON with a 4xx status', async () => {
  const unknown = await pergola.call('POST', '/api/eval', { input: { product: 'nope' } });
  assert.equal(unknown.status, 400);
  assert.match(unknown.json.error, /unknown product/);
  assert.equal((await pergola.call('POST', '/api/eval', {})).status, 400);
  assert.equal((await pergola.call('GET', '/api/nothing')).status, 404);
});

test('a bench round trip', async () => {
  const v = await start(join(examples, 'pergola/tariff.json'), { tolerance: '0.01' });
  assert.deepEqual((await v.call('GET', '/api/bench')).json.rows, []);
  // add with a comma, then with a wrong price (same name: the id stays unique)
  let r = await v.call('POST', '/api/bench', { input: { product: 'bioclim_px' }, expected: '8 310,00', source: 'price list p. 12', name: 'Default pergola' });
  assert.equal(r.status, 200);
  assert.equal(r.json.added, 'default-pergola');
  assert.equal(r.json.rows[0].ok, true);
  assert.equal(r.json.passed, 1);
  r = await v.call('POST', '/api/bench', { input: { product: 'bioclim_px' }, expected: '8000.00', name: 'Default pergola' });
  assert.equal(r.json.added, 'default-pergola-2');
  const bad = r.json.rows[1];
  assert.equal(bad.ok, false);
  assert.equal(bad.expected, '8000.00');
  assert.equal(bad.obtained, '8310.00');
  assert.equal(bad.gap, '+310.00');
  assert.ok(Math.abs(bad.ratio - 8310 / 8000) < 1e-9);
  assert.ok(bad.problems.length > 0);
  // the file is a conformance document
  const file = JSON.parse(readFileSync(v.benchPath, 'utf8'));
  assert.equal(file.oqf, '0.1');
  assert.deepEqual(file.cases[0].expect, { status: 'ok', unitTotal: '8310.00' });
  assert.equal(file.cases[0]['x-source'], 'price list p. 12');
  // bad price, then delete
  assert.equal((await v.call('POST', '/api/bench', { input: { product: 'bioclim_px' }, expected: 'abc' })).status, 400);
  r = await v.call('DELETE', '/api/bench/default-pergola-2');
  assert.equal(r.json.rows.length, 1);
  assert.equal((await v.call('DELETE', '/api/bench/nothing')).status, 404);
  assert.equal(JSON.parse(readFileSync(v.benchPath, 'utf8')).cases.length, 1);
});

test('media paths that leave the package are refused', async () => {
  for (const p of ['/media/../tariff.json', '/media/%2e%2e/tariff.json', '/media//etc/passwd', '/media/a\\b.png']) {
    const code = await pergola.raw(p);
    assert.ok(code === 400 || code === 404, `${p} -> ${code}`);
  }
  assert.equal(await pergola.raw('/media/../tariff.json'), 400);
  assert.equal(await pergola.raw('/media/none.png'), 404);
});

test('a media file of a package is served', async () => {
  const dir = join(tmp, 'pkg');
  mkdirSync(join(dir, 'media'), { recursive: true });
  writeFileSync(join(dir, 'tariff.json'), readFileSync(join(examples, 'pergola/tariff.json')));
  writeFileSync(join(dir, 'media/a.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const v = await start(join(dir, 'tariff.json'));
  assert.equal(await v.raw('/media/media/a.svg'), 200);
  assert.equal(await v.raw('/media/tariff.json'), 404); // not a media type
});

test('an invalid tariff is reported and not evaluated', async () => {
  const bad = join(tmp, 'bad.json');
  const doc = JSON.parse(readFileSync(join(examples, 'pergola/tariff.json'), 'utf8'));
  doc.products.bioclim_px.rules = [{ id: 'r', effect: 'forbid', when: 'nope > 1', message: 'x' }];
  writeFileSync(bad, JSON.stringify(doc));
  const v = await start(bad);
  const s = (await v.call('GET', '/api/tariff')).json;
  assert.equal(s.validation.valid, false);
  assert.ok(s.validation.errors.length > 0);
  const r = await v.call('POST', '/api/eval', { input: { product: 'bioclim_px' } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /invalid/);
  // an unreadable file is reported too
  const gone = await start(join(tmp, 'missing.json'));
  assert.equal((await gone.call('GET', '/api/tariff')).json.loaded, false);
  assert.equal((await gone.call('POST', '/api/eval', { input: { product: 'x' } })).status, 400);
});

test('reloading the tariff re-reads the file', async () => {
  const file = join(tmp, 'edit.json');
  const doc = JSON.parse(readFileSync(join(examples, 'pergola/tariff.json'), 'utf8'));
  writeFileSync(file, JSON.stringify(doc));
  const v = await start(file);
  assert.equal((await v.call('GET', '/api/tariff')).json.version, '2026.1');
  doc.tariff.version = '2026.2';
  writeFileSync(file, JSON.stringify(doc));
  assert.equal((await v.call('GET', '/api/tariff')).json.version, '2026.2');
});

test('a foreign Host header and a form post are refused', async () => {
  const status = (opts) => new Promise((ok) => request({ host: '127.0.0.1', port: pergola.port, path: '/api/tariff', ...opts }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); }).end());
  assert.equal(await status({ headers: { Host: 'evil.example' } }), 403);
  const post = await new Promise((ok) => request({ host: '127.0.0.1', port: pergola.port, path: '/api/eval', method: 'POST', headers: { 'Content-Type': 'text/plain' } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); }).end('{}'));
  assert.equal(post, 415);
});

// ---- measures, eco-contribution per scheme, tax categories, description variants, nested ranges

test('the summary lists the nested ranges with their products', async () => {
  const { json } = await pergola.call('GET', '/api/tariff');
  assert.ok(json.ranges.length >= 1);
  // a range holds products or sub-ranges (section 3): walk the tree and collect the leaves
  const leaves = [];
  const walk = (r) => { assert.ok(r.id && r.label); leaves.push(...r.products.map((p) => p.id)); r.ranges.forEach(walk); };
  json.ranges.forEach(walk);
  assert.ok(json.ranges.some((r) => r.ranges.length > 0), 'a range with sub-ranges');
  assert.deepEqual(leaves.sort(), ['bioclim_px', 'screen_zip']);
  assert.equal(json.ranges[0].description, 'Everything for a covered terrace.'); // default variant
});

test('the form carries the measures with their totals, and the eco entries per scheme', async () => {
  const { json } = await pergola.call('POST', '/api/eval', { input: { ...SCREENS, quantity: 2 } });
  const f = json.form;
  const w = f.measures.find((m) => m.id === 'weight');
  assert.equal(w.unit, 'KGM');
  assert.equal(w.total, w.value * 2, 'the total is the value times the quantity');
  const own = f.components.find((c) => c.id === 'left_screen').instances[0].measures[0];
  assert.ok(w.value > own.value, 'the value of the parent includes its component'); // the screen weighs something
  assert.deepEqual(f.eco.map((e) => [e.scheme, e.taxCategory]), [['FR-REP-PMCB', 'standard'], ['FR-DEEE', 'standard']]);
  // the eco amounts are outside the totals
  assert.equal(f.total, json.result.total);
  const ecoLine = f.lines.find((l) => l.kind === 'eco');
  assert.equal(ecoLine.scheme, 'FR-REP-PMCB');
  assert.equal(ecoLine.taxCategory, 'standard');
  // the instance has its own measures and eco entries
  const screen = f.components.find((c) => c.id === 'left_screen').instances[0];
  assert.equal(screen.measures[0].id, 'weight');
  assert.ok(screen.eco.length >= 1);
});

test('an eco entry without tax category is passed as it is; a tariff without measures gives an empty list', async () => {
  const { json } = await shutter.call('POST', '/api/eval', { input: { product: 'vr_alu37' } });
  assert.deepEqual(json.form.eco, [{ scheme: 'FR-REP-PMCB', unitAmount: '2.10', total: '2.10' }]);
  assert.deepEqual(json.form.measures, []);
});

test('the description variant is chosen by the request, with the fallback of section 2.6', async () => {
  const ask = async (variant) => (await pergola.call('POST', '/api/eval', { input: { product: 'bioclim_px' }, ...(variant ? { variant } : {}) })).json.form.description;
  assert.equal(await ask(), 'Self-supporting aluminium pergola with rotating roof slats.');
  assert.equal(await ask('simple'), 'A roof that opens and closes like blinds, to choose between sun and shade.');
  assert.match(await ask('detailed'), /Aluminium structure on 4 or 6 posts/);
  assert.match(await ask('factory'), /^Cut list/);
  // `false` means "none, on purpose": no fallback on `default`
  assert.equal(await ask('supplier'), null);
  // a variant the description does not have falls back on `default`
  assert.equal(await ask('custom'), 'Self-supporting aluminium pergola with rotating roof slats.');
  // not an identifier: the default variant
  assert.equal(await ask('../x'), 'Self-supporting aluminium pergola with rotating roof slats.');
  // the ranges follow the variant too
  const r = (await pergola.call('POST', '/api/eval', { input: { product: 'bioclim_px' }, variant: 'simple' })).json.ranges;
  assert.equal(r[0].description, 'Shade and shelter for your terrace.');
});

test('the form carries the performances of the item and its certifications as badges; the supplier certificates are in the summary', async () => {
  const { json } = await shutter.call('POST', '/api/eval', { input: { product: 'vr_alu37' } });
  const f = json.form;
  assert.deepEqual(f.performances.map((p) => [p.id, p.label, p.value, p.unitText, p.standard]), [
    ['wind_class', 'Wind resistance class', '3', null, 'EN 13659'],
    ['thermal_delta_r', 'Additional thermal resistance ΔR', 0.19, 'm²·K/W', 'EN 13125'],
  ]);
  assert.deepEqual(f.certifications.map((c) => [c.scheme, c.label, c.reference, c.level]), [['CE', 'CE marking', 'EN 13659', null], ['QUALICOAT', 'Qualicoat powder coating', null, 'Class 1']]);
  // the configuration changes both: wide, golden oak
  const wide = (await shutter.call('POST', '/api/eval', { input: { product: 'vr_alu37', values: { width: 2500, height: 2000, operation: 'wired', slat_color: 'oak' } } })).json.form;
  assert.equal(wide.performances[0].value, '2');
  assert.deepEqual(wide.certifications.map((c) => c.scheme), ['CE']);
  // the supplier's certificates are static: in the summary, not in a form
  const sum = (await shutter.call('GET', '/api/tariff')).json;
  assert.deepEqual(sum.supplierCertifications.map((c) => [c.scheme, c.label, c.reference, c.validTo]), [['ISO-9001', { en: 'Quality management system', fr: 'Système de management de la qualité' }, 'ISO 9001:2015', '2028-06-30']]);
  // a tariff with none gives empty lists
  assert.deepEqual((await pergola.call('POST', '/api/eval', { input: { product: 'bioclim_px' } })).json.form.performances, []);
  assert.deepEqual((await pergola.call('GET', '/api/tariff')).json.supplierCertifications, []);
});

test('a certification logo is the first image of its media, served by /media; an instance has its own performances', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oqf-cert-'));
  cpSync(join(examples, 'roller-shutter/translations'), join(dir, 'translations'), { recursive: true }); // the example declares its catalogues
  mkdirSync(join(dir, 'media'));
  writeFileSync(join(dir, 'media', 'ce.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const doc = JSON.parse(readFileSync(join(examples, 'roller-shutter/tariff.json'), 'utf8'));
  doc.products.vr_alu37.certifications = [{ id: 'ce', scheme: 'CE', label: 'CE', url: 'https://example.com/ce', media: [{ path: 'media/ce.pdf', role: 'document' }, { path: 'media/ce.svg', role: 'icon' }] }];
  writeFileSync(join(dir, 'tariff.json'), JSON.stringify(doc));
  const v = await start(join(dir, 'tariff.json'));
  const c = (await v.call('POST', '/api/eval', { input: { product: 'vr_alu37' } })).json.form.certifications.find((x) => x.id === 'ce');
  assert.deepEqual(c.logo, { path: 'media/ce.svg', label: null });
  assert.equal(c.url, 'https://example.com/ce');
  assert.equal((await fetch(`http://127.0.0.1:${v.port}/media/media/ce.svg`)).status, 200);
});

test('the page script is valid and wires the new displays', async () => {
  const src = await (await fetch(`http://127.0.0.1:${pergola.port}/app.js`)).text();
  assert.doesNotThrow(() => new vm.Script(src)); // the browser-only script at least compiles
  for (const word of ['rangeTree', 'ecoTable', 'measuresTable', 'performancesTable', 'certificationBadges', 'S.variant', 'taxCategory']) assert.ok(src.includes(word), word);
});

const suite = join(fileURLToPath(import.meta.url), '../../../../spec/conformance/0.1/valid');

test('the summary lists the markets; any language tag and market are accepted in the input, a wrong one is a 400', async () => {
  const w = await start(join(examples, 'window/tariff.json'));
  const s = (await w.call('GET', '/api/tariff')).json;
  assert.deepEqual([s.markets, s.defaultMarket, s.languages], [['FR', 'BE'], 'FR', ['en', 'fr', 'fr-BE', 'nl-BE']]);
  const be = await w.call('POST', '/api/eval', { input: { product: 'pvc_1', language: 'fr-BE', market: 'BE' } });
  assert.equal(be.status, 200);
  assert.equal(be.json.result.market, 'BE');
  assert.equal(be.json.result.lines[0].label, 'Châssis PVC, 1 vantail');
  // the language information: texts written in fr-BE and those that fall back
  assert.deepEqual([be.json.language.tag, be.json.language.written > 0, be.json.language.fallback > 0], ['fr-BE', true, true]);
  assert.equal((await w.call('POST', '/api/eval', { input: { product: 'pvc_1', language: 'fr_BE' } })).status, 400);
  assert.equal((await w.call('POST', '/api/eval', { input: { product: 'pvc_1', market: 'UK' } })).status, 400);
});

test('the lists follow the market: hide removes, block and warn are flagged', async () => {
  const m = await start(join(suite, 'market-restrictions/tariff.json'));
  const ids = (a) => a.ranges[0].products.map((p) => `${p.id}${p.mode ? `:${p.mode}` : ''}`);
  const be = (await m.call('POST', '/api/eval', { input: { product: 'awning', market: 'BE' } })).json;
  assert.deepEqual(ids(be), ['awning', 'awning_fr:block', 'awning_sides', 'awning_sides_block']);
  assert.deepEqual(be.products.map((p) => p.id), ['awning', 'awning_fr', 'screen', 'awning_sides', 'awning_sides_block']); // awning_hidden is hidden; screen is in no range
  const fr = (await m.call('POST', '/api/eval', { input: { product: 'awning', market: 'FR' } })).json;
  assert.deepEqual(ids(fr), ['awning', 'awning_fr', 'awning_hidden', 'awning_sides', 'awning_sides_block']);
  const none = (await m.call('POST', '/api/eval', { input: { product: 'awning' } })).json;
  assert.equal(none.ranges[0].products.length, 5);
});

test('the page script has the language and market fields', async () => {
  const src = await (await fetch(`http://127.0.0.1:${pergola.port}/app.js`)).text();
  for (const word of ['tagInput', 'languageNote', 'marketTag']) assert.ok(src.includes(word), word);
});

test('the form carries the assembly of a component (integrated shutter of the window example), null when the tariff does not state it', async () => {
  const v = await start(join(examples, 'window/tariff.json'));
  const form = (await v.call('POST', '/api/eval', { input: { product: 'pvc_1' } })).json.form;
  assert.equal(form.components.find((c) => c.id === 'shutter').assembly, 'integrated');
  const none = (await pergola.call('POST', '/api/eval', { input: { product: 'bioclim_px' } })).json.form;
  assert.equal(none.components.find((c) => c.id === 'left_screen').assembly, null);
});
