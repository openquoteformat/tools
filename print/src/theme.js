// theme.js: the CSS variables of the contract (Part 3 §4.3) and what the page margin boxes need from them.
// A margin box (`@bottom-left`, ...) cannot read the variables of `:root`: the build resolves the values itself and writes them in the `@page` rule.

/** The stable variables and their French aliases (Part 3 §4.3). */
export const VARIABLES = {
  '--oqf-font': '--oqf-police', '--oqf-size': '--oqf-taille', '--oqf-small-size': '--oqf-taille-petit', '--oqf-grid-size': '--oqf-taille-grille', '--oqf-title-size': '--oqf-taille-titre',
  '--oqf-footer-size': '--oqf-taille-pied', '--oqf-line-height': '--oqf-interligne',
  '--oqf-text-color': '--oqf-couleur-texte', '--oqf-accent-color': '--oqf-couleur-accent', '--oqf-title-color': '--oqf-couleur-titre', '--oqf-footer-color': '--oqf-couleur-pied',
  '--oqf-title-weight': '--oqf-titre-poids', '--oqf-title-rule': '--oqf-filet-titre',
  '--oqf-margin-top': '--oqf-marge-haut', '--oqf-margin-right': '--oqf-marge-droite', '--oqf-margin-bottom': '--oqf-marge-bas', '--oqf-margin-left': '--oqf-marge-gauche',
  '--oqf-footer-left': '--oqf-pied-gauche', '--oqf-footer-right': '--oqf-pied-droite', '--oqf-footer-bottom': '--oqf-pied-bas', '--oqf-gap': '--oqf-gap',
  '--oqf-grid-rule': '--oqf-grille-filet', '--oqf-grid-head-bg': '--oqf-grille-fond-entete', '--oqf-grid-empty': '--oqf-grille-vide',
  '--oqf-zone-a': '--oqf-zone-a', '--oqf-zone-b': '--oqf-zone-b', '--oqf-zone-c': '--oqf-zone-c',
};
const ALIAS_OF = Object.fromEntries(Object.entries(VARIABLES).filter(([k, v]) => k !== v));

/** The declarations of the `:root { ... }` blocks of the sheets, in order (the last one wins): { '--name': 'value' }. */
export function rootVars(...sheets) {
  const vars = {}, text = sheets.join('\n'), put = (re) => { for (const block of text.matchAll(re)) for (const d of block[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) vars[d[1]] = d[2].trim(); };
  put(/:where\(\s*:root\s*\)\s*\{([^}]*)\}/g); // the defaults of the renderer have no weight: any `:root` rule wins, whatever its place
  put(/(?<![\w(])(?<!where\()\s*:root\s*\{([^}]*)\}/g);
  return vars;
}
/** A value with its `var(--x, fallback)` replaced by what `vars` holds (the alias of a stable variable is tried when the variable is absent). */
export function resolveValue(value, vars, depth = 0) {
  if (depth > 8) return String(value);
  return String(value).replace(/var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g, (_, name, fallback) => {
    const v = vars[name] ?? vars[ALIAS_OF[name]];
    return v !== undefined ? resolveValue(v, vars, depth + 1) : fallback !== undefined ? resolveValue(fallback, vars, depth + 1) : '';
  }).trim();
}
/**
 * The values that the `@page` rule needs, resolved: the font of the body (its last `font-family` rule), the size and colour of the margin boxes,
 * the margins and the offsets of the footer.
 */
export function pageVars(...sheets) {
  const vars = rootVars(...sheets), get = (n) => resolveValue(`var(${n})`, vars);
  const bodies = [...sheets.join('\n').matchAll(/(?:^|[}\s,])body\s*\{[^}]*?font-family\s*:\s*([^;}]+)/g)];
  const font = resolveValue(bodies.length ? bodies[bodies.length - 1][1].replace(/\s*!important/, '') : 'var(--oqf-font)', vars) || 'Arial, sans-serif';
  return { font, size: get('--oqf-footer-size') || '7pt', color: get('--oqf-footer-color') || '#777777',
    margin_top: get('--oqf-margin-top') || '16mm', margin_right: get('--oqf-margin-right') || '12mm', margin_bottom: get('--oqf-margin-bottom') || '16mm', margin_left: get('--oqf-margin-left') || '12mm',
    footer_left: get('--oqf-footer-left') || '0mm', footer_right: get('--oqf-footer-right') || '0mm', footer_bottom: get('--oqf-footer-bottom') || '0mm' };
}

/** A `theme` of settings with the French aliases written under the stable names (so that, in an inheritance chain, the alias of a child overrides the stable name of its parent). */
export function normaliseTheme(theme) {
  if (!theme || typeof theme !== 'object') return theme;
  const toCanon = Object.fromEntries(Object.entries(VARIABLES).filter(([k, v]) => k !== v).map(([k, v]) => [v, k]));
  return Object.fromEntries(Object.entries(theme).map(([k, v]) => [toCanon[k] ?? k, v]));
}
