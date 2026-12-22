// French rendering of the problems the viewer itself produces (diagnostics.js, package.js). The problem objects stay in English
// (they are data: tests, the JSON tab and bug reports read them); the Problems tab shows them through `translateProblem`.
// The messages of the reader's validation (a rule broken at a JSON path) are the reader's own English text and stay as they are.

import { uiLang } from './i18n.js';

const TITLES = {
  'Invalid JSON': 'JSON invalide',
  'Unique names': 'Noms uniques',
  'Known functions': 'Fonctions connues',
  'Valid expressions': 'Expressions valides',
  'No circular presence': 'Pas de présence circulaire',
  'No reading of instances here': 'Pas de lecture d’instances ici',
  'Quote and order stages': 'Étapes devis et commande',
  'One price per property': 'Un seul prix par propriété',
  'A discount code on every line': 'Un code de remise sur chaque ligne',
  Ranges: 'Gammes',
  'Unknown discount code': 'Code de remise inconnu',
  'Translation catalogue': 'Catalogue de traduction',
  Markets: 'Marchés',
  'Does not match the format': 'Non conforme au format',
  'No tariff.json': 'Pas de tariff.json',
  'File missing': 'Fichier manquant',
  'The package cannot be loaded': 'Le paquet ne peut pas être chargé',
  Manifest: 'Manifeste',
};

const EXPLANATIONS = {
  'The file is not valid JSON, so it cannot be read. Fix the place marked below and save; every file of a package is plain JSON (no comments, no trailing commas, double quotes only).': 'Le fichier n’est pas du JSON valide, il ne peut donc pas être lu. Corrigez l’endroit marqué ci-dessous et enregistrez ; chaque fichier d’un paquet est du JSON pur (ni commentaires, ni virgule finale, guillemets doubles uniquement).',
  'Two items of a product or block have the same id after the blocks are merged.': 'Deux éléments d’un produit ou d’un bloc ont le même identifiant une fois les blocs fusionnés.',
  'An expression calls a function that does not exist, or with the wrong number of arguments.': 'Une expression appelle une fonction qui n’existe pas, ou avec un mauvais nombre d’arguments.',
  'An expression uses a name that does not exist, or is not written correctly.': 'Une expression utilise un nom qui n’existe pas, ou n’est pas écrite correctement.',
  'The presence of a component cannot depend on itself.': 'La présence d’un composant ne peut pas dépendre d’elle-même.',
  'This definition may not read the instances of a component, a measure or a performance.': 'Cette définition ne peut pas lire les instances d’un composant, d’une mesure ou d’une performance.',
  'A quote-stage definition must not depend on an order-stage property, and an order-stage price is for the dealer only.': 'Une définition de l’étape devis ne doit pas dépendre d’une propriété de l’étape commande, et un prix de l’étape commande est réservé au revendeur.',
  'A property has its own price and priced values at once: keep one of them.': 'Une propriété a à la fois son propre prix et des valeurs tarifées : gardez-en un seul.',
  'Every price line needs a known discount code (on the line, the property, the product or tariff.defaultDiscountCode).': 'Chaque ligne de prix a besoin d’un code de remise connu (sur la ligne, la propriété, le produit ou tariff.defaultDiscountCode).',
  'A range holds either products or sub-ranges, never both.': 'Une gamme contient soit des produits, soit des sous-gammes, jamais les deux.',
  'A line or value names a discount code that is not in tariff.discountCodes. Add the code there, or correct the name.': 'Une ligne ou une valeur nomme un code de remise absent de tariff.discountCodes. Ajoutez le code à cet endroit, ou corrigez le nom.',
  'tariff.translations declares one catalogue file per language tag. The file must exist in the package and be named after its tag.': 'tariff.translations déclare un fichier de catalogue par étiquette de langue. Le fichier doit exister dans le paquet et porter le nom de son étiquette.',
  'A market is a country code (BE, FR…). Restrictions use only, except and mode; a child cannot be looser than its parent.': 'Un marché est un code de pays (BE, FR…). Les restrictions utilisent only, except et mode ; un enfant ne peut pas être plus souple que son parent.',
  'A member has the wrong type, a bad value or a missing required part. The path says where; the specification (Part 1) describes each member.': 'Un membre a un mauvais type, une mauvaise valeur ou une partie obligatoire manquante. Le chemin dit où ; la spécification (partie 1) décrit chaque membre.',
  'The viewer caught an unexpected error and carried on. The rest of the page still works; if this looks like a bug, copy the message and report it.': 'Le visualiseur a intercepté une erreur inattendue et continue. Le reste de la page fonctionne ; si cela ressemble à un bogue, copiez le message et signalez-le.',
  'A tariff is a tariff.json (alone, or at the root of a package folder or zip). Open the folder that contains it, or drop the file itself.': 'Un tarif est un tariff.json (seul, ou à la racine d’un dossier de paquet ou d’un zip). Ouvrez le dossier qui le contient, ou déposez le fichier lui-même.',
  'The files do not fit together (an include, a catalogue or the manifest). Nothing is evaluated until this is fixed.': 'Les fichiers ne vont pas ensemble (une inclusion, un catalogue ou le manifeste). Rien n’est calculé tant que ce n’est pas corrigé.',
  'This JSON is refused by the format: an object has no two members with the same name, and there are limits of size and depth. Every program must read the same values from a package.': 'Ce JSON est refusé par le format : un objet n’a pas deux membres de même nom, et la taille et la profondeur sont limitées. Tous les programmes doivent lire les mêmes valeurs dans un paquet.',
  'The reference reader refuses this package: a path, a limit or manifest.json breaks a rule of the format. Nothing is evaluated until this is fixed.': 'Le lecteur de référence refuse ce paquet : un chemin, une limite ou manifest.json enfreint une règle du format. Rien n’est calculé tant que ce n’est pas corrigé.',
  'manifest.json lists the files of a package with their SHA-256. A published package must match it exactly; while you edit, this is only a warning.': 'manifest.json liste les fichiers d’un paquet avec leur SHA-256. Un paquet publié doit lui correspondre exactement ; pendant l’édition, ce n’est qu’un avertissement.',
};

