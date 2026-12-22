// fields.js: `oqf print fields` = AcroForm post-processing, common to the three engines. It replaces the links "oqf-field:NAME"
// (laid by the {% field %} tag) with real PDF form fields. Rectangles come from the PDF itself (exact for any engine);
// types, values and calculations come from the rendered HTML.
import fs from 'node:fs';
import { loadPdf, PDFName, PDFString, PDFArray, PDFDict, rgb, StandardFonts, assertEncodable } from './pdfdoc.js';
import { assertFieldSpec } from './fieldspec.js';

const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** Field specifications written in the HTML by the tag. */
export const readFieldSpecs = (html) => [...html.matchAll(/data-oqf-field=(?:'([^']*)'|"([^"]*)")/g)].map((m) => m[1] ?? m[2]).filter((v) => v.startsWith('{') || v.startsWith('&')).map((v) => JSON.parse(unesc(v)));
// calculation "qty1*120.5" -> PDF script (v("name") reads a field; round2, min, max)
const toScript = (expr) => 'var d=this;function v(n){var f=d.getField(n);var x=f?Number(String(f.value).replace(",",".")):0;return isNaN(x)?0:x;}function round2(x){return Math.round(x*100)/100;}'
  + 'event.value=(' + expr.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (id) => (id === 'round2' ? id : id === 'min' || id === 'max' ? 'Math.' + id : `v("${id}")`)) + ').toFixed(2);';
// result format "1 234,50 €" (no backslash: PDFString.of does not escape it, hence String.fromCharCode)
const FORMAT = 'var x=Number(event.value);if(event.value===""||isNaN(x)){event.value="";}else{var n=x<0?"-":"";var s=Math.abs(x).toFixed(2).split(".");var a=s[0],o="";while(a.length>3){o=String.fromCharCode(160)+a.slice(-3)+o;a=a.slice(0,-3);}event.value=n+a+o+","+s[1]+String.fromCharCode(160,8364);}';

/** Size of a multi-line text: the largest of 9..6 pt whose wrapped lines fit the box (the library's own auto size is too big for several lines). */
function multilineSize(font, text, width, height) {
  const fit = (size) => {
    let lines = 0;
    for (const para of String(text).split(/\r?\n/)) {
      let line = '';
      for (const word of para.split(' ')) {
        const next = line ? line + ' ' + word : word;
        if (line && font.widthOfTextAtSize(next, size) > width - 4) { lines++; line = word; } else line = next;
      }
      lines++;
    }
    return lines * size * 1.15 <= height - 2;
  };
  for (let size = 9; size > 6; size--) if (fit(size)) return size;
  return 6;
}

/**
 * Specification members read here: name, type, group, options, calc, value, `checked` (box, or the radio widget chosen), `selected` (list option; radio: true or the chosen value), `readonly` (every type).
 * `fontSize`: 0 (default) = one line 10 pt as in 0.2, several lines computed (at most 9 pt); a value above 0 fixes the size in pt for every text field; a field that names its own `size` (pt) keeps it.
 * `plain`: true writes the fields with no frame and no background (default false: the blue frame of 0.2).
 * @returns {Promise<{removed:number, fields:string[], calculations:number}>}; with no field in the HTML, copies the PDF unchanged. A character the font cannot draw throws `glyph-missing: <char>`.
 */
export async function processFields(input, output, htmlFile, { calc = true, fontSize = 0, plain = false } = {}) {
  const specs = readFieldSpecs(fs.readFileSync(htmlFile, 'utf8'));
  specs.forEach(assertFieldSpec); // before anything is written: a field written by hand brings no code into the PDF
  if (!specs.length) { fs.copyFileSync(input, output); return { removed: 0, fields: [], calculations: 0 }; }
  const doc = await loadPdf(fs.readFileSync(input)), form = doc.getForm(), font = await doc.embedFont(StandardFonts.Helvetica);
  // `plain`: no frame and no background, so that the rules printed by the document stay the only visible lines (the order forms of Part 4)
  const style = plain ? { borderWidth: 0, font } : { borderColor: rgb(0.2, 0.4, 0.8), borderWidth: 0.7, backgroundColor: rgb(0.93, 0.95, 1), font };
  const text = (v) => { const t = v == null ? '' : String(v); assertEncodable(t, font); return t; }; // numbers become strings; characters are checked before writing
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
      if (s.type === 'select') {
        const opts = String(s.options ?? '').split('|'); opts.forEach((x) => text(x));
        const pick = String(s.selected ?? s.value ?? opts[0]); if (!opts.includes(pick)) throw new Error(`field ${r.name}: "${pick}" is not one of the options`);
        f = form.createDropdown(r.name); f.addOptions(opts); f.addToPage(page, o); f.select(pick);
      } else if (s.type === 'checkbox') { f = form.createCheckBox(r.name); f.addToPage(page, o); if (s.checked) f.check(); }
      else if (s.type === 'radio') {
        f = groups[s.group ?? s.name] ??= form.createRadioGroup(s.group ?? s.name); f.addOptionToPage(r.v, page, o);
        if (s.checked || s.selected === true || (s.selected != null && String(s.selected) === r.v)) f.select(r.v);
      } else {
        f = form.createTextField(r.name); if (s.type === 'textarea') f.enableMultiline();
        const t = s.value != null && s.value !== '' ? text(s.value) : ''; if (t) f.setText(t);
        f.addToPage(page, { ...o, textColor: rgb(0, 0, 0) });
        f.setFontSize(s.size > 0 ? s.size : fontSize > 0 ? fontSize : s.type === 'textarea' ? multilineSize(font, t, r.width, r.height) : 10); // 0.2 look kept: 10 pt for one line
        if (calc && s.calc) { f.acroField.dict.set(PDFName.of('AA'), doc.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(toScript(s.calc)) }, F: { S: 'JavaScript', JS: PDFString.of(FORMAT) } })); order.push(f.acroField.ref); }
      }
      if (s.readonly) f.enableReadOnly(); // every type, not only text
      created.push(`${r.name} ${s.type}`);
    }
  }
  if (order.length) form.acroForm.dict.set(PDFName.of('CO'), doc.context.obj(order)); // /CO: calculation order
  // the library writes a white background and a black frame (/MK /BG /BC) whatever the options say: `plain` removes them, so the page shows through
  if (plain) for (const field of form.getFields()) for (const widget of field.acroField.getWidgets()) widget.dict.delete(PDFName.of('MK'));
  if (plain) for (const field of form.getFields()) field.defaultUpdateAppearances(font); // the boxes drew their frame when they were created: draw them again without it
  form.updateFieldAppearances(font); // real appearance streams, never NeedAppearances (viewers differ on it)
  fs.writeFileSync(output, await doc.save());
  return { removed, fields: created, calculations: order.length };
}
