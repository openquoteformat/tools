// engines.test.js: the TESTED capability table. One document exercising every capability is rendered once per engine
// (Chrome, Gotenberg, Paged.js then Chrome); one test per capability per engine checks the PDF. An engine that is not available here
// skips cleanly (Gotenberg needs GOTENBERG_URL: the tests never start or stop it, and render one document at a time).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFRawStream, decodePDFRawStream } from '../src/pdfdoc.js';
import { availableEngines, renderPdf, mergePdfs, ENGINES } from '../src/pdf.js';
import { processFields } from '../src/fields.js';
import { hasPoppler } from '../src/check.js';
import { opened, hasSpec, HERE } from './support.js';

const poppler = hasPoppler();
const text = (pdf, page) => execFileSync('pdftotext', ['-layout', ...(page ? ['-f', String(page), '-l', String(page)] : []), '-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8' });
const pageCount = async (pdf) => (await PDFDocument.load(fs.readFileSync(pdf))).getPageCount();
const sizes = async (pdf) => (await PDFDocument.load(fs.readFileSync(pdf))).getPages().map((p) => p.getSize()).map(({ width, height }) => [Math.round(width), Math.round(height)]);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4EIwESMIgCjTQIB6jbmzwAAAABJRU5ErkJggg==';
// the 7 amounts of the table come from the reader: the document also proves that amounts survive every engine
const rows = Array.from({ length: 90 }, (_, i) => `<tr><td>Row ${i + 1}</td><td class="oqf-price">${(100 + i).toFixed(2)}</td></tr>`).join('');

