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
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadPdf, createPdf, PDFName, PDFDict, PDFArray, PDFRef, PDFString, PDFHexString, PDFObjectCopier } from './pdfdoc.js';
import { processFields, readFieldSpecs } from './fields.js';
import { NETWORK_OFF_FLAGS, allowedUrl, insideFolder, refusals, withPolicy } from './sandbox.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ENGINES = ['chrome', 'gotenberg', 'paged'];
export const LIBS_DIR = path.join(HERE, '..', 'libs');

/** Path of a Chrome, Chromium or Edge executable (the same engine): OQF_CHROME, else the usual places; null when none. Windows always has Edge. */
export function findChrome() {
  const candidates = [process.env.OQF_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/microsoft-edge'].filter(Boolean);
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
/** Address of a blocked request, cut: it may carry the whole content that the page tried to send. */
const short = (url) => (url.length > 500 ? url.slice(0, 500) + '…' : url);
/** WebRTC opens no HTTP request: the flags cut it, and this stub (run before the page) makes the attempt visible. */
const NO_WEBRTC = `for (const n of ['RTCPeerConnection', 'webkitRTCPeerConnection']) if (n in window) Object.defineProperty(window, n, { configurable: false, writable: false, value: function () { window.__oqfBlocked?.('webrtc:'); throw new Error('WebRTC is not available while a document is rendered'); } });`;

/**
 * Runs `job(cmd)` against a fresh headless Chrome page; `cmd(method, params)` returns the result. Chrome is always closed afterwards.
 * The page is cut from the network and reads only the files of `root`; each request that is refused is added to `blocked` ({ url, type }).
 */
async function withChrome({ root, blocked }, job) {
  const exe = findChrome();
  if (!exe) throw new Error('Chrome was not found: install it or set OQF_CHROME');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-chrome-'));
  // a printing Chrome has no password to keep: it never opens the keychain of the user (which could ask a question that nobody sees)
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--use-mock-keychain', '--password-store=basic', '--remote-debugging-port=0', `--user-data-dir=${profile}`, ...NETWORK_OFF_FLAGS, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws;
  try {
    // Chrome prints "DevTools listening on ws://..." on stderr: the port is chosen by the system (several runs never collide)
    const endpoint = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Chrome did not start')), 20000);
      proc.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
      proc.on('exit', () => reject(new Error('Chrome exited early')));
    });
    // the browser endpoint (not the one of the page): interception there also sees the requests of frames, workers and new windows
    ws = new WebSocket(endpoint);
    await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
    let id = 0, page; const waiting = new Map();
    // every command is bounded in time (CDP_TIMEOUT)
    const send = (method, params = {}, sessionId) => { const i = ++id; return bounded(new Promise((resolve, reject) => { waiting.set(i, (m) => (m.error ? reject(new Error(`${method}: ${JSON.stringify(m.error)}`)) : resolve(m.result))); ws.send(JSON.stringify({ id: i, method, params, sessionId })); }), CDP_TIMEOUT, method).finally(() => waiting.delete(i)); };
    const quiet = (method, params, sessionId) => send(method, params, sessionId).catch(() => {}); // a target that is gone, or that does not know the method
    const seen = new Set();
    const block = (url, type) => { const key = type + ' ' + url; if (!seen.has(key)) { seen.add(key); blocked.push({ url: short(url), type }); } };
    /** What is watched on the page and on each frame or worker that it opens. */
    const watch = async (sessionId, type) => {
      const jobs = [quiet('Network.enable', {}, sessionId), quiet('Log.enable', {}, sessionId), quiet('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId)];
      if (type === 'page' || type === 'iframe') jobs.push(quiet('Page.enable', {}, sessionId), quiet('Runtime.enable', {}, sessionId), quiet('Runtime.addBinding', { name: '__oqfBlocked' }, sessionId), quiet('Page.addScriptToEvaluateOnNewDocument', { source: NO_WEBRTC }, sessionId));
      jobs.push(quiet('Runtime.runIfWaitingForDebugger', {}, sessionId));
      await Promise.all(jobs);
    };
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data), p = m.params;
      if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
      if (m.method === 'Fetch.requestPaused') { // second barrier: only data:, blob:, about: and the files of the folder of the document go on
        const { url } = p.request;
        if (allowedUrl(url, root)) quiet('Fetch.continueRequest', { requestId: p.requestId }, m.sessionId);
        else {
          block(url, p.resourceType);
          // a refused navigation is answered "204 No Content": the browser stays on the document (a failure would replace it with an error page, or stop its loading)
          if (p.resourceType === 'Document') quiet('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 204 }, m.sessionId);
          else quiet('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, m.sessionId);
        }
      } else if (m.method === 'Target.attachedToTarget') watch(p.sessionId, p.targetInfo.type);
      else if (m.method === 'Network.webSocketCreated') block(p.url, 'WebSocket'); // never intercepted by Fetch: cut by the flags
      else if (m.method === 'Network.webTransportCreated') block(p.url, 'WebTransport');
      else if (m.method === 'Page.windowOpen') { if (!allowedUrl(p.url, root)) block(p.url, 'Window'); }
      else if (m.method === 'Runtime.bindingCalled' && p.name === '__oqfBlocked') block(p.payload, 'WebRTC');
      else if (m.method === 'Log.entryAdded') { // what Chrome refuses by itself before asking (a local file from a data: or blob: document)
        const url = p.entry.text.match(/(?:Not allowed to load local resource: |Unsafe attempt to load URL )(\S+)/)?.[1];
        if (url && !allowedUrl(url, root)) block(url, 'LocalFile');
      }
    });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await send('Browser.setDownloadBehavior', { behavior: 'deny' }); // a page writes no file on the machine
    for (let i = 0; i < 50 && !page; i++) { page = (await send('Target.getTargets')).targetInfos.find((t) => t.type === 'page'); if (!page) await sleep(200); }
    const { sessionId } = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    await watch(sessionId, 'page');
    const cmd = (method, params) => send(method, params, sessionId);
    return await job(cmd);
  } finally { try { ws?.close(); } catch { /* closed */ } if (proc.exitCode === null) { const gone = new Promise((r) => proc.once('exit', r)); proc.kill(); await Promise.race([gone, sleep(1500)]); if (proc.exitCode === null) { proc.kill('SIGKILL'); await Promise.race([gone, sleep(3000)]); } }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } // Chrome may still be writing its profile as it exits
}

/** The page is ready (Part 3 §10.2): `window.oqfReady === true`. A page that does not define it was built statically: it is ready at once. */
const READY_TEST = 'typeof window.oqfReady === "undefined" || window.oqfReady === true';
/** Then fonts and images. */
const LOADED = `(async () => { if (document.fonts) await document.fonts.ready; await Promise.all([...document.images].map((i) => i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; }))); return true; })()`
/** Largest wait for `window.oqfReady === true`, in milliseconds (OQF_READY_TIMEOUT overrides). */
const READY_TIMEOUT = Number(process.env.OQF_READY_TIMEOUT) || 30000;;

/** Navigates to the document and waits until it is ready (Part 3 §10.2). `during` runs between the two (Paged.js). */
async function openDocument(cmd, url, readyTimeout, during) {
  await cmd('Page.navigate', { url });
  // the state of the document is read, the load event is not waited for: after a refused redirection Chrome does not send it
  for (let waited = 0; ; waited += 50) {
    const r = await cmd('Runtime.evaluate', { expression: "location.protocol !== 'about:' && document.readyState === 'complete'", returnByValue: true }).catch(() => null); // the context changes while the page arrives
    if (r?.result.value) break;
    if (waited >= CDP_TIMEOUT) throw new Error(`the document did not finish loading within ${CDP_TIMEOUT} ms`);
    await sleep(50);
  }
  if (during) await during();
  // polling: the page sets `window.oqfReady = true` when its pages are built and its images are loaded; a page that never does is an error, not a blank PDF
  for (let waited = 0; ; waited += 50) {
    if ((await cmd('Runtime.evaluate', { expression: READY_TEST, returnByValue: true })).result.value) break;
    if (waited >= readyTimeout) throw new Error(`window.oqfReady did not become true within ${readyTimeout} ms (Part 3 §10.2)`);
    await sleep(50);
  }
  await cmd('Runtime.evaluate', { expression: LOADED, awaitPromise: true });
}
/** A preconnection asks for nothing that could be intercepted: the links that ask for one are read in the page. */
const PRECONNECTS = `[...document.querySelectorAll('link[rel~="preconnect" i], link[rel~="dns-prefetch" i]')].map((l) => l.href).filter(Boolean)`;
async function notePreconnects(cmd, root, blocked) {
  for (const url of (await cmd('Runtime.evaluate', { expression: PRECONNECTS, returnByValue: true })).result.value ?? []) if (!allowedUrl(url, root) && !blocked.some((b) => b.url === short(url))) blocked.push({ url: short(url), type: 'Preconnect' });
}
/** An error of the rendering says which requests were blocked: a page that waits for one of them never gets ready. */
const withBlocked = (error, blocked) => Object.assign(error, { blocked, message: error.message + (blocked.length ? ` (blocked requests: ${blocked.map((b) => b.url).join(', ')})` : '') });

/**
 * Chrome: HTML file -> PDF file. `paged`: Paged.js is injected and run first.
 * @returns {Promise<{ blocked: { url: string, type: string }[] }>} what the page asked for outside `data:`, `blob:`, `about:` and its folder, refused (rule P2)
 */
export async function pdfChrome(html, out, { paged = false, readyTimeout = READY_TIMEOUT } = {}) {
  const root = path.dirname(path.resolve(html)), blocked = [];
  let tmp = null;
  try {
    await withChrome({ root, blocked }, async (cmd) => {
      let url = pathToFileURL(path.resolve(html)).href;
      if (paged) { // a copy of the document with the polyfill, in the same folder so relative images keep working
        const lib = pagedLibrary();
        tmp = path.join(root, '.paged-' + path.basename(html));
        const src = fs.readFileSync(html, 'utf8');
        const inject = `<style>/* paged engine: the table of contents numbers come from target-counter in ONE pass */.oqf-toc .pg{display:none}.oqf-toc a[href^="#"]::after{content:" " target-counter(attr(href url), page)}</style><script>window.PagedConfig={auto:true,after:()=>{window.__oqfPaged=true}};</script><script>${fs.readFileSync(lib.file, 'utf8')}</script>`;
        fs.writeFileSync(tmp, src.includes('</head>') ? src.replace('</head>', () => inject + '</head>') : inject + src);
        url = pathToFileURL(tmp).href;
      }
      await openDocument(cmd, url, readyTimeout, paged ? async () => { for (let i = 0; i < 300; i++) { const r = await cmd('Runtime.evaluate', { expression: 'window.__oqfPaged === true', returnByValue: true }); if (r.result.value) break; await sleep(100); } } : null);
      await notePreconnects(cmd, root, blocked);
      const r = await cmd('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, transferMode: 'ReturnAsBase64', generateTaggedPDF: false });
      fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
    });
  } catch (e) { throw withBlocked(e, blocked); } finally { if (tmp) fs.rmSync(tmp, { force: true }); }
  return { blocked };
}

/**
 * Loads an HTML file as the rendering does, prints nothing, and gives the requests that were blocked (rule P2): what a check asks for.
 * Needs Chrome. A page that never gets ready is still reported when something was blocked.
 * @returns {Promise<{ url: string, type: string }[]>}
 */
export async function blockedRequests(html, { readyTimeout = READY_TIMEOUT } = {}) {
  const root = path.dirname(path.resolve(html)), blocked = [];
  try {
    await withChrome({ root, blocked }, async (cmd) => {
      await openDocument(cmd, pathToFileURL(path.resolve(html)).href, readyTimeout);
      await sleep(200); // a request started at the end of the loading
      await notePreconnects(cmd, root, blocked);
    });
  } catch (e) { if (!blocked.length) throw e; }
  return blocked;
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
    if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(clean) || !fs.existsSync(file) || !insideFolder(dir, file) || !fs.statSync(file).isFile()) return m;
    if (!renamed.has(clean)) { let n = path.basename(clean), k = 1; while (taken.has(n)) n = `${k++}-${path.basename(clean)}`; taken.add(n); renamed.set(clean, n); files.push({ name: n, content: fs.readFileSync(file) }); }
    return `url(${q}${renamed.get(clean)}${q})`;
  });
  files.unshift({ name: 'index.html', content: Buffer.from(body) });
  const imgDir = path.join(dir, 'images');
  if (fs.existsSync(imgDir)) for (const n of fs.readdirSync(imgDir)) if (body.includes('"' + n + '"') && !taken.has(n) && insideFolder(dir, path.join(imgDir, n))) { taken.add(n); files.push({ name: n, content: fs.readFileSync(path.join(imgDir, n)) }); }
  return files;
}
/**
 * Gotenberg: HTML file -> PDF file (preferCssPageSize: the document @page decides the format). 503 = busy: retried.
 * Its network cannot be cut from here: a document that holds a script, or that points outside itself, is refused (rule P2),
 * and the document sent carries a policy that forbids scripts and connections.
 */
