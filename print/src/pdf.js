// pdf.js: HTML -> PDF with three engines that aim at the same capabilities:
//   chrome   (default) headless Chrome driven over the DevTools protocol (Page.printToPDF, preferCSSPageSize);
//   gotenberg  an already running Gotenberg service (URL from --gotenberg or GOTENBERG_URL; never started or stopped here);
//   paged    Paged.js (CSS Paged Media polyfill, vendored in libs/ with its sha256) runs in Chrome, then Chrome prints.
// Common to the three: two passes for page numbers of the table of contents (when the engine has no target-counter), the pdf-lib post-processing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadPdf, createPdf, PDFName, PDFDict, PDFArray, PDFRef, PDFString, PDFHexString, PDFObjectCopier } from './pdfdoc.js';
import { processFields } from './fields.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ENGINES = ['chrome', 'gotenberg', 'paged'];
export const LIBS_DIR = path.join(HERE, '..', 'libs');

/** Path of a Chrome / Chromium executable: OQF_CHROME, else the usual places; null when none. */
export function findChrome() {
  const candidates = [process.env.OQF_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].filter(Boolean);
  return candidates.find((c) => fs.existsSync(c)) ?? null;
}
/** URL of the Gotenberg service: the argument, else GOTENBERG_URL; null when none (the tool never guesses). */
export const gotenbergUrl = (url) => url || process.env.GOTENBERG_URL || null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Largest wait for one answer or one event of Chrome, in milliseconds (OQF_CDP_TIMEOUT overrides): a Chrome that stops answering fails the job instead of blocking it forever. */
const CDP_TIMEOUT = Number(process.env.OQF_CDP_TIMEOUT) || 120000;
/** `promise`, or an error `what did not answer` after `ms` (the timer never keeps the process alive). */
const bounded = (promise, ms, what) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`${what}: no answer from Chrome after ${ms} ms`)), ms); t.unref?.();
  promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** The vendored Paged.js: { file, sha256 } after checking the hash recorded in libs/libs.json; throws when missing or altered. */
export function pagedLibrary() {
  const manifest = JSON.parse(fs.readFileSync(path.join(LIBS_DIR, 'libs.json'), 'utf8'));
  const e = manifest.libs.find((l) => l.name === 'pagedjs');
  const file = path.join(LIBS_DIR, e.file);
  if (!fs.existsSync(file)) throw new Error(`Paged.js is not vendored (${file})`);
  const got = sha256(file);
  if (got !== e.sha256) throw new Error(`libs/${e.file}: sha256 differs from libs/libs.json (${got})`);
  return { file, sha256: got, version: e.version };
}

/** Which engines can run here: { chrome: bool, gotenberg: bool, paged: bool } (gotenberg: a URL is given and answers). */
export async function availableEngines({ gotenberg } = {}) {
  const out = { chrome: !!findChrome(), gotenberg: false, paged: false };
  out.paged = out.chrome && fs.existsSync(path.join(LIBS_DIR, 'libs.json')) && (() => { try { pagedLibrary(); return true; } catch { return false; } })();
  const url = gotenbergUrl(gotenberg);
  if (url) { try { const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) }); out.gotenberg = r.ok; } catch { out.gotenberg = false; } }
  return out;
}

// ---- Chrome over DevTools ---------------------------------------------------------------------------------------------
/** Runs `job(cmd)` against a fresh headless Chrome page; `cmd(method, params)` returns the result. Chrome is always closed afterwards. */
async function withChrome(job) {
  const exe = findChrome();
  if (!exe) throw new Error('Chrome was not found: install it or set OQF_CHROME');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-chrome-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws;
  try {
    // Chrome prints "DevTools listening on ws://..." on stderr: the port is chosen by the system (several runs never collide)
    const endpoint = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Chrome did not start')), 20000);
      proc.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
      proc.on('exit', () => reject(new Error('Chrome exited early')));
    });
    const port = new URL(endpoint).port;
    let target;
    for (let i = 0; i < 50 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* retry */ } if (!target) await sleep(200); }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
    let id = 0; const waiting = new Map(), listeners = [];
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else listeners.forEach((l) => l(m)); });
    // every command and every awaited event is bounded in time (CDP_TIMEOUT)
    const cmd = (method, params = {}) => { const i = ++id; return bounded(new Promise((resolve, reject) => { waiting.set(i, (m) => (m.error ? reject(new Error(`${method}: ${JSON.stringify(m.error)}`)) : resolve(m.result))); ws.send(JSON.stringify({ id: i, method, params })); }), CDP_TIMEOUT, method).finally(() => waiting.delete(i)); };
    // an event waited for but never reached (an earlier step failed) must not end the process as an unhandled rejection
    const once = (event) => { const p = bounded(new Promise((r) => listeners.push((m) => { if (m.method === event) r(m); })), CDP_TIMEOUT, event); p.catch(() => {}); return p; };
    return await job(cmd, once);
  } finally { try { ws?.close(); } catch { /* closed */ } if (proc.exitCode === null) { const gone = new Promise((r) => proc.once('exit', r)); proc.kill(); await Promise.race([gone, sleep(1500)]); if (proc.exitCode === null) { proc.kill('SIGKILL'); await Promise.race([gone, sleep(3000)]); } }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } // Chrome may still be writing its profile as it exits
}

