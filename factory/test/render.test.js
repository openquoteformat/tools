// render.test.js: a fill plan -> HTML -> PDF with real fields (Part 4 sections 8 to 10). Real Chrome, real PDFs in a temporary folder.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadFactoryPackage, makePlan, FactoryError, canonicalJson, planHash } from '../src/index.js';
import { renderPlan } from '../src/render.js';
import { loadPdf } from '@openquoteformat/print/pdfdoc';
import { mergePdfs } from '@openquoteformat/print/pdf';
import { buildOrder, win, door } from './helpers.js';

const RENDER_PKG = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'render-pkg');
const pkg = loadFactoryPackage(RENDER_PKG);
const REQ = { locale: 'en', generatedOn: '2026-12-18' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-render-'));
let n = 0;
const out = () => path.join(tmp, `case-${++n}`);

const order = (items) => buildOrder(items, { tariff: { id: 'demo_factory', version: '2026.1', sha256: pkg.tariffSha256 } });
/** 13 windows (13 distinct entries: perPage 12 gives two pages) and one door. */
const thirteen = () => {
  const items = [];
  for (let i = 1; i <= 13; i++) items.push(win(i, `Window ${i}`, { width: 900 + i * 100, height: 1000 + i * 90, ...(i % 3 === 0 ? { colour: 'anthracite_7016' } : {}), ...(i === 4 ? { colour: 'special' } : {}), ...(i === 5 ? { glass: 'dg_acoustic_44_2' } : {}), ...(i === 12 ? { width: 2200, height: 2100 } : {}) }));
  items.push(door(14, 'Front door'));
  return order(items);
};

/** The fields of a PDF: name, type, value (text), checked (box), selected (radio), readonly. */
async function readFields(file) {
  const pdf = await loadPdf(fs.readFileSync(file));
  return pdf.getForm().getFields().map((f) => {
    const type = f.constructor.name.replace('PDF', '');
    return { name: f.getName(), type, readonly: f.isReadOnly(), ...(type === 'TextField' ? { value: f.getText() ?? '' } : {}), ...(type === 'CheckBox' ? { checked: f.isChecked() } : {}), ...(type === 'RadioGroup' ? { selected: f.getSelected() ?? null, options: f.getOptions() } : {}) };
  });
}
const byName = (fields) => new Map(fields.map((f) => [f.name, f]));
const pageSizes = async (file) => (await loadPdf(fs.readFileSync(file))).getPages().map((p) => p.getSize().width > p.getSize().height ? 'landscape' : 'portrait');
const sectionsOf = (html) => html.split('<section class="oqf-page').slice(1);

let main, plan, fields;
before(async () => {
  plan = makePlan(thirteen(), pkg, REQ);
  main = await renderPlan(plan, pkg, { out: out() });
  fields = await readFields(main.documents[0].pdf);
});

test('a table of 13 entries with perPage 12 is two pages of the paper of its form, then the door card', async () => {
  assert.equal(plan.forms[0].sheets.length, 2);
  assert.equal(main.errors.length, 0, JSON.stringify(main.errors));
  assert.equal(main.ok, true);
  assert.equal(main.documents.length, 1);
  assert.equal(main.documents[0].pages, 3);
  assert.deepEqual(await pageSizes(main.documents[0].pdf), ['landscape', 'landscape', 'portrait'], 'each page has the paper of its form');
});

test('header repeated on every page, unique field names, blank lines editable, page 2 / 2', () => {
  const m = byName(fields);
  assert.equal(m.size, fields.length, 'the names of the fields are unique');
  for (const s of [1, 2]) assert.equal(m.get(`order-table__s${s}__c__customer`).value, 'Northern Shutters', `the header is repeated on page ${s}`);
  assert.equal(m.get('order-table__s1__r1__mark').value, 'Window 1');
  assert.equal(m.get('order-table__s2__r1__mark').value, 'Window 13');
  // the blank lines of the last page: 11 lines, empty, editable
  for (let r = 2; r <= 12; r++) {
    const f = m.get(`order-table__s2__r${r}__mark`);
    assert.ok(f, `r${r} exists`);
    assert.equal(f.value, '');
    assert.equal(f.readonly, false, 'a blank line is editable');
  }
  assert.equal(m.has('order-table__s2__r13__mark'), false, 'only perPage lines');
  assert.equal(m.get('order-table__s2__t__qty_total').value, '13', 'the total of the form is on the last page');
  assert.equal(m.has('order-table__s1__t__qty_total'), false, 'and not on the other pages');
  const pages = sectionsOf(fs.readFileSync(main.documents[0].html, 'utf8'));
  assert.match(pages[0], /Page 1 \/ 2/);
  assert.match(pages[1], /Page 2 \/ 2/);
});

test('page 2 / 2 is written in the PDF itself', { skip: !(() => { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })() }, () => {
  const t = execFileSync('pdftotext', ['-f', '2', '-l', '2', '-layout', main.documents[0].pdf, '-']).toString();
  assert.match(t, /Page 2 \/ 2/);
});

test('the check boxes and the radio groups take the state of the plan, read back from the PDF', () => {
  const m = byName(fields);
  // window 5: acoustic glazing; window 12: wide and tall; window 4: special colour
  assert.equal(m.get('order-table__s1__r5__acoustic').checked, true);
  assert.equal(m.get('order-table__s1__r1__acoustic').checked, false);
  assert.equal(m.get('order-table__s1__r12__wide').checked, true);
  assert.equal(m.get('order-table__s1__r12__tall').checked, true);
  assert.equal(m.get('order-table__s1__r4__special').checked, true);
  assert.equal(m.get('order-table__s1__r4__colour').selected, 'special');
  assert.equal(m.get('order-table__s1__r1__colour').selected, 'white_9016');
  assert.equal(m.get('order-table__s1__r3__colour').selected, 'anthracite_7016');
  assert.deepEqual(m.get('order-table__s1__r1__colour').options.sort(), ['anthracite_7016', 'special', 'white_9016']);
  // a blank line: a group of choices with nothing chosen
  assert.equal(m.get('order-table__s2__r5__colour').selected, null);
  // the door card (a Liquid template with tick and pick)
  assert.equal(m.get('door-card__s1__r1__has_fanlight').checked, true);
  assert.equal(m.get('door-card__s1__r1__double').checked, false);
  assert.equal(m.get('door-card__s1__r1__hand').selected, 'left');
  assert.equal(m.get('door-card__s1__r1__lock').value, 'S5');
});

test('a todo cell is an empty, highlighted field and is not ticked', () => {
  const m = byName(fields);
  assert.equal(m.get('order-table__s1__r5__glass_code').value, '', 'the glass of window 5 is not in the table');
  assert.equal(m.get('door-card__s1__r1__barrel').value, '');
  const html = fs.readFileSync(main.documents[0].html, 'utf8');
  assert.match(html, /data-slot="glass_code" data-state="todo"/);
  assert.match(html, /oqf-slot--todo/);
  assert.match(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'factory.css'), 'utf8'), /--oqf-todo-bg/);
});