// messages: [pattern, replacement]; $1... are the captured parts
const MESSAGES = [
  [/^(.*) \(line (\d+), column (\d+)\)$/s, (m, a, l, c) => `${jsonMessage(a)} (ligne ${l}, colonne ${c})`],
  [/^(.+) is not listed in manifest\.json, it is not read: (.*)\.$/s, (m, f) => `${f} n’est pas listé dans manifest.json, il n’est pas lu.`],
  [/^(.+) is missing: (.*)\.$/s, (m, f, why) => `${f} est manquant : ${why.replace('tariff.json lists it in "include"', 'tariff.json le liste dans « include »').replace(/^tariff\.translations declares it for (.+)$/, 'tariff.translations le déclare pour $1').replace('manifest.json lists it', 'manifest.json le liste').replace('a media entry points to it', 'une entrée media y renvoie')}.`],
  [/^The package has no tariff\.json at its root\.$/, () => 'Le paquet n’a pas de tariff.json à sa racine.'],
  [/^not valid JSON$/, () => 'JSON invalide'],
];
const EXPLANATION_PATTERNS = [
  [/^The package should contain (.+) at that exact path \(paths are relative to the package root, with \/\)\.$/, (m, f) => `Le paquet devrait contenir ${f} à ce chemin exact (les chemins sont relatifs à la racine du paquet, avec /).`],
];

const JSON_MESSAGES = [
  [/^Unexpected text: expected (.+)$/, 'Texte inattendu : $1 était attendu'],
  [/^Unterminated string: the closing quote is missing$/, 'Chaîne non terminée : le guillemet fermant manque'],
  [/^Bad \\u escape: four hexadecimal digits are needed$/, 'Séquence \\u incorrecte : quatre chiffres hexadécimaux sont nécessaires'],
  [/^Bad escape (\\.?) in a string$/, 'Séquence d’échappement $1 incorrecte dans une chaîne'],
  [/^A line break or control character inside a string: write it as \\n or \\t$/, 'Un saut de ligne ou un caractère de contrôle dans une chaîne : écrivez-le \\n ou \\t'],
  [/^Bad number$/, 'Nombre incorrect'],
  [/^Nested too deeply$/, 'Imbrication trop profonde'],
  [/^Unexpected end of the file: a value is missing$/, 'Fin de fichier inattendue : une valeur manque'],
  [/^A trailing comma before \}: remove it$/, 'Virgule finale avant } : supprimez-la'],
  [/^A trailing comma before \]: remove it$/, 'Virgule finale avant ] : supprimez-la'],
  [/^Expected a property name in double quotes, found (.+)$/, 'Nom de propriété entre guillemets doubles attendu, trouvé $1'],
  [/^Expected ':' after the property name, found (.+)$/, '« : » attendu après le nom de la propriété, trouvé $1'],
  [/^Expected ',' or '\}' after a value, found (.+?)(: a comma is missing)?$/, (m, f, c) => `« , » ou « } » attendu après une valeur, trouvé ${f}${c ? ' : une virgule manque' : ''}`],
  [/^Expected ',' or '\]' after a value, found (.+?)(: a comma is missing)?$/, (m, f, c) => `« , » ou « ] » attendu après une valeur, trouvé ${f}${c ? ' : une virgule manque' : ''}`],
  [/^Single quotes are not JSON: use double quotes$/, 'Les apostrophes ne sont pas du JSON : utilisez des guillemets doubles'],
  [/^Unexpected (.+)$/, 'Inattendu : $1'],
  [/^A byte order mark at the start of the file is not allowed: save it as UTF-8 without BOM$/, 'Une marque d’ordre des octets en début de fichier n’est pas autorisée : enregistrez en UTF-8 sans BOM'],
];
const TOKENS = [[/the end of the file/g, 'la fin du fichier'], [/a line break/g, 'un saut de ligne'], [/ after the end of the document/g, ' après la fin du document']];