/** The page is ready (Part 3 §10.2): `window.oqfReady === true`. A page that does not define it was built statically: it is ready at once. */
const READY_TEST = 'typeof window.oqfReady === "undefined" || window.oqfReady === true';
/** Then fonts and images. */
const LOADED = `(async () => { if (document.fonts) await document.fonts.ready; await Promise.all([...document.images].map((i) => i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; }))); return true; })()`
/** Largest wait for `window.oqfReady === true`, in milliseconds (OQF_READY_TIMEOUT overrides). */
const READY_TIMEOUT = Number(process.env.OQF_READY_TIMEOUT) || 30000;;

/** Chrome: HTML file -> PDF file. `paged`: Paged.js is injected and run first. */
export async function pdfChrome(html, out, { paged = false, readyTimeout = READY_TIMEOUT } = {}) {
  await withChrome(async (cmd, once) => {
    await cmd('Page.enable');
    let url = 'file://' + path.resolve(html);
    let tmp = null;
    if (paged) { // a copy of the document with the polyfill, in the same folder so relative images keep working
      const lib = pagedLibrary();
      tmp = path.join(path.dirname(path.resolve(html)), '.paged-' + path.basename(html));
      const src = fs.readFileSync(html, 'utf8');
      const inject = `<style>/* paged engine: the table of contents numbers come from target-counter in ONE pass */.oqf-toc .pg{display:none}.oqf-toc a[href^="#"]::after{content:" " target-counter(attr(href url), page)}</style><script>window.PagedConfig={auto:true,after:()=>{window.__oqfPaged=true}};</script><script>${fs.readFileSync(lib.file, 'utf8')}</script>`;
      fs.writeFileSync(tmp, src.includes('</head>') ? src.replace('</head>', () => inject + '</head>') : inject + src);
      url = 'file://' + tmp;
    }
    const loaded = once('Page.loadEventFired');
    await cmd('Page.navigate', { url });
    await loaded;
    if (paged) { for (let i = 0; i < 300; i++) { const r = await cmd('Runtime.evaluate', { expression: 'window.__oqfPaged === true', returnByValue: true }); if (r.result.value) break; await sleep(100); } }
    // polling: the page sets `window.oqfReady = true` when its pages are built and its images are loaded; a page that never does is an error, not a blank PDF
    for (let waited = 0; ; waited += 50) {
      if ((await cmd('Runtime.evaluate', { expression: READY_TEST, returnByValue: true })).result.value) break;
      if (waited >= readyTimeout) throw new Error(`window.oqfReady did not become true within ${readyTimeout} ms (Part 3 §10.2)`);
      await sleep(50);
    }
    await cmd('Runtime.evaluate', { expression: LOADED, awaitPromise: true });
    const r = await cmd('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, transferMode: 'ReturnAsBase64', generateTaggedPDF: false });
    fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
    if (tmp) fs.rmSync(tmp, { force: true });
  });
}

// ---- Gotenberg ---------------------------------------------------------------------------------------------------------
/**
 * Files of the document for Gotenberg: all FLAT (one folder), so the HTML and its images lose the "images/" prefix and the fonts named by
 * `url()` lose their folder (`url(fonts/a.woff2)` becomes `url(a.woff2)`); every file the document uses travels with it.
 */
export function gotenbergFiles(html) {
  const dir = path.dirname(html), taken = new Set(['index.html']), files = [], renamed = new Map();
  let body = fs.readFileSync(html, 'utf8').replace(/(src|href)="images\//g, '$1="');
  // files named by url(): a relative address that exists next to the HTML (fonts, images of the style sheets)
  body = body.replace(/url\(\s*(["']?)([^)"']+)\1\s*\)/g, (m, q, u) => {
    const clean = u.trim().split(/[?#]/)[0], file = path.join(dir, clean);
    if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(clean) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return m;
    if (!renamed.has(clean)) { let n = path.basename(clean), k = 1; while (taken.has(n)) n = `${k++}-${path.basename(clean)}`; taken.add(n); renamed.set(clean, n); files.push({ name: n, content: fs.readFileSync(file) }); }
    return `url(${q}${renamed.get(clean)}${q})`;
  });
  files.unshift({ name: 'index.html', content: Buffer.from(body) });
  const imgDir = path.join(dir, 'images');
  if (fs.existsSync(imgDir)) for (const n of fs.readdirSync(imgDir)) if (body.includes('"' + n + '"') && !taken.has(n)) { taken.add(n); files.push({ name: n, content: fs.readFileSync(path.join(imgDir, n)) }); }
  return files;
}
/** Gotenberg: HTML file -> PDF file (preferCssPageSize: the document @page decides the format). 503 = busy: retried. */
export async function pdfGotenberg(html, out, { url } = {}) {
  const base = gotenbergUrl(url);
  if (!base) throw new Error('no Gotenberg URL: pass --gotenberg <url> or set GOTENBERG_URL (the tool never starts Gotenberg)');
  const form = () => { const f = new FormData(); for (const x of gotenbergFiles(path.resolve(html))) f.append('files', new Blob([x.content]), x.name); f.append('preferCssPageSize', 'true'); f.append('printBackground', 'true'); f.append('waitForExpression', READY_TEST); return f; };
  let r;
  for (let attempt = 1; attempt <= 4; attempt++) {
    // a request that gets no answer is not waited for forever: the time is bounded, and a dropped connection or a timeout is tried again like a busy server
    try { r = await fetch(`${base}/forms/chromium/convert/html`, { method: 'POST', body: form(), signal: AbortSignal.timeout(READY_TIMEOUT + 120000) }); } catch (e) { if (attempt === 4) throw new Error(`Gotenberg did not answer: ${e.cause?.code ?? e.message}`); await sleep(3000 * attempt); continue; }
    if (r.status !== 503) break;
    await sleep(3000 * attempt);
  }
  if (!r.ok) throw new Error(`Gotenberg ${r.status}: ${(await r.text()).slice(0, 300)}`);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
}
/**
 * Merges PDF files in order (the same for every engine: series of different formats, then merge). Form fields are kept: the widgets travel with their pages
 * (copyPages), their root fields are gathered in the merged AcroForm, and a field name already used by an earlier file is renamed `<name>__d<n>`;
 * the calculation scripts of that file are rewritten to the new names, the calculation order (/CO) is concatenated file by file and /DR is carried over.
 * @returns {Promise<{ renamed: { from: string, to: string }[] }>}
 */
export async function mergePdfs(files, out) {
  const merged = await createPdf(), renamed = [], used = new Set(), roots = [], order = [];
  const T = PDFName.of('T'), PARENT = PDFName.of('Parent'), AA = PDFName.of('AA'), C = PDFName.of('C'), JS = PDFName.of('JS');
  let dr = null; // merged /DR (default resources: fonts of the fields)
  for (const f of files) {
    const d = await loadPdf(fs.readFileSync(f)), pages = await merged.copyPages(d, d.getPageIndices());
    const mine = []; // root fields of this file: { ref, dict, name }
    for (const pg of pages) {
      merged.addPage(pg);
      const annots = pg.node.lookupMaybe(PDFName.of('Annots'), PDFArray); if (!annots) continue;
      for (let k = 0; k < annots.size(); k++) {
        let ref = annots.get(k), dict = annots.lookup(k, PDFDict);
        if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue; // a link or another annotation
        while (dict.get(PARENT) instanceof PDFRef) { ref = dict.get(PARENT); dict = dict.lookup(PARENT, PDFDict); } // up to the root field
        if (mine.some((x) => x.ref === ref)) continue;
        mine.push({ ref, dict, name: dict.lookupMaybe(T, PDFString, PDFHexString)?.decodeText() });
      }
    }
    // names are renamed against the earlier files only; `map` is old name -> new name for the scripts of this file
    const map = new Map(), seenHere = new Set();
    for (const x of mine) {
      if (x.name === undefined) continue;
      let name = x.name;
      if (used.has(name)) { let n = 1; while (used.has(`${name}__d${n}`) || seenHere.has(`${name}__d${n}`)) n++; name = `${x.name}__d${n}`; x.dict.set(T, PDFHexString.fromText(name)); renamed.push({ from: x.name, to: name }); map.set(x.name, name); }
      seenHere.add(name);
    }
    seenHere.forEach((n) => used.add(n));
    // calculation scripts: v("qty") / getField("qty") follow the renamed fields of the same file
    if (map.size) for (const x of mine) {
      const c = x.dict.lookupMaybe(AA, PDFDict)?.lookupMaybe(C, PDFDict), js = c?.lookupMaybe(JS, PDFString, PDFHexString);
      if (js) c.set(JS, PDFString.of(js.decodeText().replace(/\b(v|getField)\("([^"]*)"\)/g, (m, fn, id) => (map.has(id) ? `${fn}("${map.get(id)}")` : m))));
    }
    // /CO of this file: source entries are matched to the merged root fields by their original name
    const src = d.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict), co = src?.lookupMaybe(PDFName.of('CO'), PDFArray);
    if (co) for (let k = 0; k < co.size(); k++) {
      const n = co.lookupMaybe(k, PDFDict)?.lookupMaybe(T, PDFString, PDFHexString)?.decodeText(), hit = mine.find((x) => x.name === n);
      if (hit) order.push(hit.ref);
    }
    // /DR: the first file's resources, then the fonts the next files add
    const sdr = src?.lookupMaybe(PDFName.of('DR'), PDFDict);
    if (sdr) {
      const copy = PDFObjectCopier.for(d.context, merged.context).copy(sdr);
      if (!dr) dr = copy;
      else {
        const fonts = copy.lookupMaybe(PDFName.of('Font'), PDFDict), have = dr.lookupMaybe(PDFName.of('Font'), PDFDict);
        if (fonts && !have) dr.set(PDFName.of('Font'), fonts);
        else if (fonts) for (const [k, v] of fonts.entries()) if (!have.has(k)) have.set(k, v);
      }
    }
    roots.push(...mine);
  }
  if (roots.length) {
    const form = merged.getForm(); for (const { ref } of roots) form.acroForm.addField(ref);
    if (order.length) form.acroForm.dict.set(PDFName.of('CO'), merged.context.obj(order));
    if (dr) form.acroForm.dict.set(PDFName.of('DR'), dr);
  }
  fs.writeFileSync(out, await merged.save());
  return { renamed };
}

/**
 * Renders the parts of a document (one HTML per part: the Markdown pages of a page model, each with its own paper), converts the PDF form fields
 * of the parts that have {% field %} anchors, and merges the PDFs in order.
 * @param {{ id: string, html: string }[]} parts HTML files in the order of the document
 * @returns {Promise<{ pdf: string, parts: { id: string, html: string, pdf: string, fields?: object }[] }>}
 */
export async function renderSeries(parts, out, { engine = 'chrome', gotenberg, pdfa = false } = {}) {
  const done = [];
  if (pdfa) for (const p of parts) assertPdfa(p.html);
  for (const p of parts) {
    const pdf = parts.length === 1 ? out : path.join(path.dirname(path.resolve(p.html)), `${p.id}-${engine}.pdf`); // each part keeps its PDF next to its HTML
    await renderPdf(p.html, pdf, { engine, gotenberg });
    let fields;
    if (fs.readFileSync(p.html, 'utf8').includes('data-oqf-field')) { const tmp = pdf + '.form'; fields = await processFields(pdf, tmp, p.html); fs.renameSync(tmp, pdf); }
    done.push({ id: p.id, html: p.html, pdf, ...(fields ? { fields } : {}) });
  }
  if (done.length > 1) await mergePdfs(done.map((x) => x.pdf), out);
  return { pdf: out, parts: done };
}

/**
 * PDF/A profile (Part 3 §11.4): a PDF/A document carries no script, so a document with a calculation (`data-oqf-calc`) or a script is refused before it is made.
 * This is the refusal the specification asks for; it does not claim that the PDF is a complete PDF/A file (fonts, colour profile, XMP metadata are not written).
 */
export function assertPdfa(htmlFile) {
  const html = fs.readFileSync(htmlFile, 'utf8');
  if (/data-oqf-calc=/.test(html)) throw new Error(`PDF/A: ${path.basename(htmlFile)} holds a calculation (calc), and PDF/A cannot carry script (Part 3 §11.4)`);
  if (/<script\b/i.test(html)) throw new Error(`PDF/A: ${path.basename(htmlFile)} holds a script, and PDF/A cannot carry script (Part 3 §11.4)`);
}

// ---- pages of named destinations, two passes ---------------------------------------------------------------------------------
/** Page of each named destination (HTML id) of a PDF: { id: page }. */
export async function destinationPages(pdf) {
  const doc = await loadPdf(fs.readFileSync(pdf)), pages = doc.getPages().map((p) => p.ref), r = {};
  const dests = doc.catalog.get(PDFName.of('Dests'));
  if (dests) {
    const d = doc.context.lookup(dests, PDFDict);
    for (const k of d.keys()) { const a = d.lookup(k, PDFArray); r[k.decodeText().replace(/^\//, '')] = pages.findIndex((x) => x === a.get(0)) + 1; }
  }
  // Chrome 1xx writes the destinations in the names tree
  const names = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)?.lookupMaybe(PDFName.of('Dests'), PDFDict);
  const walk = (node) => {
    if (!node) return;
    const arr = node.lookupMaybe(PDFName.of('Names'), PDFArray);
    if (arr) for (let i = 0; i + 1 < arr.size(); i += 2) { const key = arr.lookup(i).decodeText?.() ?? String(arr.lookup(i)); const v = arr.lookup(i + 1); const a = v instanceof PDFDict ? v.lookupMaybe(PDFName.of('D'), PDFArray) : v instanceof PDFArray ? v : null; if (a) r[key.replace(/^\//, '')] = pages.findIndex((x) => x === a.get(0)) + 1; }
    const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
    if (kids) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i, PDFDict));
  };
  walk(names);
  return r;
}

/**
 * Renders an HTML file to PDF with an engine. Table-of-contents numbers and "page n of N" written by the document itself
 * (`<a href="#id">` followed by an empty `.pg`, `.oqf-pgref`, `.oqf-pgtotal`) are filled with a second pass when the engine has no target-counter.
 * @returns {Promise<{ pages: object, stable: boolean }>}
 */
export async function renderPdf(html, out, { engine = 'chrome', gotenberg, passes, readyTimeout } = {}) {
  if (!ENGINES.includes(engine)) throw new Error(`unknown engine "${engine}" (${ENGINES.join(', ')})`);
  const one = (file, target) => (engine === 'gotenberg' ? pdfGotenberg(file, target, { url: gotenberg }) : pdfChrome(file, target, { paged: engine === 'paged', ...(readyTimeout ? { readyTimeout } : {}) }));
  const src = fs.readFileSync(html, 'utf8');
  const needsSecondPass = passes ?? (engine !== 'paged' && /class="pg"|oqf-pgref|oqf-pgtotal|data-oqf-toc/.test(src));
  if (!needsSecondPass) { await one(html, out); return { pages: await destinationPages(out), stable: true }; }
  const dir = path.dirname(html);
  const pass1 = path.join(dir, '.pass1.pdf'), html2 = path.join(dir, '.pass2.html');
  await one(html, pass1);
  const pages = await destinationPages(pass1);
  const total = (await loadPdf(fs.readFileSync(pass1))).getPageCount();
  fs.writeFileSync(html2, src
    .replace(/(<a [^>]*href="#([\w-]+)"[^>]*>[\s\S]*?<\/a>)<span class="pg"><\/span>/g, (m, a, id) => `${a}<span class="pg">${pages[id] ?? '?'}</span>`)
    .replace(/(<a class="oqf-pgref" id="([\w-]+)" href="#[\w-]+">)\?(<\/a>)/g, (m, a, id, z) => `${a}${pages[id] ?? '?'}${z}`)
    .replace(/(<span class="oqf-pgtotal">)\?(<\/span>)/g, `$1${total}$2`));
  await one(html2, out);
  const stable = JSON.stringify(await destinationPages(out)) === JSON.stringify(pages);
  for (const f of [pass1, html2]) fs.rmSync(f, { force: true });
  return { pages, stable };
}
