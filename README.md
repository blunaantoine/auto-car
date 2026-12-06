# INTERGLOBE — MVP (Phase 2 du cahier des charges)

Plateforme d'investissement participatif dans l'achat, la remise en état et la revente de véhicules.
Base : *Cahier des charges fonctionnel et technique v1.2 (novembre 2026)*.

**Stack** : Next.js 15 (App Router, Server Actions) · TypeScript · SQLite (fichier unique, WAL) · Prisma 6 · Tailwind CSS 4 · Vitest.
**Hébergement** : un seul VPS (LWS) — application, base (données **et** fichiers), HTTPS. Aucune dépendance à Vercel, Supabase ou PostgreSQL.

## Démarrage (développement local)

```bash
cp .env.example .env          # adapter DATABASE_URL (SQLite) / TEST_DATABASE_URL
npm install                   # génère le client Prisma
npm run db:push               # crée la structure de la base SQLite
npm run db:init               # WAL + triggers d'immuabilité + pays (idempotent)
npm run db:seed               # données de démonstration (développement uniquement)
npm run dev                   # http://localhost:3000
```

Comptes de démonstration (mot de passe `Demo2026interglobe`) :

| E-mail | Rôle |
|---|---|
| `super@interglobe.test` | Super administrateur |
| `admin@interglobe.test` | Administrateur |
| `finance@interglobe.test`, `finance2@interglobe.test` | Responsables financiers (double approbation) |
| `ama@`, `koffi@`, `awa@interglobe.test` | Investisseurs |

Les données de démo contiennent l'exemple du CDC de bout en bout : opération clôturée, B = 600 000 FCFA, et 540 000 FCFA réclamables par Ama.

## Déploiement en production sur VPS (LWS)

Une seule machine : Nginx (HTTPS) → Next.js sous pm2 (127.0.0.1:3011) → base SQLite locale.
La base (`/var/local/interglobe/data/`) est hors du dossier de l'application : elle survit à
toute mise à jour du code. Les photos et preuves de dépôt sont stockées **dans la base**
(table `StoredFile`) : la sauvegarde quotidienne couvre données ET fichiers.

Les scripts sont exécutés dans l'ordre (tous idempotents et non destructifs) :

| Étape | Script | Rôle |
|---|---|---|
| 1–2 | (obsolètes — voir `vps/db/07-nettoyage-postgresql.sh`) | l'ancien socle PostgreSQL/PgBouncer est retiré proprement |
| 5 | `vps/app/05-application.sh` | code depuis GitHub, build, **base SQLite** (structure + triggers + pays), pm2 |
| 6 | `vps/app/06-nginx-https.sh` | vhost Nginx + certificat Let's Encrypt |
| 3 | `vps/db/03-sauvegardes.sh` | sauvegarde quotidienne de la base (rétention 28 jours) |
| 5bis | `vps/db/05-restauration.sh` | test de restauration : intégrité + comptages données/fichiers |
| 4 | `vps/db/04-tests.sh` | vérifications : app, sonde, intégrité, immuabilité, équilibre comptable, StoredFile, HTTPS |

Guide pas à pas : **[DEPLOIEMENT-VPS-LWS.md](DEPLOIEMENT-VPS-LWS.md)**.
Compte administrateur initial : `npx tsx vps/app/creer-superadmin.ts "email" "Prénom" "Nom" "TG" 'MotDePasse'`.

## Tests

```bash
npm test               # 78 tests : unitaires + intégration sur SQLite (TEST_DATABASE_URL)
npm run lint           # vérification TypeScript
```

Les tests d'intégration couvrent les critères de recette du §20 : dépôt doublon, double clic, investissements concurrents, plafond, clôture à double approbation, réclamation idempotente, grand livre immuable et équilibré, opération figée après clôture, journal d'audit, photos et preuves stockées en base, service public `/api/photos`.

## Ce qui est livré

