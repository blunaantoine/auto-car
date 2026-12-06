# Déploiement sur VPS LWS — application Next.js + SQLite locale

Ce guide décrit l'installation complète sur un VPS LWS : application Next.js exécutée
en continu sous pm2, base **SQLite** locale (fichier unique, WAL), reverse proxy Nginx
avec HTTPS. **Un seul serveur, aucune dépendance à Vercel, Supabase, PostgreSQL ou PgBouncer.**

## Architecture

```
Internet ──HTTPS──▶ Nginx (:443) ──▶ Next.js (pm2, 127.0.0.1:3011) ──▶ SQLite (/var/local/interglobe/data/interglobe.db)
                                         │
                                         └── photos : /var/local/interglobe/photos/ (public/private)
```

La base et les photos vivent **hors du dossier de l'application** : une mise à jour du
code (`git reset --hard`) ne les efface jamais. La sauvegarde quotidienne copie la base
dans `/var/backups/interglobe/` (rétention 28 jours).

Le port applicatif est **3011** (le port 3000 étant déjà occupé sur ce serveur) et le
pool de connexions SQLite est limité à une connexion (`connection_limit=1`) : toutes les
écritures sont sérialisées, condition de l'intégrité du grand livre.

## 1. Prérequis

- VPS LWS sous Debian 12/13 ou Ubuntu 22.04/24.04, accès root.
- Node.js 20 **au niveau système** (visible par tous les utilisateurs, pas seulement root) :

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x -o /tmp/nodesource-setup.sh
bash /tmp/nodesource-setup.sh && apt install -y nodejs git
```

- DNS : `interglobe.duckdns.org` (ou votre domaine) pointe vers l'IP publique du VPS.

## 2. Application (étape 5)

```bash
mkdir -p /opt/interglobe/bin && cd /opt/interglobe/bin
curl -fsSLO https://raw.githubusercontent.com/blunaantoine/auto-car/main/vps/app/05-application.sh
curl -fsSLO https://raw.githubusercontent.com/blunaantoine/auto-car/main/vps/app/06-nginx-https.sh
bash 05-application.sh
```

Au **premier lancement**, le script s'arrête normalement pour vous faire créer le `.env`.
Générez une chaîne aléatoire puis créez le fichier (collez le bloc d'une traite) :

```bash
openssl rand -hex 24
cat > /opt/interglobe/app/.env <<'EOF'
DATABASE_URL="file:/var/local/interglobe/data/interglobe.db?connection_limit=1"
PHOTOS_DIR="/var/local/interglobe/photos"
DB_HEALTH_TOKEN="COLLEZ-ICI-LA-CHAINE-GENEREE"
EOF
chmod 600 /opt/interglobe/app/.env
chown interglobe:interglobe /opt/interglobe/app/.env
```

Relancez : `bash 05-application.sh`. Le script crée la base SQLite au **premier**
démarrage uniquement (`prisma/sql/sqlite/01_structure.sql` : tables + contraintes CHECK
métier), puis applique de façon idempotente le WAL, les **triggers d'immuabilité** et les
**pays de départ** (`vps/app/init-sqlite.ts`). À chaque relance ultérieure, la base
existante est conservée telle quelle.

## 3. HTTPS (étape 6)

```bash
bash 06-nginx-https.sh
```

Crée le vhost Nginx et le certificat Let's Encrypt, renouvelé automatiquement.

## 4. Compte administrateur initial

Depuis `/opt/interglobe/app` (une seule fois ; le pays « TG » doit être actif) :

```bash
cd /opt/interglobe/app
sudo -u interglobe -H npx tsx vps/app/creer-superadmin.ts "vous@exemple.com" "Prénom" "Nom" "TG" 'MotDePasseFort12'
```

## 5. Sauvegardes (étape 3)

```bash
cd /opt/interglobe/bin
curl -fsSLO https://raw.githubusercontent.com/blunaantoine/auto-car/main/vps/db/03-sauvegardes.sh
bash 03-sauvegardes.sh
```

Sauvegarde quotidienne à 03h30 (copie cohérente via `sqlite3 .backup`, compression, purge
à 28 jours). La procédure de restauration s'affiche à l'installation.

## 6. Vérifications (étape 4)

```bash
cd /opt/interglobe/bin
curl -fsSLO https://raw.githubusercontent.com/blunaantoine/auto-car/main/vps/db/04-tests.sh
bash 04-tests.sh
```

Vérifie : application locale, sonde de santé `/api/sante-db`, intégrité de la base,
présence des triggers d'immuabilité, équilibre comptable du grand livre, pays de départ,
pm2 et démarrage automatique, page publique HTTPS.

## 7. Nettoyage de l'ancienne infrastructure PostgreSQL (si applicable)

```bash
cd /opt/interglobe/bin
curl -fsSLO https://raw.githubusercontent.com/blunaantoine/auto-car/main/vps/db/07-nettoyage-postgresql.sh
bash 07-nettoyage-postgresql.sh
```

Supprime la base `interglobe` et ses rôles, PgBouncer, le vhost et le certificat de
`interglobe-db.duckdns.org`. **Ne touche à aucune autre base, aucun autre site du serveur.**
Si d'autres bases PostgreSQL existent, le serveur PostgreSQL est laissé en place.

## 8. Mettre à jour l'application (sans toucher aux données)

```bash
bash /opt/interglobe/bin/05-application.sh
```

Le script récupère le nouveau code, reconstruit et recharge pm2 — la base SQLite et les
photos ne sont jamais effacées. Si le schéma Prisma a changé :

```bash
cd /opt/interglobe/app
sudo -u interglobe -H npx prisma db push --skip-generate
sudo -u interglobe -H npx tsx vps/app/init-sqlite.ts
```

(`db push` adapte les tables sans détruire les données ; les contraintes CHECK et les
triggers posés à l'installation sont préservés.)

## 9. Dépannage

| Symptôme | À vérifier |
|---|---|
| HTTP 502 | `pm2 list` vide → relancer `05-application.sh` ; logs : `/var/log/interglobe/app-err.log` |
| L'app répond mais la sonde échoue | `sqlite3 /var/local/interglobe/data/interglobe.db 'PRAGMA integrity_check;'` ; droits du fichier (`ls -l`, doit appartenir à `interglobe`) |
| Certificat refusé au renouvellement | DNS du domaine toujours pointé vers l'IP du VPS (`certbot renew --dry-run`) |
| « database is locked » | une seule instance applicative doit être en marche (`pm2 list` : 1 processus `interglobe`) |
| Après reboot | `systemctl status pm2-interglobe` (activé automatiquement par `05-application.sh`) |

## 10. Où sont les données

| Emplacement | Contenu |
|---|---|
| `/var/local/interglobe/data/interglobe.db` | base SQLite (+ `-wal` / `-shm` en mode WAL) |
| `/var/local/interglobe/photos/public/` | photos des véhicules |
| `/var/local/interglobe/photos/private/` | preuves de dépôt (privées) |
| `/var/log/interglobe/` | logs pm2 |
| `/var/backups/interglobe/` | sauvegardes quotidiennes |
| `/opt/interglobe/app/.env` | configuration (chmod 600) |