export async function pdfGotenberg(html, out, { url } = {}) {
  const base = gotenbergUrl(url);
  if (!base) throw new Error('no Gotenberg URL: pass --gotenberg <url> or set GOTENBERG_URL (the tool never starts Gotenberg)');
  const why = refusals(fs.readFileSync(html, 'utf8'));
  if (why.length) throw Object.assign(new Error(`rule P2: Gotenberg cannot cut the network, so it does not get ${path.basename(html)}, which holds ${why.slice(0, 5).join(', ')}: use the chrome engine`), { rule: 'P2' });
  const files = gotenbergFiles(path.resolve(html)); files[0].content = Buffer.from(withPolicy(files[0].content.toString()));
  const form = () => { const f = new FormData(); for (const x of files) f.append('files', new Blob([x.content]), x.name); f.append('preferCssPageSize', 'true'); f.append('printBackground', 'true'); f.append('waitForExpression', READY_TEST); return f; };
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
 * @returns {Promise<{ pdf: string, parts: { id: string, html: string, pdf: string, fields?: object }[], blocked: { url: string, type: string, part: string }[] }>}
 */
export async function renderSeries(parts, out, { engine = 'chrome', gotenberg, pdfa = false } = {}) {
  const done = [], blocked = [], removedLinks = [];
  if (pdfa) for (const p of parts) assertPdfa(p.html);
  for (const p of parts) {
    const pdf = parts.length === 1 ? out : path.join(path.dirname(path.resolve(p.html)), `${p.id}-${engine}.pdf`); // each part keeps its PDF next to its HTML
    const r = await renderPdf(p.html, pdf, { engine, gotenberg });
    for (const b of r.blocked) blocked.push({ ...b, part: p.id });
    removedLinks.push(...r.removedLinks);
    let fields;
    if (fs.readFileSync(p.html, 'utf8').includes('data-oqf-field')) { const tmp = pdf + '.form'; fields = await processFields(pdf, tmp, p.html); fs.renameSync(tmp, pdf); }
    done.push({ id: p.id, html: p.html, pdf, ...(fields ? { fields } : {}) });
  }
  if (done.length > 1) await mergePdfs(done.map((x) => x.pdf), out);
  return { pdf: out, parts: done, blocked, removedLinks };
}

/**
 * PDF/A profile (Part 3 §11.4): a PDF/A document carries no script, so a document with a calculation (`data-oqf-calc`) or a script is refused before it is made.
 * This is the refusal the specification asks for; it does not claim that the PDF is a complete PDF/A file (fonts, colour profile, XMP metadata are not written).
 */
export function assertPdfa(htmlFile) {
  const html = fs.readFileSync(htmlFile, 'utf8');
  if (/data-oqf-calc=/.test(html) || readFieldSpecs(html).some((s) => s?.calc)) throw new Error(`PDF/A: ${path.basename(htmlFile)} holds a calculation (calc), and PDF/A cannot carry script (Part 3 §11.4)`);
  if (/<script\b/i.test(html)) throw new Error(`PDF/A: ${path.basename(htmlFile)} holds a script, and PDF/A cannot carry script (Part 3 §11.4)`);
}

// ---- what a link of the PDF may do -----------------------------------------------------------------------------------------
/**
 * A PDF made from a page carries no code: a link `javascript:` (or `vbscript:`, `data:`) is written by the engine as it is, and a viewer may run it.
 * A PDF with such a link, or with any script or launch action, is removed and refused. The calculations of the fields come after, from their checked specification.
 * A link that only points elsewhere (a relative address, which the engine turns into `file:///…` with the folders of this machine; `ftp:`; any scheme
 * other than the web, mail, telephone and the anchors of the fields) is taken out of the PDF.
 * @returns {Promise<string[]>} the schemes of the links that were taken out (never their addresses: they may name folders of this machine)
 */
export async function securePdfLinks(pdf) {
  const doc = await loadPdf(fs.readFileSync(pdf)), N = (n) => PDFName.of(n), found = [], removed = [];
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(N('Annots'), PDFArray);
    for (let k = (annots?.size() ?? 0) - 1; k >= 0; k--) {
      const a = annots.lookup(k, PDFDict), A = a.lookupMaybe(N('A'), PDFDict), kind = A?.get(N('S'));
      const uri = (A?.get(N('URI'))?.decodeText?.() ?? '').replace(/[\x00-\x20]/g, '');
      if (/^(javascript|vbscript|data):/i.test(uri)) found.push(uri.slice(0, 80));
      else if (a.get(N('AA')) || (kind && kind !== N('URI') && kind !== N('GoTo') && kind !== N('Launch') && kind !== N('GoToR'))) found.push(String(kind ?? 'an additional action'));
      else if ((kind === N('URI') && !/^(https?|mailto|tel|oqf-field):/i.test(uri)) || kind === N('Launch') || kind === N('GoToR')) {
        removed.push(kind === N('URI') ? (/^[a-z][a-z0-9+.-]*:/i.exec(uri)?.[0] ?? 'relative') : String(kind));
        const ref = annots.get(k);
        annots.remove(k);
        if (ref?.objectNumber !== undefined) doc.context.delete(ref); // else the address stays in the file
        const action = a.get(N('A'));
        if (action?.objectNumber !== undefined) doc.context.delete(action);
      }
    }
  }
  if (doc.catalog.get(N('OpenAction')) || doc.catalog.get(N('AA')) || doc.catalog.lookupMaybe(N('Names'), PDFDict)?.get(N('JavaScript'))) found.push('an action of the document');
  if (found.length) {
    fs.rmSync(pdf, { force: true });
    throw Object.assign(new Error(`rule P8: a link of the document would run code in the PDF, which is not made: ${[...new Set(found)].join(', ')}`), { rule: 'P8' });
  }
  if (removed.length) fs.writeFileSync(pdf, await doc.save());
  return removed;
}
/** The warning that goes with the links taken out of a PDF. */
export const linkWarning = (removed) => `${removed.length} link(s) removed from the PDF (${[...new Set(removed)].join(', ')}): only http, https, mailto, tel and links inside the document stay`;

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
 * @returns {Promise<{ pages: object, stable: boolean, blocked: { url: string, type: string }[] }>} `blocked`: the requests of the page that were refused (rule P2)
 */
