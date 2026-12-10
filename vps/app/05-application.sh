#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 5 : application Next.js + SQLite sur le VPS (pm2) ───
#
# Prépare et lance l'application en production : utilisateur système dédié,
# dossiers données/logs (les photos et preuves vivent DANS la base SQLite),
# code depuis GitHub, dépendances, INITIALISATION DE LA BASE SQLITE
# (structure + immuabilité + pays), build, pm2 avec démarrage automatique au
# reboot. L'application n'écoute QUE sur 127.0.0.1:3011 (le port 3000 est déjà
# occupé sur ce serveur) ; Nginx (étape 6) fait le relais HTTPS → 127.0.0.1:3011.
#
# La base SQLite vit dans /var/local/interglobe/data/ : PERSISTANTE, hors du
# dossier de l'application — une mise à jour du code ne l'efface jamais.
#
# Idempotent et non destructif : réexécutable sans risque, ne touche à rien
# d'autre sur le serveur. Au premier lancement, le script s'arrête NORMALEMENT
# pour demander la création du fichier .env — relancez-le ensuite.
#
# Exécution (root) :  bash 05-application.sh
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/interglobe/app}"
APP_USER="${APP_USER:-interglobe}"
APP_HOME="/home/${APP_USER}"
DATA_DIR="${DATA_DIR:-/var/local/interglobe/data}"
LOG_DIR="/var/log/interglobe"
PORT="${PORT:-3011}"
REPO_URL="${REPO_URL:-https://github.com/blunaantoine/auto-car.git}"
BRANCH="${BRANCH:-main}"
RUN_PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

[ "$(id -u)" -eq 0 ] || { echo "✗ À exécuter en root (sudo -i)."; exit 1; }
run_as_app() { sudo -u "$APP_USER" -H env PATH="$RUN_PATH" "$@"; }

echo "── 1/7 · utilisateur système « ${APP_USER} »"
# Créé AVANT toute vérification qui l'utilise (Node, git, pm2).
id -u "$APP_USER" >/dev/null 2>&1 || \
  useradd --system --user-group --create-home --home-dir "$APP_HOME" --shell /usr/sbin/nologin "$APP_USER"

echo "── 2/7 · Node.js accessible (root + utilisateur applicatif)"
command -v node >/dev/null 2>&1 || { echo "✗ Node introuvable pour root."; exit 1; }
if ! run_as_app node -v >/dev/null 2>&1; then
  echo "✗ Node n'est pas accessible à l'utilisateur « ${APP_USER} »."
  echo "  Installez Node 20 au niveau système puis relancez ce script :"
  echo "    curl -fsSL https://deb.nodesource.com/setup_20.x -o /tmp/nodesource-setup.sh && bash /tmp/nodesource-setup.sh && apt install -y nodejs"
  exit 1
fi
echo "   Node $(run_as_app node -v) · $(command -v node)"

echo "── 3/7 · pm2"
PM2_BIN="$(command -v pm2 || true)"
if [ -z "$PM2_BIN" ]; then
  npm install -g pm2@latest >/dev/null 2>&1
  PM2_BIN="$(command -v pm2)"
fi
[ -n "$PM2_BIN" ] || { echo "✗ Installation de pm2 impossible."; exit 1; }
echo "   pm2 $("$PM2_BIN" --version | tail -n1) ($PM2_BIN)"

echo "── 4/7 · dossiers données et logs"
mkdir -p "$DATA_DIR" "$LOG_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR" "$LOG_DIR"
chmod 750 "$DATA_DIR"

echo "── 5/7 · code source (branche ${BRANCH})"
if [ -d "${APP_DIR}/.git" ]; then
  run_as_app git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
  # .env et node_modules ne sont pas suivis par git : ils sont préservés.
  run_as_app git -C "$APP_DIR" reset --hard "origin/${BRANCH}"
else
  if [ -d "$APP_DIR" ] && [ -n "$(ls -A "$APP_DIR" 2>/dev/null)" ]; then
    echo "✗ ${APP_DIR} existe déjà sans dépôt git — vérifiez son contenu, videz-le puis relancez."
    exit 1
  fi
  mkdir -p "$APP_DIR"
  # Le dossier doit appartenir à l'utilisateur applicatif AVANT le clone.
  chown "$APP_USER:$APP_USER" "$APP_DIR"
  run_as_app git clone --depth 1 -b "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo "── 6/7 · fichier .env"
