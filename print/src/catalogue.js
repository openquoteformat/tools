// catalogue.js: functions.json is the single source of the function names (English official names, French aliases),
// their parameters, descriptions and examples. Browser-safe: the JSON is imported, not read from disk.
import catalogue from '../functions.json' with { type: 'json' };

const list = (x) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
/** The catalogue (CC0, spec/print/0.2/functions.json) read into the shape used by the library: type, params, description, output. */
export const CATALOGUE = catalogue;
export const FUNCTIONS = catalogue.functions.map((f) => ({
  ...f, type: f.kind, description: f.summary, aliases: { fr: list(f.aliases?.fr) }, output: { type: f.returns?.kind, classes: f.returns?.classes ?? [] },
  params: (f.parameters ?? []).map((p) => ({ ...p, aliases: { fr: list(p.aliases?.fr) }, description: p.summary })),
}));
/** "tag" or "filter" entries of the catalogue. */
export const ofType = (type) => FUNCTIONS.filter((f) => f.type === type);

/** Alias table "fr name -> official name" for one type ("tag" | "filter"), generated from functions.json. */
export function aliasTable(type, lang = 'fr') {
  const t = {};
  for (const f of ofType(type)) for (const a of f.aliases?.[lang] ?? []) t[a] = f.name;
  return t;
}
/** Official name of a function written under any of its names (official or French alias); undefined when unknown. */
export function officialName(type, name) {
  const f = ofType(type).find((x) => x.name === name || (x.aliases?.fr ?? []).includes(name));
  return f?.name;
}
/** The catalogue entry of a function by type and name (any alias). */
export const entry = (type, name) => ofType(type).find((x) => x.name === name || (x.aliases?.fr ?? []).includes(name));

/** Map "any parameter name -> official name" of one function (official names map to themselves). */
export function paramNames(fn) {
  const t = new Map();
  for (const p of fn?.params ?? []) { t.set(p.name, p.name); for (const a of p.aliases?.fr ?? []) t.set(a, p.name); }
  return t;
}
/** Official values of enumerated parameters written in French ("complet" -> "full"): table "param -> { alias: value }". */
export function valueAliases(fn) {
  const t = {};
  for (const p of fn?.params ?? []) if (p.valueAliases?.fr) t[p.name] = p.valueAliases.fr;
  return t;
}
