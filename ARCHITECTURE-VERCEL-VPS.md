# Architecture « Vercel (application) + VPS LWS (base de données) »

Ce document décrit la séparation de l'hébergement : **l'application Next.js tourne
sur Vercel**, **la base de données PostgreSQL tourne sur votre VPS LWS**, et les
deux communiquent par une connexion chiffrée et authentifiée. Aucune fonctionnalité
existante n'a été modifiée ou supprimée.

> Règle d'honnêteté : les scripts VPS sont prêts et vérifiés (syntaxe, compilation),
> mais **ils doivent être exécutés par vous sur le VPS** — je n'ai pas d'accès à votre
> serveur. Les tests réels (§10) restent à exécuter ; le rapport se remplit avec leurs
> résultats.

---

## 1. Analyse du projet existant (état avant modification)

| Élément | Constat |
|---|---|
| Framework | Next.js **15.5** (App Router) + React 19 + TypeScript, Tailwind CSS 4 |
| ORM | **Prisma 6.19**, client unique partagé (`src/lib/db.ts`), utilisé par **26 modules** |
| Base de données | **PostgreSQL** (cible 16) ; aujourd'hui Supabase (pooler transaction + session) |
| Accès aux données | Server Components + Server Actions interrogent Prisma **directement** ; pas d'API REST métier (seules 2 routes de service de fichiers : `/api/photos`, `/api/fichiers`) |
| Authentification | Session maison : cookie `ig_session` + bcryptjs, vérification côté serveur |
| Stockage de fichiers | Photos : Supabase Storage **ou** disque local (`PHOTOS_DIR`) selon les variables |
| Déploiement actuel | Vercel (région `cdg1` — Paris, cf. `vercel.json`) + Supabase |
| Build | `prisma generate && prisma migrate deploy && next build` |

### Incompatibilités identifiées avec l'environnement serverless de Vercel

