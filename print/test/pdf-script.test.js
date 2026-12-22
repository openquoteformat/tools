// Nothing but a calculation of Part 3 §11.3 becomes a script of the PDF: not a field written by hand, not a link of the page.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from '../src/build.js';
import { validatePackage } from '../src/validate.js';
import { processFields } from '../src/fields.js';
import { renderPdf, assertPdfa, findChrome } from '../src/pdf.js';
import { createPdf, loadPdf, PDFName, PDFDict, PDFString } from '../src/pdfdoc.js';
import { hasSpec } from './support.js';
import { mkdir, cleanup, copyExample, seal, manifestOf, writeManifest } from './pkg-helpers.js';

after(cleanup);
const attr = (spec) => `data-oqf-field='${JSON.stringify(spec).replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;')}'`;
const field = (spec) => `<span class="oqf-field" ${attr(spec)} style="display:inline-block;width:30mm;height:7mm"><a class="oqf-anchor" style="display:block;height:7mm" href="oqf-field:${spec.name}">x</a></span>`;
/** processFields on a PDF with one blank page (no anchor is needed to refuse a specification). */
async function fields(html) {
  const dir = mkdir(), doc = await createPdf(); doc.addPage();
  fs.writeFileSync(path.join(dir, 'a.pdf'), await doc.save()); fs.writeFileSync(path.join(dir, 'a.html'), html);
  return processFields(path.join(dir, 'a.pdf'), path.join(dir, 'b.pdf'), path.join(dir, 'a.html'));
}
// each would be a script of the PDF: the last ones hold no identifier at all, or hide in a string
const BAD = [
  '1);app.launchURL("http://x.example");(1', 'qty;this.submitForm("http://x.example")', 'qty.constructor', '[]+[]', '(![]+[])', '"a"', "'a'", '`a`',
  'qty=1', 'qty>1', 'a//b', 'a/*b*/', '--a', '1e5', '1..toString()', 'app.alert(1)', 'alert(1)', 'round2(1,2)', 'eval(a)', 'a b', 'qty;', '{}', '\\u0061', '', ' ', '1)+(1',
];

describe('a calc is an expression of §11.3 and nothing else', () => {
  for (const calc of BAD.filter((c) => c !== '')) test(`refused: ${calc}`, async () => {
    await assert.rejects(fields(field({ name: 't', type: 'number', calc })), (e) => e.rule === 'P8' && /field-calc/.test(e.message));
  });
  for (const [what, spec] of Object.entries({ 'a name with a quote': { name: 'a")+app.alert(1)+v("', type: 'text' }, 'a group with a space': { name: 'a', group: 'b c', type: 'radio' }, 'an unknown type': { name: 'a', type: 'button' } })) {
    test(`refused: ${what}`, async () => { await assert.rejects(fields(`<span ${attr(spec)}></span>`), (e) => e.rule === 'P8'); });
  }
  test('the calculations of §11.3 pass', async () => {
    const { assertCalc } = await import('../src/fieldspec.js');
    for (const c of ['qty1 + qty2', 'round2(qty1 * qty2)', 'qty*unit', 'qty1*120.5', 'min(a, b, 3) - max(c, -d) / (e + 1)', '-(a)']) assertCalc(c);
  });
  test('PDF/A refuses a calculation written by hand', () => {
    const f = path.join(mkdir(), 'a.html'); fs.writeFileSync(f, field({ name: 't', type: 'number', calc: 'a+b' }));
    assert.throws(() => assertPdfa(f), /PDF\/A/);
  });
});

