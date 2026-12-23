// validate.js: the rules of the print module (Part 3 §15) that a program can check on a package folder, with the number of the rule.
// `validatePrint(pkgDir)` reads the sources (P1 P2 P3 P4 P5 P6 P7 P8); `unmarkedAmounts(html)` is rule P9 on an output.
import { optionProblems } from './options.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { FUNCTIONS } from './catalogue.js';
import { paperFormat } from './short.js';
import { currencyProblem } from './currency.js';
import { insideFolder } from './sandbox.js';

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

// A number followed by a currency symbol or code, or the reverse: what "looks like an amount" (rules P1 and P9)
const AMOUNT = /\d(?:[\d   ,.]*\d)?\s*(?:€|EUR\b|\$|£|USD\b|GBP\b)|(?:€|EUR\b|\$|£)\s*\d/g;

// an amount shown in code (`<pre>`, `<code>`, which is where a {% raw %} block ends up) is the text of a documentation, not a price: it is listed as declared
const CODE = /<(pre|code)\b[\s\S]*?<\/\1>/g;
/** Amount-like texts shown in code of `html` (listed by the check like the declared amounts, not counted as unmarked). */
export function documentedAmounts(html) {
  const h = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
  return [...h.matchAll(CODE)].flatMap((m) => [...m[0].replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').matchAll(AMOUNT)].map((x) => x[0].trim()));
}
/** Texts of `html` that look like amounts, outside every marked element (`data-amount`) and every `manual` (rule P9). */
export function unmarkedAmounts(html) {
  let h = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '').replace(CODE, ' '); // code is documentation text: see documentedAmounts
  // sentences generated from the price forms of the tariff (§7.6: explain, the form of an option) are written by the renderer, not by hand
  h = h.replace(/<(span|div|p|td)\b[^>]*class="[^"]*\boqf-(?:option__form|explain)\b[^>]*>[\s\S]*?<\/\1>/g, ' ');
  for (let again = true; again; ) { // marked elements hold no element of the same name: the innermost match is the whole element
    const next = h.replace(/<(span|td|th|div|p|li)\b[^>]*(?:data-amount=|class="[^"]*\boqf-manual\b)[^>]*>[^<]*(?:<(?!\/\1>)[^<]*)*<\/\1>/g, ' ');
    again = next !== h; h = next;
  }
  const text = h.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ');
  return [...text.matchAll(AMOUNT)].map((m) => m[0].trim());
}

/** Hand-written amounts of a source (rule P1): the declared ones (`{% manual … %}`, `libre`) and the Liquid comments do not count. */
function sourceAmounts(text) {
  const t = text.replace(/\{%-?\s*raw\s*-?%\}[\s\S]*?\{%-?\s*endraw\s*-?%\}/g, '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '').replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, '').replace(/\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\}/g, '').replace(/\{%-?\s*(?:manual|libre)\b[\s\S]*?-?%\}/g, '').replace(/\{\{[\s\S]*?\}\}/g, '').replace(/\{%[\s\S]*?%\}/g, '');
  return [...t.matchAll(AMOUNT)].map((m) => m[0].trim());
}

/** Compares dotted numeric versions ("2026.1" < "2026.10" < "2027"). */
const cmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d < 0 ? -1 : 1; } return 0; };
/** Is `version` in a range such as ">=2026.1 <2027"? (comparators >=, >, <=, <, =, separated by spaces) */
export function inRange(version, range) {
  return String(range).trim().split(/\s+/).every((c) => { const m = c.match(/^(>=|<=|>|<|=)?(.+)$/), r = cmp(version, m[2]); return { '>=': r >= 0, '<=': r <= 0, '>': r > 0, '<': r < 0, '=': r === 0, undefined: r === 0 }[m[1]]; });
}

