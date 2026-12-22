// sandbox.js: a package is data that nobody vouches for, and its pages may hold a script (Part 3 §2.3). Nothing of a page leaves the machine
// and nothing outside the folder of the document is read. Two barriers for the headless Chrome that renders: launch flags (no name is resolved,
// every request goes to a dead proxy, loopback included, WebRTC has no UDP) and interception through DevTools, which gives the list of the blocked requests.
// An engine that cannot cut the network (Gotenberg) refuses a document that holds a script of the page.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Chrome flags, first barrier: nothing of them depends on what the page does. */
export const NETWORK_OFF_FLAGS = [
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>', // port 1: nothing listens there; "<-loopback>" sends localhost to the proxy too
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-background-networking', '--disable-component-update', '--disable-component-extensions-with-background-pages', '--disable-extensions', '--disable-sync', '--no-pings',
];

/** The real path of a file; of a file that does not exist, that of its nearest folder that does, and the rest of the path. */
const real = (p) => { const abs = path.resolve(p); try { return fs.realpathSync.native(abs); } catch { const up = path.dirname(abs); return up === abs ? abs : path.join(real(up), path.basename(abs)); } };
const inside = (root, file) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/** True when the page may load `url`: `data:`, `blob:`, `about:`, or a file of `root`, the folder of the document (a link that leaves it does not count). */
export function allowedUrl(url, root) {
  if (/^(data|blob|about):/i.test(url)) return true;
  if (!/^file:/i.test(url)) return false;
  try { return inside(real(root), real(fileURLToPath(url))); } catch { return false; } // a file URL with a host, an encoded separator
}

/** True when `file` (which exists) is inside `dir` once the symbolic links are followed. */
export const insideFolder = (dir, file) => inside(real(dir), real(file));

// ---- what the making of the HTML may read ------------------------------------------------------------------------------
/** The error of rule P2 for files outside the package. */
export const outsideError = (files) => Object.assign(new Error(`rule P2: not read, outside the package: ${[...new Set(files)].join(', ')}`), { rule: 'P2', files: [...new Set(files)] });
/**
 * What a build may read: the files of `roots` (the folder of the package, the models of the renderer), symbolic links followed. A path that
 * leaves them is never read; it is noted in `refused`, and the build ends with rule P2 even when a tag has turned the refusal into a visible error.
 */
export function readingGuard(roots) {
  const refused = [];
  const allows = (file) => roots.some((r) => inside(real(r), real(file)));
  return {
    roots, refused, allows,
    /** True when `file` may be read; else it is noted. */
    check(file) { if (allows(file)) return true; refused.push(String(file)); return false; },
    /** `file` itself, or the error of rule P2. */
    file(file) { if (!this.check(file)) throw outsideError([file]); return file; },
  };
}

// ---- what an engine without a network switch refuses --------------------------------------------------------------------
/** Policy written at the head of the document: no script, no connection, styles, images and fonts of the files sent only. */
export const NO_SCRIPT_POLICY = "default-src 'none'; script-src 'none'; connect-src 'none'; style-src 'unsafe-inline' file: data:; img-src file: data: blob:; font-src file: data:; form-action 'none'; base-uri 'none'";

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', sol: '/', bsol: '\\', period: '.', num: '#', Tab: '\t', NewLine: '\n' };
const unescapeAttr = (s) => s.replace(/&#(?:x([0-9a-f]+)|(\d+));?/gi, (m, h, d) => { const n = parseInt(h ?? d, h ? 16 : 10); return n <= 0x10ffff ? String.fromCodePoint(n) : m; }).replace(/&([a-z]+);/gi, (m, n) => NAMED[n] ?? m);
/** Start tags of an HTML text: [{ name, attrs: [[name, value]] }]. Comments and the text of style sheets are skipped. */
function startTags(html) {
  const h = html.replace(/<!--(?:>|->|[\s\S]*?(?:--!?>|$))/g, ' ').replace(/(<style\b[^>]*>)[\s\S]*?(<\/style)/gi, '$1$2');
  return [...h.matchAll(/<([a-z][^\s/>]*)((?:[\s/]+|[^\s/>"'=][^\s/>=]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?|["'=])*)>?/gi)].map((m) => ({
    name: m[1].toLowerCase(),
    attrs: [...m[2].matchAll(/([^\s/>"'=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g)].map((a) => [a[1].toLowerCase(), unescapeAttr(a[2] ?? a[3] ?? a[4] ?? '')]),
  }));
}

/** The scripts of a page: every `<script>` element and every `on…` attribute. */
export function pageScripts(html) {
  return startTags(html).flatMap((t) => [...(t.name === 'script' ? ['<script>'] : []), ...t.attrs.filter(([n]) => n.startsWith('on')).map(([n]) => `${n} on <${t.name}>`)]);
}

const URL_ATTRS = new Set(['src', 'href', 'xlink:href', 'data', 'poster', 'background', 'srcset', 'action', 'formaction', 'manifest']);
/** An address that is not a file of the folder of the document (the URL parser drops tabs and line breaks and reads `\` as `/`). */
const leaves = (u) => { const s = u.replace(/[\t\n\r]/g, '').trim().replace(/\\/g, '/'); if (/^(data:|blob:|about:blank|#)/i.test(s) || !s) return false; let d = s; try { d = decodeURIComponent(s); } catch { /* kept as written */ } return /^([a-z][a-z0-9+.-]*:|\/|&)/i.test(s) || d.split(/[/?#]/).includes('..'); };

/**
 * Why a document may not be given to an engine whose network cannot be cut: its scripts, the elements that open another document,
 * a redirection, and every address that is not a file of its folder (a hyperlink `<a href>` is not a resource).
 */
export function refusals(html) {
  const out = pageScripts(html);
  for (const t of startTags(html)) {
    if (['iframe', 'frame', 'object', 'embed', 'base', 'portal'].includes(t.name)) out.push(`<${t.name}>`);
    if (t.name === 'meta' && t.attrs.some(([n, v]) => n === 'http-equiv' && /refresh/i.test(v))) out.push('<meta http-equiv="refresh">');
    if (t.name === 'a' || t.name === 'area') continue;
    for (const [n, v] of t.attrs) if (URL_ATTRS.has(n) && (n === 'srcset' && !/^\s*data:/i.test(v) ? v.split(',').map((x) => x.trim().split(/\s+/)[0]) : [v]).some(leaves)) out.push(`${n} of <${t.name}> points outside the document`);
  }
  for (const m of html.matchAll(/url\(\s*(["']?)([^)"']*)\1\s*\)|@import\s+(["'])([^"']*)\3/gi)) if (leaves(m[2] ?? m[4])) out.push('a style sheet points outside the document');
  return [...new Set(out)];
}

/** The document with the policy at its head (after the doctype, so that the rendering mode does not change). */
export function withPolicy(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${NO_SCRIPT_POLICY}">`, doctype = html.match(/^\uFEFF?(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i)?.[0] ?? '';
  return doctype + meta + html.slice(doctype.length);
}
