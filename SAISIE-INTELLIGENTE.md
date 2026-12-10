# Saisie intelligente — pré-remplissage des formulaires depuis un texte collé

Fonctionnalité livrée sur la branche `maj/saisie-intelligente` (développement
validé, **non déployée en production** — voir §Déploiement).

## 1. Ce que fait la fonctionnalité

Sur le formulaire de création d'opération (`/admin/operations/nouvelle`), un
panneau « Pré-remplir depuis un texte (WhatsApp, e-mail, note…) » permet de
coller un texte brut. Le bouton **« Analyser les informations »** fait tourner
un moteur d'analyse **100 % local** (aucun appel réseau, aucune dépendance
payante, aucun envoi des données hors du navigateur) qui :

1. propose de pré-remplir les **champs existants** du formulaire (aucun champ
   parallèle n'est créé) ;
2. distingue les valeurs **confirmées** (prêtes à remplir un champ vide), les
   valeurs **à vérifier** (suggestions explicites), les **conflits** (plusieurs
   valeurs possibles : c'est l'administrateur qui tranche, jamais le moteur) et
   les champs **manquants** ;
3. affiche les alertes de cohérence budgétaire **avant** l'enregistrement
   (somme des postes ≠ budget total, budget annoncé ≠ E + montant recherché,
   minimum > montant recherché…) **sans jamais corriger un chiffre** ;
4. détecte les liens d'images (proposés après confirmation) et les distingue
   des autres liens ;
5. est **annulable** : « Annuler le pré-remplissage » rétablit les valeurs
   précédentes champ par champ.

L'analyseur photo IA existant (`AiVehicleAnalyzer` + `/api/ai/analyze-vehicle`)
est **inchangé** et fonctionne indépendamment, avant ou après la saisie
intelligente. Les deux ne s'écrasent jamais mutuellement : chacun ne remplit
que des champs vides, sauf remplacement explicitement coché.

## 2. Fichiers ajoutés / modifiés

Moteur (`src/lib/saisie/` — pur TypeScript, réutilisable côté client, serveur
ou test, sans dépendance applicative) :

| Fichier | Rôle |
| --- | --- |
| `types.ts` | Types partagés (profil, détection, statuts, alertes). |
| `texte.ts` | Normalisation, découpage en unités (lignes/phrases), regex insensibles aux accents/apostrophes/tirets, formules d'indétermination (« à confirmer »). |
| `montants.ts` | Extraction des montants FCFA **via la fonction de production `parseMoney`** (aucune règle dupliquée) + classification réel / exemple / estimation / ancien. |
| `dictionnaire.ts` | Marqueurs de contexte (exemple, estimation, ancien), marques automobiles, villes ouest-africaines, vocabulaire état/dommages, connecteurs. |
| `detection.ts` | Années (plages « entre 2007 et 2010 », incertitudes), durées (jours ; semaines/mois signalées sans conversion), URLs (images vs autres), téléphones. |
| `profils.ts` | Profils de formulaires : `PROFIL_OPERATION` (champs exacts du formulaire existant + synonymes). **C'est la brique d'extension** : un autre formulaire = un nouveau profil, aucun code moteur à modifier. |
| `moteur.ts` | Orchestrateur générique : libellés + valeurs, prose naturelle, fusion, conflits, statuts, alertes. |
| `operation.ts` | Contrôles de cohérence budgétaire du profil opération + déductions transparentes (total − contribution) toujours marquées « calculées, à vérifier ». |
| `index.ts` | Point d'entrée (`analyserAvecProfil`, exports). |

Interface et intégration :

| Fichier | Rôle |
| --- | --- |
| `src/components/saisie-intelligente.tsx` | Composant client réutilisable (profil en prop par identifiant) : collage, analyse, aperçu, niveaux de confiance, choix humain des conflits, application, annulation. |
| `src/components/operation-form.tsx` | **Seul fichier existant modifié** : ajout de `<SaisieIntelligente profilId="operation" />` en création uniquement (2 lignes). L'analyseur photo IA est préservé tel quel. |

Tests :

| Fichier | Contenu |
| --- | --- |
| `tests/unit/saisie-intelligente.test.ts` | 37 tests : les 16 cas exigés par la mission + classifications financières, téléphones, déduction, profil générique, fusion, renvoi à la ligne. |
| `tests/unit/saisie-ui.test.ts` | 11 tests d'audit du composant : non-écrasement des saisies, remplacement volontaire, annulation, radios pour conflits, confirmation des liens images, pureté du moteur, préservation de l'analyseur photo IA. |

Aucune modification : schéma Prisma, actions serveur, règles de validation
(zod), service opérations, comptes, ledger, dépôts/retraits, règles
d'investissement.

## 3. Règles de fiabilité appliquées (exigences de la mission)

- **Rien n'est inventé** : chaque valeur affichée cite son extrait brut et son
  contexte ; les champs sans information fiable restent vides et sont listés
  comme manquants.
- **Jamais d'écrasement** : seules les valeurs confirmées remplissent des
  champs ENCORE VIDES. Un champ déjà rempli (y compris le minimum de 2 500 FCFA
  par défaut) ne change que si l'administrateur coche « Remplacer la saisie
  actuelle » — champ par champ.
- **Conflits** : plusieurs valeurs distinctes pour un même champ → statut
  « Conflit — à trancher », boutons radio, aucun choix automatique.
- **Année incertaine** : « probablement entre 2007 et 2010 » → deux suggestions
  2007 et 2010 marquées « plage », jamais remplies automatiquement.
- **Localisation inconnue** : « à confirmer… » → aucun candidat, champ laissé
  vide, alerte « à compléter manuellement ».
- **Montants** : entiers FCFA uniquement (décimales refusées sans conversion
  silencieuse, comme `parseMoney`) ; formats « 2 400 000 », « 2.400.000 »,
  « 2,400,000 », « 2400000 », « 1'500'000 », suffixes FCFA/CFA/F/francs ;
  les montants présentés comme **exemples, simulations, estimations ou
  anciennes valeurs** sont signalés et jamais injectés comme données réelles.
- **Aucune conversion** : « 6 semaines » → alerte de conversion manuelle en
  jours ; « 45 jours »/« 45j » → 45.
- **Cohérence budgétaire** : alertes AVANT enregistrement, aucun ajustement
  en coulisse. Si le texte donne le total et un seul des deux termes, l'autre
  est **proposé** comme valeur « déduite » (ex. 2 000 000 − 1 200 000 =
  800 000) avec le détail du calcul — jamais appliquée sans vérification.
- **Photos** : URLs à extension image (.jpg/.jpeg/.png/.webp/.gif/.bmp/.avif)
  proposées avec case à cocher (non cochée par défaut), ajoutées aux liens
  existants sans doublon, plafond 12 au total ; les autres URLs sont listées à
  titre informatif ; aucune analyse visuelle n'est prétendue (architecture
  prête pour un futur fournisseur d'analyse, mais rien de simulé).
- **Rien n'est enregistré** : le moteur ne touche pas à la base ; seul le clic
  « Créer le brouillon » du formulaire existant déclenche l'action serveur, qui
  revalide tout (zod + `createOperation`). Aucune validation n'est contournée
  ni dupliquée — `parseMoney` et les libellés de postes sont réutilisés.

## 4. Résultats des tests (branche `maj/saisie-intelligente`)

- `npx tsc --noEmit` : OK.
- `npm test` (Vitest) : **224/224 tests verts** sur 17 fichiers — 176 tests
  existants (aucune régression) + 48 nouveaux.
- `npm run build` (production) : OK.

## 5. Limites réelles connues

- Le moteur est **lexico-contextuel** (libellés, dictionnaires, connecteurs),
  pas un modèle de langage : une information formulée de façon très
  imprévue peut rester non détectée — elle est alors listée comme manquante,
  jamais devinée.
- La correspondance libellé → champ repose sur les synonymes du profil
  (français courant) ; un libellé absent du profil est ignoré et le montant
  éventuel apparaît dans l'alerte « sans libellé reconnu ».
- Les marques du dictionnaire (~40) et les villes (~40, Afrique de l'Ouest)
  couvrent les cas courants du marché visé ; une marque absente n'est proposée
  que si le texte contient un libellé « Marque : … ».
- Les montants sans devise NI séparateurs de milliers ne sont pas détectés en
  texte flottant (volontaire : « 2009 » n'est pas un montant) — ils ne sont
  lus que sous un libellé.
- Les numéros de téléphone sont informatifs (aucun champ du formulaire
  d'opération ne les consomme) ; un numéro collé sans séparateurs peut être
  manqué.
- Le budget total du texte sert aux contrôles ; le champ interne correspondant
  n'est jamais affiché comme champ remplissable (le total réel est calculé
  par le serveur = E + montant recherché).
- Les URLs WhatsApp du type `wa.me/…` ne sont jamais traitées comme images.

## 6. Étendre à un autre formulaire (dépôts, retraits, agents…)

1. Écrire un profil dans `src/lib/saisie/profils.ts` :
   `PROFIL_DEPOT = { id: "depot", champs: [{ champ: "<name exact du champ>", libelle, type, synonymes, requis }], champPhotos? }`.
2. L'ajouter au registre `PROFILS`.
3. Poser `<SaisieIntelligente profilId="depot" />` dans le formulaire existant.
4. Ajouter les contrôles de cohérence spécifiques dans un module dédié (comme
   `operation.ts`) si nécessaire, et des tests.

Le moteur, la normalisation, la reconnaissance de montants/dates/URLs et le
composant d'aperçu sont réutilisés tels quels.

## 7. Déploiement (À NE PAS EXÉCUTER sans validation explicite)

Aucune modification de schéma Prisma n'étant incluse, **aucun `prisma db push`
n'est requis** pour cette fonctionnalité. La mise à jour standard du VPS
suffit, après fusion de la PR :

```bash
# 1. Code (le script recalcule les permissions, npm ci, build, reload)
bash /opt/interglobe/bin/05-application.sh

# 2. Vérifications
sudo -u interglobe -H pm2 list                       # « interglobe » en ligne
systemctl status pm2-interglobe                      # service actif
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3011/connexion   # 200
```

La fonctionnalité est visible dans **Admin → Opérations → Nouvelle opération**
(panneau « Pré-remplir depuis un texte »), réservée aux comptes disposant de
la permission `operations.manage` — la page n'autorise pas davantage.
