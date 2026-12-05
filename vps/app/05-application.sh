#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 5 : application Next.js sur le VPS (pm2) ───────────
#
# Prépare et lance l'application en production : utilisateur système dédié,
# dossiers photos/logs, code depuis GitHub, dépendances, build, pm2 avec
# démarrage automatique au reboot. L'application n'écoute QUE sur
# 127.0.0.1:3011 (le port 3000 est déjà occupé sur ce serveur) ; Nginx
# (étape 6) fera le relais HTTPS → 127.0.0.1:3011.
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
PHOTOS_DIR="${PHOTOS_DIR:-/var/local/interglobe/photos}"
LOG_DIR="/var/log/interglobe"
PORT="${PORT:-3011}"
REPO_URL="${REPO_URL:-https://github.com/blunaantoine/auto-car.git}"
BRANCH="${BRANCH:-main}"
RUN_PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

[ "$(id -u)" -eq 0 ] || { echo "✗ À exécuter en root (sudo -i)."; exit 1; }
run_as_app() { sudo -u "$APP_USER" -H env PATH="$RUN_PATH" "$@"; }

echo "── 1/7 · Node.js accessible par l'utilisateur applicatif"
command -v node >/dev/null 2>&1 || { echo "✗ Node introuvable pour root."; exit 1; }
if ! run_as_app node -v >/dev/null 2>&1; then
  echo "✗ Node n'est pas accessible à l'utilisateur « ${APP_USER} » (installation nvm réservée à root ?)."
  echo "  Installez Node 20 au niveau système puis relancez ce script :"
  echo "    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt install -y nodejs"
  exit 1
fi
echo "   Node $(run_as_app node -v) · $(command -v node)"

echo "── 2/7 · pm2"
PM2_BIN="$(command -v pm2 || true)"
if [ -z "$PM2_BIN" ]; then
  npm install -g pm2@latest >/dev/null 2>&1
  PM2_BIN="$(command -v pm2)"
fi
[ -n "$PM2_BIN" ] || { echo "✗ Installation de pm2 impossible."; exit 1; }
echo "   pm2 $("$PM2_BIN" --version | tail -n1) ($PM2_BIN)"

echo "── 3/7 · utilisateur système « ${APP_USER} »"
id -u "$APP_USER" >/dev/null 2>&1 || \
  useradd --system --user-group --create-home --home-dir "$APP_HOME" --shell /usr/sbin/nologin "$APP_USER"

echo "── 4/7 · dossiers photos et logs"
mkdir -p "${PHOTOS_DIR}/public" "${PHOTOS_DIR}/private" "$LOG_DIR"
chown -R "$APP_USER:$APP_USER" "$PHOTOS_DIR" "$LOG_DIR"
chmod 700 "${PHOTOS_DIR}/private"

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
  run_as_app git clone --depth 1 -b "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo "── 6/7 · fichier .env"
if ! run_as_app test -f "${APP_DIR}/.env"; then
  cat <<'MSG'

✗ /opt/interglobe/app/.env n'existe pas encore — c'est NORMAL au premier lancement.

  1) Générez une chaîne aléatoire (pour la sonde /api/sante-db) :
       openssl rand -hex 24

  2) Créez le fichier — remplacez MOT_DE_PASSE par le mot de passe du rôle
     « interglobe » choisi lors du script 01-postgresql.sh, et collez la
     chaîne générée ci-dessus :

       cat > /opt/interglobe/app/.env <<'EOF'
DATABASE_URL="postgresql://interglobe:MOT_DE_PASSE@127.0.0.1:5432/interglobe"
DIRECT_URL="postgresql://interglobe:MOT_DE_PASSE@127.0.0.1:5432/interglobe"
PHOTOS_DIR="/var/local/interglobe/photos"
DB_HEALTH_TOKEN="COLLEZ-ICI-LA-CHAINE-GENEREE"
EOF
       chmod 600 /opt/interglobe/app/.env
       chown interglobe:interglobe /opt/interglobe/app/.env

  3) Relancez : bash 05-application.sh
MSG
  exit 1
fi
grep -q '^DATABASE_URL="postgresql://' "${APP_DIR}/.env" || { echo "✗ DATABASE_URL manquant dans .env."; exit 1; }
grep -q '^PHOTOS_DIR=' "${APP_DIR}/.env" || { echo "✗ PHOTOS_DIR manquant dans .env."; exit 1; }

echo "── 7/7 · dépendances, build, pm2"
run_as_app bash -c "cd '${APP_DIR}' && npm ci --no-audit --no-fund && npm run build"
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
echo "  Logs    : ${LOG_DIR}/app-out.log · ${LOG_DIR}/app-err.log"
echo "  Service : systemctl status pm2-${APP_USER}"
echo "  Suite   : bash $(dirname "$0")/06-nginx-https.sh"
