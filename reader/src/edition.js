// The edition of a dealer (specification, Part 5): reading and checking its two documents, who signs, the names, the marks, the package given to somebody.
// Nothing here computes a price, and an evaluation never reads an edition.

import { asTariff, isKnownVersion, WHITE_LABEL } from './definition.js';
import { isLocaleTag, resolveLabel } from './i18n.js';
import { keyShape } from './keys.js';
import { calendarDate } from './validate.js';
import { conditionsList, productsOf, validateConditions } from './restrictions.js';

export const EDITION_VERSION = '0.4';
export const EDITION_FILE = 'edition/edition.json';
const SIGNATURES = ['both', 'supplier', 'dealer', 'neutral'];
const USES = /^(favorite|print|omit|x-[a-z0-9-]+)$/;
const LOCKED = /^(marks|names|company|identity(\.(signature|network))?|print(\.(model|language|content|prices|colors|texts|options(\.[a-z][a-z0-9_]{0,63})?))?)$/;
const LOGO = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
const KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
/** Section 4.3: the texts of certifications and performances are never renamed. */
const NEVER_RENAMED = /^(supplier|(ranges|products|blocks)\.[^.]+)\.(certifications|performances)\./;
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isText = (x) => typeof x === 'string' && x !== '';
const listOf = (x) => (x === undefined ? null : Array.isArray(x) ? x : [x]);

