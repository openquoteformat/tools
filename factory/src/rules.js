// rules.js: the rules F1 to F14 of Part 4 section 12 that a program can check on a package alone (`oqf factory validate`). A violation is reported with the number
// of its rule. The rules that need an order (F9 replay, F11, F13) are checked by `check.js`, which composes this validator; the static side of F9 is here.
// What a schema can say is the business of the schemas (`loadFactoryPackage` runs them); what the schemas cannot say is here: names that resolve in the products
// served (F5), stale rows (F6), rights against functions used (F7), forbidden globals (F8), amounts written by a form (F10), `follows` loops, unique ids, design-overflow.

import fs from 'node:fs';
import path from 'node:path';
import { effectiveDefinition, choiceValues, expressionReferences } from '@openquoteformat/reader/browser';
import { remoteResources } from '@openquoteformat/print/check';
import functions from '@openquoteformat/print/functions.json' with { type: 'json' };
import { FactoryError } from './errors.js';
import { loadFactoryPackage, isSystemFile, listedFiles } from './package.js';
import { checkManifestShape } from './shape.js';
import { checkDesign, drawnSlots } from './design.js';
import { productRanges } from './units.js';
import { PRICE_FUNCTIONS, UNUSED_SLOT, sourceProblem } from './names.js';

/** The closed list of rights (section 3.6). */
export const RIGHTS = ['order.read', 'tariff.read', 'plan.route', 'plan.fill', 'forms.fill', 'pdf.script'];
/** A number followed by a currency symbol or code, or the reverse: what "looks like an amount" (rules P1, P9 and F10). */
export const AMOUNT = /\d(?:[\d   ,.]*\d)?\s*(?:€|EUR\b|\$|£|USD\b|GBP\b)|(?:€|EUR\b|\$|£)\s*\d/g;
const NETWORK_RIGHT = /net|http|send|fetch|upload|socket|remote|mail|ftp|url/i;

/** The rights a function of a template needs: the catalogue of Part 3 (by name and French alias), then the functions of this part (Annex A, Form templates). */
const FUNCTION_RIGHTS = new Map();
for (const f of functions.functions ?? []) for (const n of [f.name, ...(f.aliases?.fr ? [].concat(f.aliases.fr) : [])]) FUNCTION_RIGHTS.set(n, f.rights ?? []);
for (const n of ['slot', 'zone', 'tick', 'coche', 'pick', 'choix', 'field', 'champ']) FUNCTION_RIGHTS.set(n, ['forms.fill']);
for (const n of ['rows', 'lignes', 'codes']) FUNCTION_RIGHTS.set(n, []);

// ---- reading sources -------------------------------------------------------------------------------------------------------------------------

/** Every file under a folder, as paths relative to `root` with `/`. */
function walk(root, dir = root) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(root, path.join(dir, e.name)) : [path.relative(root, path.join(dir, e.name)).split(path.sep).join('/')]));
}

/**
 * The texts of `factory/` that the content rules read: what the package holds in memory (manifest, mappings, designs, templates, tables, scripts), then the other
 * text files of the folder (partials, shared components, data, styles, languages), but not `libs/` (a library is third-party code, listed with its hash).
 * @returns {{ where: string, kind: 'json'|'liquid'|'css'|'js', text: string, value?: any, form?: string }[]}
 */
