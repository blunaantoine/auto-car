#!/usr/bin/env bash
# ─── INTERGLOBE · Nettoyage de l'ancienne infrastructure PostgreSQL (INTERGLOBE uniquement) ───
#
# Cette application tourne désormais sur SQLite (fichier local). Ce script retire :
#   - la base PostgreSQL « interglobe » et ses rôles (interglobe, interglobe_app) ;
#   - PgBouncer (inutile en local) ;
#   - le vhost Nginx et le certificat de « interglobe-db.duckdns.org » (relais Vercel obsolète).
#
# GARANTIES : aucune autre base, aucun autre site, aucun autre service n'est touché.
# Si d'autres bases PostgreSQL existent (autre projet), PostgreSQL est laissé en place.
#
# Exécution (root sur le VPS) :  bash 07-nettoyage-postgresql.sh
set -euo pipefail

APP_DOMAIN="interglobe.duckdns.org"      # domaine de l'application — NE JAMAIS Y TOUCHER
OLD_DOMAIN="interglobe-db.duckdns.org"   # domaine du relais de base — à supprimer
DB_NAME="interglobe"

[ "$(id -u)" -eq 0 ] || { echo "✗ À exécuter en root (sudo -i)."; exit 1; }

echo "── 1/5 · Inventaire des bases PostgreSQL"
databases=$(sudo -u postgres psql -Atc "SELECT datname FROM pg_database WHERE datname NOT IN ('postgres','template0','template1');" 2>/dev/null || true)
other=$(echo "$databases" | grep -vx "$DB_NAME" | grep -v '^$' || true)
if [ -n "$other" ]; then
  echo "  ⚠ AUTRES bases PostgreSQL présentes (non-INTERGLOBE) :"
  echo "$other" | sed 's/^/    · /'
  echo "  → PostgreSQL est laissé en place pour ces projets. Seule la base « $DB_NAME » sera retirée."
  keep_server=1
else
  keep_server=0
  echo "  Aucune autre base PostgreSQL : le serveur pourra être arrêté après suppression."
fi

if sudo -u postgres psql -Atc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}';" | grep -q 1; then
  echo
  echo "── 2/5 · Suppression de la base « ${DB_NAME} » et de ses rôles"
  echo "  Base contenant uniquement les données de démonstration INTERGLOBE (aucune donnée réelle)."
  read -r -p "  Confirmez la suppression ? Tapez SUPPRIMER : " answer
  [ "$answer" = "SUPPRIMER" ] || { echo "✗ Annulé."; exit 1; }
  sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DROP DATABASE IF EXISTS ${DB_NAME};
DROP ROLE IF EXISTS interglobe;
DROP ROLE IF EXISTS interglobe_app;
SQL
  echo "  → base et rôles supprimés."
else
  echo "── 2/5 · Base « ${DB_NAME} » absente (déjà supprimée) — rien à faire."
fi

echo "── 3/5 · Service PostgreSQL"
if [ "$keep_server" = 0 ]; then
  systemctl disable --now postgresql || true
  echo "  → PostgreSQL arrêté et désactivé (le paquet reste installé ; pour désinstaller :"
  echo "    apt purge -y 'postgresql*' pgdg-* && apt autoremove -y — à ne faire qu'après vérification qu'aucun autre projet n'en dépend)."
else
  echo "  → PostgreSQL laissé en marche (autres bases présentes)."
fi

echo "── 4/5 · PgBouncer"
systemctl disable --now pgbouncer 2>/dev/null || true
apt purge -y -qq pgbouncer >/dev/null 2>&1 || true
echo "  → PgBouncer arrêté et désinstallé (port 6432 fermé)."

echo "── 5/5 · Vhost Nginx et certificat « ${OLD_DOMAIN} »"
targets=$(grep -rl "${OLD_DOMAIN}" /etc/nginx/sites-enabled/ /etc/nginx/sites-available/ /etc/nginx/conf.d/ 2>/dev/null || true)
if [ -n "$targets" ]; then
  echo "  Fichiers Nginx concernés (contiennent ${OLD_DOMAIN}) :"
  echo "$targets" | sed 's/^/    · /'
  rm -f $targets
  echo "  → vhosts supprimés (le doublon « conflicting server name » disparaît)."
else
  echo "  → aucun vhost ${OLD_DOMAIN} trouvé."
fi
nginx -t && systemctl reload nginx && echo "  → Nginx rechargé proprement (les autres sites ne sont pas touchés)."
certbot delete --cert-name "${OLD_DOMAIN}" --non-interactive 2>/dev/null && \
  echo "  → certificat ${OLD_DOMAIN} supprimé de certbot." || \
  echo "  → certificat ${OLD_DOMAIN} absent de certbot (rien à faire)."

echo
echo "✓ Nettoyage terminé."
echo "  Reste à faire (manuel, facultatif) : supprimer le sous-domaine « interglobe-db »"
echo "  dans votre panneau DuckDNS. NE SUPPRIMEZ PAS « interglobe » : c'est celui de l'application."
echo "  Vérification finale : bash /opt/interglobe/app/vps/db/04-tests.sh"
