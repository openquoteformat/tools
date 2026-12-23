# @openquoteformat/print (français)

> English: [README.md](README.md)

Le moteur d'impression d'**OpenQuote Format** (partie 3 de la spécification, depuis la version 0.2 ; et partie 5, les documents du revendeur, brouillon 0.4). À partir d'un paquet de tarif et d'un modèle d'impression, il écrit un document HTML où **chaque montant est demandé au lecteur** et marqué (`data-amount`), le transforme en PDF avec le moteur de votre choix, puis **contrôle** que le document dit ce que dit le tarif.

JavaScript (modules ES), Node 22 ou plus. La bibliothèque (`src/print.js`) n'importe rien de Node et tourne dans un navigateur ; la ligne de commande et les moteurs PDF sont réservés à Node.

## Installation

```
cd tools/print && npm install
```

Dépendances (npm, non embarquées) : `liquidjs`, `markdown-it`, `@cantoo/pdf-lib` (fork maintenu de pdf-lib, derrière le seul module `src/pdfdoc.js`), `qrcode-generator`. Le lecteur est trouvé comme `@openquoteformat/reader`, sinon comme `tools/reader` voisin, sinon par `OQF_READER`. **Paged.js est embarqué** dans `libs/` (MIT, `sha256` dans `libs/libs.json`, vérifié avant chaque emploi, jamais chargé depuis une adresse). Nécessaires sur la machine : Chrome ou Chromium (`OQF_CHROME` sinon), `pdftotext` et `pdfinfo` (poppler). Gotenberg est facultatif et **jamais démarré par cet outil**.

## Commandes

```
oqf print build    <paquet> [modèle] [--paper "A4 landscape"] [--out dossier] [--language fr] [--images fichier.json] [--page page.md] [--rights enforce|warn|off]
oqf print pdf      <dossier|fichier.html> [--engine chrome|gotenberg|paged] [--gotenberg <url>] [--out fichier.pdf]
oqf print check    <paquet> <dossier|fichier.html> [--pdf fichier.pdf ...] [--language fr]   # code de sortie 3 au moindre écart
oqf print validate <dossier du paquet> [--model id]                                         # règles P1 à P9 (partie 3 §15), code 3
oqf print fields   <entrée.pdf> <sortie.pdf> <page.html> [--no-calc]                        # champs de formulaire PDF
oqf print preview  <paquet> [--port 8200]                                                   # aperçu des pages Markdown
oqf print engines  [--gotenberg <url>]                                                      # moteurs utilisables ici
```

- `build` : avec un paquet qui a `print/manifest.json`, `modèle` est l'identifiant d'un modèle du module (le modèle par défaut si absent). Sinon, un dossier de modèle, ou rien pour le modèle intégré `plain`.
- `pdf` : Chrome (DevTools `Page.printToPDF`) est le moteur par défaut. Gotenberg demande `--gotenberg <url>` ou `GOTENBERG_URL` ; un serveur occupé (503) est ressayé. Un dossier avec `pages.json` est imprimé page par page puis fusionné : formats de papier mixtes avec tous les moteurs.
- `check` : rejoue chaque `data-amount` par le lecteur au centime, cherche chaque montant dans le texte de chaque PDF, signale les montants hors marque (règle P9), les montants `manual` déclarés, les liens cassés, le nombre et les formats de pages, les empreintes de `print/` (P3, P5) et les erreurs visibles. Rapport conforme à la partie 3 §13.2.

Modèles à pages (`pages`) : un HTML par page Markdown (papier propre à chaque page) et `pages.json` ; `{pagination}` compte les pages de tout le modèle. Les polices et images nommées par `url()` relatif dans une feuille de style sont copiées à côté du HTML (et envoyées à Gotenberg). Les variantes de langue `print/locales/<balise>/` (partie 3 §6.6 : `fr-BE`, puis `fr`, puis la langue par défaut, puis le fichier de base) s'appliquent à chaque fichier lu. `--rights enforce` (défaut) refuse un modèle qui appelle une fonction dont il n'a pas le droit (règle P8).