export function collectSources(pkg) {
  const m = pkg.factory.manifest;
  const out = [];
  const covered = new Set(['manifest.json']);
  out.push({ where: 'factory/manifest.json', kind: 'json', value: m, text: JSON.stringify(m) });
  for (const f of m.forms ?? []) {
    const files = pkg.factory.forms?.[f.id] ?? {};
    const at = (rel) => path.posix.join(f.path ?? '', rel);
    const add = (rel, kind, value, text) => { covered.add(at(rel)); out.push({ where: `factory/${at(rel)}`, kind, form: f.id, ...(value !== undefined ? { value } : {}), text }); };
    if (files.mapping) add(f.mapping, 'json', files.mapping, JSON.stringify(files.mapping));
    if (files.design) add(f.design, 'json', files.design, JSON.stringify(files.design));
    if (files.template !== undefined) add(f.template, 'liquid', undefined, files.template);
    if (files.settings) add(f.settings ?? 'settings.json', 'json', files.settings, JSON.stringify(files.settings));
  }
  for (const t of m.tables ?? []) {
    covered.add(t.path);
    if (pkg.factory.tables?.[t.id]) out.push({ where: `factory/${t.path}`, kind: 'json', value: pkg.factory.tables[t.id], text: JSON.stringify(pkg.factory.tables[t.id]) });
  }
  for (const s of m.scripts ?? []) {
    covered.add(s.path);
    if (pkg.factory.scripts?.[s.id]) out.push({ where: `factory/${s.path}`, kind: 'js', text: pkg.factory.scripts[s.id].source, script: s });
  }
  if (pkg.dir) {
    const root = path.join(pkg.dir, 'factory');
    const formOf = (rel) => (m.forms ?? []).find((f) => f.path && rel.startsWith(f.path))?.id;
    const listed = listedFiles(pkg.manifest);
    for (const rel of walk(root)) {
      if (covered.has(rel) || rel.startsWith('libs/') || (isSystemFile(rel) && !listed.has(`factory/${rel}`))) continue;
      const kind = { '.json': 'json', '.liquid': 'liquid', '.html': 'liquid', '.md': 'liquid', '.css': 'css', '.js': 'js' }[path.extname(rel)];
      if (!kind) continue;
      const text = fs.readFileSync(path.join(root, rel), 'utf8');
      let value;
      if (kind === 'json') { try { value = JSON.parse(text); } catch { /* a text that is not JSON is scanned as text */ } }
      out.push({ where: `factory/${rel}`, kind, text, ...(value !== undefined ? { value } : {}), ...(formOf(rel) ? { form: formOf(rel) } : {}) });
    }
  }
  return out;
}

// ---- small readers of sources ---------------------------------------------------------------------------------------------------------------

/** A JavaScript source with its comments removed and, unless `keepStrings`, the content of its string literals blanked, so that a word in a comment or a text is not a use. */
export function codeOnly(src, keepStrings = false) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; } else if (c === '/' && n === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
    } else if (c === '"' || c === "'" || c === '`') {
      out += c;
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\') { if (keepStrings) out += src[i]; i++; }
        if (i < src.length) out += keepStrings ? src[i] : ' ';
        i++;
      }
      out += c;
      i++;
    } else { out += c; i++; }
  }
  return out;
}

/** The strings of a JSON value, with the name of the member that holds each one (an array element is named after the member of the array). */
function jsonStrings(value, key = '', out = []) {
  if (typeof value === 'string') out.push({ key, text: value });
  else if (Array.isArray(value)) for (const v of value) jsonStrings(v, key, out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) jsonStrings(v, k, out);
  return out;
}

/** A Liquid template without its comments, its `raw` blocks and its code blocks (an amount shown as code is the text of a documentation). */
const liquidText = (text) => text
  .replace(/\{%-?\s*raw\s*-?%\}[\s\S]*?\{%-?\s*endraw\s*-?%\}/g, ' ')
  .replace(/\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\}/g, ' ')
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, ' ');

