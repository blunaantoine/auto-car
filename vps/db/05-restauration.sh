#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 5 : test de restauration d'une sauvegarde (SQLite) ───
#
# Prouve qu'une sauvegarde peut être restaurée : données ET fichiers (table
# StoredFile — photos de véhicules, preuves de dépôt), puisque tout est couvert
# par le même fichier de base sauvegardé quotidiennement.
#
# Exécution (root sur le VPS) :
#   bash 05-restauration.sh                 → copie fraîche temporaire + comparaison exacte
#   bash 05-restauration.sh /var/backups/interglobe/interglobe-2026-12-04.db.gz
#                                           → test d'une sauvegarde existante (comparaison indicative)
# Idempotent : la copie jetable est supprimée avant et après ; rien n'écrit
# dans la base en service.
set -euo pipefail

APP_ENV="${APP_ENV:-/opt/interglobe/app/.env}"
DB_DEFAULT="/var/local/interglobe/data/interglobe.db"
# Chemin SANS la partie requête (cf. 04-tests.sh) : motif [^?"]+ comme 03-sauvegardes.sh.
DB_FILE="${DB_FILE:-$(grep -oP 'DATABASE_URL="file:\K[^?"]+' "$APP_ENV" 2>/dev/null || echo "$DB_DEFAULT")}"
TEST_DB="${TEST_DB:-/tmp/interglobe_restauration_test.db}"
DEST="${DEST:-/var/backups/interglobe}"

command -v sqlite3 >/dev/null 2>&1 || apt-get install -y -qq sqlite3 >/dev/null
[ -f "$DB_FILE" ] || { echo "✗ Base SQLite introuvable : $DB_FILE"; exit 1; }

BACKUP="${1:-}"
compare="exacte"
if [ -z "$BACKUP" ]; then
  BACKUP="$(mktemp -t interglobe-test-restauration-XXXXXX.db)"
  echo "== Copie fraîche de la base en service → $BACKUP =="
  sqlite3 "$DB_FILE" ".backup '$BACKUP'"
else
  [ -f "$BACKUP" ] || { echo "Sauvegarde introuvable : $BACKUP"; exit 1; }
  case "$BACKUP" in
    *.gz) gunzip -c "$BACKUP" > "${BACKUP%.gz}.restaure" ; BACKUP="${BACKUP%.gz}.restaure" ;;
  esac
  compare="indicative (la sauvegarde peut être plus ancienne que la base)"
fi

rm -f "$TEST_DB" "$TEST_DB-wal" "$TEST_DB-shm"
echo "== Restauration de $BACKUP dans $TEST_DB (copie jetable) =="
sqlite3 "$BACKUP" ".backup '$TEST_DB'"

count() { sqlite3 "$TEST_DB" "SELECT count(*) FROM \"$1\";" 2>&1; }
live()  { sqlite3 "$DB_FILE" "SELECT count(*) FROM \"$1\";" 2>&1; }

echo "== Intégrité de la copie restaurée =="
integrity=$(sqlite3 "$TEST_DB" "PRAGMA integrity_check;" 2>&1)
[ "$integrity" = "ok" ] && echo "   → PASS : integrity_check = ok" || { echo "   → FAIL : integrity_check = $integrity"; exit 1; }

echo "== Équilibre du grand livre dans la copie =="
sum=$(sqlite3 "$TEST_DB" 'SELECT COALESCE(SUM("amount"), 0) FROM "LedgerEntry";')
[ "$sum" = "0" ] && echo "   → PASS : grand livre équilibré (somme = 0)" || { echo "   → FAIL : somme = $sum"; exit 1; }

echo "== Comparaison des comptages (base en service ↔ copie restaurée) — $compare =="
fail=0
for t in "User" "Operation" "Investment" "LedgerEntry" "LedgerTransaction" "StoredFile" "AuditLog" "DepositRequest" "WithdrawalRequest"; do
  a=$(live "$t"); b=$(count "$t")
  if [ "$a" = "$b" ]; then
    echo "   → PASS : $t = $b"
  elif [ "$compare" != "exacte" ] && [ "$b" -le "$a" ]; then
    echo "   → OK   : $t = $b (base en service : $a, plus récente)"
  else
    echo "   → FAIL : $t — en service $a ≠ restauré $b"; fail=1
  fi
done

rm -f "$TEST_DB" "$TEST_DB-wal" "$TEST_DB-shm"
[ "$compare" = "exacte" ] && rm -f "$BACKUP" && echo "  (copie jetable supprimée)"

echo
[ "$fail" = 0 ] && echo "✓ Test de restauration réussi : données ET fichiers sont couverts par la sauvegarde." || { echo "✗ Des comptages divergent — investiguer avant de considérer les sauvegardes fiables."; exit 1; }
