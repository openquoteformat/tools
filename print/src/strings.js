// strings.js: the few texts the library writes itself, in English and French. Everything else comes from the tariff.
const EN = {
  from: 'from', included: 'Included', article_from: 'article from', depends: 'depends on the dimensions or on another choice', limited: 'not for every size or choice', imposed: 'fitted by default for some sizes or choices', grid_beyond: 'Base prices. Not included, to be added where they apply: {list}.', grid_includes: 'Prices including: {list}.', grid_total: 'Prices with the default choices, including: {list}.', grid_nothing: 'nothing besides the base price', base_only: 'base price, options not included', new: 'New', example_title: 'Example of a calculation', total: 'Total excl. VAT',
  legend_empty: 'Cannot be made', legend_hl: 'Cell read for the given dimensions',
  grid_by: 'The price is read in a table by {names}.', grid_choices: 'The price is read in a table by the choices of the product.',
  lookup_ceil: 'A dimension between two values of the table takes the higher one.', lookup_floor: 'A dimension between two values of the table takes the lower one.', lookup_exact: 'A dimension must be exactly a value of the table.',
  role_width: 'width', role_height: 'height', role_depth: 'depth', and: 'and',
  base_formula: 'The base price depends on your choices: the smallest one and a worked example are given with the product.', base_amount: 'Base price: {amount}.', no_base: 'This product has no base price line.',
  per_MTK: 'per m²', per_MTR: 'per lm', per_C62: 'per piece', per_MTQ: 'per m³', per_KGM: 'per kg', per_HUR: 'per hour', per_unit: 'per unit', per_MMT: 'per mm', per_CMT: 'per cm', per_LTR: 'per litre', per_code: 'per {per}',
  step: '{label} rounded up to the next {step} {unit}', step_plain: 'quantity rounded up to the next {step} {unit}', minimum: 'minimum charged {min}', minimum_amount: 'minimum charged {min}',
  of_base: 'of the base price', of_previous: 'of the total of the previous lines', of_lower: 'of the total of the lower-level lines', of_list: 'of the total of: {list}',
  formula: 'Price computed by a formula of the tariff (see the worked example)', formula_amount: 'Amount computed by a formula of the tariff (see the worked example)', formula_rate: 'Rate {per} computed by a formula of the tariff (see the worked example)', formula_percent: 'Percentage {of}, depending on the choice (formula of the tariff: see the worked example)',
  on_request: 'On request', table: 'According to the table "{name}"', computed: 'Price computed by the tariff', not_available: 'not available for this input', variable: 'variable supplement (see the dimensions)',
  image_missing: 'image missing', price_label: 'Price',
};
const FR = {
  from: 'à partir de', included: 'Inclus', article_from: 'article à partir de', depends: 'dépend des dimensions ou d’un autre choix', limited: 'selon les dimensions ou les choix', imposed: 'd’office pour certaines dimensions ou certains choix', grid_beyond: 'Prix de base. Non compris, à ajouter le cas échéant : {list}.', grid_includes: 'Prix comprenant : {list}.', grid_total: 'Prix avec les choix par défaut, comprenant : {list}.', grid_nothing: 'rien d’autre que le prix de base', base_only: 'prix de base, options non comprises', new: 'Nouveau', example_title: 'Exemple de calcul', total: 'Total H.T.',
  legend_empty: 'Non réalisable', legend_hl: 'Case lue pour les dimensions données',
  grid_by: 'Le prix se lit dans un tableau selon {names}.', grid_choices: 'Le prix se lit dans un tableau selon les choix du produit.',
  lookup_ceil: 'Une dimension comprise entre deux valeurs du tableau prend la valeur supérieure.', lookup_floor: 'Une dimension comprise entre deux valeurs du tableau prend la valeur inférieure.', lookup_exact: 'Une dimension doit être exactement une valeur du tableau.',
  role_width: 'la largeur', role_height: 'la hauteur', role_depth: 'la profondeur', and: 'et',
  base_formula: 'Le prix de base dépend de vos choix : le plus petit et un exemple chiffré sont donnés avec le produit.', base_amount: 'Prix de base : {amount}.', no_base: 'Ce produit n’a pas de ligne de prix de base.',
  per_MTK: 'le m²', per_MTR: 'le ml', per_C62: 'la pièce', per_MTQ: 'le m³', per_KGM: 'le kg', per_HUR: 'l’heure', per_unit: 'l’unité', per_MMT: 'le mm', per_CMT: 'le cm', per_LTR: 'le litre', per_code: 'par {per}',
  step: '{label} arrondie au {step} {unit} supérieur', step_plain: 'quantité arrondie au {step} {unit} supérieur', minimum: 'minimum facturé {min}', minimum_amount: 'minimum facturé {min}',
  of_base: 'du prix de base', of_previous: 'du total des lignes précédentes', of_lower: 'du total des lignes de niveau inférieur', of_list: 'du total de : {list}',
  formula: 'Prix calculé par une formule du tarif (voir l’exemple chiffré)', formula_amount: 'Montant calculé par une formule du tarif (voir l’exemple chiffré)', formula_rate: 'Tarif {per} calculé par une formule du tarif (voir l’exemple chiffré)', formula_percent: 'Pourcentage {of}, selon le choix (formule du tarif : voir l’exemple chiffré)',
  on_request: 'Sur demande', table: 'Selon le tableau « {name} »', computed: 'Prix calculé par le tarif', not_available: 'non disponible pour cette saisie', variable: 'supplément variable (voir les dimensions)',
  image_missing: 'image manquante', price_label: 'Prix',
};
/** The dictionary of a language (French for "fr…", English otherwise): `S('fr')('included')`, `S('en')('step', { step: 0.5 })`. */
export function strings(language) {
  const D = String(language ?? 'en').slice(0, 2).toLowerCase() === 'fr' ? FR : EN;
  return (key, vars = {}) => String(D[key] ?? EN[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}
