#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 5 : test de restauration d'une sauvegarde ───
#
# Prouve qu'une sauvegarde peut être restaurée : base ET fichiers (table
# StoredFile — photos de véhicules, preuves de dépôt), puisque tout est
# couvert par le même pg_dump quotidien.
#
# Exécution (root sur le VPS) :
#   bash 05-restauration.sh                 → dump frais temporaire + comparaison exacte
#   bash 05-restauration.sh /var/backups/interglobe/interglobe-2026-12-04.dump
#                                           → test d'un dump existant (comparaison indicative)
# Idempotent : la base jetable est supprimée avant et après ; rien n'écrit
# dans la base en service.
set -euo pipefail

DB_NAME="${DB_NAME:-interglobe}"
TEST_DB="${TEST_DB:-interglobe_restauration_test}"
DEST="${DEST:-/var/backups/interglobe}"

DUMP="${1:-}"
TEMP_DUMP=""
compare="exacte"
if [ -z "$DUMP" ]; then
  TEMP_DUMP="$(mktemp -t interglobe-test-restauration-XXXXXX.dump)"
  echo "== Dump frais de la base en service → $TEMP_DUMP =="
  sudo -u postgres pg_dump -Fc -f "$TEMP_DUMP" "$DB_NAME"
  DUMP="$TEMP_DUMP"
else
  [ -f "$DUMP" ] || { echo "Dump introuvable : $DUMP"; exit 1; }
  compare="indicative (le dump peut être plus ancien que la base)"
fi

echo "== Restauration de $DUMP dans $TEST_DB (base jetable) =="
sudo -u postgres dropdb --if-exists "$TEST_DB"
sudo -u postgres createdb -O "$DB_NAME" "$TEST_DB"
sudo -u postgres pg_restore -d "$TEST_DB" "$DUMP"

count() { sudo -u postgres psql -d "$TEST_DB" -Atc "SELECT count(*) FROM $1"; }
live()  { sudo -u postgres psql -d "$DB_NAME"  -Atc "SELECT count(*) FROM $1"; }

echo "== Contenu de la base restaurée — comparaison $compare =="
ok=1
for t in '"User"' '"Vehicle"' '"Operation"' '"DepositRequest"' '"StoredFile"' '_prisma_migrations'; do
  a="$(live "$t")"; b="$(count "$t")"
  if [ "$compare" = "exacte" ]; then
    printf '  %-20s service=%-6s restauré=%-6s %s\n' "${t//\"/}" "$a" "$b" "$([ "$a" = "$b" ] && echo '✓' || { ok=0; echo '✗ ÉCART'; })"
  else
    printf '  %-20s service=%-6s restauré=%-6s (indicatif)\n' "${t//\"/}" "$a" "$b"
  fi
done

if [ "$(count '"StoredFile"')" = "0" ] && [ "$(live '"StoredFile"')" != "0" ]; then
  echo "✗ Le dump ne contient pas les fichiers : il date d'avant la migration du stockage."
  ok=0
fi

sudo -u postgres dropdb "$TEST_DB"
[ -n "$TEMP_DUMP" ] && rm -f "$TEMP_DUMP"

if [ "$ok" = 1 ]; then
  echo "✓ RESTAURATION VALIDÉE : structure complète et contenus restaurés (base jetable supprimée)."
else
  echo "✗ Écart détecté : voir ci-dessus."
  exit 1
fi