/** Function names (official and French alias) that a source calls: tags `{% name`, filters `| name`, and the short syntax of Markdown pages. */
function calls(text, markdown) {
  const known = new Map(); for (const f of FUNCTIONS) for (const n of [f.name, ...(f.aliases?.fr ?? [])]) known.set(n, f);
  const out = new Set(), add = (n) => { if (known.has(n)) out.add(known.get(n).name); };
  for (const m of text.matchAll(/\{%-?\s*([a-z_]+)/g)) add(m[1]);
  for (const m of text.matchAll(/\|\s*([a-z_]+)/g)) add(m[1]);
  if (markdown) for (const m of text.matchAll(/[{[]([a-z_]+)[\s}\]]/g)) add(m[1]);
  return [...out];
}


/** Names of the templates that a source calls with layout, render, include (and the page layouts of a Markdown page): `layouts/flow`, `components/card`. */
function referencedTemplates(text, markdown, layoutNames) {
  const names = new Set([...text.matchAll(/\{%-?\s*(?:layout|render|include|section)\s+["']([^"']+)["']/g)].map((m) => m[1]));
  if (markdown) {
    const fm = text.replace(/\r/g, '').match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '', l = fm.match(/^(?:layout|mise-en-page)\s*:\s*["']?([\w/-]+)/m);
    if (l) names.add('layouts/' + l[1]);
    for (const m of text.matchAll(/\[([\w-]+)[\s\]]/g)) if (layoutNames.has(m[1])) names.add('layouts/' + m[1]);
  }
  return [...names];
}

/**
 * Rule P8 for one model (Part 3 §3.4): the rights of the model are among those of the module, and every function called by the templates the model
 * reaches (its template or pages, the layouts and components they name, in the model, the models it extends, shared/) is allowed by the rights of the MODEL.
 * A model with no `rights` member has none. @returns {{ path: string, message: string }[]}
 */
export function rightsViolations(pkgDir, modelId) {
  const printDir = path.join(pkgDir, 'print'), manifest = readJson(path.join(printDir, 'manifest.json')), out = [];
  const model = (manifest.models ?? []).find((m) => m.id === modelId);
  if (!model) return out;
  const ours = (f) => insideFolder(pkgDir, f); // nothing outside the package is read (validatePrint reports it under P2)
  const module = new Set(manifest.rights ?? []), own = new Set(model.rights ?? []);
  for (const r of own) if (!module.has(r)) out.push({ path: `print/manifest.json (models.${model.id}.rights)`, message: `the right "${r}" of the model is not among the rights of the module` });
  // folders where a name is looked for: the model, the models it extends, shared/ (§5.4); every file also has its language variants
  const modelDir = path.join(printDir, model.path), dirs = [modelDir], seen = new Set();
  for (let f = path.join(modelDir, model.settings ?? 'settings.json'); f && fs.existsSync(f) && ours(f) && !seen.has(f); ) { seen.add(f); const ext = readJson(f).extends; f = ext ? path.join(printDir, ext) : null; if (f) dirs.push(path.dirname(f)); }
  dirs.push(path.join(printDir, 'shared'), printDir);
  const variants = (abs) => { const rel = path.relative(printDir, abs), found = [abs]; const loc = path.join(printDir, 'locales'); if (fs.existsSync(loc)) for (const t of fs.readdirSync(loc)) found.push(path.join(loc, t, rel)); return found.filter((x) => fs.existsSync(x) && ours(x) && fs.statSync(x).isFile()); };
  const layoutNames = new Set(dirs.flatMap((d) => (fs.existsSync(path.join(d, 'layouts')) && ours(path.join(d, 'layouts')) ? fs.readdirSync(path.join(d, 'layouts')).filter((f) => f.endsWith('.liquid')).map((f) => f.replace(/\.liquid$/, '')) : [])));
  const todo = [...(model.template ? [path.join(modelDir, model.template)] : (Array.isArray(model.pages) ? model.pages : []).map((p) => path.join(modelDir, p)))], done = new Set();
  while (todo.length) {
    const abs = todo.pop();
    for (const file of variants(abs)) {
      if (done.has(file)) continue; done.add(file);
      const text = fs.readFileSync(file, 'utf8'), md = file.endsWith('.md'), rel = path.relative(pkgDir, file).split(path.sep).join('/');
      if (!own.has('pdf.script') && /\{%-?\s*(?:field|champ)\b(?:(?!%\}).)*?\bcalc\s*:/s.test(text)) out.push({ path: rel, message: `a field with \`calc\` needs the right pdf.script (§11.3), not declared by the model "${model.id}" in its \`rights\`` });
      for (const name of calls(text, md)) {
        const missing = (FUNCTIONS.find((x) => x.name === name).rights ?? []).filter((r) => !own.has(r));
        if (missing.length) out.push({ path: rel, message: `function "${name}" needs the rights ${missing.join(', ')}, not declared by the model "${model.id}" in its \`rights\`` });
      }
      for (const n of referencedTemplates(text, md, layoutNames)) for (const d of dirs) { const f = path.join(d, /\.\w+$/.test(n) ? n : n + '.liquid'); if (variants(f).length) { todo.push(f); break; } }
    }
  }
  return out;
}

/**
 * Checks the print module of a package folder against the rules P1 to P8.
 * @returns {{ violations: { rule: string, path: string, message: string }[], rules: string[] }} `rules`: the rules that are violated
 */
export function validatePrint(pkgDir, { model } = {}) {
  const violations = [], v = (rule, p, message) => violations.push({ rule, path: p, message });
  const printDir = path.join(pkgDir, 'print'), pm = path.join(printDir, 'manifest.json');
  if (!fs.existsSync(pm)) return { violations: [{ rule: 'P3', path: 'print/manifest.json', message: 'the print module has no print/manifest.json' }], rules: ['P3'] };
  // P2: nothing outside the package is read, whether a path or a symbolic link leads there
  const ours = (file, named) => { if (insideFolder(pkgDir, file)) return true; if (!violations.some((x) => x.rule === 'P2' && x.path === named)) v('P2', named, 'leads outside the package: it is not read'); return false; };
  if (!ours(pm, 'print/manifest.json')) return { violations, rules: ['P2'] };
  const manifest = readJson(pm), tariffFile = path.join(pkgDir, 'tariff.json'), tariff = fs.existsSync(tariffFile) ? readJson(tariffFile) : null;
  const pkgManifest = fs.existsSync(path.join(pkgDir, 'manifest.json')) ? readJson(path.join(pkgDir, 'manifest.json')) : { files: [] };
  const listed = new Map((pkgManifest.files ?? []).map((f) => [f.path, f.sha256.toLowerCase()]));
  // P3: every file of print/ is listed with its hash
  for (const f of walk(printDir)) {
    const rel = path.relative(pkgDir, f).split(path.sep).join('/');
    if (!ours(f, rel)) continue;
    if (!listed.has(rel)) v('P3', rel, 'file of print/ not listed in `files` of the package manifest');
    else if (listed.get(rel) !== sha(f)) v('P3', rel, 'the hash of the file differs from the one in the package manifest');
  }
  // P4: no printing member in the tariff
  if (tariff) for (const k of Object.keys(tariff)) if (k === 'print' || k.startsWith('x-print')) v('P4', k, `the tariff carries a printing member '${k}'`);
  // P5: hash of every library = the one in the package manifest; P2: no address
  for (const lib of manifest.libs ?? []) {
    const rel = 'print/' + lib.path;
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(lib.path)) { v('P2', rel, 'a library is addressed from outside the package'); continue; }
    const file = path.join(pkgDir, rel);
    if (!ours(file, rel)) continue;
    if (!fs.existsSync(file)) { v('P5', rel, 'library file missing'); continue; }
    if (listed.get(rel) !== String(lib.sha256).toLowerCase() || sha(file) !== String(lib.sha256).toLowerCase()) v('P5', rel, 'the hash of the library differs from the one of the package manifest');
  }
  // P6 (part): unique model ids, at most one default, one of template or pages, no loop in extends
  const ids = new Set();
  for (const m of manifest.models ?? []) { if (ids.has(m.id)) v('P6', `models.${m.id}`, 'duplicate model id'); ids.add(m.id); if (m.pages !== undefined && (!Array.isArray(m.pages) || m.pages.some((x) => typeof x !== 'string'))) v('P6', `models.${m.id}.pages`, '`pages` is an array of file names (one Markdown file per page), not a text'); if (!!m.template === !!m.pages) v('P6', `models.${m.id}`, 'a model has either `template` or `pages`'); }
  if ((manifest.models ?? []).filter((m) => m.default).length > 1) v('P6', 'models', 'more than one default model');
  // P6: the options that a model declares (Part 5 §7)
  for (const m of manifest.models ?? []) { const f = path.join(printDir, m.path ?? `models/${m.id}/`, m.settings ?? 'settings.json'); if (fs.existsSync(f)) { let s = null; try { s = readJson(f); } catch { /* reported elsewhere */ } if (s) for (const x of optionProblems(s)) v('P6', `models.${m.id}.${x.path}`, x.message); } }
  // P6: the default paper is among `formats`, every token is a paper token, `extends` does not loop and points to a file (§3.3, §4.2)
  for (const m of manifest.models ?? []) {
    const page = { ...(manifest.page ?? {}), ...(m.page ?? {}) }, tokenOf = (t) => { try { return paperFormat(String(t)).token; } catch { return null; } };
    for (const t of [...(page.formats ?? []), ...Object.values(page.named ?? {})]) if (tokenOf(t) === null) v('P6', `models.${m.id}.page`, `"${t}" is not a paper token (§8.1)`);
    if (page.formats?.length) { const def = tokenOf(`${page.size ?? 'A4'} ${page.orientation ?? 'portrait'}`); if (!page.formats.map(tokenOf).includes(def)) v('P6', `models.${m.id}.page.formats`, `the default paper ${def} is not in formats [${page.formats.join(', ')}]`); }
    const seen = new Set(); let file = path.join(printDir, m.path ?? `models/${m.id}/`, m.settings ?? 'settings.json');
    while (file && fs.existsSync(file) && ours(file, `models.${m.id}`)) {
      if (seen.has(file)) { v('P6', `models.${m.id}`, 'loop in extends'); break; }
      seen.add(file); let s; try { s = readJson(file); } catch { break; }
      file = s.extends ? path.join(printDir, s.extends) : null;
      if (file && !fs.existsSync(file)) { v('P6', `models.${m.id}`, `extends "${s.extends}" does not exist in print/`); break; }
    }
  }
  // P7: the module targets this tariff and this version, and the tariff is in euros
  if (tariff) {
    if (currencyProblem(tariff)) v('P7', 'tariff.currency', currencyProblem(tariff));
    if (manifest.target?.tariff !== tariff.tariff?.id) v('P7', 'target.tariff', `target.tariff "${manifest.target?.tariff}" is not the tariff id "${tariff.tariff?.id}"`);
    else if (manifest.target.versions && !inRange(tariff.tariff.version, manifest.target.versions)) v('P7', 'target.versions', `tariff version ${tariff.tariff.version} is not in "${manifest.target.versions}"`);
    if (manifest.target?.sha256 && manifest.target.sha256.toLowerCase() !== sha(tariffFile)) v('P7', 'target.sha256', 'the hash of tariff.json differs from target.sha256');
  }
  // sources: P1 (amounts), P2 (addresses), P8 (rights). With `model`, the files that belong only to another model are not looked at.
  const dirOf = (m) => 'print/' + String(m.path ?? `models/${m.id}/`).replace(/^\/+/, '').replace(/\/?$/, '/');
  const others = model ? (manifest.models ?? []).filter((m) => m.id !== model).map(dirOf) : [];
  for (const f of walk(printDir)) {
    const rel = path.relative(pkgDir, f).split(path.sep).join('/'), ext = path.extname(f);
    const base = rel.replace(/^print\/locales\/[^/]+\//, 'print/'); // a language variant belongs to the model of its base file
    if (others.some((d) => base.startsWith(d))) continue;
    if (!ours(f, rel)) continue;
    if (rel.startsWith('print/libs/') || !['.liquid', '.md', '.css', '.json', '.html'].includes(ext) || rel === 'print/manifest.json' || rel === 'print/media.json') continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const a of sourceAmounts(text)) v('P1', rel, `hand-written amount "${a}" outside a manual`);
    if (ext !== '.json') {
      if (/<(?!a\b)[a-z]+\b[^>]*\b(?:src|href)=["'](?:[a-z][a-z0-9+.-]*:|\/\/)(?!data:)/i.test(text.replace(/\{%[\s\S]*?%\}|\{\{[\s\S]*?\}\}/g, '')) || /url\(\s*["']?(?:https?:|ftp:|file:|\/\/)/i.test(text) || /@import\s+(?:url\()?["']?(?:https?:|\/\/)/i.test(text)) v('P2', rel, 'a resource is addressed from outside the package');
    }
  }
  // P8: the rights of each model (§3.4)
  for (const m of manifest.models ?? []) if (!model || m.id === model) for (const x of rightsViolations(pkgDir, m.id)) v('P8', x.path, x.message);
  return { violations, rules: [...new Set(violations.map((x) => x.rule))].sort() };
}

/**
 * The whole conformance check of a package folder: rules P1 to P8 on the sources, then P9 and P2 (what the pages ask for once run) on the output of its default model
 * (or of `model`), built in a temporary folder. @returns {Promise<{ violations: object[], rules: string[], unmarked: string[], manual: string[] }>}
 */
export async function validatePackage(pkgDir, { model, language } = {}) {
  const r = validatePrint(pkgDir, { model }), os = await import('node:os'), { build, hasPrintModule } = await import('./build.js');
  let unmarked = [], manual = [];
  if (hasPrintModule(pkgDir)) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-validate-'));
    try {
      const b = await build({ package: pkgDir, model, out, language, rights: 'off' }); // P8 is reported by validatePrint
      unmarked = unmarkedAmounts(b.html); manual = [...b.html.matchAll(/<span class="oqf-manual"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]).concat(documentedAmounts(b.html));
      for (const a of unmarked) r.violations.push({ rule: 'P9', path: path.basename(b.file), message: `amount "${a}" in the output outside a marked element or a manual` });
      const { blockedByRendering } = await import('./check.js');
      for (const part of b.parts) for (const x of await blockedByRendering(part.file)) r.violations.push({ rule: 'P2', path: path.basename(part.file), message: `blocked request (${x.type}): ${x.url}` });
      const { readFieldSpecs } = await import('./fields.js'), { missingFieldRights } = await import('./fieldspec.js'); // fields written by hand too
      const declared = readJson(path.join(pkgDir, 'print/manifest.json')).models?.find((m) => m.id === (model ?? b.settings._model?.id))?.rights;
      const lacking = missingFieldRights(b.parts.flatMap((x) => readFieldSpecs(x.html)), declared);
      if (lacking.length && !r.violations.some((x) => x.rule === 'P8')) r.violations.push({ rule: 'P8', path: path.basename(b.file), message: `form fields of the output need the rights ${lacking.join(', ')}, not declared by the model` });
      for (const e of b.report.errors ?? []) r.violations.push({ rule: 'errors', path: path.basename(b.file), message: String(e.message ?? JSON.stringify(e)) });
    } catch (e) { // a package that the reader refuses cannot be built: the rules already found say why (P3 for a file not listed), else the refusal is the finding
      if (e.rule && !r.violations.some((x) => x.rule === e.rule)) r.violations.push({ rule: e.rule, path: pkgDir, message: e.message });
      else if (!r.violations.length) r.violations.push({ rule: 'package', path: pkgDir, message: String(e.errors?.map((x) => x.message).join('; ') || e.message) });
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  }
  return { violations: r.violations, rules: [...new Set(r.violations.map((x) => x.rule))].sort(), unmarked, manual };
}