export async function renderPdf(html, out, { engine = 'chrome', gotenberg, passes, readyTimeout } = {}) {
  if (!ENGINES.includes(engine)) throw new Error(`unknown engine "${engine}" (${ENGINES.join(', ')})`);
  const blocked = [];
  const one = async (file, target) => {
    if (engine === 'gotenberg') return pdfGotenberg(file, target, { url: gotenberg });
    const r = await pdfChrome(file, target, { paged: engine === 'paged', ...(readyTimeout ? { readyTimeout } : {}) });
    for (const b of r.blocked) if (!blocked.some((x) => x.url === b.url && x.type === b.type)) blocked.push(b); // two passes ask twice
  };
  const src = fs.readFileSync(html, 'utf8');
  const needsSecondPass = passes ?? (engine !== 'paged' && /class="pg"|oqf-pgref|oqf-pgtotal|data-oqf-toc/.test(src));
  if (!needsSecondPass) { await one(html, out); const removedLinks = await securePdfLinks(out); return { pages: await destinationPages(out), stable: true, blocked, removedLinks }; }
  const dir = path.dirname(html);
  const pass1 = path.join(dir, '.pass1.pdf'), html2 = path.join(dir, '.pass2.html');
  await one(html, pass1);
  const pages = await destinationPages(pass1);
  const total = (await loadPdf(fs.readFileSync(pass1))).getPageCount();
  // an id can hold accents ("sécurité"): in the PDF its name may be written as bytes of UTF-8 or percent-encoded
  const plain = (k) => { for (const f of [(x) => decodeURIComponent(x), (x) => Buffer.from(x, 'latin1').toString('utf8')]) { try { const v = f(k); if (v !== k && !v.includes('\uFFFD')) return v; } catch { /* not written that way */ } } return k; };
  const byId = new Map(); for (const [k, n] of Object.entries(pages)) { byId.set(k, n); if (!byId.has(plain(k))) byId.set(plain(k), n); }
  const pageOf = (id) => byId.get(id) ?? byId.get(plain(id)) ?? '?';
  fs.writeFileSync(html2, src
    .replace(/(<a [^>]*href="#([^"]+)"[^>]*>[\s\S]*?<\/a>)<span class="pg"><\/span>/g, (m, a, id) => `${a}<span class="pg">${pageOf(id)}</span>`)
    .replace(/(<a class="oqf-pgref" id="([\w-]+)" href="#[^"]+">)\?(<\/a>)/g, (m, a, id, z) => `${a}${pageOf(id)}${z}`)
    .replace(/(<span class="oqf-pgtotal">)\?(<\/span>)/g, `$1${total}$2`));
  await one(html2, out);
  const stable = JSON.stringify(await destinationPages(out)) === JSON.stringify(pages);
  for (const f of [pass1, html2]) fs.rmSync(f, { force: true });
  const removedLinks = await securePdfLinks(out);
  return { pages, stable, blocked, removedLinks };
}