test('codes (used: true) lists only the codes of the page', () => {
  const [p1, p2] = sectionsOf(fs.readFileSync(main.documents[0].html, 'utf8'));
  const legend = (page, i) => [...page.split(`data-legend="${i}"`)[1].split('</div></div></div>')[0].matchAll(/<b>([^<]+)<\/b>/g)].map((x) => x[1]);
  assert.deepEqual(legend(p1, 0).sort(), ['A', 'B', 'S'], 'page 1 uses white, anthracite and special');
  assert.deepEqual(legend(p1, 1), ['D1'], 'the acoustic glass has no code on page 1');
  assert.deepEqual(legend(p2, 0), ['B'], 'page 2 has one window: white only');
  assert.deepEqual(legend(p2, 1), ['D1']);
  // the template form: the lock S5 is used, S3 is not
  const card = sectionsOf(fs.readFileSync(main.documents[0].html, 'utf8'))[2];
  assert.match(card, /<b>S5<\/b>/);
  assert.doesNotMatch(card, /<b>S3<\/b>/);
});

test('codes with used: false lists every code of the table', async () => {
  const p = { ...pkg, factory: { ...pkg.factory, forms: { ...pkg.factory.forms, 'door-card': { ...pkg.factory.forms['door-card'], template: pkg.factory.forms['door-card'].template.replace('{% codes "lock_code" %}', '{% codes "lock_code", used: false %}') } } } };
  const r = await renderPlan(makePlan(order([door(1, 'Door')]), p, REQ), p, { out: out() });
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  assert.match(html, /<b>S5<\/b>/);
  assert.match(html, /<b>S3<\/b>/);
});