Les gabarits reçoivent `tariff`, `lang`, `paper`, `model`, `scope`, `settings`, `layout`, `theme`, `show`, `footer`, `logo`, `format`, `report` et `data` (les fichiers JSON de `print/data/` et du dossier du modèle : les tables à passer aux filtres `matrix`, `cell`, `price_text`). `{% example %}` accepte `components: "front_wheel.rim=carbon"`. Un supplément qui est une différence de deux totaux porte `data-versus`. `from` et `minimum` marquent le total unitaire.

## Un dossier `print/` minimal

Voir la version anglaise ; des exemples complets, valides et invalides, sont dans `spec/conformance/0.2/print/`.

## Sortie, variables CSS, contrat

- Les variables CSS stables de la Partie 3 §4.3 (`--oqf-text-color`, `--oqf-accent-color`, `--oqf-title-color`, `--oqf-size`, `--oqf-grid-size`, `--oqf-font`, `--oqf-margin-*`…) ont des alias français (`--oqf-couleur-texte`, `--oqf-taille-grille`…) ; les défauts du moteur sont dans `:where(:root)`, donc un `:root` de thème l'emporte toujours. Les marges `@page` ne lisent pas `:root` : la construction résout les valeurs.
- `CONTRACT.md` liste toutes les classes `oqf-*`, tous les attributs `data-*` et toutes les variables en ligne écrites par le moteur ; un test échoue si la sortie contient autre chose.
- `print/media.json` est l'index des médias (§9.2) ; `variables.json` d'un modèle donne des noms courts aux chemins de `{price nom}` ; `page.named` produit `@page <nom>`.
- `{price … | + whole bare unit}` (§6.3) : signe, sans centimes, nombre seul, symbole.
- Les moteurs PDF attendent `window.oqfReady === true` (30 s au plus). `--pdfa` refuse `calc` et tout script ; il ne prétend pas produire un PDF/A complet. `calc` demande le droit `pdf.script`.
- `build` écrit `report.json` (`package`, `model`, `paper`, `amounts`, `images`, `errors`, `pages[]`) ; `check` écrit `check.json` avec `ok` ; `broken_text` (`undefined`, `NaN`, `[object Object]` dans le texte visible) fait échouer le contrôle, comme `raw_ids` (un identifiant dans l'adresse d'un lien n'en est pas un). `warnings` liste les phrases qui ne donnent pas de prix au client (« calculé par une formule », « supplément variable ») ; elles ne font pas échouer le contrôle.
- Prix et options (partie 3 §7.3.1) : les cases de `grid` sont des prix de base, et une case n'est vide que si aucun choix ne permet de faire l'article ; `price: "total"` demande les totaux unitaires. `price: "base"` donne le prix de base d'un produit seul, avec ou sans tableau. Un supplément se compte à partir du prix de base ; une valeur qui ne s'applique pas dans la configuration affichée n'est jamais « incluse ». Quand aucun supplément unique ne peut être donné (une formule sans sa configuration, ou un choix qui change le prix de base), la valeur est écrite « article à partir de » suivi du plus petit prix d'un article qui l'a. `from` et `minimum` impriment le plus petit prix d'un article fabricable, ou une erreur quand il ne peut pas être trouvé de façon sûre.

## Options

- `show.contents` (Partie 3 §4.1) affiche ou masque la table des matières des modèles intégrés ; `show.toc` reste lu comme alias déprécié (l'un ou l'autre à `false` la masque).

- Les noms de fonctions officiels sont anglais ; les noms français sont des alias générés depuis `functions.json` : `{% prix produit: "vr_alu37", largeur: 1200 %}` et `{% price product: "vr_alu37", width: 1200 %}` donnent la même sortie.
- Nombres : en français, U+202F pour les milliers, virgule décimale, espace insécable avant `€` ; ailleurs `,` et `.`.
- Style par défaut : `shared/oqf-print.css` (classes `oqf-*`, variables `--oqf-*`).

## Moteurs PDF : capacités testées

Un document qui utilise toutes les capacités est imprimé par chaque moteur, et un test par capacité vérifie le PDF (`test/engines.test.js`). Un moteur non installé est ignoré proprement (Gotenberg : définir `GOTENBERG_URL` ; les tests ne le démarrent ni ne l'arrêtent jamais).

| Capacité | Chrome | Gotenberg | Paged.js puis Chrome |
|---|---|---|---|
| Formats de papier mixtes et pages nommées | oui | oui | **non** : toutes les pages prennent le premier format. Lacune comblée par une série de documents fusionnés (`pages.json`, testée pour tous les moteurs) |
| Table des matières avec numéros de page | oui (deux passes) | oui (deux passes) | oui, en **une passe** (`target-counter`) |
| En-têtes et pieds courants (boîtes de marge) | oui | oui | oui |
| « page n / N » | oui | oui | oui |
| Longs tableaux, ligne d'en-tête répétée | oui | oui | **non** (limite connue de Paged.js 0.4.3) |
| Images | oui | oui | oui |
| Liens internes | oui | oui | oui |
| QR code (vectoriel) | oui | oui | oui |
| Champs de formulaire PDF et calculs | oui (post-traitement avec @cantoo/pdf-lib, le même pour tous les moteurs ; cases, radios et listes peuvent être pré-réglées (`checked`, `selected`), tout champ en lecture seule, `fontSize` : 10 pt par défaut sur une ligne, automatique jusqu à 9 pt sur plusieurs lignes, un caractère que la police ne dessine pas est une erreur) | oui | oui |
| Polices (incorporées, accents et symboles extraits) | oui | oui | oui |
| Série de documents fusionnés | oui | oui | oui |

Les deux lacunes de Paged.js sont gardées en tests `todo` : ils s'exécutent et signalent quand Paged.js les corrige. Sur la liste de prix de l'exemple `showcase` (546 montants), les trois moteurs ont retrouvé chaque montant dans le texte du PDF ; Paged.js a découpé le même document en 8 pages au lieu de 7 (sa propre pagination). **Paged.js n'a d'intérêt que pour une table des matières en une passe ; Chrome reste le moteur par défaut.**

## Réseau et fichiers : un paquet n'est pas sûr

Une page peut contenir un script (partie 3 §2.3). Pendant le rendu d'un document, Chrome est coupé du réseau (aucun nom résolu, proxy mort, boucle locale comprise, pas d'UDP WebRTC) et chaque demande est interceptée : seuls passent `data:`, `blob:`, `about:` et les fichiers du dossier du document. Une demande bloquée est une erreur : `pdf` la liste (`P2  blocked request`, code de sortie 2), `check` et `validate` échouent avec la règle P2, `renderPdf` / `renderSeries` la rendent dans `blocked` ; `blockedRequests(html)` donne la liste sans imprimer. `check` a donc besoin de Chrome pour un document qui contient un script. Gotenberg ne peut pas être coupé d'ici : il est refusé à un document qui contient un script, un attribut `on…`, un cadre, une redirection ou une adresse hors du dossier, et ce qu'il reçoit porte une Content-Security-Policy. Pendant la fabrication du HTML, rien n'est lu hors du dossier du paquet (gabarits, réglages, feuilles de style, polices, index des médias, données, liens symboliques) : règle P2. Dans le PDF, les seuls scripts sont ceux des calculs du §11.3 (grammaire vérifiée ; droits `forms.fill` et `pdf.script`) ; un lien `javascript:`, `vbscript:` ou `data:` est refusé. Un lien relatif, `file:`, `ftp:` ou `launch:` ne sort jamais dans un PDF : il est retiré, avec un avertissement. Un tarif qui n'est pas en euros n'est pas imprimé (règle P7).

## Licence

AGPL-3.0-only, avec la même note de licence commerciale que le lecteur. Paged.js est MIT.