/** A checker: errors carry the number of the rule of Part 5, section 12. */
function checker() {
  const errors = [], warnings = [];
  const err = (path, message, rule = 'E9') => errors.push({ path, message, rule });
  const only = (obj, allowed, path) => { for (const k of Object.keys(obj)) if (!allowed.includes(k) && !k.startsWith('x-')) err(path ? `${path}.${k}` : k, `unknown member '${k}'`, /discount|coefficient|purchase|conditions/i.test(k) ? 'E2' : 'E9'); };
  const oneOf = (v, list, path, rule) => { if (v !== undefined && !list.includes(v)) err(path, `must be ${list.map((x) => `"${x}"`).join(', ')}`, rule); };
  const object = (v, path) => { if (v === undefined) return false; if (!isObj(v)) { err(path, 'must be an object'); return false; } return true; };
  const logo = (v, path) => { if (v !== undefined && (typeof v !== 'string' || !LOGO.test(v))) err(path, 'a logo is written in the file, as a data: address in base64 (PNG, JPEG, WebP or SVG)', /^(https?:)?\/\//i.test(String(v)) ? 'E10' : 'E9'); };
  const version = (v) => { if (v !== EDITION_VERSION) err('oqf', `'oqf' must be "${EDITION_VERSION}": a document of another version is refused as a whole`); };
  return { errors, warnings, err, only, oneOf, object, logo, version };
}

function checkCompany(c, company, path) {
  if (!c.object(company, path)) return;
  c.only(company, ['name', 'activity', 'address', 'phone', 'email', 'website', 'legal', 'logo'], path);
  if (!isText(company.name)) c.err(`${path}.name`, "'name' is required");
  for (const k of ['address', 'phone', 'email', 'website']) if (company[k] !== undefined && !isText(company[k])) c.err(`${path}.${k}`, `'${k}' is a text`);
  if (company.activity !== undefined && !isText(company.activity) && !isObj(company.activity)) c.err(`${path}.activity`, 'a label is a text or an object of texts by language');
  if (company.legal !== undefined && (!Array.isArray(company.legal) || company.legal.some((l) => !isObj(l) || !isText(l.value) || (l.label !== undefined && !isText(l.label) && !isObj(l.label))))) c.err(`${path}.legal`, "a list of { label?, value }");
  c.logo(company.logo, `${path}.logo`);
}

function checkIdentity(c, identity, path) {
  if (!c.object(identity, path)) return;
  c.only(identity, ['signature', 'declaration', 'network'], path);
  c.oneOf(identity.signature, SIGNATURES, `${path}.signature`);
  if (c.object(identity.declaration, `${path}.declaration`)) {
    c.only(identity.declaration, ['date', 'company'], `${path}.declaration`);
    if (!calendarDate(identity.declaration.date)) c.err(`${path}.declaration.date`, 'a declaration has a date (YYYY-MM-DD)', 'E3');
    if (!isText(identity.declaration.company)) c.err(`${path}.declaration.company`, 'a declaration names the company that makes it', 'E3');
  }
  if (c.object(identity.network, `${path}.network`)) {
    const n = identity.network; c.only(n, ['name', 'logo', 'show'], `${path}.network`);
    if (n.name === undefined && n.logo === undefined) c.err(`${path}.network`, "a network has a 'name' or a 'logo'");
    if (n.name !== undefined && !isText(n.name)) c.err(`${path}.network.name`, "'name' is a text");
    if (n.show !== undefined && typeof n.show !== 'boolean') c.err(`${path}.network.show`, "'show' is a boolean");
    c.logo(n.logo, `${path}.network.logo`);
  }
}

function checkPrint(c, print, path) {
  if (!c.object(print, path)) return;
  c.only(print, ['model', 'language', 'content', 'prices', 'options', 'texts', 'colors'], path);
  if (print.model !== undefined && !(typeof print.model === 'string' && KEY.test(print.model))) c.err(`${path}.model`, 'the id of a print model');
  if (print.language !== undefined && !isLocaleTag(print.language)) c.err(`${path}.language`, 'a locale tag, such as fr or fr-BE');
  c.oneOf(print.content, ['all', 'favorites', 'marked'], `${path}.content`);
  c.oneOf(print.prices, ['sale', 'list', 'none'], `${path}.prices`, 'E2');
  if (c.object(print.options, `${path}.options`)) for (const [k, v] of Object.entries(print.options)) if (!['string', 'boolean'].includes(typeof v)) c.err(`${path}.options.${k}`, 'the value of an option is a text or a boolean');
  if (c.object(print.texts, `${path}.texts`)) for (const [tag, texts] of Object.entries(print.texts)) {
    if (!isLocaleTag(tag)) c.err(`${path}.texts.${tag}`, 'the texts are under a locale tag'); else if (!isObj(texts) || Object.values(texts).some((v) => typeof v !== 'string')) c.err(`${path}.texts.${tag}`, 'an object of texts by option');
  }
  if (c.object(print.colors, `${path}.colors`)) { c.only(print.colors, ['primary', 'secondary'], `${path}.colors`); for (const k of ['primary', 'secondary']) if (print.colors[k] !== undefined && !/^#[0-9a-f]{6}$/.test(print.colors[k])) c.err(`${path}.colors.${k}`, 'a colour is written #rrggbb, in lower case'); }
}

/**
 * Checks an edition (section 3). With a tariff, what its marks and names target is looked for: a target that names nothing is a warning (rule E8), it is kept.
 * @param {any} edition
 * @param {object} [tariffLike]
 * @returns {{ valid: boolean, errors: {path: string, message: string, rule: string}[], warnings: {path: string, message: string}[] }}
 */
export function validateEdition(edition, tariffLike) {
  const c = checker(), tariff = tariffLike === undefined ? null : asTariff(tariffLike);
  if (!isObj(edition)) { c.err('', 'an edition is a JSON object'); return { valid: false, errors: c.errors, warnings: c.warnings }; }
  c.version(edition.oqf);
  c.only(edition, ['oqf', 'tariff', 'marks', 'names', 'identity', 'print', 'locked', 'company'], '');
  const t = edition.tariff;
  if (!isObj(t) || !isText(t.id)) c.err('tariff.id', 'an edition names its tariff', 'E8');
  else {
    c.only(t, ['id', 'version', 'contentSha256', 'products'], 'tariff');
    if (t.version !== undefined && !isText(t.version)) c.err('tariff.version', "'version' is a text");
    if (t.contentSha256 !== undefined && !/^[0-9a-f]{64}$/.test(t.contentSha256)) c.err('tariff.contentSha256', 'a SHA-256 in lower-case hexadecimal');
    if (t.products !== undefined && (!Array.isArray(t.products) || t.products.some((p) => !isText(p)))) c.err('tariff.products', 'a list of product ids');
    if (tariff && t.id !== tariff.document.tariff?.id) c.err('tariff.id', `this edition is for the tariff '${t.id}', not '${tariff.document.tariff?.id}'`, 'E8');
  }
  if (edition.marks !== undefined && !Array.isArray(edition.marks)) c.err('marks', 'a list of { target, uses }');
  for (const [i, m] of (Array.isArray(edition.marks) ? edition.marks : []).entries()) {
    const p = `marks[${i}]`; if (!isObj(m)) { c.err(p, 'a mark is an object { target, uses }'); continue; }
    c.only(m, ['target', 'uses'], p);
    if (!Array.isArray(m.uses) || !m.uses.length || m.uses.some((u) => typeof u !== 'string' || !USES.test(u)) || new Set(m.uses).size !== m.uses.length) c.err(`${p}.uses`, 'a list of "favorite", "print", "omit" or "x-…", each once');
    if (!isObj(m.target)) { c.err(`${p}.target`, "'target' is an object", 'E8'); continue; }
    c.only(m.target, ['range', 'product', 'property', 'value'], `${p}.target`);
    const given = ['range', 'product', 'property', 'value'].filter((k) => m.target[k] !== undefined);
    if (!given.length) c.err(`${p}.target`, "a target has at least one of 'range', 'product', 'property', 'value'", 'E8');
    for (const k of given) if (!listOf(m.target[k]).length || listOf(m.target[k]).some((x) => !isText(x))) c.err(`${p}.target.${k}`, 'a text or a non-empty list of texts', 'E8');
    if (m.target.value !== undefined && m.target.property === undefined) c.err(`${p}.target.value`, "'value' needs 'property'", 'E8');
    else if (tariff && given.length && !productsOf(tariff, m.target).length) c.warnings.push({ path: `${p}.target`, message: 'names no product of this tariff: kept, and not used' });
  }
  if (c.object(edition.names, 'names')) for (const [tag, texts] of Object.entries(edition.names)) {
    if (!isLocaleTag(tag)) { c.err(`names.${tag}`, 'the names are under a locale tag, such as fr or fr-BE', 'E6'); continue; }
    if (!isObj(texts)) { c.err(`names.${tag}`, 'an object of texts by key', 'E6'); continue; }
    for (const [key, text] of Object.entries(texts)) {
      if (!isText(text)) c.err(`names.${tag}.${key}`, 'a name is a text', 'E6');
      if (NEVER_RENAMED.test(key)) c.err(`names.${tag}.${key}`, 'the texts of certifications and performances are never renamed (section 4.3)', 'E6');
      else if (!keyShape(key)) c.err(`names.${tag}.${key}`, 'not a key of Part 1, section 2.8', 'E6');
      else if (tariff && !tariff.index().slots.has(key.replace(/\.(simple|technical)$/, '')) && !tariff.index().slots.has(key)) c.warnings.push({ path: `names.${tag}.${key}`, message: 'names no text of this tariff: kept, and not used' });
    }
  }
  checkIdentity(c, edition.identity, 'identity');
  checkPrint(c, edition.print, 'print');
  if (edition.locked !== undefined && (!Array.isArray(edition.locked) || edition.locked.some((x) => typeof x !== 'string' || !LOCKED.test(x)))) c.err('locked', 'a list of the choices of section 8.3');
  checkCompany(c, edition.company, 'company');
  return { valid: c.errors.length === 0, errors: c.errors, warnings: c.warnings };
}

/** Checks a dealer settings file (section 6): the company, the conditions, the habits and every edition. */
export function validateDealerSettings(settings) {
  const c = checker(); if (!isObj(settings)) { c.err('', 'a settings file is a JSON object'); return { valid: false, errors: c.errors, warnings: c.warnings }; }
  c.version(settings.oqf);
  c.only(settings, ['oqf', 'company', 'conditions', 'defaults', 'editions'], '');
  checkCompany(c, settings.company, 'company');
  if (c.object(settings.conditions, 'conditions')) for (const [supplier, docs] of Object.entries(settings.conditions)) {
    if (!Array.isArray(docs)) { c.err(`conditions.${supplier}`, 'a list of conditions documents'); continue; }
    docs.forEach((d, i) => { for (const e of validateConditions(d).errors) c.err(`conditions.${supplier}[${i}]${e.path ? `.${e.path}` : ''}`, e.message); if (isObj(d) && d.supplier !== supplier) c.err(`conditions.${supplier}[${i}].supplier`, `these conditions are from '${d.supplier}'`); });
  }
  if (c.object(settings.defaults, 'defaults')) { c.only(settings.defaults, ['identity', 'print'], 'defaults'); checkIdentity(c, settings.defaults.identity, 'defaults.identity'); checkPrint(c, settings.defaults.print, 'defaults.print'); }
  if (c.object(settings.editions, 'editions')) for (const [id, e] of Object.entries(settings.editions)) {
    for (const x of validateEdition(e).errors) c.err(`editions.${id}${x.path ? `.${x.path}` : ''}`, x.message, x.rule);
    if (isObj(e) && e.tariff?.id !== id) c.err(`editions.${id}.tariff.id`, 'the key is the id of the tariff');
  }
  return { valid: c.errors.length === 0, errors: c.errors, warnings: c.warnings };
}

/** What the supplier decided for this dealer in its conditions, on a date: the last document given that carries `whiteLabel` (section 5.2). Null when it says nothing. */
export function whiteLabelOf(conditions, date) {
  return conditionsList(conditions).filter((d) => isObj(d) && isKnownVersion(d.oqf) && (d.layer ?? 'supplier') === 'supplier' && WHITE_LABEL.includes(d.whiteLabel) && !(date && d.validFrom > date) && !(date && d.validTo < date)).at(-1)?.whiteLabel ?? null;
}

/**
 * Who signs (section 5): the right to take the supplier out, the signature that applies, and whether the one asked for was not used (to be said, rule E3).
 * @param {{ tariff?: string|null, conditions?: string|null, declaration?: string|null, company?: string|null, signature?: string|null }} o
 *   `tariff` and `conditions`: their `whiteLabel`; `declaration`: the company of the declaration; `company`: the one that signs
 */
export function signatureOf({ tariff, conditions, declaration, company, signature }) {
  const right = conditions ?? tariff ?? (company && declaration === company ? 'declared' : 'blocked'), without = signature === 'dealer' || signature === 'neutral';
  const applied = right === 'required' ? (without ? signature : 'dealer') : without && (right === 'blocked' || right === 'forbidden') ? 'both' : signature ?? 'both';
  return { right, signature: applied, warning: signature != null && applied !== signature };
}

/** The name given by the dealer for a key in a language, or null: the lookup list of Part 1 section 2.3 over its names alone (section 4.2). */
export function dealerName(names, key, language, defaultLanguage, languages = []) {
  const found = {}; for (const [tag, texts] of Object.entries(names ?? {})) if (isText(texts?.[key]) && texts[key].trim()) found[tag] = texts[key];
  return Object.keys(found).length ? resolveLabel(found, { lang: language, defaultLang: defaultLanguage, languages }).text : null;
}

/**
 * The marks as they apply to a tariff (section 3.2).
 * @returns {{ favorites: Set<string>, marked: Set<string>, omitted: Set<string>, omits: (product: string, property: string, value?: string) => boolean }}
 *   the first three are product ids; `omits` says whether an option, or one of its values, is left out of the documents
 */
export function markedBy(edition, tariffLike) {
  const tariff = asTariff(tariffLike), r = { favorites: new Set(), marked: new Set(), omitted: new Set() }, options = [];
  for (const m of edition?.marks ?? []) {
    const products = productsOf(tariff, m.target);
    if (m.target.property === undefined) for (const [use, set] of [['favorite', r.favorites], ['print', r.marked], ['omit', r.omitted]]) { if (m.uses.includes(use)) for (const p of products) set.add(p); }
    else if (m.uses.includes('omit')) options.push({ products: new Set(products), properties: listOf(m.target.property), values: listOf(m.target.value) });
  }
  return { ...r, omits: (product, property, value) => options.some((o) => o.products.has(product) && o.properties.includes(property) && (o.values === null || (value !== undefined && o.values.includes(value)))) };
}

/**
 * The edition inside a package given to somebody (section 8.2). `read(path)` returns the parsed JSON of a file of the package.
 * @param {{ manifest: any, paths: string[], read: (path: string) => any }} o
 * @returns {{ edition: object|null, problems: {path: string, message: string, rule: string}[] }} a package with problems is refused
 */
export function packageEdition({ manifest, paths, read }) {
  const problems = [], has = paths.includes(EDITION_FILE), declared = Array.isArray(manifest?.modules) && manifest.modules.includes('edition');
  const bad = (path, message, rule = 'E7') => problems.push({ path, message, rule });
  if (!has && !declared) return { edition: null, problems };
  if (!declared) bad('manifest.json.modules', 'the package has an edition and does not list "edition" in modules');
  if (!has) { bad(EDITION_FILE, 'the package lists "edition" in modules and has no edition/edition.json'); return { edition: null, problems }; }
  if (!(manifest?.files ?? []).some((f) => f?.path === EDITION_FILE)) bad(EDITION_FILE, 'the edition must be listed in manifest.json files');
  for (const p of paths) {
    if (p.startsWith('edition/') && p !== EDITION_FILE) bad(p, 'edition/edition.json is alone in its folder');
    if (/^(conditions(\/|\.json$)|agreements\/)/.test(p)) bad(p, 'a package given to somebody holds no conditions and no agreement');
  }
  const edition = read(EDITION_FILE);
  for (const e of validateEdition(edition).errors) problems.push({ ...e, path: `${EDITION_FILE}: ${e.path}` });
  if (edition?.tariff?.id !== undefined && edition.tariff.id !== manifest?.tariff?.id) bad(`${EDITION_FILE}: tariff.id`, `the edition is for the tariff '${edition.tariff.id}', the package carries '${manifest?.tariff?.id}'`, 'E8');
  return { edition, problems };
}