test('the plan is attached as oqf-plan.json, its hash is in the properties; attachPlan: false leaves no file', async () => {
  const pdf = await loadPdf(fs.readFileSync(main.documents[0].pdf));
  const files = pdf.getAttachments();
  assert.deepEqual(files.map((f) => f.name), ['oqf-plan.json']);
  const text = Buffer.from(files[0].data).toString('utf8');
  assert.equal(text, canonicalJson(plan));
  assert.deepEqual(JSON.parse(text), plan);
  assert.ok(pdf.getKeywords().includes(`oqf-plan-sha256:${planHash(plan)}`));
  const small = makePlan(order([win(1, 'Only window')]), pkg, REQ);
  const r = await renderPlan(small, pkg, { out: out(), attachPlan: false });
  const bare = await loadPdf(fs.readFileSync(r.documents[0].pdf));
  assert.deepEqual(bare.getAttachments(), []);
  assert.ok(!(bare.getKeywords() ?? '').includes('oqf-plan-sha256'));
});

test('several forms in one document: one PDF, every field of every form is there, nothing renamed', () => {
  const names = fields.map((f) => f.name);
  assert.equal(main.documents[0].fields.length, fields.length, 'the fields the renderer reports are the fields of the PDF');
  assert.deepEqual(main.documents[0].fields.map((f) => f.name).sort(), [...names].sort());
  assert.ok(names.some((x) => x.startsWith('order-table__')) && names.some((x) => x.startsWith('door-card__')));
  assert.ok(!names.some((x) => /__d\d+$/.test(x)), 'no renamed field');
});

test('documents: per-form gives one PDF for each form, and merging them keeps every field with no rename', async () => {
  const p = makePlan(thirteen(), pkg, { ...REQ, documents: 'per-form' });
  const r = await renderPlan(p, pkg, { out: out() });
  assert.equal(r.documents.length, 2);
  assert.deepEqual(r.documents.map((d) => d.pages), [2, 1]);
  const merged = path.join(tmp, 'merged.pdf');
  const m = await mergePdfs(r.documents.map((d) => d.pdf), merged);
  assert.deepEqual(m.renamed, []);
  const all = await readFields(merged);
  assert.equal(all.length, r.documents.reduce((s, d) => s + d.fields.length, 0));
  assert.equal(new Set(all.map((f) => f.name)).size, all.length);
});

test('a character the font cannot draw is a visible, counted error, never a "?"', async () => {
  const p = makePlan(order([win(1, 'Łódź window'), win(2, 'Café')]), pkg, REQ);
  const r = await renderPlan(p, pkg, { out: out() });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, 'glyph-missing');
  assert.equal(r.errors[0].slot, 'mark');
  assert.match(r.errors[0].message, /U\+0141/);
  const f = byName(await readFields(r.documents[0].pdf));
  assert.equal(f.get('order-table__s1__r1__mark').value, '', 'the field is left empty');
  assert.equal(f.get('order-table__s1__r2__mark').value, 'Café', 'a letter the font has is written');
  const html = fs.readFileSync(r.documents[0].html, 'utf8');
  assert.match(html, /oqf-slot--error/);
  assert.match(html, /data-oqf-error="glyph-missing"/);
  assert.doesNotMatch(html, /value="\?"/);
  assert.equal(r.documents[0].errors.length, 1);
});

