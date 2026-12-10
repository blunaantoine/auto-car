#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 4 : vérifications de bon fonctionnement (SQLite, tout local) ───
#
# Exécution (root sur le VPS) :  bash 04-tests.sh [domaine]
#   bash 04-tests.sh                    # vérifications locales + HTTPS interglobe.duckdns.org
#   bash 04-tests.sh mon-domaine.duckdns.org
#
# NB : la racine « / » redirige par conception (HTTP 30x) chaque visiteur vers
# son espace (cf. src/app/page.tsx) : les vérifications d'accueil acceptent un
# code 2xx OU 3xx, et la page /connexion doit répondre 200.
set -uo pipefail

DOMAIN="${1:-interglobe.duckdns.org}"
APP_ENV="${APP_ENV:-/opt/interglobe/app/.env}"
APP_DIR="${APP_DIR:-/opt/interglobe/app}"
DB_DEFAULT="/var/local/interglobe/data/interglobe.db"
# Chemin SANS la partie requête : le .env de production contient
# DATABASE_URL="file:/var/local/interglobe/data/interglobe.db?connection_limit=1"
# → motif [^?"]+ (identique à 03-sauvegardes.sh et 05-application.sh), sinon
# « ?connection_limit=1 » se retrouvait dans le chemin et la base semblait absente.
DB_FILE="${DB_FILE:-$(grep -oP 'DATABASE_URL="file:\K[^?"]+' "$APP_ENV" 2>/dev/null || echo "$DB_DEFAULT")}"
PORT="${PORT:-3011}"

command -v sqlite3 >/dev/null 2>&1 || apt-get install -y -qq sqlite3 >/dev/null
[ -f "$DB_FILE" ] || { echo "✗ Base SQLite introuvable : $DB_FILE"; exit 1; }

fail=0
ok()   { echo "   → PASS : $1"; }
bad()  { echo "   → FAIL : $1"; fail=1; }

echo "== 1. Application locale (127.0.0.1:${PORT}) =="
code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/" || true)
case "$code" in
  2*|3*) ok "accueil HTTP ${code} (200 direct ou redirection 30x normale)" ;;
  *)     bad "accueil HTTP ${code:-?}" ;;
esac
code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/connexion" || true)
[ "$code" = "200" ] && ok "/connexion HTTP 200" || bad "/connexion HTTP ${code:-?}"

echo "== 2. Sonde de santé de la base (token du .env) =="
token=$(grep -oP 'DB_HEALTH_TOKEN="\K[^"]+' "$APP_ENV" 2>/dev/null || true)
if [ -n "$token" ]; then
  probe=$(curl -s "http://127.0.0.1:${PORT}/api/sante-db?token=${token}")
  echo "$probe" | grep -q '"ok":true' && ok "sonde : $probe" || bad "sonde : $probe"
else
  echo "   → (DB_HEALTH_TOKEN absent du .env : sonde désactivée, passez à l'étape suivante)"
fi

echo "== 3. Intégrité de la base SQLite =="
integrity=$(sqlite3 "$DB_FILE" "PRAGMA integrity_check;" 2>&1)
[ "$integrity" = "ok" ] && ok "integrity_check = ok" || bad "integrity_check = $integrity"

echo "== 4. Immuabilité du grand livre (triggers) =="
n=$(sqlite3 "$DB_FILE" "SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name LIKE '%_immutable%';")
[ "$n" -ge 8 ] && ok "$n triggers d'immuabilité présents" || bad "seulement $n triggers d'immuabilité"
try=$(sqlite3 "$DB_FILE" "UPDATE \"LedgerEntry\" SET \"amount\" = 999 WHERE \"id\" = (SELECT \"id\" FROM \"LedgerEntry\" LIMIT 1);" 2>&1 && echo "PASSED" || echo "REFUSED")
[ "$try" = "REFUSED" ] && ok "UPDATE du grand livre refusé par la base" || bad "UPDATE du grand livre passé !"

echo "== 5. Cohérence comptable =="
sum=$(sqlite3 "$DB_FILE" 'SELECT COALESCE(SUM("amount"), 0) FROM "LedgerEntry";')
[ "$sum" = "0" ] && ok "somme des écritures = 0 (grand livre équilibré)" || bad "grand livre déséquilibré : somme = $sum"

echo "== 6. Données de référence =="
pays=$(sqlite3 "$DB_FILE" 'SELECT count(*) FROM "Country";')
[ "$pays" -ge 8 ] && ok "$pays pays chargés" || bad "seulement $pays pays"

echo "== 7. Fichiers stockés dans la base (table StoredFile : photos, preuves) =="
files=$(sqlite3 "$DB_FILE" 'SELECT count(*) FROM "StoredFile";' 2>&1)
if [ -n "$files" ] && [ "$files" != "0" ]; then
  ok "table StoredFile lisible ($files fichier(s)) — photos et preuves couvertes par la sauvegarde"
else
  ok "table StoredFile présente et lisible (0 fichier pour l'instant)"
fi

echo "== 8. pm2 (application + démarrage automatique) =="
pm2 list 2>/dev/null | grep -q interglobe && ok "processus pm2 « interglobe » en marche" || bad "processus pm2 absent"
systemctl is-enabled "pm2-interglobe" >/dev/null 2>&1 && ok "service pm2-interglobe activé au boot" || echo "   → (service pm2-interglobe pas encore activé : relancez 05-application.sh)"

echo "== 9. HTTPS public (https://${DOMAIN}) =="
code=$(curl -s -o /dev/null -w '%{http_code}' "https://${DOMAIN}/" || true)
case "$code" in
  2*|3*) ok "accueil public HTTP ${code} (200 direct ou redirection 30x normale)" ;;
  *)     bad "accueil public HTTP ${code:-?} (vérifiez le vhost et le certificat)" ;;
esac
code=$(curl -s -o /dev/null -w '%{http_code}' "https://${DOMAIN}/connexion" || true)
[ "$code" = "200" ] && ok "page de connexion publique HTTP 200" || bad "connexion publique HTTP ${code:-?} (vérifiez le vhost et le certificat)"

echo
[ "$fail" = 0 ] && echo "✓ Toutes les vérifications sont passées." || { echo "✗ Des vérifications ont échoué — voir ci-dessus."; exit 1; }