1. **Disque éphémère** : `PHOTOS_DIR` (photos sur le disque) est **impossible sur
   Vercel** → il faut conserver Supabase Storage pour les photos (aucun changement
   de code : le choix se fait par variables d'environnement).
2. **Migrations au build** : `prisma migrate deploy` dans le build exige que la
   base soit joignable depuis Vercel à chaque déploiement, et les migrations ont
   besoin d'une connexion en mode session (incompatible avec le pool transaction).
   → Les migrations sont **déplacées sur le VPS** (exécutées en localhost avec le
   rôle propriétaire) ; le build Vercel ne touche plus la base.
3. **Connexions nombreuses et courtes** : chaque fonction serverless ouvre ses
   connexions → un **PgBouncer** sur le VPS (mode transaction) absorbe les pics,
   exactement comme le pooler Supabase déjà utilisé (`pgbouncer=true`).

## 2. Architecture retenue et justification

**Connexion PostgreSQL directe, chiffrée, authentifiée, via PgBouncer sur le VPS.**

L'alternative étudiée (une API backend REST sur le VPS, appelée par Vercel) a été
écartée pour ces raisons :

- elle exigerait de réécrire **les 26 modules** qui appellent Prisma directement
  (Server Components + Server Actions) — contradiction avec la règle « ne réécris
  pas toute l'application sans justification », avec un risque de régression sur
  toute la logique métier (grand livre, transactions, audit) ;
- le projet utilise **déjà** le modèle « connexion Postgres distante par pooler »
  avec Supabase : passer au VPS ne change que la chaîne de connexion, pas le code ;
- niveau sécurité, les deux options sont équivalentes quand la connexion directe
  est chiffrée (TLS), authentifiée (SCRAM) et limitée (rôle dédié) — c'est mis en
  place ci-dessous.

**Compatibilité Vercel :** les fonctions serverless de tous les plans peuvent
ouvrir des connexions TCP sortantes ; PostgreSQL ne fournit pas d'IP sortantes
fixes sur Vercel, donc le pare-feu ne peut pas filtrer par IP — compensé par TLS
obligatoire, SCRAM-SHA-256, rôle à droits limités et pool borné. La région Vercel
`cdg1` (Paris) et un VPS en France donnent une latence faible.

### Schéma final

```
Navigateur
   │ HTTPS
   ▼
Vercel (Next.js, région cdg1)                 Supabase Storage
   │  DATABASE_URL (TLS, port 6432)            (photos uniquement)
   ▼                                           ▲
VPS LWS ───────────────────────────────────────┘ (service_role, HTTPS)
  ├─ PgBouncer  : port 6432 public — TLS obligatoire, SCRAM, pool transaction
  ├─ PostgreSQL : localhost UNIQUEMENT — port 5432 fermé sur Internet
  ├─ Nginx      : 80/443 (autres sites du VPS : laredoute, maison-khan, …)
  └─ Pare-feu   : laissé inchangé — 5432 fermé, 6432 ouvert pour Vercel

Migrations Prisma : exécutées DEPUIS le VPS, en localhost, rôle propriétaire.
```

### Défense en profondeur

| Couche | Mesure |
|---|---|
| Réseau | PostgreSQL écoute sur `localhost` uniquement — **jamais** ouvert à Internet |
| Pare-feu | Scripts non intrusifs : UFW jamais activé (le VPS héberge déjà messagerie, DNS, FTP, MariaDB) ; si UFW est déjà actif, seule la règle 6432 est ajoutée. 5432 est protégé par `listen_addresses = 'localhost'` |
| Chiffrement | TLS obligatoire de bout en bout ; l'app vérifie le certificat (`sslmode=verify-full` : certificat Let's Encrypt **et** nom d'hôte contrôlés) |
| Authentification | SCRAM-SHA-256 ; secret PostgreSQL jamais stocké en clair (extrait par PgBouncer depuis `pg_authid`) |
| Autorisations | Rôle applicatif `interglobe_app` : `SELECT/INSERT/UPDATE/DELETE` sur les tables de la base uniquement — **aucun DDL**, aucune autre base |
| Pool | `max_client_conn=200`, `default_pool_size=15`, `max_db_connections=40` : les requêtes abusives sont bornées |
| Sauvegardes | Dump quotidien automatique, rétention 28 jours, procédure de restauration testable |

## 3. Installation du VPS — 4 scripts

Tout est dans `vps/db/` du dépôt. Récupérez-les sur le VPS puis exécutez-les dans
l'ordre (root) :

```bash
git clone https://github.com/blunaantoine/auto-car.git /opt/auto-car   # ou git pull si déjà cloné
cd /opt/auto-car && git checkout claude/dazzling-turing-1e4qaa
cd vps/db
```

1. **`01-postgresql.sh`** — PostgreSQL 16 en localhost, base et rôles (idempotent,
   fonctionne même si la base `interglobe` d'un déploiement précédent existe déjà ;
   ne détruit rien). Les mots de passe sont à choisir par vous et à conserver :

   ```bash
   DB_PASS_APP='MOT-DE-PASSE-APP' DB_PASS_OWNER='MOT-DE-PASSE-OWNER' bash 01-postgresql.sh
   ```

   Rôles créés : `interglobe` (propriétaire — migrations, uniquement depuis le
   VPS) et `interglobe_app` (applicatif limité — utilisé par Vercel). Évitez les
   caractères `'` ou `\` dans les mots de passe.

2. **`02-pgbouncer.sh`** — PgBouncer + certificat TLS (pare-feu non modifié). Avant de
   l'exécuter, créez chez votre registrar l'enregistrement DNS
   **`db.ton-domaine.fr → IP-du-VPS`** (type A) :

   ```bash
   DB_PASS_APP='MOT-DE-PASSE-APP' DB_DOMAIN='db.ton-domaine.fr' \
     CERT_EMAIL='vous@ton-domaine.fr' bash 02-pgbouncer.sh
   ```

   Si le VPS héberge déjà des sites et services (laredoute, maison-khan,
   messagerie, DNS, FTP), rien d'existant n'est touché : l'étape ajoute un
   vhost HTTP minimal pour valider le certificat et, si UFW est déjà actif,
   seulement la règle 6432. Elle n'active **jamais** UFW — l'activer avec une
   liste restreinte couperait la messagerie, le DNS et le FTP déjà présents.

3. **`03-sauvegardes.sh`** — dump quotidien 03h30 + rétention 28 jours.

4. **`04-tests.sh`** — à exécuter **depuis votre poste** (pas depuis le VPS) pour
   simuler ce que fera Vercel (voir §10).

> **Note pour ce VPS multi-services** : le serveur fait déjà tourner une pile
> complète (messagerie Postfix/Dovecot/Rspamd, DNS BIND, FTP, MariaDB du
> panneau, plusieurs applications). Les scripts n'installent que PostgreSQL 16
> et PgBouncer et ne modifient ni le pare-feu ni les services existants.
> Remarque hors périmètre, sans urgence : MariaDB écoute publiquement sur le
> port 3306 — à restreindre un jour (liaison sur `127.0.0.1` ou règle pare-feu)
> depuis le panneau, une fois vérifié qu'aucun service distant ne l'utilise.

Si la base est encore vide (première installation), chargez ensuite la structure
SQL (déjà décrite dans `DEPLOIEMENT-VPS-LWS.md` §3) :

```bash
psql "postgresql://interglobe:MOT-DE-PASSE-OWNER@localhost:5432/interglobe" \
     -1 -v ON_ERROR_STOP=1 -f prisma/sql/01_structure.sql
# + éventuellement 02_seed_demo.sql pour la démonstration
```

## 4. Variables d'environnement

### Sur Vercel (Project Settings → Environment Variables — secrets côté serveur uniquement)

| Variable | Valeur | Rôle |
|---|---|---|
| `DATABASE_URL` | `postgresql://interglobe_app:MOT-DE-PASSE-APP@db.ton-domaine.fr:6432/interglobe?sslmode=verify-full&pgbouncer=true&connection_limit=5` | Connexion à la base du VPS (TLS + pool transaction) |
| `DIRECT_URL` | Recopier `DATABASE_URL` | Requise par le schéma Prisma ; les migrations ne s'exécutent plus depuis Vercel |
| `SUPABASE_URL` | URL du projet Supabase (inchangée) | Photos uniquement (Storage) |
| `SUPABASE_SERVICE_ROLE_KEY` | Clé service_role (inchangée, secrète) | Upload des photos |
| `DB_HEALTH_TOKEN` | Chaîne aléatoire longue (ex. `openssl rand -hex 32`) | Active la sonde `/api/sante-db` ; si vide, la sonde répond 401 |

Aucun secret dans le code, le `.env.example` (placeholders seulement) ou GitHub.
Les variables existantes propres à l'application restent inchangées.

### Sur le VPS (fichier `.env` du dépôt cloné, si migrations/seed exécutés depuis le VPS)

```
DATABASE_URL="postgresql://interglobe_app:MOT-DE-PASSE-APP@localhost:5432/interglobe?sslmode=require"
DIRECT_URL="postgresql://interglobe:MOT-DE-PASSE-OWNER@localhost:5432/interglobe"
```

`DIRECT_URL` (rôle propriétaire) sert aux migrations ; `DATABASE_URL` local
(simulation du rôle applicatif) aux vérifications.

## 5. Modifications effectuées dans le dépôt

| Fichier | Modification | Pourquoi |
|---|---|---|
| `package.json` | `build` : `prisma generate && next build` (migrate deploy retiré) | Les migrations ne s'exécutent plus depuis Vercel (§1-2) ; `db:deploy` reste disponible pour le VPS |
| `src/app/api/sante-db/route.ts` | **Nouveau** : sonde de santé protégée par `DB_HEALTH_TOKEN` | Test réel du lien Vercel → VPS après chaque redéploiement |
| `.env.example` | Section « Variante Vercel + VPS » | Documentation des variables, sans secret réel |
| `vps/db/01-postgresql.sh` | **Nouveau** | Installation PostgreSQL locale + rôles + permissions limitées |
| `vps/db/02-pgbouncer.sh` | **Nouveau** | PgBouncer TLS + vhost de validation du certificat + pare-feu non intrusif + hook de renouvellement |
| `vps/db/03-sauvegardes.sh` | **Nouveau** | Sauvegardes quotidiennes automatiques |
| `vps/db/04-tests.sh` | **Nouveau** | Tests de connexion/CRUD/permissions depuis l'extérieur |
| `ARCHITECTURE-VERCEL-VPS.md` | **Nouveau** (ce fichier) | Livrables de la mission |

Aucun fichier métier (composants, actions, services, schéma Prisma) n'a été modifié.

## 6. Procédure de déploiement

1. DNS : `db.ton-domaine.fr` → IP du VPS (type A).
2. VPS : exécuter `01-postgresql.sh`, puis `02-pgbouncer.sh`, puis `03-sauvegardes.sh`.
3. VPS : charger la structure SQL si la base est vide (§3), avec le rôle propriétaire.
4. VPS : lancer `04-tests.sh` **depuis votre poste** — étapes 1 à 4 doivent passer.
5. Vercel : renseigner les variables (§4), puis « Redeploy » (le build ne touche
   plus la base ; il ne peut donc plus échouer pour cause de base injoignable).
6. Vercel : tester la sonde (§10, test 5) et parcourir l'application.
7. Ancien Vercel/Supabase : tant que les tests ne passent pas, **ne supprimez
   rien** (Supabase garde vos données ; il reste utilisé pour le Storage des photos).

## 7. Sauvegarde et restauration

- **Automatique** : `pg_dump -Fc` quotidien à 03h30 dans `/var/backups/interglobe/`,
  purge au-delà de 28 jours (`03-sauvegardes.sh`).
- **Manuelle avant toute opération risquée** :
  `sudo -u postgres pg_dump -Fc -f /var/backups/interglobe/interglobe-manuel.dump interglobe`
- **Restauration — toujours sur une base jetable d'abord** :
  ```bash
  createdb -O interglobe interglobe_restauration
  pg_restore -d interglobe_restauration /var/backups/interglobe/interglobe-AAAA-MM-JJ.dump
  ```
  Vérifiez les données (comptes, grand livre équilibré dans `/admin`), puis
  seulement basculez. Ne restaurez jamais en écrasant la base en production sans
  sauvegarde préalable de l'état courant.

## 8. Maintenance

| Opération | Commande |
|---|---|
| Mettre à jour l'application | `git push` → Vercel redéploie automatiquement |
| Appliquer une nouvelle migration | VPS : `cd /opt/auto-car && git pull && npx prisma migrate deploy` (utilise `DIRECT_URL`, rôle propriétaire) |
| Statut de la base | `systemctl status postgresql pgbouncer` · `pm2` inchangé pour les autres sites |
| Journaux PgBouncer | `tail -f /var/log/postgresql/pgbouncer.log` |
| Vérifier la sonde | `curl "https://VOTRE-APP.vercel.app/api/sante-db?token=…"` |

## 9. Ce que la connexion directe ne couvre pas (limites assumées)

- **Pas de filtrage par IP source** : Vercel n'a pas d'IP sortantes fixes sur les
  plans standard. La porte 6432 est donc ouverte à Internet mais **chiffrée,
  authentifiée (SCRAM), limitée en connexions et cantonnée à un rôle sans DDL** —
  le même modèle que Supabase/Neon/RDS publics, avec PostgreSQL lui-même
  introuvable (5432 fermé, localhost uniquement).
- **Changement d'IP du VPS** : si LWS change l'IP, mettez à jour l'enregistrement
  DNS `db.…` ; le certificat TLS (par nom de domaine) continue de fonctionner.

## 10. Plan de tests et rapport (à exécuter — mission §6)

`vps/db/04-tests.sh` (depuis votre poste) couvre les tests 1-4 ; la sonde couvre
le test 5 ; les tests 6-8 se vérifient dans l'application déployée.

| # | Test | Commande / méthode | Résultat attendu | Statut |
|---|---|---|---|---|
| 1 | Connexion chiffrée Vercel ↔ VPS | `04-tests.sh` étape 1 (TLS + certificat vérifié) | `PostgreSQL 16…` affiché | ☐ à exécuter |
| 2 | Lecture | `04-tests.sh` étape 2 | nombre d'utilisateurs | ☐ à exécuter |
| 3 | Écriture / modification / suppression | `04-tests.sh` étape 3 (transaction annulée) | PASS, aucune donnée modifiée | ☐ à exécuter |
| 4 | Permissions limitées | `04-tests.sh` étape 4 | DDL refusé au rôle applicatif | ☐ à exécuter |
| 5 | Sonde applicative après redéploiement Vercel | `curl "https://…vercel.app/api/sante-db?token=…"` | `{"ok":true,…}` | ☐ à exécuter |
| 6 | Authentification utilisateurs | Connexion d'un compte réel sur le site Vercel | session créée, redirection OK | ☐ à exécuter |
| 7 | Gestion des erreurs réseau | Arrêter PgBouncer (`systemctl stop pgbouncer`) puis recharger la page | page d'erreur propre (digest), puis rétablie après `start` | ☐ à exécuter |
| 8 | Persistance après redéploiement | « Redeploy » dans Vercel puis refaire les tests 5-6 | identiques | ☐ à exécuter |
| + | Migrations Prisma | VPS : `npx prisma migrate deploy` | « already applied » (structure SQL) ou nouvelle migration appliquée | ☐ à exécuter |

**Validé côté code (par moi, en local) :** compilation TypeScript et build
Next.js après modification du `build` — voir les commits. **Non validé (et je ne
peux pas le faire depuis ici) :** tout ce qui touche votre VPS et votre Vercel —
d'où le tableau ci-dessus à compléter. Recopiez-moi les sorties des tests et je
econfirmerai chaque étape avec vous avant de considérer la mission terminée.
