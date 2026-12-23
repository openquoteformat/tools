// strings.js: the few texts the library writes itself, in English, French, German and Dutch. Everything else comes from the tariff.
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
const DE = {
  from: 'ab', included: 'Inklusive', article_from: 'Ausführung ab', depends: 'abhängig von den Abmessungen oder einer anderen Wahl', limited: 'nicht für alle Größen oder Ausführungen', imposed: 'serienmäßig bei bestimmten Größen oder Ausführungen', grid_beyond: 'Grundpreise. Nicht enthalten, gegebenenfalls hinzuzurechnen: {list}.', grid_includes: 'Preise einschließlich: {list}.', grid_total: 'Preise mit der Standardauswahl, einschließlich: {list}.', grid_nothing: 'nichts außer dem Grundpreis', base_only: 'Grundpreis, ohne Optionen', new: 'Neu', example_title: 'Rechenbeispiel', total: 'Summe zzgl. MwSt.',
  legend_empty: 'Nicht herstellbar', legend_hl: 'Für die angegebenen Abmessungen gelesenes Feld',
  grid_by: 'Der Preis wird in einer Tabelle nach {names} abgelesen.', grid_choices: 'Der Preis wird in einer Tabelle nach der gewählten Ausführung abgelesen.',
  lookup_ceil: 'Liegt ein Maß zwischen zwei Tabellenwerten, gilt der höhere.', lookup_floor: 'Liegt ein Maß zwischen zwei Tabellenwerten, gilt der niedrigere.', lookup_exact: 'Ein Maß muss genau einem Tabellenwert entsprechen.',
  role_width: 'Breite', role_height: 'Höhe', role_depth: 'Tiefe', and: 'und',
  base_formula: 'Der Grundpreis hängt von Ihrer Auswahl ab: Der niedrigste und ein Rechenbeispiel stehen beim Produkt.', base_amount: 'Grundpreis: {amount}.', no_base: 'Dieses Produkt hat keine Grundpreiszeile.',
  per_MTK: 'pro m²', per_MTR: 'pro lfm', per_C62: 'pro Stück', per_MTQ: 'pro m³', per_KGM: 'pro kg', per_HUR: 'pro Stunde', per_unit: 'pro Einheit', per_MMT: 'pro mm', per_CMT: 'pro cm', per_LTR: 'pro Liter', per_code: 'pro {per}',
  step: '{label}, aufgerundet auf volle {step} {unit}', step_plain: 'Menge aufgerundet auf volle {step} {unit}', minimum: 'mindestens berechnet {min}', minimum_amount: 'mindestens berechnet {min}',
  of_base: 'des Grundpreises', of_previous: 'der Summe der vorherigen Zeilen', of_lower: 'der Summe der untergeordneten Zeilen', of_list: 'der Summe von: {list}',
  formula: 'Preis nach einer Formel der Preisliste (siehe Rechenbeispiel)', formula_amount: 'Betrag nach einer Formel der Preisliste (siehe Rechenbeispiel)', formula_rate: 'Preis {per} nach einer Formel der Preisliste (siehe Rechenbeispiel)', formula_percent: 'Prozentsatz {of}, je nach Auswahl (Formel der Preisliste: siehe Rechenbeispiel)',
  on_request: 'Auf Anfrage', table: 'Nach der Tabelle „{name}“', computed: 'Preis nach der Preisliste berechnet', not_available: 'für diese Eingabe nicht erhältlich', variable: 'Aufpreis je nach Abmessungen',
  image_missing: 'Bild fehlt', price_label: 'Preis',
};
const NL = {
  from: 'vanaf', included: 'Inbegrepen', article_from: 'uitvoering vanaf', depends: 'afhankelijk van de afmetingen of een andere keuze', limited: 'niet voor alle maten of keuzes', imposed: 'standaard bij bepaalde maten of keuzes', grid_beyond: 'Basisprijzen. Niet inbegrepen, toe te voegen waar van toepassing: {list}.', grid_includes: 'Prijzen inclusief: {list}.', grid_total: 'Prijzen met de standaardkeuzes, inclusief: {list}.', grid_nothing: 'niets naast de basisprijs', base_only: 'basisprijs, zonder opties', new: 'Nieuw', example_title: 'Rekenvoorbeeld', total: 'Totaal excl. btw',
  legend_empty: 'Niet uitvoerbaar', legend_hl: 'Vak gelezen voor de opgegeven afmetingen',
  grid_by: 'De prijs wordt afgelezen in een tabel volgens {names}.', grid_choices: 'De prijs wordt afgelezen in een tabel volgens de keuzes van het product.',
  lookup_ceil: 'Een maat tussen twee waarden van de tabel krijgt de hogere waarde.', lookup_floor: 'Een maat tussen twee waarden van de tabel krijgt de lagere waarde.', lookup_exact: 'Een maat moet precies een waarde van de tabel zijn.',
  role_width: 'breedte', role_height: 'hoogte', role_depth: 'diepte', and: 'en',
  base_formula: 'De basisprijs hangt af van uw keuzes: de laagste en een rekenvoorbeeld staan bij het product.', base_amount: 'Basisprijs: {amount}.', no_base: 'Dit product heeft geen basisprijsregel.',
  per_MTK: 'per m²', per_MTR: 'per lm', per_C62: 'per stuk', per_MTQ: 'per m³', per_KGM: 'per kg', per_HUR: 'per uur', per_unit: 'per eenheid', per_MMT: 'per mm', per_CMT: 'per cm', per_LTR: 'per liter', per_code: 'per {per}',
  step: '{label}, naar boven afgerond op {step} {unit}', step_plain: 'hoeveelheid naar boven afgerond op {step} {unit}', minimum: 'minimaal aangerekend {min}', minimum_amount: 'minimaal aangerekend {min}',
  of_base: 'van de basisprijs', of_previous: 'van het totaal van de vorige regels', of_lower: 'van het totaal van de onderliggende regels', of_list: 'van het totaal van: {list}',
  formula: 'Prijs berekend met een formule van de prijslijst (zie het rekenvoorbeeld)', formula_amount: 'Bedrag berekend met een formule van de prijslijst (zie het rekenvoorbeeld)', formula_rate: 'Prijs {per} berekend met een formule van de prijslijst (zie het rekenvoorbeeld)', formula_percent: 'Percentage {of}, afhankelijk van de keuze (formule van de prijslijst: zie het rekenvoorbeeld)',
  on_request: 'Op aanvraag', table: 'Volgens de tabel “{name}”', computed: 'Prijs berekend volgens de prijslijst', not_available: 'niet verkrijgbaar voor deze invoer', variable: 'meerprijs volgens afmetingen',
  image_missing: 'afbeelding ontbreekt', price_label: 'Prijs',
};
/** Every dictionary, by language: a test keeps them complete. */
export const DICTIONARIES = { en: EN, fr: FR, de: DE, nl: NL };
/** The dictionary of a language (English for one that has none here): `S('fr')('included')`, `S('en')('step', { step: 0.5 })`. */
export function strings(language) {
  const D = DICTIONARIES[String(language ?? 'en').slice(0, 2).toLowerCase()] ?? EN;
  return (key, vars = {}) => String(D[key] ?? EN[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

/** The fixed texts of the document of a dealer (Part 5), by language. */
const DEALER = {
  en: { products: 'Products', other_products: 'Other products', contents: 'Contents', introduction: 'About us', terms: 'Terms', supplier: 'Manufacturer', sale_prices: 'Selling prices of', list_prices: 'List prices of the manufacturer', excl_vat: 'in euros, excl. VAT', price_list: 'Price list', valid_from: 'valid from {0}', valid_to: 'until {0}', printed: 'printed on {0}', reference: 'ref. {0}', ask: 'Price on request', other_options: 'Other options exist and are not shown here:', see_supplier: 'See the full price list of the manufacturer.', ask_us: 'Please ask us.' },
  fr: { products: 'Produits', other_products: 'Autres produits', contents: 'Sommaire', introduction: 'Présentation', terms: 'Conditions', supplier: 'Fabricant', sale_prices: 'Prix de vente', list_prices: 'Prix catalogue du fabricant', excl_vat: 'hors taxes, en euros', price_list: 'Tarif', valid_from: 'valable depuis le {0}', valid_to: 'jusqu’au {0}', printed: 'imprimé le {0}', reference: 'réf. {0}', ask: 'Prix sur demande', other_options: 'D’autres options existent et ne figurent pas ici :', see_supplier: 'Voir le tarif complet du fabricant.', ask_us: 'Nous consulter.' },
  de: { products: 'Produkte', other_products: 'Weitere Produkte', contents: 'Inhalt', introduction: 'Über uns', terms: 'Bedingungen', supplier: 'Hersteller', sale_prices: 'Verkaufspreise', list_prices: 'Listenpreise des Herstellers', excl_vat: 'in Euro, zzgl. MwSt.', price_list: 'Preisliste', valid_from: 'gültig ab {0}', valid_to: 'bis {0}', printed: 'gedruckt am {0}', reference: 'Ref. {0}', ask: 'Preis auf Anfrage', other_options: 'Weitere Optionen sind erhältlich, hier aber nicht aufgeführt:', see_supplier: 'Siehe vollständige Preisliste des Herstellers.', ask_us: 'Bitte fragen Sie uns.' },
  nl: { products: 'Producten', other_products: 'Overige producten', contents: 'Inhoud', introduction: 'Over ons', terms: 'Voorwaarden', supplier: 'Fabrikant', sale_prices: 'Verkoopprijzen', list_prices: 'Catalogusprijzen van de fabrikant', excl_vat: 'in euro, excl. btw', price_list: 'Prijslijst', valid_from: 'geldig vanaf {0}', valid_to: 'tot {0}', printed: 'afgedrukt op {0}', reference: 'ref. {0}', ask: 'Prijs op aanvraag', other_options: 'Er bestaan nog andere opties die hier niet vermeld staan:', see_supplier: 'Zie de volledige prijslijst van de fabrikant.', ask_us: 'Neem contact met ons op.' },
};
export const DEALER_LANGUAGES = DEALER;
/** `words` and `source_line` (Part 5 §9.4) for a language; English when it has no texts here. */
export function dealerWords(language, source) {
  const words = DEALER[String(language ?? 'en').slice(0, 2).toLowerCase()] ?? DEALER.en, say = (k, x) => words[k].replace('{0}', x);
  const date = (d) => new Intl.DateTimeFormat(language ?? 'en', { dateStyle: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00Z`));
  return { words, source_line: [`${source.version ?? ''}${source.validFrom ? `, ${say('valid_from', date(source.validFrom))}` : ''}${source.validTo ? ` ${say('valid_to', date(source.validTo))}` : ''}`, source.printed ? say('printed', date(source.printed)) : '', source.reference ? say('reference', source.reference) : ''].filter(Boolean).join(' · ') };
}

/** The document of a dealer has no worked example: a sentence does not send the reader to it. */
export const withoutExample = (text) => text.replace(/ ?(\(|: )(see the worked example|voir l’exemple chiffré|siehe Rechenbeispiel|zie het rekenvoorbeeld)(\)?)/, (_, open, x, close) => (open === '(' ? '' : close));