if ! run_as_app test -f "${APP_DIR}/.env"; then
  cat <<'MSG'

✗ /opt/interglobe/app/.env n'existe pas encore — c'est NORMAL au premier lancement.

  1) Générez une chaîne aléatoire (pour la sonde /api/sante-db) :
       openssl rand -hex 24

  2) Créez le fichier (une seule commande, collez le bloc d'une traite) :

       cat > /opt/interglobe/app/.env <<'EOF'
DATABASE_URL="file:/var/local/interglobe/data/interglobe.db?connection_limit=1"
DB_HEALTH_TOKEN="COLLEZ-ICI-LA-CHAINE-GENEREE"
EOF
       chmod 600 /opt/interglobe/app/.env
       chown interglobe:interglobe /opt/interglobe/app/.env

     • DATABASE_URL pointe vers la base SQLite PERSISTANTE (hors du dossier app).
     • connection_limit=1 sérialise l'accès : indispensable pour l'intégrité du grand livre.
     • Les photos et preuves sont stockées DANS la base (StoredFile) : aucune variable de stockage.
     • Plus aucun mot de passe PostgreSQL : tout est local.

  3) Relancez : bash 05-application.sh
MSG
  exit 1
fi
grep -q '^DATABASE_URL="file:' "${APP_DIR}/.env" || { echo "✗ DATABASE_URL doit pointer vers un fichier SQLite (file:...). Vérifiez le .env."; exit 1; }
# Chemin SANS la partie requête (?connection_limit=1 n'appartient pas au nom de fichier).
DB_FILE="$(grep -oP 'DATABASE_URL="file:\K[^"]+?' "${APP_DIR}/.env" 2>/dev/null || grep -oP 'DATABASE_URL="file:\K[^"]+' "${APP_DIR}/.env")"
DB_DIR="$(dirname "$DB_FILE")"
mkdir -p "$DB_DIR"
chown -R "$APP_USER:$APP_USER" "$DB_DIR"

echo "── 7/7 · dépendances, base SQLite, build, pm2"
run_as_app bash -c "cd '${APP_DIR}' && npm ci --no-audit --no-fund"

# Base SQLite AVANT le build : création UNIQUEMENT si le fichier n'existe pas
# (jamais de destruction), puis initialisation idempotente (WAL + triggers + pays).
command -v sqlite3 >/dev/null 2>&1 || apt-get install -y -qq sqlite3 >/dev/null
if [ ! -f "$DB_FILE" ]; then
  echo "   → première installation : création de la structure SQLite ($DB_FILE)"
  run_as_app sqlite3 "$DB_FILE" < "${APP_DIR}/prisma/sql/sqlite/01_structure.sql"
else
  echo "   → base existante conservée : $DB_FILE (aucune donnée touchée)"
fi
echo "   → initialisation idempotente (WAL + triggers d'immuabilité + pays)"
run_as_app bash -c "cd '${APP_DIR}' && npx tsx vps/app/init-sqlite.ts"

# Le build Next.js s'exécute une fois la base en place (prérequis du prérendu).
run_as_app bash -c "cd '${APP_DIR}' && npm run build"

if run_as_app "$PM2_BIN" describe interglobe >/dev/null 2>&1; then
  run_as_app "$PM2_BIN" reload "${APP_DIR}/vps/app/ecosystem.config.cjs" --update-env
else
  run_as_app "$PM2_BIN" start "${APP_DIR}/vps/app/ecosystem.config.cjs"
fi
run_as_app "$PM2_BIN" save
"$PM2_BIN" startup systemd -u "$APP_USER" --hp "$APP_HOME"

sleep 4
CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/" || true)"
echo
echo "✓ Application « interglobe » sous pm2 — 127.0.0.1:${PORT} · réponse locale : HTTP ${CODE:-?}"
echo "  Base     : $DB_FILE (persistante, sauvegardée par 03-sauvegardes.sh)"
echo "  Logs     : ${LOG_DIR}/app-out.log · ${LOG_DIR}/app-err.log"
echo "  Service  : systemctl status pm2-${APP_USER}"
echo "  Suite    : bash $(dirname "$0")/06-nginx-https.sh · bash ${APP_DIR}/vps/db/04-tests.sh"
