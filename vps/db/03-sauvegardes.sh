#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 3 : sauvegardes quotidiennes automatiques (SQLite) ───
#
# Exécution (root sur le VPS) :  bash 03-sauvegardes.sh
# Idempotent : installe la tâche cron, ne touche pas aux données.
set -euo pipefail

DEST="${DEST:-/var/backups/interglobe}"
# Chemin de la base lu dans le .env de l'application (variantes possibles).
APP_ENV="${APP_ENV:-/opt/interglobe/app/.env}"
DB_DEFAULT="/var/local/interglobe/data/interglobe.db"
DB_FILE="${DB_FILE:-$(grep -oP 'DATABASE_URL="file:\K[^?"]+' "$APP_ENV" 2>/dev/null || echo "$DB_DEFAULT")}"

[ "$(id -u)" -eq 0 ] || { echo "✗ À exécuter en root (sudo -i)."; exit 1; }
[ -f "$DB_FILE" ] || { echo "✗ Base SQLite introuvable : $DB_FILE"; exit 1; }

mkdir -p "$DEST" && chmod 700 "$DEST"

# Tâche cron quotidienne à 03h30 :
#   - sqlite3 ".backup" : copie cohérente de la base, même si l'application écrit ;
#   - compression gzip ; purge au-delà de 28 jours.
( crontab -l 2>/dev/null | grep -v 'interglobe-sauvegarde' || true
  cat <<CRON
30 3 * * * sqlite3 "${DB_FILE}" ".backup '/tmp/interglobe-sauvegarde.tmp'" && gzip -9 -c /tmp/interglobe-sauvegarde.tmp > ${DEST}/interglobe-\$(date +\%F).db.gz && rm -f /tmp/interglobe-sauvegarde.tmp && find ${DEST} -name '*.db.gz' -mtime +28 -delete # interglobe-sauvegarde
CRON
) | crontab -

echo "✓ Sauvegarde quotidienne à 03h30 dans ${DEST} (rétention 28 jours)."
echo "  Base sauvegardée : $DB_FILE"
echo "  Vérifier : crontab -l"
echo ""
echo "─ Restauration (JAMAIS en écrasement direct du fichier en service) :"
echo "  1) systemctl stop pm2-interglobe          # arrêt propre de l'application"
echo "  2) gunzip -c ${DEST}/interglobe-AAAA-MM-JJ.db.gz > ${DB_FILE}.restaure"
echo "  3) sqlite3 ${DB_FILE}.restaure 'PRAGMA integrity_check;'   # doit dire « ok »"
echo "  4) mv ${DB_FILE}.restaure ${DB_FILE} && rm -f ${DB_FILE}-wal ${DB_FILE}-shm"
echo "  5) systemctl start pm2-interglobe"
echo ""
echo "─ Test immédiat (sans attendre 03h30) :"
echo "  sqlite3 \"${DB_FILE}\" \".backup '/tmp/essai-backup'\" && ls -lh /tmp/essai-backup"