describe('a link of the page brings no code into the PDF', { skip: !findChrome() && 'Chrome not found' }, () => {
  const render = async (body) => { const dir = mkdir(), file = path.join(dir, 'a.html'), pdf = path.join(dir, 'a.pdf'); fs.writeFileSync(file, `<!doctype html><p>x</p>${body}`); await renderPdf(file, pdf); return pdf; };
  const links = {
    'javascript:': '<a href="javascript:app.alert(1)">a</a>', 'javascript: written apart': '<a href=" Java&#9;Script:this.submitForm()">a</a>', 'data:': '<a href="data:text/html,x">a</a>', 'vbscript:': '<a href="vbscript:x">a</a>',
    'javascript: in an svg': '<svg width="90" height="30"><a href="javascript:1"><text y="20">a</text></a></svg>', 'javascript: added by a script': '<script>const a=document.createElement("a");a.href="javascript:1";a.textContent="a";document.body.append(a)</script>',
  };
  for (const [name, body] of Object.entries(links)) test(`refused: ${name}`, async () => { await assert.rejects(render(body), (e) => e.rule === 'P8'); });
  test('a hyperlink and a link inside the document stay', async () => {
    const pdf = await render('<a href="https://example.org/">a</a> <a href="mailto:a@example.org">b</a> <a href="#t">c</a><p id="t">t</p>');
    assert.ok(fs.existsSync(pdf));
  });
  test('the only script of the PDF of a calculation is that of the calculation', async () => {
    const dir = mkdir(), file = path.join(dir, 'a.html'), pdf = path.join(dir, 'a.pdf'), out = path.join(dir, 'b.pdf');
    fs.writeFileSync(file, `<!doctype html>${field({ name: 'a', type: 'number' })}${field({ name: 't', type: 'number', calc: 'round2(a*2)' })}`);
    await renderPdf(file, pdf); await processFields(pdf, out, file);
    const scripts = [];
    for (const [, o] of (await loadPdf(fs.readFileSync(out))).context.enumerateIndirectObjects()) {
      const js = o instanceof PDFDict ? o.lookupMaybe(PDFName.of('AA'), PDFDict)?.lookupMaybe(PDFName.of('C'), PDFDict)?.lookup(PDFName.of('JS'), PDFString) : null;
      if (js) scripts.push(js.decodeText());
    }
    assert.equal(scripts.length, 1); assert.match(scripts[0], /event\.value=\(round2\(v\("a"\)\*2\)\)\.toFixed\(2\);$/);
  });
});

describe('a field written by hand needs the rights of the model', { skip: !hasSpec && 'spec examples not found' }, () => {
  const withField = (spec, rights) => {
    const pkg = copyExample('roller-shutter'), main = path.join(pkg, 'print/models/price-list/main.liquid');
    fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace('{% block body %}', `{% block body %}${field(spec)}`));
    const m = manifestOf(pkg); m.rights = [...new Set([...(m.rights ?? []), ...rights])]; const model = m.models.find((x) => x.id === 'price-list'); model.rights = [...model.rights.filter((r) => !['forms.fill', 'pdf.script'].includes(r)), ...rights]; writeManifest(pkg, m);
    return seal(pkg);
  };
  const p8 = (e) => e.rule === 'P8';
  for (const [name, spec, rights] of [['a field without forms.fill', { name: 'a', type: 'text' }, []], ['a calc without pdf.script', { name: 'a', type: 'number', calc: 'b+1' }, ['forms.fill']]]) {
    test(name, async () => {
      const pkg = withField(spec, rights);
      await assert.rejects(build({ package: pkg, model: 'price-list', out: mkdir() }), p8);
      assert.ok((await validatePackage(pkg, { model: 'price-list' })).rules.includes('P8'));
    });
  }
  test('with both rights it is built', async () => {
    await build({ package: withField({ name: 'a', type: 'number', calc: 'b+1' }, ['forms.fill', 'pdf.script']), model: 'price-list', out: mkdir() });
  });
  test('code in a calc is refused at the build, whatever the rights', async () => {
    await assert.rejects(build({ package: withField({ name: 'a', type: 'number', calc: 'app.alert(1)' }, ['forms.fill', 'pdf.script']), model: 'price-list', out: mkdir() }), p8);
  });
});