/** Function names (official and French alias) that a template calls: tags `{% name` and filters `| name`. */
function calls(text) {
  const out = new Set();
  for (const m of text.matchAll(/\{%-?\s*([a-z_]+)/g)) if (FUNCTION_RIGHTS.has(m[1]) || PRICE_FUNCTIONS.includes(m[1])) out.add(m[1]);
  for (const m of text.matchAll(/\|\s*([a-z_]+)/g)) if (FUNCTION_RIGHTS.has(m[1]) || PRICE_FUNCTIONS.includes(m[1])) out.add(m[1]);
  return [...out];
}

/** Is this address one that leaves the package (rule F2)? */
const outside = (p) => typeof p === 'string' && (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(p.trim()) || p.trim().startsWith('//') || p.trim().startsWith('/') || p.trim().startsWith('\\') || p.split(/[\\/]/).includes('..'));
/** Members of a JSON file of the module whose text is a path or an address to a resource. */
const PATH_MEMBERS = new Set(['image', 'src', 'href', 'url', 'font', 'css', 'render', 'extends']);

/** The addresses that leave the package, in the sources of `factory/` (rule F2): `[{ where, address }]`. */
export function remoteReferences(pkg, sources = collectSources(pkg)) {
  const found = [];
  const add = (where, address) => found.push({ where, address });
  for (const s of sources) {
    if (s.kind === 'liquid' || s.kind === 'css') {
      const html = s.kind === 'css' ? `<style>${s.text}</style>` : liquidText(s.text).replace(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, '');
      for (const a of remoteResources(html)) add(s.where, a);
      if (s.kind === 'css') for (const m of s.text.matchAll(/url\(\s*(["']?)([^)"']+)\1\s*\)/g)) if (outside(m[2]) && !/^(data:|#)/i.test(m[2].trim())) add(s.where, m[2]);
      for (const m of s.text.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/gi)) if (outside(m[1])) add(s.where, m[1]);
    } else if (s.kind === 'js') {
      for (const m of codeOnly(s.text, true).matchAll(/["'`]((?:https?|ftp|file):\/\/[^"'`\s]*)/gi)) add(s.where, m[1]);
    } else if (s.kind === 'json' && s.value !== undefined) {
      for (const { key, text } of jsonStrings(s.value)) if (PATH_MEMBERS.has(key) && outside(text) && !/^(data:|#)/i.test(text.trim())) add(s.where, text);
    }
  }
  for (const lib of pkg.factory.manifest.libs ?? []) if (outside(lib.path)) add('factory/manifest.json (libs)', lib.path);
  return [...new Map(found.map((x) => [`${x.where}|${x.address}`, x])).values()];
}

// ---- names that resolve in the products served (rule F5) ----------------------------------------------------------------------------------

/** The ids of every range of the tariff, groups included. */
function rangeIds(tariff) {
  const ids = new Set();
  const visit = (nodes) => { for (const n of nodes ?? []) { if (typeof n.id === 'string') ids.add(n.id); visit(n.ranges); } };
  visit(tariff.document.ranges);
  return ids;
}

/** The products a form serves: `serves.products`, the products of `serves.ranges`; an annex serves what the form it follows serves. */
export function servedProducts(forms, form, tariff, seen = new Set()) {
  if (seen.has(form.id)) return new Set();
  seen.add(form.id);
  if (form.follows !== undefined) {
    const followed = forms.find((f) => f.id === form.follows);
    return followed ? servedProducts(forms, followed, tariff, seen) : new Set();
  }
  const ranges = productRanges(tariff);
  const out = new Set();
  for (const p of Object.keys(tariff.document.products ?? {})) {
    if (form.serves?.products?.includes(p) || (form.serves?.ranges ?? []).some((r) => (ranges.get(p) ?? []).includes(r))) out.add(p);
  }
  return out;
}

const ITEM_MEMBERS = new Set(['product', 'range', 'mark', 'line', 'quantity']);
/**
 * A function `ref -> boolean`: does a name of an expression (section 3.3) resolve in at least one of the products `served`?
 * A property by its id; `quantity` and `market`; `item.x`; `parent.x` (a property of a product that has a component for a served product); `c.x` (a component of a served product).
 */
function resolver(tariff, served) {
  const doc = tariff.document;
  const props = new Set();
  const comps = new Map();
  const parentProps = new Set();
  const propsOf = (pid) => (doc.products?.[pid] ? effectiveDefinition(tariff, pid).properties.map((p) => p.id) : []);
  for (const pid of served) {
    const def = effectiveDefinition(tariff, pid);
    for (const p of def.properties) props.add(p.id);
    for (const c of def.components) {
      const set = comps.get(c.id) ?? new Set();
      for (const a of c.accepts ?? []) for (const p of propsOf(a)) set.add(p);
      comps.set(c.id, set);
    }
  }
  for (const pid of Object.keys(doc.products ?? {})) {
    if (effectiveDefinition(tariff, pid).components.some((c) => (c.accepts ?? []).some((a) => served.has(a)))) for (const p of propsOf(pid)) parentProps.add(p);
  }
  return (ref) => {
    const [head, ...rest] = ref.split('.');
    if (rest.length === 0) return props.has(head) || comps.has(head) || ['quantity', 'market', 'item'].includes(head) || (head === 'parent' && parentProps.size > 0);
    if (head === 'item') return rest.length === 1 && ITEM_MEMBERS.has(rest[0]);
    if (head === 'parent') return rest.length === 1 && parentProps.has(rest[0]);
    if (comps.has(head)) return rest.length === 1 && (comps.get(head).size === 0 || comps.get(head).has(rest[0]));
    return false;
  };
}

/** The ids of the slots a form draws: those of its design, or those its templates cite (`slot`, `tick`, `pick`). A slot declared and not drawn has no field in the PDF (rule F12: a warning). */
export function drawnSlotIds(pkg, formId, sources = collectSources(pkg)) {
  const files = pkg.factory.forms?.[formId];
  if (files?.design) return new Set(drawnSlots(files.design).map((d) => d.slot));
  const out = new Set();
  for (const s of sources.filter((x) => x.kind === 'liquid' && x.form === formId)) {
    for (const m of liquidText(s.text).matchAll(/\{%-?\s*(slot|zone|tick|coche|pick|choix)\b([^%]*?)-?%\}/g)) {
      const id = (m[2].match(/\b(?:name|nom|slot|zone)\s*:\s*["']([^"']+)["']/) ?? m[2].match(/^\s*["']([^"']+)["']/) ?? m[2].match(/^\s*([a-z][a-z0-9_]*)\s*$/))?.[1];
      if (id !== undefined) out.add(id);
    }
  }
  return out;
}

// ---- the rules ----------------------------------------------------------------------------------------------------------------------------------

/**
 * Checks the factory module of a loaded package against the rules F1 to F14 (those that a package alone can show).
 * @param {any} pkg a package read by `loadFactoryPackage`, or built by hand
 * @param {{ add: Function, warn: Function, uncovered: any[], stale: any[] }} out where findings go
 */
export function staticRules(pkg, out) {
  const { add, warn } = out;
  const manifest = pkg.factory.manifest;
  const tariff = pkg.tariff;
  const forms = manifest.forms ?? [];
  const formIds = new Set(forms.map((f) => f.id));
  const moduleRights = new Set(manifest.rights ?? []);
  const sources = collectSources(pkg);

  // F1: the module is declared, its hashes are the manifest's, `uses.print` names listed files of print/
  const pm = pkg.manifest ?? {};
  if (pm.modules && !pm.modules.includes('factory')) add('F1', 'manifest.json', "the package manifest does not list 'factory' in modules");
  if ((manifest.uses?.print ?? []).length > 0 && pm.modules && !pm.modules.includes('print')) add('F1', 'manifest.json', "uses.print is not empty and the package manifest does not list 'print' in modules");
  const listed = new Map((pm.files ?? []).map((f) => [f.path, String(f.sha256).toLowerCase()]));
  for (const rel of manifest.uses?.print ?? []) if (pm.files && !listed.has(`print/${rel}`)) add('F1', 'factory/manifest.json (uses.print)', `'print/${rel}' is not a file of print/ listed in the package manifest`);
  for (const lib of manifest.libs ?? []) {
    if (pm.files && listed.get(`factory/${lib.path}`) !== String(lib.sha256).toLowerCase()) add('F1', `factory/${lib.path}`, 'the hash of the library is not the one of the package manifest');
  }

  // F2: nothing is addressed from outside the package
  for (const r of remoteReferences(pkg, sources)) add('F2', r.where, `'${r.address}' is addressed from outside the package`);

  // F3: the tariff carries nothing for the workshop
  for (const k of Object.keys(tariff.document ?? {})) if (k === 'factory' || k.startsWith('x-factory')) add('F3', 'tariff.json', `the tariff carries a member '${k}' of the factory module`);

  // F4: what the schemas and the shape of the manifest do not say
  try { checkManifestShape(manifest, tariff.document.tariff.version); } catch (e) { if (!(e instanceof FactoryError)) throw e; add('F4', 'factory/manifest.json', e.message); }
  if (manifest.target?.tariff !== tariff.document.tariff.id) add('F4', 'factory/manifest.json (target)', `target.tariff '${manifest.target?.tariff}' is not the tariff id '${tariff.document.tariff.id}'`);
  const dup = (label, list) => { const seen = new Set(); for (const id of list) { if (seen.has(id)) add('F4', 'factory/manifest.json', `${label} '${id}' is used twice`); seen.add(id); } };
  dup('table id', (manifest.tables ?? []).map((t) => t.id));
  dup('script id', (manifest.scripts ?? []).map((s) => s.id));
  for (const t of manifest.tables ?? []) if (pkg.factory.tables?.[t.id] === undefined) add('F4', 'factory/manifest.json (tables)', `the table '${t.id}' is declared and not in the package`);
  for (const f of forms) {
    if (f.follows !== undefined && !formIds.has(f.follows)) add('F4', `forms.${f.id}`, `follows '${f.follows}', which is not a form of the module`);
    // a loop: follow the chain from this form
    const chain = [f.id];
    for (let cur = forms.find((x) => x.id === f.follows); cur; cur = forms.find((x) => x.id === cur.follows)) {
      if (chain.includes(cur.id)) { add('F4', `forms.${f.id}`, `the forms ${[...chain, cur.id].join(' -> ')} follow one another in a loop`); break; }
      chain.push(cur.id);
    }
  }
  for (const s of manifest.scripts ?? []) if (s.role === 'form' && !formIds.has(s.form)) add('F4', `scripts.${s.id}`, `the form script is for '${s.form}', which is not a form of the module`);

  // F5: the ids served exist; the names of the expressions resolve in the products served; every product is served or listed in x-unserved
  const productIds = new Set(Object.keys(tariff.document.products ?? {}));
  const ranges = rangeIds(tariff);
  for (const f of forms) {
    for (const p of f.serves?.products ?? []) if (!productIds.has(p)) add('F5', `forms.${f.id}.serves`, `the product '${p}' is not in the tariff`);
    for (const r of f.serves?.ranges ?? []) if (!ranges.has(r)) add('F5', `forms.${f.id}.serves`, `the range '${r}' is not in the tariff`);
  }
  const names = (where, text, resolves) => {
    let refs;
    try { refs = expressionReferences(text); } catch (e) { add('F5', where, `'${text}' is not an expression (${e.message})`); return; }
    for (const ref of refs) if (!resolves(ref)) add('F5', where, `the name '${ref}' of '${text}' resolves in no product served by the form`);
  };
  for (const f of forms) {
    const served = servedProducts(forms, f, tariff);
    const resolves = resolver(tariff, served);
    if (f.when !== undefined) names(`forms.${f.id}.when`, f.when, resolves);
    const slots = pkg.factory.forms?.[f.id]?.mapping?.slots ?? {};
    for (const [id, s] of Object.entries(slots)) {
      const at = `forms.${f.id}.slots.${id}`;
      if (s.scope === 'entry') {
        if (s.when !== undefined) names(`${at}.when`, s.when, resolves);
        if (s.from?.expr !== undefined) names(`${at}.from.expr`, s.from.expr, resolves);
        if (s.from?.check !== undefined) names(`${at}.from.check`, s.from.check, resolves);
        for (const k of [].concat(s.from?.table !== undefined ? s.from.key : [])) if (!resolves(k)) add('F5', `${at}.from.key`, `the name '${k}' resolves in no product served by the form`);
        if (s.from?.value !== undefined && !resolves(s.from.value)) add('F5', `${at}.from.value`, `the property '${s.from.value}' is in no product served by the form`);
      }
    }
  }
  const servedAny = new Set(forms.flatMap((f) => [...servedProducts(forms, f, tariff)]));
  const declared = new Set(manifest['x-unserved'] ?? []);
  for (const p of productIds) if (!servedAny.has(p) && !declared.has(p)) warn('F5', `product ${p}`, `the product '${p}' is served by no form and is not listed in x-unserved`);

  // F4 and F10: the source that each slot may have
  for (const f of forms) {
    for (const [id, s] of Object.entries(pkg.factory.forms?.[f.id]?.mapping?.slots ?? {})) {
      const p = sourceProblem(s);
      if (p) add(p.rule, `forms.${f.id}.slots.${id}`, p.message);
    }
  }

  // F6: tables
  const tableIds = new Set((manifest.tables ?? []).map((t) => t.id));
  for (const f of forms) {
    const files = pkg.factory.forms?.[f.id];
    const served = servedProducts(forms, f, tariff);
    for (const [id, s] of Object.entries(files?.mapping?.slots ?? {})) {
      if (s.from?.table === undefined) continue;
      const at = `forms.${f.id}.slots.${id}`;
      const table = pkg.factory.tables?.[s.from.table];
      if (!tableIds.has(s.from.table) || !table) { add('F6', at, `the table '${s.from.table}' is not declared in tables of the manifest`); continue; }
      const columns = (table.columns ?? []).map((c) => c.id);
      const column = s.from.column ?? 'code';
      if (!columns.includes(column)) add('F6', at, `the table '${s.from.table}' has no column '${column}'`);
      const names = [].concat(s.from.key);
      const keyCols = table.key ?? [];
      for (const k of keyCols) if (!columns.includes(k)) add('F6', `tables.${s.from.table}`, `the key column '${k}' is not a column of the table`);
      names.forEach((name, i) => {
        const col = keyCols[i];
        const ci = columns.indexOf(col);
        if (ci < 0) return;
        // the value ids of the property, in the products served that have it (a number is read by `lookup`, not by id)
        const ids = new Set();
        let isChoice = false;
        for (const pid of served) {
          const prop = effectiveDefinition(tariff, pid).properties.find((p) => p.id === name);
          if (prop?.type === 'choice') { isChoice = true; for (const v of choiceValues(tariff, prop)) ids.add(v.id); }
        }
        if (!isChoice) return;
        const cells = table.rows.map((r) => r[ci]);
        for (const [n, cell] of cells.entries()) if (cell !== '*' && cell !== null && !ids.has(String(cell))) { add('F6', `tables.${s.from.table}.rows[${n}]`, `the row aims at '${cell}', which is no value of the property '${name}' (a stale row)`); out.stale.push({ form: f.id, slot: id, table: s.from.table, row: n, value: String(cell) }); }
        const any = cells.includes('*');
        const missing = [...ids].filter((v) => !cells.some((c) => c !== null && String(c) === v));
        if (!any && missing.length > 0) out.uncovered.push({ form: f.id, slot: id, table: s.from.table, key: name, values: missing });
      });
    }
    // a legend of a design cites a table and a column
    for (const [i, lg] of (files?.design?.legend ?? []).entries()) {
      const table = pkg.factory.tables?.[lg.codes];
      if (!tableIds.has(lg.codes) || !table) { add('F6', `forms.${f.id}.legend[${i}]`, `the table '${lg.codes}' is not declared in tables of the manifest`); continue; }
      const c = lg.column ?? 'code';
      if (!(table.columns ?? []).some((x) => x.id === c)) add('F6', `forms.${f.id}.legend[${i}]`, `the table '${lg.codes}' has no column '${c}'`);
    }
  }

  // F7: the rights of forms and scripts are among the module's; each function of a template and each operation of a script has its right
  const rightProblem = (where, r) => {
    if (RIGHTS.includes(r)) return;
    if (NETWORK_RIGHT.test(r)) add('F14', where, `the right '${r}' reaches the network, and no such right exists`);
    else if (/price/i.test(r)) add('F10', where, `the right '${r}' computes a price, and no such right exists`);
    else add('F7', where, `the right '${r}' is not in the closed list of rights`);
  };
  for (const r of manifest.rights ?? []) rightProblem('factory/manifest.json (rights)', r);
  for (const f of forms) {
    const own = new Set(f.rights ?? []);
    for (const r of own) { rightProblem(`forms.${f.id}.rights`, r); if (RIGHTS.includes(r) && !moduleRights.has(r)) add('F7', `forms.${f.id}.rights`, `the right '${r}' of the form is not among the rights of the module`); }
    const files = pkg.factory.forms?.[f.id];
    const needs = (right, why) => { if (!own.has(right)) add('F7', `forms.${f.id}`, `${why} needs the right ${right}, not declared by the form in its rights`); };
    if (files?.design) needs('forms.fill', 'a design (it writes form fields)');
    // the templates of the form: its own and the partials of its folder
    for (const s of sources.filter((x) => x.kind === 'liquid' && x.form === f.id)) {
      const text = liquidText(s.text);
      for (const name of calls(text)) {
        if (PRICE_FUNCTIONS.includes(name)) { add('F10', s.where, `the function '${name}' writes an amount or reads prices, which a form may not do`); continue; }
        for (const r of FUNCTION_RIGHTS.get(name) ?? []) if (!own.has(r)) add('F7', s.where, `the function '${name}' needs the right ${r}, not declared by the form in its rights`);
      }
      if (/\{%-?\s*(?:field|champ)\b(?:(?!%\}).)*?\bcalc\s*:/s.test(text) && !own.has('pdf.script')) add('F7', s.where, 'a field with `calc` needs the right pdf.script, not declared by the form in its rights');
      if (/(?:\{\{|\{%)[^}%]*?(?<![\w.])(?:order|plan)\s*[.[|}]/.test(text) && !own.has('order.read')) add('F7', s.where, 'a template that reads `order` or `plan` needs the right order.read, not declared by the form in its rights');
      if (/(?:\{\{|\{%)[^}%]*?(?<![\w.])tariff\s*[.[|}]/.test(text) && !own.has('tariff.read')) add('F7', s.where, 'a template that reads `tariff` needs the right tariff.read, not declared by the form in its rights');
    }
  }
  for (const s of manifest.scripts ?? []) {
    const own = new Set(s.rights ?? []);
    for (const r of own) { rightProblem(`scripts.${s.id}.rights`, r); if (RIGHTS.includes(r) && !moduleRights.has(r)) add('F7', `scripts.${s.id}.rights`, `the right '${r}' of the script is not among the rights of the module`); }
    if (s.role !== 'dispatcher' && own.has('plan.route')) add('F7', `scripts.${s.id}.rights`, 'plan.route is given to the dispatcher only');
    if (s.role === 'dispatcher' && own.has('plan.fill')) add('F7', `scripts.${s.id}.rights`, 'plan.fill is for a form script, on its own form; the dispatcher has plan.route');
    const src = pkg.factory.scripts?.[s.id]?.source;
    if (src === undefined) continue;
    const code = codeOnly(src, true);
    const ops = new Set([...code.matchAll(/\bop\s*:\s*["'](add-form|drop-form|set|todo)["']/g)].map((m) => m[1]));
    if ((ops.has('add-form') || ops.has('drop-form')) && !own.has('plan.route')) add('F7', `factory/${s.path}`, 'the script returns the operation add-form or drop-form and has no right plan.route');
    if ((ops.has('set') || ops.has('todo')) && !own.has('plan.fill')) add('F7', `factory/${s.path}`, 'the script returns the operation set or todo and has no right plan.fill');
  }

  // F8, F9, F14 on the scripts: no forbidden global (static analysis as far as it goes; the check runs the script under the sandbox)
  const GLOBALS = /(?<![.\w$])(Date|performance|crypto|Intl|eval|Function|fetch|XMLHttpRequest|WebSocket|importScripts|setTimeout|setInterval|queueMicrotask|process|require|window|document|globalThis|localStorage)\b|\bMath\s*\.\s*random\b|\.\s*(toLocaleString|localeCompare)\b|\bimport\s*\(|^\s*import\b/gm;
  const NONDETERMINISTIC = new Set(['Date', 'performance', 'crypto', 'Math.random', 'process']);
  const NETWORK = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts']);
  for (const s of sources.filter((x) => x.kind === 'js')) {
    const code = codeOnly(s.text);
    const seen = new Set();
    for (const m of code.matchAll(GLOBALS)) {
      const name = (m[1] ?? (m[0].includes('random') ? 'Math.random' : m[2] ? `.${m[2]}` : m[0].includes('import') ? 'import' : m[0])).trim();
      if (seen.has(name)) continue;
      seen.add(name);
      add('F8', s.where, `the script uses '${name}', which the sandbox does not give (section 7.4)`);
      if (NONDETERMINISTIC.has(name)) add('F9', s.where, `the script uses '${name}': its result depends on the time, a random number or the machine`);
      if (NETWORK.has(name)) add('F14', s.where, `the script uses '${name}', which reaches the network`);
    }
  }
  // F9 on the templates: no clock
  for (const s of sources.filter((x) => x.kind === 'liquid')) {
    if (/["'](?:now|today)["']\s*\|/.test(liquidText(s.text))) add('F9', s.where, 'a template reads the time of the day; a form that must carry a date reads request.generatedOn');
  }

  // F10: no amount in a template, a mapping, a table, a design, a script
  for (const s of sources) {
    let texts;
    if (s.kind === 'json') texts = s.value !== undefined ? jsonStrings(s.value).map((x) => x.text) : [s.text];
    else if (s.kind === 'js') texts = [codeOnly(s.text, true)];
    else texts = [liquidText(s.text)];
    for (const t of texts) for (const m of t.matchAll(AMOUNT)) add('F10', s.where, `an amount is written ("${m[0].trim()}"); a form carries no price`);
  }

  // F12: the line rule, and the slots cited by a template or a design
  const slotOf = (id) => (name) => pkg.factory.forms?.[id]?.mapping?.slots?.[name];
  for (const f of forms) {
    const files = pkg.factory.forms?.[f.id];
    if (!files) continue;
    if (files.design) {
      for (const p of checkDesign(files.design, files.mapping, f.layout)) {
        if (UNUSED_SLOT.test(p)) warn('F12', `forms.${f.id}`, p);
        else add('F12', `forms.${f.id}`, p);
      }
      continue;
    }
    // a template: it uses `rows`, never writes a number of lines, and cites only slots that its mapping declares, with a type that fits
    const cited = new Set();
    for (const s of sources.filter((x) => x.kind === 'liquid' && x.form === f.id)) {
      const text = liquidText(s.text);
      if (/\blimit\s*:\s*\d|\boffset\s*:\s*\d|\(\s*\d+\s*\.\.\s*\d+\s*\)/.test(text)) add('F12', s.where, 'a template writes a number of lines; the number of lines of a page is perPage of the manifest, and the template uses rows');
      for (const m of text.matchAll(/\{%-?\s*(slot|zone|tick|coche|pick|choix)\b([^%]*?)-?%\}/g)) {
        const tag = { slot: 'slot', zone: 'slot', tick: 'tick', coche: 'tick', pick: 'pick', choix: 'pick' }[m[1]];
        const named = tag === 'slot' ? /\b(?:name|nom)\s*:\s*["']([^"']+)["']/ : /\b(?:slot|zone)\s*:\s*["']([^"']+)["']/;
        const id = (m[2].match(named) ?? m[2].match(/^\s*["']([^"']+)["']/) ?? m[2].match(/^\s*([a-z][a-z0-9_]*)\s*$/))?.[1];
        if (id === undefined) continue;
        cited.add(id);
        const slot = slotOf(f.id)(id);
        if (!slot) add('F12', s.where, `'${id}' is cited by {% ${m[1]} %} and is not a slot of mapping.json`);
        else if (tag === 'slot' && slot.type === 'check') add('F12', s.where, `'${id}' is a check: it is written with {% tick %}`);
        else if (tag === 'tick' && slot.type !== 'check') add('F12', s.where, `'${id}' is a ${slot.type}, not a check: {% tick %} is for a slot of type check`);
        else if (tag === 'pick' && slot.type !== 'choice') add('F12', s.where, `'${id}' is a ${slot.type}, not a choice: {% pick %} is for a slot of type choice`);
      }
    }
    const own = sources.filter((x) => x.kind === 'liquid' && x.form === f.id).map((x) => liquidText(x.text)).join('\n');
    if (f.layout === 'table' && !/\{%-?\s*(?:rows|lignes)\b/.test(own)) add('F12', `forms.${f.id}`, 'a template of a form that is a table writes its lines with rows');
    for (const [id, s] of Object.entries(files.mapping?.slots ?? {})) if (!cited.has(id) && s.unused !== true) warn('F12', `forms.${f.id}`, `the slot '${id}' is not drawn and not declared unused`);
  }
  // F14: nothing reaches the network (rights, scripts: above); a form or module may not name `send` or `writers` (section 13)
  for (const k of ['send', 'writers']) if (k in manifest) add('F14', 'factory/manifest.json', `the member '${k}' is reserved in 0.3: nothing is sent`);
}

/**
 * Validate the factory module of a package.
 * @param {string|any} input a package folder, or a package read by `loadFactoryPackage`
 * @param {{ schemas?: string|false, overflow?: boolean, locale?: string }} [options] `overflow: false` skips the design-overflow measure (it needs the print engine; on by default when the package has a folder)
 * @returns {Promise<{ ok: boolean, loaded: boolean, violations: { rule: string|null, where: string, message: string }[], warnings: { rule: string|null, where: string, message: string }[], uncovered: any[], stale: any[] }>}
 */
export async function validateFactory(input, options = {}) {
  const violations = [];
  const warnings = [];
  const out = { uncovered: [], stale: [] };
  const seen = new Set();
  const note = (list) => (rule, where, message) => { const k = `${rule}|${where}|${message}`; if (!seen.has(k)) { seen.add(k); list.push({ rule, where, message }); } };
  const add = note(violations);
  const warn = note(warnings);
  let pkg = input;
  if (typeof input === 'string') {
    // F3 first: a tariff that carries the module is refused by its own schema, and the rule is named here
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(input, 'tariff.json'), 'utf8'));
      for (const k of Object.keys(raw)) if (k === 'factory' || k.startsWith('x-factory')) add('F3', 'tariff.json', `the tariff carries a member '${k}' of the factory module`);
    } catch { /* an unreadable tariff is reported by the load below */ }
    if (violations.length) return { ok: false, loaded: false, violations, warnings, ...out };
    try {
      pkg = loadFactoryPackage(input, { schemas: options.schemas });
    } catch (e) {
      if (e instanceof FactoryError) add(e.rule ?? null, 'package', e.message);
      else add(null, 'package', `the package cannot be read: ${e.message}`);
      return { ok: false, loaded: false, violations, warnings, ...out };
    }
  }
  staticRules(pkg, { add, warn, ...out });
  // design-overflow: every design fits its paper in the worst case (it reads the tables)
  if (options.overflow !== false && pkg.dir) {
    const bad = new Set(violations.map((v) => /^forms\.([^.\s]+)/.exec(v.where)?.[1]).filter(Boolean));
    const { checkDesigns } = await import('./render.js');
    for (const p of await checkDesigns(pkg, { locale: options.locale, forms: (pkg.factory.manifest.forms ?? []).map((f) => f.id).filter((id) => !bad.has(id)) })) add(p.rule ?? 'F12', `forms.${p.form}`, p.message);
  }
  return { ok: violations.length === 0, loaded: true, violations, warnings, ...out };
}
