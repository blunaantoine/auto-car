# Déploiement sur VPS LWS — base de données en SQL pur

Ce guide décrit l'installation complète sur un VPS LWS (Debian/Ubuntu) : PostgreSQL
en local, application Next.js exécutée en continu, reverse proxy Nginx avec HTTPS.
**Plus de Supabase ni de Vercel : tout tourne sur votre serveur.**

La base est créée **en SQL pur** avec les deux fichiers du dépôt :

| Fichier | Rôle | Obligatoire ? |
|---|---|---|
| `prisma/sql/01_structure.sql` | Tables, index, triggers d'immuabilité du grand livre, enregistrement des migrations dans `_prisma_migrations` | **Oui** |
| `prisma/sql/02_seed_demo.sql` | Données de démonstration (comptes, opérations, agents, dépôt en attente) | Non — démo uniquement |

## 1. Prérequis

- VPS LWS sous **Ubuntu 22.04/24.04** ou **Debian 12/13**, accès SSH root ou sudo.
- Un nom de domaine pointant vers l'IP du VPS (pour le certificat HTTPS).
- PostgreSQL **16 ou 17** (le projet cible PostgreSQL 16).

## 2. Installer PostgreSQL et créer la base

```bash
sudo apt update && sudo apt install -y postgresql
```

Créer le rôle et la base (choisissez un mot de passe fort) :

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE interglobe LOGIN PASSWORD 'MOT_DE_PASSE_FORT_ICI';
CREATE DATABASE interglobe OWNER interglobe;
SQL
```

PostgreSQL n'écoute que sur `localhost` par défaut : **rien à exposer**, c'est la
configuration la plus sûre. Le pare-feu du VPS (LWS ou `ufw`) n'ouvre que SSH,
80 et 443 — jamais le port 5432.

## 3. Créer la base — deux méthodes

### Méthode A : SQL pur (recommandée sur le VPS)

```bash
sudo apt install -y git
git clone https://github.com/blunaantoine/auto-car.git
cd auto-car
git checkout claude/dazzling-turing-1e4qaa   # branche de travail

psql "postgresql://interglobe:MOT_DE_PASSE@localhost:5432/interglobe" \
     -1 -v ON_ERROR_STOP=1 -f prisma/sql/01_structure.sql
```

Données de démonstration (facultatif — seulement pour tester) :

```bash
psql "postgresql://interglobe:MOT_DE_PASSE@localhost:5432/interglobe" \
     -1 -v ON_ERROR_STOP=1 -f prisma/sql/02_seed_demo.sql
