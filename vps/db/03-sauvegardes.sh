#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 3 : sauvegardes quotidiennes automatiques ───
#
# Exécution (root sur le VPS) :  bash 03-sauvegardes.sh
# Idempotent : remplace la sauvegarde précédente sans toucher aux données.
set -euo pipefail

DB_NAME="${DB_NAME:-interglobe}"
DEST="${DEST:-/var/backups/interglobe}"

mkdir -p "$DEST" && chmod 700 "$DEST"

# Tâche cron quotidienne à 03h30 : dump binaire compressé + purge > 28 jours.
( crontab -l 2>/dev/null | grep -v 'interglobe-sauvegarde' || true
  echo "30 3 * * * sudo -u postgres pg_dump -Fc -f ${DEST}/${DB_NAME}-\$(date +\%F).dump ${DB_NAME} && find ${DEST} -name '*.dump' -mtime +28 -delete # interglobe-sauvegarde"
) | crontab -

echo "✓ Sauvegarde quotidienne à 03h30 dans ${DEST} (rétention 28 jours)."
echo "  Prochaines sauvegardes : crontab -l"
echo ""
echo "─ Restauration (sur une base jetable, JAMAIS en écrasement direct) :"
echo "  createdb -O interglobe interglobe_restauration_test"
echo "  pg_restore -d interglobe_restauration_test ${DEST}/${DB_NAME}-AAAA-MM-JJ.dump"