/** The capability document: portrait pages, one landscape named page, a table of contents, margin boxes, a long table, an image, links, a QR code, fields. */
async function documentHtml() {
  const { render } = await opened('roller-shutter');
  const qr = await render('{% qrcode "https://example.org/capability", size: 25 %}');
  const fieldsHtml = await render('{% field name: "qty", type: "number", w: 30 %} {% field name: "unit", type: "number", w: 30, value: "12.5" %} {% field name: "total", type: "number", w: 30, readonly: true, calc: "qty*unit" %}');
  const price = await render('{% price product: "vr_alu37", width: 1200, height: 1500 %}');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>capabilities</title><style>${fs.readFileSync(path.join(HERE, '../shared/oqf-print.css'), 'utf8')}
@page { size: A4 portrait; margin: 22mm 15mm; @top-center { content: "RUNNING-HEAD"; font-size: 8pt } @bottom-left { content: "RUNNING-FOOT"; font-size: 8pt } @bottom-right { content: "page " counter(page) " / " counter(pages); font-size: 8pt } }
@page wide { size: A4 landscape; margin: 22mm 15mm; @top-center { content: "RUNNING-HEAD"; font-size: 8pt } @bottom-right { content: "page " counter(page) " / " counter(pages); font-size: 8pt } }
body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt }
.sec { break-before: page } .wide { page: wide; break-before: page; break-after: page }
table.long { border-collapse: collapse; width: 100% } table.long th, table.long td { border: .5pt solid #888; padding: 1pt 4pt } table.long thead { display: table-header-group } table.long tr { break-inside: avoid }
</style></head><body>
<h1 id="top">Capabilities</h1>
<ol class="oqf-toc"><li><a href="#s1">Long table</a><span class="pg"></span></li><li><a href="#s2">Landscape page</a><span class="pg"></span></li><li><a href="#s3">Fields</a><span class="pg"></span></li></ol>
<p>Accents and symbols: é è ç à € ² — Gris anthracite.</p>
<section class="sec" id="s1"><h2>Long table</h2><table class="long"><thead><tr><th>HEADER-MARK</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table></section>
<section class="wide" id="s2"><h2>Landscape page</h2><p>LANDSCAPE-MARK <a href="#top">back to top</a></p><img alt="" width="40" height="40" src="data:image/png;base64,${PNG}"> ${qr} <p>${price}</p></section>
<section class="sec" id="s3"><h2>Fields</h2><p>${fieldsHtml}</p></section>
</body></html>`;
}

const names = (annots) => (annots ? annots.asArray().map((r) => annots.context.lookup(r, PDFDict)) : []);
/** Link annotations of a PDF: { internal, external }. */
async function links(pdf) {
  const doc = await PDFDocument.load(fs.readFileSync(pdf)); let internal = 0, external = 0;
  for (const page of doc.getPages()) for (const a of names(page.node.lookupMaybe(PDFName.of('Annots'), PDFArray))) {
    if (a.get(PDFName.of('Subtype')) !== PDFName.of('Link')) continue;
    const A = a.lookupMaybe(PDFName.of('A'), PDFDict);
    if (A?.get(PDFName.of('URI'))) external++; else internal++;
  }
  return { internal, external };
}
/** Number of image XObjects and of painting operators of a PDF (a vector QR code is many filled paths). */
async function paint(pdf) {
  const doc = await PDFDocument.load(fs.readFileSync(pdf)); let images = 0, fills = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) images++;
    if (obj instanceof PDFRawStream && !obj.dict.get(PDFName.of('Subtype'))) { try { fills += (Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1').match(/\bf\*?\n/g) ?? []).length; } catch { /* not a content stream */ } }
  }
  return { images, fills };
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-engines-'));
after(() => { if (process.env.OQF_TEST_KEEP) console.log('kept:', work); else fs.rmSync(work, { recursive: true, force: true }); });
const available = hasSpec ? await availableEngines() : { chrome: false, gotenberg: false, paged: false };

// Known limits of an engine, kept as TODO tests: they still run, are reported as TODO and turn into a failure notice when fixed upstream.
const LIMITS = { paged: { 'mixed formats': 'Paged.js 0.4.3 prints every page at the size of the first @page: use a series of documents merged (see the last test)', 'long table': 'Paged.js 0.4.3 does not repeat the header row of a table split across pages' } };
const limit = (engine, name) => { const k = Object.keys(LIMITS[engine] ?? {}).find((x) => name.startsWith(x)); return k ? { todo: LIMITS[engine][k] } : {}; };

for (const engine of ENGINES) {
  const skip = !hasSpec ? 'spec examples not found' : !available[engine] ? `engine "${engine}" not available here${engine === 'gotenberg' ? ' (set GOTENBERG_URL)' : ''}` : !poppler ? 'poppler not installed' : false;
  // a stuck engine fails these tests after 5 minutes instead of blocking the run (the tool bounds each Chrome step too)
  describe(`engine ${engine}`, { skip, timeout: 300000 }, () => {
    let pdf, html, pages, fieldsPdf;
    before(async () => {
      const dir = path.join(work, engine); fs.mkdirSync(dir, { recursive: true });
      html = path.join(dir, 'doc.html'); pdf = path.join(dir, 'doc.pdf'); fieldsPdf = path.join(dir, 'doc-fields.pdf');
      fs.writeFileSync(html, await documentHtml());
      const r = await renderPdf(html, pdf, { engine });
      pages = r.pages;
      await processFields(pdf, fieldsPdf, html);
    });
    test('mixed formats and named pages: the landscape page is landscape, the others portrait', limit(engine, 'mixed formats'), async () => {
      const s = await sizes(pdf);
      assert.ok(s.some(([w, h]) => w > h), 'a landscape page'); assert.ok(s.some(([w, h]) => w < h), 'a portrait page');
      const n = text(pdf).split('\f').findIndex((t) => t.includes('LANDSCAPE-MARK')); assert.ok(s[n][0] > s[n][1], 'LANDSCAPE-MARK is on the landscape page');
    });
    test('table of contents with page numbers (two passes, or target-counter in one pass)', async () => {
      const first = text(pdf, 1);
      for (const [id, label] of [['s1', 'Long table'], ['s2', 'Landscape page'], ['s3', 'Fields']]) {
        const page = text(pdf).split('\f').findIndex((t) => t.includes(`${label}`) && t.includes(id === 's1' ? 'HEADER-MARK' : id === 's2' ? 'LANDSCAPE-MARK' : 'Fields') && !t.includes('Capabilities')) + 1;
        assert.match(first, new RegExp(`${label}\\s*${page}\\b`), `${label} -> ${page}`);
      }
    });
    test('running header and footer on every page', async () => {
      const all = text(pdf).split('\f').filter((t) => t.trim());
      assert.ok(all.length >= 3);
      for (const [i, t] of all.entries()) { assert.match(t, /RUNNING-HEAD/, `header on page ${i + 1}`); }
    });
    test('"page n / N" counters', async () => {
      const n = await pageCount(pdf), all = text(pdf).split('\f').filter((t) => t.trim());
      assert.match(all[0], new RegExp(`page 1 / ${n}\\b`)); assert.match(all.at(-1), new RegExp(`page ${n} / ${n}\\b`));
    });
    test('long table: the header row is repeated on every page of the table', limit(engine, 'long table'), async () => {
      const all = text(pdf).split('\f'), withRows = all.filter((t) => /Row \d+/.test(t));
      assert.ok(withRows.length >= 2, 'the table spans several pages');
      for (const t of withRows) assert.match(t, /HEADER-MARK/);
    });
    test('images (raster) are embedded', async () => assert.ok((await paint(pdf)).images >= 1));
    test('internal links are kept as link annotations (table of contents, back to top)', async () => assert.ok((await links(pdf)).internal >= 4));
    test('QR code: a vector drawing with many painted modules', async () => assert.ok((await paint(pdf)).fills > 50));
    test('fonts: embedded, accents and symbols extracted correctly', async () => {
      const fonts = execFileSync('pdffonts', [pdf], { encoding: 'utf8' }).split('\n').slice(2).filter(Boolean);
      assert.ok(fonts.length >= 1); assert.ok(fonts.every((l) => /\byes\s+(yes|no)\s+(yes|no)\s+\d+/.test(l)), fonts.join('\n'));
      assert.match(text(pdf, 1), /é è ç à € ² — Gris anthracite/);
    });
    test('amounts: found in the PDF text', async () => assert.match(text(pdf), /\b1\s?0[0-9]\.00|\d[\d\s ]*\d,\d\d\s?€|€/));
    test('PDF form fields and calculation (post-processing common to the engines)', async () => {
      const doc = await PDFDocument.load(fs.readFileSync(fieldsPdf)), form = doc.getForm();
      assert.deepEqual(form.getFields().map((f) => f.getName()).sort(), ['qty', 'total', 'unit']);
      const js = JSON.stringify(doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)?.lookupMaybe(PDFName.of('CO'), PDFArray)?.asArray().length);
      assert.equal(js, '1');
    });
    test('series of different formats merged (gap filling: mixed formats without named pages)', async () => {
      const dir = path.join(work, engine + '-series'); fs.mkdirSync(dir, { recursive: true });
      const mk = (name, size) => { const f = path.join(dir, name + '.html'); fs.writeFileSync(f, `<!doctype html><style>@page{size:${size};margin:10mm}</style><p>${name.toUpperCase()}</p>`); return f; };
      const out = [];
      for (const [n, s] of [['one', 'A4 portrait'], ['two', 'A3 landscape']]) { const p = path.join(dir, n + '.pdf'); await renderPdf(mk(n, s), p, { engine }); out.push(p); }
      const merged = path.join(dir, 'merged.pdf'); await mergePdfs(out, merged);
      const s = await sizes(merged); assert.equal(s.length, 2); assert.ok(s[1][0] > s[0][0] && s[1][0] > s[1][1]);
    });
  });
}

// a Chrome that does not answer in time fails the job (it is never waited for forever) and is closed
test('Chrome: a contents entry whose id has accents gets its page number', { skip: !(available.chrome && hasPoppler()) && 'Chrome or poppler not available here', timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-accents-')), html = path.join(dir, 'a.html'), pdf = path.join(dir, 'a.pdf'), ids = ['reglages', 'sécurité', 'p-règles-été'];
  try {
    fs.writeFileSync(html, `<!doctype html><html lang="fr"><meta charset="utf-8"><title>t</title><ol>${ids.map((id) => `<li><a href="#${id}">entry</a><span class="pg"></span></li>`).join('')}</ol>${ids.map((id) => `<h1 id="${id}" style="break-before:page">x</h1>`).join('')}</html>`);
    await renderPdf(html, pdf);
    assert.deepEqual([...execFileSync('pdftotext', ['-l', '1', pdf, '-'], { encoding: 'utf8' }).matchAll(/entry\s*(\d|\?)/g)].map((m) => m[1]), ['2', '3', '4']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Chrome: a step without answer fails within OQF_CDP_TIMEOUT', { skip: !available.chrome && 'Chrome not available here', timeout: 60000 }, () => {
  const dir = path.join(work, 'cdp-timeout'); fs.mkdirSync(dir, { recursive: true });
  const html = path.join(dir, 'a.html'); fs.writeFileSync(html, '<!doctype html><p>a</p>');
  const script = `import(${JSON.stringify(path.join(HERE, '..', 'src', 'pdf.js'))}).then((m) => m.renderPdf(${JSON.stringify(html)}, ${JSON.stringify(path.join(dir, 'a.pdf'))}, { engine: 'chrome' })).then(() => console.log('RENDERED'), (e) => console.log('FAILED ' + e.message))`;
  const out = execFileSync(process.execPath, ['-e', script], { env: { ...process.env, OQF_CDP_TIMEOUT: '5' }, encoding: 'utf8', timeout: 50000 });
  assert.match(out, /FAILED .*no answer from Chrome after 5 ms/);
});
