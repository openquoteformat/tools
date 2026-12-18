// Prefilled fields: checked boxes, selected radios and lists, read-only flags, numbers as text, glyph control.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPdf, loadPdf, StandardFonts, PDFName, PDFString, PDFArray, rgb, assertEncodable } from '../src/pdfdoc.js';
import { processFields } from '../src/fields.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-prefill-'));
/** A one-page PDF with one "oqf-field:NAME" link per anchor [name, value?], plus the HTML carrying the specifications. */
async function sample(tag, anchors, specs) {
  const doc = await createPdf(), page = doc.addPage([400, 400]), links = [];
  anchors.forEach(([name, v], i) => {
    links.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 340 - i * 30, 180, 360 - i * 30], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of('oqf-field:' + name + (v ? '?v=' + encodeURIComponent(v) : '')) } })));
  });
  page.node.set(PDFName.of('Annots'), doc.context.obj(links));
  const input = path.join(dir, tag + '.pdf'), html = path.join(dir, tag + '.html'), output = path.join(dir, tag + '-out.pdf');
  fs.writeFileSync(input, await doc.save());
  fs.writeFileSync(html, specs.map((s) => `<span data-oqf-field='${JSON.stringify(s)}'></span>`).join('\n'));
  return { input, html, output };
}
const form = async (file) => (await loadPdf(fs.readFileSync(file))).getForm();

describe('prefilled fields', () => {
  test('a checked box reads back as checked, the other does not', async () => {
    const f = await sample('check', [['yes'], ['no']], [{ name: 'yes', type: 'checkbox', checked: true }, { name: 'no', type: 'checkbox' }]);
    await processFields(f.input, f.output, f.html);
    const fm = await form(f.output);
    assert.equal(fm.getCheckBox('yes').isChecked(), true);
    assert.equal(fm.getCheckBox('no').isChecked(), false);
  });
  test('plain: no frame and no background on any type of field; a field names its own size', async () => {
    const f = await sample('plain', [['t'], ['c'], ['r1', 'a'], ['r2', 'b']], [{ name: 't', type: 'text', value: 'x', size: 7 }, { name: 'c', type: 'checkbox', checked: true }, { name: 'r1', group: 'g', type: 'radio', value: 'a' }, { name: 'r2', group: 'g', type: 'radio', value: 'b', selected: 'b' }]);
    await processFields(f.input, f.output, f.html, { plain: true, fontSize: 9 });
    const doc = await loadPdf(fs.readFileSync(f.output)), fm = doc.getForm();
    for (const field of fm.getFields()) for (const w of field.acroField.getWidgets()) assert.equal(w.dict.get(PDFName.of('MK')), undefined, `${field.getName()}: no /MK (no white background, no black frame)`);
    assert.equal(fm.getTextField('t').acroField.getDefaultAppearance().includes(' 7 Tf'), true, 'the size of the field wins over the option');
    assert.equal(fm.getCheckBox('c').isChecked(), true);
    assert.equal(fm.getRadioGroup('g').getSelected(), 'b');
  });
  test('a radio group keeps the selected choice', async () => {
    const f = await sample('radio', [['r1', 'a'], ['r2', 'b']], [{ name: 'r1', group: 'g', type: 'radio', value: 'a' }, { name: 'r2', group: 'g', type: 'radio', value: 'b', selected: true }]);
    await processFields(f.input, f.output, f.html);
    assert.equal((await form(f.output)).getRadioGroup('g').getSelected(), 'b');
  });
  test('a list keeps its selected option (and falls back on the first one)', async () => {
    const f = await sample('list', [['d1'], ['d2']], [{ name: 'd1', type: 'select', options: 'a|b|c', selected: 'c' }, { name: 'd2', type: 'select', options: 'a|b|c' }]);
    await processFields(f.input, f.output, f.html);
    const fm = await form(f.output);
    assert.deepEqual(fm.getDropdown('d1').getSelected(), ['c']);
    assert.deepEqual(fm.getDropdown('d2').getSelected(), ['a']);
  });
  test('read-only applies to text and to boxes', async () => {
    const f = await sample('ro', [['t'], ['c'], ['w']], [{ name: 't', type: 'text', value: 'x', readonly: true }, { name: 'c', type: 'checkbox', checked: true, readonly: true }, { name: 'w', type: 'text' }]);
    await processFields(f.input, f.output, f.html);
    const fm = await form(f.output);
    assert.equal(fm.getTextField('t').isReadOnly(), true);
    assert.equal(fm.getCheckBox('c').isReadOnly(), true);
    assert.equal(fm.getCheckBox('c').isChecked(), true);
    assert.equal(fm.getTextField('w').isReadOnly(), false);
  });
  test('a numeric value is written as a string', async () => {
    const f = await sample('num', [['n']], [{ name: 'n', type: 'number', value: 1200 }]);
    await processFields(f.input, f.output, f.html);
    assert.equal((await form(f.output)).getTextField('n').getText(), '1200');
  });
  test('a one-line text field keeps the 0.2 look: 10 pt by default, fontSize overrides', async () => {
    const f = await sample('one', [['t']], [{ name: 't', type: 'text', value: 'x' }]);
    await processFields(f.input, f.output, f.html);
    assert.match((await form(f.output)).getTextField('t').acroField.getDefaultAppearance(), /10 Tf/);
    await processFields(f.input, f.output, f.html, { fontSize: 7 });
    assert.match((await form(f.output)).getTextField('t').acroField.getDefaultAppearance(), /7 Tf/);
  });
  test('multiline text gets a bounded size, an explicit fontSize wins', async () => {
    const long = Array.from({ length: 30 }, (_, i) => 'Ligne ' + i).join('\n');
    const f = await sample('size', [['m']], [{ name: 'm', type: 'textarea', value: long }]);
    await processFields(f.input, f.output, f.html);
    const da = (await form(f.output)).getTextField('m').acroField.getDefaultAppearance();
    const size = Number(/(\d+(?:\.\d+)?) Tf/.exec(da)[1]);
    assert.ok(size > 0 && size <= 9, 'multiline size is bounded by 9 pt, got ' + size);
    await processFields(f.input, f.output, f.html, { fontSize: 12 });
    assert.match((await form(f.output)).getTextField('m').acroField.getDefaultAppearance(), /12 Tf/);
  });
  test('a character outside the font stops the writing instead of printing "?"', async () => {
    const f = await sample('glyph', [['t']], [{ name: 't', type: 'text', value: 'Łódź' }]);
    await assert.rejects(() => processFields(f.input, f.output, f.html), /glyph-missing: Ł/);
  });
  test('assertEncodable accepts WinAnsi text and names the first missing character', async () => {
    const doc = await createPdf(), font = await doc.embedFont(StandardFonts.Helvetica);
    assert.doesNotThrow(() => assertEncodable('é à ç œ ñ € 1 234,50', font));
    assert.throws(() => assertEncodable('Łódź', font), /^Error: glyph-missing: Ł$/);
    assert.throws(() => assertEncodable('ok 😀', font), /glyph-missing: 😀/);
  });
});
