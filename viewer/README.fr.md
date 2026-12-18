# Visionneuse OpenQuote Format

Une petite page web locale pour **voir** si un tarif converti est juste : choisir un produit, saisir des valeurs,
ajouter des sous-produits, et regarder les options, les messages et le prix changer. Elle alimente aussi un **banc
de prix** : on tape le prix que le fournisseur attend pour la configuration affichée, et il est enregistré comme un
cas de conformité qui peut être rejoué (`node ../reader/bin/oqf.js test <tarif> <fichier du banc>`).

JavaScript (modules ES), Node 22 ou plus, **aucune dépendance**, aucune étape de construction, rien n'est chargé
depuis le réseau. L'évaluation est faite par le serveur avec le lecteur de référence (`../reader/`, non modifié) ;
la page envoie la saisie et se redessine d'après la réponse.

## Lancer

```
node bin/oqf-view.js <fichier de tarif ou dossier de paquet> [--port 4173] [--bench <fichier>] [--tolerance <n>]
```

Il affiche l'adresse (`http://127.0.0.1:4173/`). Le serveur écoute sur `127.0.0.1` seulement et refuse tout autre
`Host`. Modifier le tarif sur le disque, puis cliquer « Recharger le tarif » dans la page. Arrêt par Ctrl+C.

```
node --test        # tests de la visionneuse (démarre le serveur sur le port 0)
```

## La page

- **À gauche** : produit, étape (`quote` / `order`), quantité, langue (n'importe quelle balise, avec les langues du tarif proposées ; une ligne dit combien de textes retombent sur une autre langue), marché (n'importe quel code de pays, avec les marchés du tarif proposés ; les listes de produits et de gammes le suivent : `hide` retire, `block` et `warn` sont signalés), vocabulaire métier ou client des libellés,
  propriétés dans l'ordre effectif (groupées comme le tarif les groupe ; les masquées sur demande), et composants
  (produits dans des produits, sans limite de profondeur, une entrée par position quand le composant en a). Les
  composants posés par l'utilisateur ont « Ajouter » et « Retirer » ; ceux que le tarif impose par règle n'en ont pas.
- La page ne garde que vos **saisies explicites** et ne les réécrit jamais. Ce qui s'affiche est la valeur du
  résultat, avec son origine (`input`, `default`, `bound`, `none`). « réinitialiser » retire la saisie d'une
  propriété. Les saisies rejetées ou ignorées par le lecteur sont signalées. Une valeur `bound` est verrouillée par
  le parent.
- **À droite** : statut, messages, lignes de prix (lignes nettes et réservées au revendeur marquées), lignes et total
  unitaire de chaque instance sous son composant, total unitaire, total, code commande ; boutons pour copier la
  saisie et le résultat en JSON.
- **Catalogue** : les gammes du tarif sous forme d'arbre (une gamme contient des produits ou des sous-gammes, avec son indication `display`) ; un clic sur un produit démarre une configuration neuve de ce produit.
- **Description** : un sélecteur (`default`, `simple`, `detailed`, `factory`, `supplier`) choisit la variante des descriptions (produit, propriétés, valeurs, composants, gammes), demandée au `describe` du lecteur ; `false` n'affiche rien, une variante absente affiche `default`.
- **Mesures, éco-contribution, taxe** : chaque élément montre ses `measures` (valeur propre et total, avec l'unité), sa contribution écologique par éco-organisme dans un tableau à part des totaux (avec la catégorie de taxe), et les lignes portent leur `scheme` et leur `taxCategory`.
- **Performances et certifications** : chaque élément montre ses propres `performances` dans un tableau (libellé, valeur avec son unité, norme ; « non renseigné » quand la valeur est `null`) et ses `certifications` applicables sous forme de pastilles (le logo quand le tarif donne une image, sinon le code du schéma ; référence, niveau et validité dans l'info-bulle). Les certificats du fournisseur sont dans le bandeau.
- **Bandeau** : identifiant, version, fournisseur, résultat de la validation. Un tarif invalide n'est pas évalué.

## Le banc de prix

Taper le prix attendu du fournisseur (point ou virgule), une source (texte libre, par exemple « tarif p. 12 ») et un
nom, puis « Ajouter au banc ». Seule une configuration de statut `ok` peut être ajoutée. Le cas est ajouté au
fichier du banc (par défaut `bench.json` dans le dossier courant, créé à la première addition) :

```json
{ "oqf": "0.1",
  "cases": [
    { "id": "default-pergola", "description": "Default pergola",
      "input": { "product": "bioclim_px" },
      "expect": { "status": "ok", "unitTotal": "8310.00" },
      "x-source": "price list p. 12" } ] }
```

Les identifiants sont uniques (tirés du nom, sinon `case-<n>`). La liste sous le formulaire est calculée avec
`runBench` du lecteur (`--tolerance` est la tolérance absolue sur le prix, 0 par défaut) : RÉUSSI ou ÉCHEC, attendu,
obtenu, écart, rapport, problèmes, et la note « chaque prix en échec est le prix attendu × r » quand elle
s'applique. Un clic sur un cas charge sa saisie dans le formulaire ; « Supprimer » le retire du fichier. Le fichier
est relu à chaque affichage : il peut être modifié à la main.

## Limites

- Les bornes (`min`, `max`, `step`) ne sont affichées que si le tarif les écrit comme des nombres ; une borne
  donnée par une expression n'est pas affichée (le message `out-of-range` apparaît quand même).
- La quantité d'une instance de composant ne se règle pas dans la page (le format de saisie le permet).
- Un composant dont le `visibleWhen` n'est pas vrai n'a pas d'instance : « Ajouter » n'a alors pas d'effet visible.
- La saisie d'un composant posé par l'utilisateur est reliée au résultat par l'ordre : l'instance `j` du résultat
  est la `j`-ième entrée de la saisie dont le produit est accepté, dans la limite de `max`.
- La page est prévue pour une personne sur une machine : pas d'identification, pas de protection contre les
  modifications concurrentes du fichier du banc.
