#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 4 : tests de connexion — À EXÉCUTER DEPUIS VOTRE POSTE ───
#
# Simule exactement ce que fera Vercel : connexion TLS distante + CRUD complet.
# Ne l'exécutez PAS sur le VPS lui-même (il faut tester depuis l'extérieur).
# Prérequis : psql installé sur votre poste (ou depuis n'importe quelle machine
# extérieure disposant du client PostgreSQL).
#
# Exécution :
#   DB_HOST='db.ton-domaine.fr' DB_PASS_APP='mot-de-passe-app' bash 04-tests.sh
set -uo pipefail

DB_HOST="${DB_HOST:?DB_HOST='db.ton-domaine.fr' bash 04-tests.sh}"
DB_NAME="${DB_NAME:-interglobe}"
DB_APP="${DB_APP:-interglobe_app}"
DB_PASS_APP="${DB_PASS_APP:?DB_PASS_APP='...' requis}"
URL="postgresql://${DB_APP}:${DB_PASS_APP}@${DB_HOST}:6432/${DB_NAME}?sslmode=verify-full"

echo "== 1. Connexion distante chiffrée (certificat TLS + nom d'hôte vérifiés) =="
if psql "$URL" -Atc "SELECT version();" 2>&1 | head -1; then
  echo "   → PASS"
else
  echo "   → FAIL : vérifiez le DNS, le port 6432 ouvert et le mot de passe."
  exit 1
fi

echo "== 2. Lecture des données =="
psql "$URL" -Atc 'SELECT count(*) AS utilisateurs FROM "User";' \
  && echo "   → PASS" || echo "   → FAIL"

echo "== 3. Écriture / modification / suppression (transaction annulée : aucune donnée modifiée) =="
psql "$URL" -v ON_ERROR_STOP=1 <<'SQL' \
  && echo "   → PASS" || echo "   → FAIL"
BEGIN;
CREATE TEMP TABLE test_vercel (id serial, valeur text);
INSERT INTO test_vercel (valeur) VALUES ('essai');
UPDATE test_vercel SET valeur = 'modifie' WHERE id = 1;
DELETE FROM test_vercel WHERE id = 1;
ROLLBACK;
SQL

echo "== 4. Structure (DDL) refusée au rôle applicatif — comportement attendu : ERREUR =="
if psql "$URL" -Atc "CREATE TABLE essai_ddl_interdit (id int);" 2>&1 | grep -qi "permission denied\|must be owner"; then
  echo "   → PASS (le rôle limité ne peut pas altérer la structure)"
else
  echo "   → ATTENTION : le DDL est passé ! Vérifiez les permissions (étape 1)."
fi

echo "== 5. Fichiers stockés dans la base (table StoredFile : photos, preuves) =="
if psql "$URL" -Atc 'SELECT count(*) FROM "StoredFile";' 2>&1; then
  echo "   → PASS (lecture des fichiers par le rôle applicatif)"
else
  echo "   → FAIL : la migration 20261204120000_files_in_db n'est pas appliquée ?"
fi

echo "== 6. Sonde applicative Vercel (après déploiement de l'application) =="
echo "   curl 'https://VOTRE-APP.vercel.app/api/sante-db?token=VALEUR-DE-DB_HEALTH_TOKEN'"
echo "   Réponse attendue : {\"ok\":true,\"latenceMs\":...,\"postgresql\":\"PostgreSQL 16…\"}"
echo "   Photos publiques : curl -I 'https://VOTRE-APP.vercel.app/api/photos/operations/<id>/<fichier>.jpg'"
echo "   → Content-Type: image/jpeg, Cache-Control: public, max-age=31536000, immutable"
echo "   Test complet de restauration (sauvegardes) : bash vps/db/05-restauration.sh"
echo ""
echo "Rapport : recopiez ces résultats dans ARCHITECTURE-VERCEL-VPS.md §10 (rapport de tests)."
