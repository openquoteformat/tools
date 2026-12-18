// mergePdfs keeps the form fields of every part and renames duplicated names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPdf, loadPdf, rgb, PDFName, PDFString, PDFArray, PDFDict } from '../src/pdfdoc.js';
import { processFields } from '../src/fields.js';
import { mergePdfs } from '../src/pdf.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-merge-'));
/** A PDF with the given fields: [{ name, kind, text?, group? }]. */
async function withFields(tag, fields, pages = 1) {
  const doc = await createPdf(), form = doc.getForm();
  const pgs = Array.from({ length: pages }, () => doc.addPage([300, 300]));
  fields.forEach((s, i) => {
    const o = { x: 20, y: 250 - i * 30, width: 120, height: 20, borderColor: rgb(0, 0, 0), borderWidth: 1 };
    if (s.kind === 'check') { const c = form.createCheckBox(s.name); c.addToPage(pgs[0], o); if (s.on) c.check(); }
    else if (s.kind === 'radio') { const r = form.createRadioGroup(s.name); r.addOptionToPage('a', pgs[0], o); r.addOptionToPage('b', pgs[0], { ...o, x: 160 }); r.select('b'); }
    else { const t = form.createTextField(s.name); t.setText(s.text ?? ''); t.addToPage(pgs[0], o); }
  });
  const file = path.join(dir, tag + '.pdf'); fs.writeFileSync(file, await doc.save()); return file;
}

test('two PDFs with fields: every field survives, the duplicate is renamed', async () => {
  const a = await withFields('a', [{ name: 'qty', text: 'one' }, { name: 'ok', kind: 'check', on: true }, { name: 'grp', kind: 'radio' }]);
  const b = await withFields('b', [{ name: 'qty', text: 'two' }, { name: 'other', text: 'x' }]);
  const out = path.join(dir, 'm.pdf');
  const r = await mergePdfs([a, b], out);
  const doc = await loadPdf(fs.readFileSync(out)), fields = doc.getForm().getFields();
  assert.equal(doc.getPageCount(), 2);
  assert.equal(fields.length, 5, 'sum of the fields: ' + fields.map((f) => f.getName()));
  const names = fields.map((f) => f.getName());
  assert.equal(new Set(names).size, names.length, 'names are unique');
  assert.deepEqual(r.renamed, [{ from: 'qty', to: 'qty__d1' }]);
  assert.equal(doc.getForm().getTextField('qty').getText(), 'one');
  assert.equal(doc.getForm().getTextField('qty__d1').getText(), 'two');
  assert.equal(doc.getForm().getCheckBox('ok').isChecked(), true);
  assert.equal(doc.getForm().getRadioGroup('grp').getSelected(), 'b');
});
test('PDFs without fields merge as before and report nothing renamed', async () => {
  const mk = async (t) => { const d = await createPdf(); d.addPage([200, 200]); const f = path.join(dir, t + '.pdf'); fs.writeFileSync(f, await d.save()); return f; };
  const out = path.join(dir, 'plain.pdf');
  const r = await mergePdfs([await mk('p1'), await mk('p2')], out);
  assert.deepEqual(r.renamed, []);
  const doc = await loadPdf(fs.readFileSync(out)); assert.equal(doc.getPageCount(), 2); assert.equal(doc.getForm().getFields().length, 0);
});

/** A PDF made by processFields: qty, price, total = calc(qty*price). */
async function bon(tag, fontKey) {
  const doc = await createPdf(), page = doc.addPage([400, 300]);
  const names = ['qty', 'price', 'total'];
  page.node.set(PDFName.of('Annots'), doc.context.obj(names.map((n, i) => doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 240 - i * 30, 140, 260 - i * 30], A: { S: 'URI', URI: PDFString.of('oqf-field:' + n) } })))));
  const input = path.join(dir, tag + '.pdf'), html = path.join(dir, tag + '.html'), output = path.join(dir, tag + '-f.pdf');
  fs.writeFileSync(input, await doc.save());
  const specs = [{ name: 'qty', type: 'number', value: 2 }, { name: 'price', type: 'number', value: 3 }, { name: 'total', type: 'number', calc: 'qty*price', readonly: true }];
  fs.writeFileSync(html, specs.map((s) => `<i data-oqf-field='${JSON.stringify(s)}'></i>`).join(''));
  await processFields(input, output, html);
  const d = await loadPdf(fs.readFileSync(output)), font = d.context.register(d.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' })); // the library writes no /DR: add one
  d.catalog.lookup(PDFName.of('AcroForm'), PDFDict).set(PDFName.of('DR'), d.context.obj({ Font: { [fontKey]: font } }));
  fs.writeFileSync(output, await d.save());
  return output;
}
const script = (doc, name) => {
  const f = doc.getForm().getTextField(name).acroField.dict;
  return f.lookup(PDFName.of('AA'), PDFDict).lookup(PDFName.of('C'), PDFDict).lookup(PDFName.of('JS')).decodeText();
};

test('merged bons: each calc script follows its own file renamed fields; /CO and /DR are carried', async () => {
  const out = path.join(dir, 'bons.pdf');
  const r = await mergePdfs([await bon('b1', 'Helv'), await bon('b2', 'Other')], out);
  assert.deepEqual(r.renamed.map((x) => x.to), ['qty__d1', 'price__d1', 'total__d1']);
  const doc = await loadPdf(fs.readFileSync(out));
  assert.match(script(doc, 'total'), /v\("qty"\)\*v\("price"\)/);
  const second = script(doc, 'total__d1');
  assert.match(second, /v\("qty__d1"\)\*v\("price__d1"\)/); assert.doesNotMatch(second, /v\("qty"\)/);
  const acro = doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict), co = acro.lookup(PDFName.of('CO'), PDFArray);
  assert.deepEqual(Array.from({ length: co.size() }, (_, k) => co.lookup(k, PDFDict).lookup(PDFName.of('T')).decodeText()), ['total', 'total__d1']);
  const fonts = acro.lookup(PDFName.of('DR'), PDFDict).lookup(PDFName.of('Font'), PDFDict);
  assert.ok(fonts.has(PDFName.of('Helv')) && fonts.has(PDFName.of('Other')), 'default resources of both files carried');
});
