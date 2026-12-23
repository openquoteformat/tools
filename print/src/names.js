// names.js: the texts to show for one language. The labels of a tariff come from the document, from its translation catalogues (Part 1 §2.8) and,
// with an edition, from the names of the dealer, which are looked up first (Part 5 §4.2). Everything is decided once, on a COPY of the document that is
// only shown: evaluations keep the original, since an expression may read a label (`p.label`).

/** The text of a dealer for one key: the lookup list of Part 1 §2.3 over its names alone. `names`: { tag: { key: text } }. Null when it has none. */
export function dealerName(names, key, L, language, defaultLanguage, languages = []) {
  const found = {}; for (const [tag, texts] of Object.entries(names ?? {})) if (typeof texts?.[key] === 'string' && texts[key].trim()) found[tag] = texts[key];
  return Object.keys(found).length ? L.labelText(found, language, defaultLanguage, 'technical', languages) : null;
}

/**
 * The tariff to show in `language`. It is `pkg` itself when neither a catalogue nor a name has anything to say.
 * @param {object} pkg a tariff loaded by the reader @param {object} L the reader @param {{ language?: string, names?: object }} o
 */
export function shownTariff(pkg, L, { language, names } = {}) {
  const T = pkg.document.tariff ?? {}, defaultLanguage = T.defaultLanguage ?? 'en', lang = language ?? defaultLanguage, languages = T.languages ?? [];
  const catalogues = pkg.catalogues?.size ? pkg.catalogues : null, renamed = Object.keys(names ?? {}).length > 0;
  if ((!catalogues && !renamed) || typeof pkg.index !== 'function' || typeof L.Tariff !== 'function') return pkg;
  const shown = new L.Tariff(structuredClone(pkg.document), { manifest: pkg.manifest, dir: pkg.dir, translationFiles: pkg.translationFiles });
  shown.catalogues = pkg.catalogues;
  const inCatalogue = (key) => catalogues?.tags().some((t) => catalogues.wording(t, key));
  for (const s of shown.index().slots.values()) {
    if (s.kind !== 'label' || !s.owner || !('label' in s.owner || inCatalogue(s.key) || renamed)) continue;
    const mine = renamed ? dealerName(names, s.key, L, lang, defaultLanguage, languages) : null;
    if (mine !== null) { s.owner.label = { [lang]: mine }; continue; }
    if (!inCatalogue(s.key)) continue;
    const text = (audience) => L.labelText(s.raw, lang, defaultLanguage, audience, languages, { catalogues, key: s.key });
    s.owner.label = { [lang]: { technical: text('technical'), simple: text('simple') } };
  }
  return shown;
}