test('a design wider than its paper is refused (design-overflow), and a column of an unknown slot is refused (rule F12)', async () => {
  const widen = (change) => ({ ...pkg, factory: { ...pkg.factory, forms: { ...pkg.factory.forms, 'order-table': { ...pkg.factory.forms['order-table'], design: change(structuredClone(pkg.factory.forms['order-table'].design)) } } } });
  const p = makePlan(order([win(1, 'W')]), pkg, REQ);
  const wide = widen((d) => { d.columns[1].w = 80; return d; });
  await assert.rejects(renderPlan(p, wide, { out: out() }), (e) => e instanceof FactoryError && e.code === 'design-overflow' && /columns are \d+ mm wide/.test(e.message));
  const tall = widen((d) => { d.rowHeight = 20; return d; });
  await assert.rejects(renderPlan(p, tall, { out: out() }), (e) => e.code === 'design-overflow' && /high/.test(e.message));
  // a slot that is declared and not drawn is only a warning (section 12, F12); a column that names a slot the mapping does not declare is refused
  const unknown = widen((d) => { d.columns.push({ slot: 'nosuch', w: 5 }); return d; });
  await assert.rejects(renderPlan(p, unknown, { out: out() }), (e) => e.code === 'design' && e.rule === 'F12' && /nosuch/.test(e.message));
});

test('a price function in a template is refused before rendering (F10); rows in a sheet is a visible, counted error', async () => {
  const card = pkg.factory.forms['door-card'];
  const withTemplate = (template) => ({ ...pkg, factory: { ...pkg.factory, forms: { ...pkg.factory.forms, 'door-card': { ...card, template } } } });
  const priced = withTemplate(`${card.template}{{ 12 | euros }}`);
  await assert.rejects(renderPlan(makePlan(order([door(1, 'Door')]), priced, REQ), priced, { out: out() }), (e) => e instanceof FactoryError && e.rule === 'F10' && /euros/.test(e.message));
  const p = withTemplate(`${card.template}{% rows %}x{% endrows %}`);
  const r = await renderPlan(makePlan(order([door(1, 'Door')]), p, REQ), p, { out: out() });
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.code).sort(), ['rows-not-table']);
});

test('an entry slot written outside rows and a unknown slot are visible errors', async () => {
  const card = pkg.factory.forms['door-card'];
  const p = { ...pkg, factory: { ...pkg.factory, forms: { ...pkg.factory.forms, 'door-card': { ...card, template: `${card.template}{% slot "nope" %}{% tick slot: "width" %}` } } } };
  const r = await renderPlan(makePlan(order([door(1, 'Door')]), p, REQ), p, { out: out() });
  assert.deepEqual(r.errors.map((e) => e.code).sort(), ['slot-unknown', 'tick-type']);
});

test('the same plan gives the same HTML', async () => {
  const p = makePlan(order([win(1, 'A'), door(2, 'B')]), pkg, REQ);
  const a = await renderPlan(p, pkg, { out: out() }), b = await renderPlan(p, pkg, { out: out() });
  assert.equal(fs.readFileSync(a.documents[0].html, 'utf8'), fs.readFileSync(b.documents[0].html, 'utf8'));
});

const gotenberg = process.env.GOTENBERG_URL ?? 'http://127.0.0.1:3001';
const gotenbergUp = await fetch(`${gotenberg}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
test('Gotenberg gives the same fields (optional: runs when a Gotenberg answers)', { skip: !gotenbergUp }, async () => {
  const small = makePlan(order([win(1, 'G window'), door(2, 'G door')]), pkg, REQ);
  const r = await renderPlan(small, pkg, { out: out(), engine: 'gotenberg', gotenberg });
  const f = await readFields(r.documents[0].pdf);
  const c = await readFields((await renderPlan(small, pkg, { out: out() })).documents[0].pdf);
  assert.deepEqual(f.map((x) => x.name).sort(), c.map((x) => x.name).sort());
  assert.equal(byName(f).get('door-card__s1__r1__has_fanlight').checked, true);
});