function jsonMessage(msg) {
  for (const [re, to] of JSON_MESSAGES) if (re.test(msg)) { let out = msg.replace(re, to); for (const [a, b] of TOKENS) out = out.replace(a, b); return out; }
  return msg;
}

const CONTEXTS = {
  'opening the package': 'l’ouverture du paquet',
  'evaluating this configuration': 'le calcul de cette configuration',
  'running the viewer': 'l’exécution du visualiseur',
};

const RULE_PARTS = [[/^JSON syntax \(RFC 8259\)$/, 'Syntaxe JSON (RFC 8259)'], [/rule (\d+)/g, 'règle $1'], [/ and /g, ' et '], [/^Viewer$/, 'Visualiseur']];

/** The problem as shown in the interface language (English problems are returned as they are). */
export function translateProblem(p) {
  if (uiLang() !== 'fr') return p;
  let title = TITLES[p.title] ?? p.title;
  const ctx = /^Unexpected problem while (.*)$/.exec(p.title);
  if (ctx) title = `Problème inattendu pendant ${CONTEXTS[ctx[1]] ?? ctx[1].replace(/^showing (.*)$/, 'l’affichage de $1')}`;
  let message = p.message;
  for (const [re, f] of MESSAGES) if (re.test(message)) { message = message.replace(re, f); break; }
  let explanation = EXPLANATIONS[p.explanation] ?? p.explanation;
  for (const [re, f] of EXPLANATION_PATTERNS) if (re.test(explanation)) { explanation = explanation.replace(re, f); break; }
  let rule = p.rule;
  for (const [re, to] of RULE_PARTS) rule = rule.replace(re, to);
  return { ...p, title, message, explanation, rule };
}

// ---- built-in messages of an evaluation (format §10.2) ----
// The reader writes them in English; in French the viewer rewrites the ones it recognises by their code and their English
// wording. A text the tariff wrote itself (a rule, the `unavailable` text of a price) does not match and is shown unchanged.
const q = (s) => `« ${s} »`;
const BUILT_IN = {
  required: [/^'(.+)' is required\.$/, (n) => `Le champ ${q(n)} est obligatoire.`],
  'out-of-range': [/^The value of '(.+)' is out of range\.$/, (n) => `La valeur de ${q(n)} est hors des limites permises.`],
  'binding-rejected': [/^The value given to '(.+)' by the parent is not acceptable\.$/, (n) => `La valeur donnée à ${q(n)} par le produit parent n’est pas acceptée.`],
  'component-count': [/^'(.+)': (\d+) instance\(s\), expected (\d+) to (\d+)\.$/, (n, g, a, b) => `${q(n)} : ${g} élément(s), attendu de ${a} à ${b}.`],
  'price-unavailable': [/^The price of line '(.+)' is unavailable\.$/, (n) => `Le prix de la ligne ${q(n)} n’est pas disponible.`],
};

/** A message of a result in the interface language: a copy with a French `text` for a recognised built-in message, else the message itself. */
export function translateMessage(m) {
  if (uiLang() !== 'fr' || !m || typeof m.text !== 'string') return m;
  const b = BUILT_IN[m.code];
  const hit = b && m.text.match(b[0]);
  return hit ? { ...m, text: b[1](...hit.slice(1)) } : m;
}