| CDC | Contenu |
|---|---|
| §2 | Règle de partage `B×E/(E+P)×50 %` dans `src/lib/domain/profit-sharing.ts`. Arrondi : la part de l'entreprise est arrondie à l'inférieur (au profit des particuliers), puis répartie au plus fort reste, si bien que la somme des gains égale exactement l'enveloppe. |
| §2.5 | Règle de perte paramétrable : `UNSET`, `PROPORTIONAL` ou `COMPANY_FIRST_LOSS`. Tant qu'elle vaut `UNSET`, toute clôture déficitaire est **bloquée**. |
| §3 | Rôles et matrice de permissions (`src/lib/auth/permissions.ts`), avec contrôle des quatre yeux sur les dépenses et la clôture. |
| §4 | Site public, catalogue filtrable, fiche véhicule, 15 états d'opération et transitions contrôlées avec historique. |
| §5 | Inscription avec vérification par code (haché, limité en essais), sessions en base, limitation des tentatives de connexion, historique, « déconnecter toutes les sessions », suspension. |
| §6 | Grand livre en partie double : triggers SQLite qui interdisent UPDATE/DELETE sur les écritures, transactions et audit ; équilibre de chaque transaction vérifié par la couche d'écriture (somme = 0, au moins deux écritures) ; clés d'idempotence ; sérialisation des débits par verrou d'écriture de la base (`connection_limit=1`). Rapprochements visibles sur le tableau de bord. |
| §7–8 | Investissement atomique (récapitulatif, acceptation des risques enregistrée avec la version des CG, reçu). Dépenses avec justificatifs, mises à jour publiées, vente, clôture (préparation puis validation par une autre personne), « Mes gains » avec le détail du calcul, réclamation qui passe le capital et le gain ou la perte en écritures distinctes. |
| §9–11 | Dépôts par agents locaux avec preuve, frais, taux figé et historisé, validation financière au-delà d'un seuil, litiges, expiration. Espace agent `/agent`. Retraits vers Mobile Money avec réservation, écriture inverse au rejet. |
| §12 | Back-office : opérations, dépenses, clôtures, comptes, crédit de dépôt justifié, grand livre, journal d'audit, paramètres, pays, taux de change, agents. |
| §15–16 | Interface mobile d'abord en français, en-têtes de sécurité, validation serveur de toutes les opérations, mots de passe hachés (bcrypt), photos réduites dans le navigateur et vérifiées côté serveur (octets d'en-tête), stockage dans la base. |

## Dépôts par agents locaux (CDC §9, §11)

1. L'investisseur choisit son pays, un agent et un moyen de paiement (Flooz, T-Money, MTN MoMo…), voit les coordonnées, les frais, le taux et le montant qui sera crédité.
2. Il paie hors plateforme, puis déclare la référence de transaction (capture facultative, stockée en privé dans la base).
3. L'agent (rôle `AGENT`, espace `/agent`) vérifie la réception réelle et confirme ou rejette. Il ne voit que ses propres demandes.
4. Sous le seuil `DEPOSIT_REVIEW_THRESHOLD` (500 000 FCFA par défaut), le portefeuille est crédité immédiatement ; au-delà, un responsable financier valide dans `/admin/depots`.

Contrôles : référence de transaction unique, expiration (`DEPOSIT_EXPIRY_HOURS`, 72 h), litige, crédit idempotent, taux figé à la demande et historisé (jamais modifié). Les montants en attente ne sont pas investissables.
Agents de démonstration : `agent.lome@interglobe.test` (Togo), `agent.cotonou@interglobe.test` (Bénin).

## Choix et limites à connaître

- **SQLite** : adapté à un VPS unique ; toutes les écritures passent par une seule connexion sérialisée (`connection_limit=1`). Ne pas multiplier les instances applicatives sur la même base. Sauvegarde quotidienne automatique (`03-sauvegardes.sh`).
- **Fichiers dans la base** : les photos (4 Mo max, JPEG/PNG/WebP vérifiés par octets d'en-tête) et les preuves de dépôt vivent dans la table `StoredFile` (BLOB) — la sauvegarde du fichier de base couvre tout, et `/api/photos/…` (public, cache immuable) et `/api/fichiers/…` (privé, contrôle par session) servent depuis la base.
- **Retraits** : demandés par l'investisseur, traités par le back-office. Retraits par agents et commissions d'agents : pas encore réalisés.
- **E-mail / SMS** : aucun fournisseur n'est branché. Les codes de vérification ne sont jamais affichés à l'écran : ils sont uniquement écrits dans la console du serveur (ligne `[verification]` des logs). En attendant un fournisseur e-mail, valider un compte depuis `/admin/utilisateurs` (« Vérifier le compte manuellement »).
- **Devise de référence** : XOF (FCFA), montants entiers en `BigInt`. Les taux de conversion (GHS…) sont gérés dans `/admin` (historisés, jamais modifiés).
- « Financement atteint » déclenché manuellement sous l'objectif : l'entreprise complète le montant manquant, et sa contribution E augmente d'autant (§2.1).
- Annulation possible jusqu'à « Financement atteint » ; elle rembourse automatiquement chaque investisseur.

## Reste à faire

- Retraits par agents locaux et commissions (§11), notifications par e-mail.
- Réinitialisation du mot de passe par code (modèle déjà prévu), KYC progressif.
- Supervision externe, environnement de staging.
- Décisions du §22 encore à trancher par le commanditaire (frais, seuils, KYC, contrats).

## Structure

```
prisma/schema.prisma       schéma SQLite (énumérations portées en unions TS dans src/lib/domain/enums.ts)
prisma/sqlite/triggers.ts  triggers d'immuabilité du grand livre et de l'audit
prisma/sql/sqlite/         structure SQL complète (contraintes CHECK métier incluses)
vps/                       scripts de déploiement (application, base, sauvegardes, restauration, tests, nettoyage)
src/lib/domain/            règles pures : partage du bénéfice, états d'opération, enums, photos
src/lib/ledger/            grand livre en partie double
src/lib/services/          services métier (transactions SQL, audit, notifications)
src/lib/storage.ts         stockage des fichiers dans la base (StoredFile)
src/app/                   pages et actions serveur (public, /espace, /agent, /admin)
tests/                     unitaires et intégration (SQLite)
```
