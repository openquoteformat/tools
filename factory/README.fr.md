# @openquoteformat/factory

Le module d'atelier d'**OpenQuote Format 0.3** (Partie 4 de la spécification, brouillon de travail). À partir d'une commande et d'un paquet, il écrit un **plan de remplissage** (quels bons fournisseur sont nécessaires, quelles lignes porte chacun, ce que contient chaque case et d'où vient chaque valeur), dessine les bons en HTML et en formulaires PDF à vrais champs, et **vérifie** qu'un PDF dit ce que dit le plan.

JavaScript (modules ES), Node 22 ou plus. Le planificateur (`src/plan.js` et ses modules) n'importe rien de Node et tourne dans un navigateur ; les scripts d'un paquet tournent dans un bac à sable QuickJS (WebAssembly) ; le rendu, le contrôle et la ligne de commande ne tournent que sous Node.

## Installation

```
cd tools/factory && npm install
```

Dépendances : `quickjs-emscripten` (bac à sable des scripts), `ajv` (les schémas). Le lecteur et le module d'impression sont des pairs (`@openquoteformat/reader`, `@openquoteformat/print`) ; le PDF est fabriqué par la chaîne d'impression (Chrome ou Gotenberg), et Poppler (`pdftotext`) sert au contrôle quand il est installé.

## Commandes

```
oqf factory plan     <paquet> <commande.json> [--locale fr] [--generated-on AAAA-MM-JJ] [--documents one|per-form] [--out plan.json]
oqf factory pdf      <paquet> <commande.json> --out <dossier> [--engine chrome|gotenberg|paged] [--gotenberg <url>] [--no-plan]
oqf factory check    <paquet> <commande.json> [--pdf fichier.pdf ...] [--plan plan.json]   # code de sortie 3 en cas d'échec
oqf factory validate <paquet>                                                              # règles F1 à F14, code de sortie 3
```

`oqf factory …` s'appelle depuis la commande `oqf` du lecteur (chargée seulement à la demande), ou `oqf-factory …` depuis ce paquet. Codes de sortie : 0 bon, 1 usage ou échec, 2 le PDF montre des erreurs visibles, 3 le contrôle ou la validation échoue.

- `plan` écrit le plan en JSON canonique (RFC 8785) sur la sortie standard, ou dans `--out`. Les cases à compléter et les unités qu'aucun bon ne sert vont sur la sortie d'erreur : ce sont des signaux pour une personne, pas des échecs.
- `pdf` écrit `<dossier>/<document>.html`, `<dossier>/<document>.pdf` et `<dossier>/plan.json`. Le plan est joint à chaque PDF sous le nom `oqf-plan.json` et son empreinte est écrite dans les mots-clés, sauf `--no-plan`.
- `check` rejoue le plan et affiche le rapport de la Partie 4 §11.2 (JSON), la règle de chaque échec, puis `check: OK` ou `check: FAILED`. Avec `--pdf` il lit les pages et les champs du PDF (le HTML écrit à côté, de même nom, est lu aussi) ; avec `--plan` il contrôle un plan conservé.
- `validate` contrôle le paquet seul contre les règles du §12 et affiche une ligne par violation, commençant par le numéro de sa règle ; il liste aussi les avertissements et les valeurs d'une table sans ligne (`uncovered`).

Rien ne quitte la machine pendant la fabrication d'un bon : une demande que la page d'un document fait hors de son dossier est bloquée, `pdf` la montre comme une erreur et `check`, qui charge le HTML de chaque document dans Chrome, échoue sur la règle F2 (sans Chrome, un document qui contient un script échoue). Sans le HTML de chaque document rien n'est rendu : le rapport dit `resources.rendered: false` et la ligne de verdict le dit. Gotenberg ne peut pas couper le réseau et refuse un document qui contient un script. Un paquet qui contient un lien symbolique est refusé avant toute lecture de fichier.

## Le contrôle

`checkFactory({ order, pkg, request, plan?, pdf?, html?, limits?, validate?, planner? })` exécute les neuf étapes du §11.1 et rend le rapport :

| Étape | Quoi | Membre du rapport |
|---|---|---|
| 1 | la commande correspond au tarif du paquet (F11) et à la Partie 2 §4 | `errors` |
| 2 | le plan est recalculé depuis `(commande, paquet, demande)` et sa forme comparable (§6.6) doit égaler celle du plan contrôlé (F9) ; chaque script est exécuté deux fois | `plan` |
| 3 | chaque cellule est reconstruite depuis son origine ; une case fusionnée est reconstruite en recalculant la cellule de chaque unité de l'entrée puis en appliquant la règle de fusion de la zone | `origins` |
| 4 | chaque unité est servie ou listée dans `unserved` ; les quantités d'un bon s'additionnent | `coverage` |
| 5 | signaux : `todo`, `unserved`, `expr-null` (ils ne font jamais échouer le contrôle) | `signals` |
| 6 | pages : leur nombre et leur format contre le plan | `pages` |
| 7 | champs du PDF : noms, types et valeurs initiales contre les cellules | `pdf` |
| 8 | empreintes des fichiers, rien de chargé de l'extérieur (F1, F2) | `hashes`, `resources` |
| 9 | erreurs visibles : script en échec, opération rejetée, cellule en erreur | `errors`, `scripts` |

`violations` liste chaque échec avec sa règle (`F1` à `F14`) ; `validation` contient le résultat des règles du paquet (`validate`), que le contrôle exécute aussi sauf `validate: false`. `ok` est le verdict du §11.3 (les violations statiques et les unités perdues du plan comptent aussi).

`validateFactory(dossierOuPaquet)` est le validateur seul : F1 et F2 (empreintes, chemins, adresses), F3, F4 (forme, identifiants uniques, `follows` qui existe et ne boucle pas, version du tarif), F5 (noms qui se résolvent dans les produits servis), F6 (tables, lignes périmées), F7 (droits contre les fonctions et opérations employées), F8 à F10 et F14 (globales interdites, horloge et hasard, montants, réseau, par analyse statique), F12 (règle des lignes, zones citées, `design-overflow` lu dans les tables). F9, F11 et F13 demandent une commande et sont contrôlées par `checkFactory`.

## API

- `loadFactoryPackage(dir)`, `makePlan(order, pkg, request)` (synchrone, sans scripts), `createPlanner()` (avec le bac à sable QuickJS), `canonicalJson`, `planHash` : le planificateur.
- `@openquoteformat/factory/render` : `renderPlan(plan, pkg, { out, engine, attachPlan })`.
- `@openquoteformat/factory/check` : `checkFactory`. `@openquoteformat/factory/rules` : `validateFactory`.

Les paquets d'essai, fictifs, sont dans `test/fixtures`. Tests : `npm test`.