```

Deux points importants :

- **`-1` (une seule transaction) est indispensable** pour le seed : le grand livre
  impose des transactions équilibrées par trigger, vérifié à la fin de la transaction.
- `01_structure.sql` inclut les migrations **via `\ir` vers `prisma/migrations/…`** :
  exécutez-le depuis le dépôt cloné (chemins relatifs), et ne supprimez pas ce dossier.
- Les migrations sont enregistrées avec leurs checksums officiels : les
  `prisma migrate deploy` suivants (dont celui du build) ne réappliqueront rien.

### Base de production sans données de démonstration

Si vous ne chargez que `01_structure.sql`, ajoutez les pays puis le premier compte
SUPER_ADMIN (l'inscription publique ne crée que des investisseurs) :

```sql
-- Pays (source d'inscription et des agents)
INSERT INTO "Country" (code, name, flag, "dialCode", currency, timezone, active, "createdAt", "updatedAt") VALUES
  ('TG', 'Togo', '🇹🇬', '+228', 'XOF', 'Africa/Lome', true, now(), now()),
  ('BJ', 'Bénin', '🇧🇯', '+229', 'XOF', 'Africa/Porto-Novo', true, now(), now()),
  ('CI', 'Côte d''Ivoire', '🇨🇮', '+225', 'XOF', 'Africa/Abidjan', true, now(), now()),
  ('SN', 'Sénégal', '🇸🇳', '+221', 'XOF', 'Africa/Dakar', true, now(), now()),
  ('BF', 'Burkina Faso', '🇧🇫', '+226', 'XOF', 'Africa/Ouagadougou', true, now(), now()),
  ('GH', 'Ghana', '🇬🇭', '+233', 'GHS', 'Africa/Accra', true, now(), now()),
  ('CM', 'Cameroun', '🇨🇲', '+237', 'XAF', 'Africa/Douala', true, now(), now()),
  ('FR', 'France', '🇫🇷', '+33', 'EUR', 'Europe/Paris', false, now(), now());
```

Générer le hash du mot de passe (depuis le dossier du dépôt, `bcryptjs` y est installé) :

```bash
npm ci && node -e "console.log(require('bcryptjs').hashSync('VOTRE-MOT-DE-PASSE-FORT', 12))"
```

Puis insérer le compte et son portefeuille :

```sql
INSERT INTO "User" (id, email, "firstName", "lastName", "passwordHash", "countryCode",
                    city, role, status, "emailVerifiedAt", "createdAt", "updatedAt")
VALUES ('usr_admin01', 'admin@votre-domaine.fr', 'Prénom', 'Nom', '<HASH_BCRYPT>',
        'TG', 'Lomé', 'SUPER_ADMIN', 'ACTIVE', now(), now(), now());

INSERT INTO "LedgerAccount" (id, type, code, "userId", currency, "createdAt")
VALUES ('acct_admin01', 'USER_WALLET', 'WALLET:usr_admin01', 'usr_admin01', 'XOF', now());
```

### Méthode B : via Prisma (équivalente)

```bash
npx prisma migrate deploy   # avec DATABASE_URL et DIRECT_URL du VPS (cf. .env plus bas)
```

`npm run db:seed` est **refusé quand `NODE_ENV=production`** (garde-fou du code) :
sur le VPS, utilisez le dump SQL `02_seed_demo.sql` pour charger la démonstration.

## 4. Installer Node.js et l'application

```bash
# Node.js 20 LTS (NodeSource)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # v20.x
```

Fichier `.env` à la racine du dépôt :

```bash
cp .env.example .env && nano .env
```

```
# VPS : les deux variables valent la même URL locale (pas de pooler pgbouncer)
DATABASE_URL="postgresql://interglobe:MOT_DE_PASSE@localhost:5432/interglobe"
DIRECT_URL="postgresql://interglobe:MOT_DE_PASSE@localhost:5432/interglobe"
# Fichiers (photos, preuves) : stockés dans la base elle-même (table StoredFile)
# — aucune variable de stockage, aucun dossier à créer, tout est sauvegardé par pg_dump.
```

Compiler :

```bash
npm ci
npm run build   # prisma generate && next build
```

Le build ne contient pas `prisma migrate deploy` (les migrations se font à part,
ci-dessous) : il peut donc tourner même si PostgreSQL est momentanément arrêté.

Migrations (rôle propriétaire, en localhost) :

```bash
npx prisma migrate deploy
# ou, sur une base encore vide : psql -1 -v ON_ERROR_STOP=1 -d interglobe -f prisma/sql/01_structure.sql
```

## 5. Exécuter en continu (pm2)

```bash
sudo npm install -g pm2
pm2 start npm --name interglobe -- start
pm2 save
pm2 startup   # exécuter la commande affichée : redémarrage automatique après reboot
pm2 logs interglobe   # journal en continu (Ctrl+C pour sortir)
```

L'application écoute sur `127.0.0.1:3000`.

## 6. Nginx + HTTPS

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo nano /etc/nginx/sites-available/interglobe
```

```nginx
server {
    listen 80;
    server_name votre-domaine.fr;
    client_max_body_size 6M;   # photos/preuves jusqu'à 4 Mo

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/interglobe /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d votre-domaine.fr   # HTTPS + renouvellement automatique
```

## 7. Après le premier lancement

- **Changer immédiatement les mots de passe de démonstration** si vous avez chargé
  `02_seed_demo.sql` (mot de passe commun `Demo2026interglobe`), puis suspendre ou
  supprimer les comptes de démo une fois vos vrais comptes créés (back-office
  `/admin/utilisateurs`).
- Vérifier `/admin` : journal d'audit rempli, grand livre équilibré.
- Un dépôt d'agents réel exige des agents actifs : créer les agents dans
  `/admin/agents` (pages CDC §9–12).

## 8. Sauvegardes quotidiennes

```bash
sudo mkdir -p /var/backups/interglobe
sudo crontab -e
```

```
0 3 * * * sudo -u postgres pg_dump -Fc -f /var/backups/interglobe/interglobe-$(date +\%F).dump interglobe
0 4 * * 0 find /var/backups/interglobe -name '*.dump' -mtime +28 -delete
```

Test de restauration à faire une fois (sur une base jetable) :

```bash
createdb -O interglobe interglobe_test_restore
pg_restore -d interglobe_test_restore /var/backups/interglobe/interglobe-AAAA-MM-JJ.dump
```

## 9. Mettre à jour l'application

```bash
cd /chemin/vers/auto-car
git pull
npm ci
npx prisma migrate deploy   # les nouvelles migrations (rôle propriétaire)
npm run build
pm2 restart interglobe
```

## 10. Dépannage rapide

| Symptôme | À vérifier |
|---|---|
| Page « erreur serveur » | `pm2 logs interglobe` — souvent `DATABASE_URL` incorrect ou PostgreSQL arrêté (`systemctl status postgresql`) |
| `psql: error: authentication failed` | Mot de passe du rôle dans la chaîne de connexion / `.env` |
| Upload de photo refusé | Base injoignable (`systemctl status postgresql`) ; au-delà de 4 Mo ou d'un format non image (JPEG/PNG/WebP), c'est un refus volontaire |
| Migrations qui s'appliquent au build | Normal : seulement les **nouvelles** (`_prisma_migrations` conservé) |
| Site inaccessible | `nginx -t`, statut du site (`sites-enabled`), certificat (`certbot renew --dry-run`) |
