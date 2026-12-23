// options.js: the options that a print model declares in its settings.json, like variables (Part 5 §7), and their values for one document.
const OF_TYPE = { boolean: (o, v) => typeof v === 'boolean', choice: (o, v) => o.values?.some((x) => x.id === v), text: (o, v) => typeof v === 'string', paragraph: (o, v) => typeof v === 'string' };

/** What is wrong in a declaration: unknown type, default that is not allowed, name that does not exist, loop of `visibleWhen`. @returns {{ path: string, message: string }[]} */
export function optionProblems(settings) {
  const out = [], options = settings.options ?? [], byId = new Map(), bad = (path, message) => out.push({ path, message });
  if (!Array.isArray(options)) return [{ path: 'options', message: 'a list of options' }];
  options.forEach((o, i) => {
    const p = `options[${i}]`; if (byId.has(o?.id)) bad(`${p}.id`, `the option "${o.id}" is declared twice`); byId.set(o?.id, o);
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(o?.id ?? '')) bad(`${p}.id`, 'an identifier'); if (o?.label === undefined) bad(`${p}.label`, 'a label is required');
    if (!OF_TYPE[o?.type]) bad(`${p}.type`, `unknown type "${o?.type}" (${Object.keys(OF_TYPE).join(', ')})`);
    else if (o.default === undefined ? ['boolean', 'choice'].includes(o.type) : !OF_TYPE[o.type](o, o.default)) bad(`${p}.default`, 'the default value is missing or not allowed');
  });
  const groups = new Set((settings.optionGroups ?? []).map((g) => g.id)), loops = (id, seen) => Object.keys(byId.get(id)?.visibleWhen ?? {}).some((k) => seen.includes(k) || loops(k, [...seen, k]));
  options.forEach((o, i) => { if (o.group !== undefined && !groups.has(o.group)) bad(`options[${i}].group`, `unknown group "${o.group}"`); for (const k of Object.keys(o.visibleWhen ?? {})) if (!byId.has(k)) bad(`options[${i}].visibleWhen.${k}`, 'unknown option'); if (loops(o.id, [o.id])) bad(`options[${i}].visibleWhen`, 'a loop'); });
  (settings.presets ?? []).forEach((x, i) => { for (const [k, v] of Object.entries(x.values ?? {})) if (!byId.has(k) || !OF_TYPE[byId.get(k).type]?.(byId.get(k), v)) bad(`presets[${i}].values.${k}`, 'unknown option, or value that it does not allow'); });
  return out;
}

/**
 * The value of every option of a model for a document.
 * @param {object} settings the settings of the model @param {object} [print] the member `print` of an edition
 * @param {(texts: Record<string, string>) => string} lookup the text of `{ tag: text }` for the language of the document (Part 1 §2.3)
 * @param {string} [language] the language of the document
 * @returns {{ values: Record<string, string|boolean>, unused: string[] }} `unused`: what the edition gives and the model does not take
 */
export function optionValues(settings, print = {}, lookup = () => '', language = '') {
  const options = settings.options ?? [], given = {}, unused = [], byId = new Map(options.map((o) => [o.id, o]));
  for (const [k, v] of Object.entries(print.options ?? {})) { const o = byId.get(k); if (o && OF_TYPE[o.type](o, v)) given[k] = v; else unused.push(k); }
  for (const o of options.filter((x) => ['text', 'paragraph'].includes(x.type))) {
    const texts = Object.fromEntries(Object.entries(print.texts ?? {}).filter(([, t]) => typeof t[o.id] === 'string').map(([tag, t]) => [tag, t[o.id]])), near = Object.keys(texts).some((t) => `${language}-`.toLowerCase().startsWith(`${t}-`.toLowerCase()));
    // the text of this language (or of its shorter forms), else the one of `options`, else that of another language
    if (Object.keys(texts).length && (near || given[o.id] === undefined)) given[o.id] = lookup(texts);
  }
  for (const t of Object.values(print.texts ?? {})) for (const k of Object.keys(t)) if (!['text', 'paragraph'].includes(byId.get(k)?.type) && !unused.includes(k)) unused.push(k);
  const raw = Object.fromEntries(options.map((o) => [o.id, given[o.id] ?? o.default ?? '']));
  const used = (o) => Object.entries(o.visibleWhen ?? {}).every(([k, l]) => l.includes(raw[k])); // an option made useless has its default value
  return { values: Object.fromEntries(options.map((o) => [o.id, used(o) ? raw[o.id] : o.default ?? ''])), unused };
}
