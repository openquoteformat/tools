// fields.js: `oqf print fields` = AcroForm post-processing, common to the three engines. It replaces the links "oqf-field:NAME"
// (laid by the {% field %} tag) with real PDF form fields. Rectangles come from the PDF itself (exact for any engine);
// types, values and calculations come from the rendered HTML.
import fs from 'node:fs';
import { PDFDocument, PDFName, PDFString, PDFArray, PDFDict, rgb, StandardFonts } from 'pdf-lib';

const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** Field specifications written in the HTML by the tag. */
export const readFieldSpecs = (html) => [...html.matchAll(/data-oqf-field=(?:'([^']*)'|"([^"]*)")/g)].map((m) => m[1] ?? m[2]).filter((v) => v.startsWith('{') || v.startsWith('&')).map((v) => JSON.parse(unesc(v)));
// calculation "qty1*120.5" -> PDF script (v("name") reads a field; round2, min, max)
const toScript = (expr) => 'var d=this;function v(n){var f=d.getField(n);var x=f?Number(String(f.value).replace(",",".")):0;return isNaN(x)?0:x;}function round2(x){return Math.round(x*100)/100;}'
  + 'event.value=(' + expr.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (id) => (id === 'round2' ? id : id === 'min' || id === 'max' ? 'Math.' + id : `v("${id}")`)) + ').toFixed(2);';
// result format "1 234,50 €" (no backslash: PDFString.of does not escape it, hence String.fromCharCode)
const FORMAT = 'var x=Number(event.value);if(event.value===""||isNaN(x)){event.value="";}else{var n=x<0?"-":"";var s=Math.abs(x).toFixed(2).split(".");var a=s[0],o="";while(a.length>3){o=String.fromCharCode(160)+a.slice(-3)+o;a=a.slice(0,-3);}event.value=n+a+o+","+s[1]+String.fromCharCode(160,8364);}';

/** @returns {Promise<{removed:number, fields:string[], calculations:number}>}; with no field in the HTML, copies the PDF unchanged. */
export async function processFields(input, output, htmlFile, { calc = true } = {}) {
  const specs = readFieldSpecs(fs.readFileSync(htmlFile, 'utf8'));
  if (!specs.length) { fs.copyFileSync(input, output); return { removed: 0, fields: [], calculations: 0 }; }
  const doc = await PDFDocument.load(fs.readFileSync(input)), form = doc.getForm(), font = await doc.embedFont(StandardFonts.Helvetica);
  const style = { borderColor: rgb(0.2, 0.4, 0.8), borderWidth: 0.7, backgroundColor: rgb(0.93, 0.95, 1), font };
  const created = [], groups = {}, order = []; let removed = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray); if (!annots) continue;
    const todo = [];
    for (let k = annots.size() - 1; k >= 0; k--) {
      const a = annots.lookup(k, PDFDict), A = a.lookupMaybe(PDFName.of('A'), PDFDict), u = A?.get(PDFName.of('URI'));
      if (u && u.decodeText().startsWith('oqf-field:')) {
        const [name, q] = u.decodeText().slice(10).split('?v='), [x0, y0, x1, y1] = a.lookup(PDFName.of('Rect'), PDFArray).asArray().map((n) => n.asNumber());
        todo.unshift({ name, v: q && decodeURIComponent(q), x: x0, y: y0, width: x1 - x0, height: y1 - y0 }); annots.remove(k); removed++;
      }
    }
    for (const r of todo) {
      const s = specs.find((z) => z.name === r.name); if (!s) throw new Error('field without specification: ' + r.name);
      const o = { x: r.x, y: r.y, width: r.width, height: r.height, ...style }; let f;
      if (s.type === 'select') { f = form.createDropdown(r.name); f.addOptions(s.options.split('|')); f.addToPage(page, o); f.select(s.options.split('|')[0]); }
      else if (s.type === 'checkbox') { f = form.createCheckBox(r.name); f.addToPage(page, o); }
      else if (s.type === 'radio') { f = groups[s.group ?? s.name] ??= form.createRadioGroup(s.group ?? s.name); f.addOptionToPage(r.v, page, o); }
      else {
        f = form.createTextField(r.name); if (s.type === 'textarea') f.enableMultiline(); if (s.value) f.setText(s.value); if (s.readonly) f.enableReadOnly();
        f.addToPage(page, { ...o, textColor: rgb(0, 0, 0) }); f.setFontSize(10);
        if (calc && s.calc) { f.acroField.dict.set(PDFName.of('AA'), doc.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(toScript(s.calc)) }, F: { S: 'JavaScript', JS: PDFString.of(FORMAT) } })); order.push(f.acroField.ref); }
      }
      created.push(`${r.name} ${s.type}`);
    }
  }
  if (order.length) form.acroForm.dict.set(PDFName.of('CO'), doc.context.obj(order)); // /CO: calculation order
  form.updateFieldAppearances(font);
  fs.writeFileSync(output, await doc.save());
  return { removed, fields: created, calculations: order.length };
}
