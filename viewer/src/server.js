// The viewer server: serves one page and a small JSON API. Bound to the loopback address by the command line.
// The tariff is evaluated here, with the reference reader; the page posts the input and redraws from the answer.

import { createServer } from 'node:http';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EvaluationError, LoadError, coverage, evaluate, listForMarket, loadTariff, runBench, validateTariff } from '../../reader/src/index.js';
import { defaultLanguage } from '../../reader/src/definition.js';
import { addCase, deleteCase, fail, readBench } from './benchfile.js';
import { applyMarket, certificationBadge, describeItem, labeller, listProducts, listRanges } from './describe.js';
import { describe } from '../../reader/src/describe.js';
import { INDEX_HTML, STYLE_CSS } from './page.js';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};
// the page: shell and style sheet are strings (page.js), the script is a file (public/app.js)
const PAGES = { '/': () => INDEX_HTML, '/style.css': () => STYLE_CSS, '/app.js': () => readFileSync(join(PUBLIC, 'app.js'), 'utf8') };
const PAGE_TYPES = { '/': TYPES['.html'], '/style.css': TYPES['.css'], '/app.js': TYPES['.js'] };
const MAX_BODY = 1_000_000;
// A file of a package comes from a third party. Opened on its own, an SVG is a document: it must run no script and load nothing, and it gets
// an origin of its own (`sandbox`), never that of the viewer and of its API. An <img> of the page is not concerned.
const MEDIA_PROTECTION = { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox", 'X-Content-Type-Options': 'nosniff' };

/**
 * Create (not start) the viewer server.
 * @param {{ tariffPath: string, benchPath?: string, tolerance?: string|number }} options
 * @returns {import('node:http').Server}
 */
export function createViewerServer(options) {
  const benchPath = resolve(options.benchPath ?? 'bench.json');
  const tolerance = options.tolerance ?? 0;
  // What is loaded: the tariff (or why it could not be), re-read from disk by every call of /api/tariff.
  const state = { tariff: null, loadError: null, mediaRoot: null };

  function reload() {
    state.tariff = null;
    state.loadError = null;
    try {
      state.tariff = loadTariff(options.tariffPath);
      // media paths are relative to the package root; a single document has its own directory as root
      state.mediaRoot = state.tariff.dir ?? dirname(options.tariffPath);
    } catch (e) {
      if (!(e instanceof LoadError)) throw e;
      state.loadError = e;
    }
  }
  reload();

  function summary() {
    reload();
    if (!state.tariff) return { loaded: false, error: state.loadError.message, validation: { valid: false, errors: state.loadError.errors, warnings: [] } };
    const t = state.tariff;
    const doc = t.document;
    const v = validateTariff(t);
    const L = labeller(t, defaultLanguage(t), 'technical');
    return {
      loaded: true, id: doc.tariff?.id, version: doc.tariff?.version, label: L(doc.tariff?.label), currency: doc.tariff?.currency ?? null,
      supplier: doc.supplier?.name ?? doc.supplier?.id ?? null,
      // the certificates of the company (section 4.6): static, shown beside the supplier
      supplierCertifications: Array.isArray(doc.supplier?.certifications) ? doc.supplier.certifications.filter((c) => c && typeof c.scheme === 'string').map((c) => certificationBadge(c, null, L)) : [],
      languages: Array.isArray(doc.tariff?.languages) && doc.tariff.languages.length ? doc.tariff.languages : [defaultLanguage(t)],
      defaultLanguage: defaultLanguage(t),
      // markets (section 3): the countries the tariff is sold in, and the default one; the page offers them and any other code
      markets: Array.isArray(doc.tariff?.markets) ? doc.tariff.markets : [],
      defaultMarket: doc.tariff?.defaultMarket ?? null,
      products: v.valid ? listProducts(t, L) : [],
      ranges: v.valid ? listRanges(t, L, (r) => describe(r, 'default', defaultLanguage(t), t)) : [],
      validation: { valid: v.valid, errors: v.errors, warnings: [...v.warnings, ...t.warnings] },
    };
  }

  /** Evaluate an input and describe the form for the answer. */
  function evalAnswer(body) {
    if (!state.tariff) throw fail(400, `the tariff could not be loaded: ${state.loadError.message}`);
    const v = validateTariff(state.tariff);
    if (!v.valid) throw Object.assign(fail(400, `the tariff is invalid (${v.errors.length} error(s)): not evaluated`), { extra: { errors: v.errors } });
    const input = body?.input;
    if (!input || typeof input !== 'object') throw fail(400, "the body needs an 'input'");
    const audience = body.audience === 'simple' ? 'simple' : 'technical';
    let result;
    try {
      result = evaluate(state.tariff, input);
    } catch (e) {
      if (e instanceof EvaluationError) throw fail(400, e.message);
      throw e;
    }
    const language = input.language ?? defaultLanguage(state.tariff);
    const L = labeller(state.tariff, language, audience);
    // the description variant (section 2.6): any identifier is allowed, the page offers the recommended ones
    const variant = typeof body.variant === 'string' && /^[a-z][A-Za-z0-9_-]{0,31}$/.test(body.variant) ? body.variant : 'default';
    const wording = { variant, language };
    const describeFor = (item) => describe(item, variant, language, state.tariff);
    // what the market shows (section 3): `hide` removes a product or a range from the lists, `block` and `warn` flag it
    const list = listForMarket(state.tariff, result.market ?? null);
    const filtered = applyMarket(listProducts(state.tariff, L), listRanges(state.tariff, L, describeFor), list);
    // the texts written in the language asked for, and those that fall back (section 2.3, 2.8)
    const cov = coverage(state.tariff, language);
    return {
      result, form: describeItem(state.tariff, L, input.product, result, input, wording), products: filtered.products, ranges: filtered.ranges,
      language: { tag: language, written: cov.present.length, total: cov.total, fallback: cov.missing.length },
    };
  }

  /** The bench: its cases, each with the outcome of runBench. */
  function benchAnswer() {
    const doc = readBench(benchPath);
    const run = state.tariff ? runBench(state.tariff, doc.cases, { tolerance }) : null;
    const rows = doc.cases.map((c, i) => ({
      id: c?.id, description: c?.description ?? null, source: c?.['x-source'] ?? null, input: c?.input ?? null,
      ...(run ? run.rows[i] : { ok: false, problems: ['the tariff is not loaded'] }),
    }));
    return {
      file: benchPath, tolerance: String(tolerance), rows, commonRatio: run?.commonRatio ?? null,
      passed: run ? run.passed : 0, failed: run ? run.failed : rows.length,
    };
  }

  /** Serve a file of the package, with a safe path: relative, no `..`, no backslash, inside the root. */
  function media(res, rawPath) {
    let rel;
    try { rel = decodeURIComponent(rawPath); } catch { throw fail(400, 'bad path'); }
    if (rel === '' || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0') || rel.split('/').includes('..')) throw fail(400, 'unsafe path');
    const type = TYPES[extname(rel).toLowerCase()];
    if (!type || type.startsWith('text/')) throw fail(404, 'not a media file');
    if (!state.mediaRoot) throw fail(404, 'no media');
    const file = resolve(state.mediaRoot, rel);
    // a link inside the package must not lead outside it
    if (!existsSync(file) || !statSync(file).isFile()) throw fail(404, 'no such file');
    const root = realpathSync(state.mediaRoot);
    if (!realpathSync(file).startsWith(root + sep)) throw fail(400, 'unsafe path');
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...MEDIA_PROTECTION });
    res.end(readFileSync(file));
  }

  const json = (res, status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };

  function readBody(req) {
    return new Promise((ok, ko) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { ko(fail(413, 'body too large')); req.destroy(); } else chunks.push(c);
      });
      req.on('end', () => {
        try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')); } catch { ko(fail(400, 'the body is not valid JSON')); }
      });
      req.on('error', ko);
    });
  }

  return createServer(async (req, res) => {
    try {
      // Only the loopback names are accepted as Host: this closes DNS-rebinding attacks from a web page.
      if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) throw fail(403, 'bad host');
      // the path as written: `new URL` would silently resolve `..`, and the media check must see it
      const path = req.url.split('?')[0];

      if (req.method === 'GET' && PAGES[path]) {
        res.writeHead(200, { 'Content-Type': PAGE_TYPES[path], 'Cache-Control': 'no-store' });
        return res.end(PAGES[path]());
      }
      if (req.method === 'GET' && path.startsWith('/media/')) return media(res, path.slice('/media/'.length));
      if (req.method === 'GET' && path === '/api/tariff') return json(res, 200, summary());
      if (req.method === 'GET' && path === '/api/bench') return json(res, 200, benchAnswer());

      if (req.method === 'POST') {
        // A web page of another origin cannot send this content type without a preflight: no cross-site writes.
        if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw fail(415, 'send application/json');
        const body = await readBody(req);
        if (path === '/api/eval') return json(res, 200, evalAnswer(body));
        if (path === '/api/bench') {
          const id = addCase(benchPath, body ?? {});
          return json(res, 200, { added: id, ...benchAnswer() });
        }
      }
      if (req.method === 'DELETE' && path.startsWith('/api/bench/')) {
        deleteCase(benchPath, decodeURIComponent(path.slice('/api/bench/'.length)));
        return json(res, 200, benchAnswer());
      }
      throw fail(404, 'not found');
    } catch (e) {
      json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) });
    }
  });
}
