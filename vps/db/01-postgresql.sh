#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 1 : PostgreSQL sur le VPS (écoute localhost UNIQUEMENT) ───
#
# Exécution (root sur le VPS) :
#   DB_PASS_APP='mot-de-passe-fort-app' DB_PASS_OWNER='mot-de-passe-fort-owner' \
#     bash 01-postgresql.sh
#
# Idempotent : réexécutable sans risque — aucune donnée n'est jamais détruite.
# Le rôle OWNER (migrations, exécutées uniquement depuis le VPS) et le rôle
# applicatif (utilisé par Vercel, via PgBouncer, droits limités) sont séparés.
set -euo pipefail

DB_NAME="${DB_NAME:-interglobe}"
DB_OWNER="${DB_OWNER:-interglobe}"       # propriétaire : DDL + migrations (localhost uniquement)
DB_APP="${DB_APP:-interglobe_app}"       # applicatif : lecture/écriture des données seulement
DB_PASS_APP="${DB_PASS_APP:?Définissez : DB_PASS_APP='...' bash 01-postgresql.sh}"
DB_PASS_OWNER="${DB_PASS_OWNER:-}"       # optionnel : (re)définit le mot de passe du propriétaire

export DEBIAN_FRONTEND=noninteractive
apt update -qq
apt install -y -qq postgresql postgresql-contrib curl ca-certificates gnupg lsb-release

# PostgreSQL 16 requis (le projet cible PostgreSQL 16 ; Ubuntu 22.04 livre la 14).
MAJOR="$(sudo -u postgres psql -Atc 'SHOW server_version;' 2>/dev/null | cut -d. -f1 || echo 0)"
if [ -z "$MAJOR" ] || [ "$MAJOR" -lt 16 ]; then
  echo "→ PostgreSQL $MAJOR détecté (< 16) : installation de PostgreSQL 16 via le dépôt PGDG…"
  curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    | gpg --dearmor --yes -o /usr/share/keyrings/pgdg.gpg
  echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] http://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list
  apt update -qq
  apt install -y -qq postgresql-16
  systemctl start postgresql@16-main 2>/dev/null || true
fi

PG_CONF="$(find /etc/postgresql -name postgresql.conf | sort | tail -1)"
PG_HBA="$(find /etc/postgresql -name pg_hba.conf | sort | tail -1)"
echo "→ Configuration : $PG_CONF"

# 1) PostgreSQL n'écoute QUE sur localhost — le port 5432 n'est JAMAIS exposé.
if ! grep -Eq '^listen_addresses\s*=' "$PG_CONF"; then
  echo "listen_addresses = 'localhost'" >> "$PG_CONF"
fi

# 2) Rôle applicatif : TLS + SCRAM obligatoires (sa connexion vient de PgBouncer en local).
if ! grep -q "hostssl ${DB_NAME} ${DB_APP}" "$PG_HBA"; then
  cat >> "$PG_HBA" <<EOF

# INTERGLOBE : rôle applicatif — TLS + SCRAM obligatoires (relais PgBouncer local)
hostssl ${DB_NAME} ${DB_APP} 127.0.0.1/32 scram-sha-256
EOF
fi

systemctl enable --now postgresql > /dev/null 2>&1 || true
systemctl restart postgresql

# 3) Création des rôles et de la base (si absents — ne modifie pas l'existant).
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${DB_OWNER}') THEN
    CREATE ROLE ${DB_OWNER} LOGIN PASSWORD '${DB_PASS_APP}';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${DB_APP}') THEN
    CREATE ROLE ${DB_APP} LOGIN PASSWORD '${DB_PASS_APP}';
  END IF;
END
\$\$;
SELECT 'CREATE DATABASE ${DB_NAME} OWNER ${DB_OWNER}'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${DB_NAME}')\gexec
SQL
if [ -n "$DB_PASS_OWNER" ]; then
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "ALTER ROLE ${DB_OWNER} LOGIN PASSWORD '${DB_PASS_OWNER}';"
fi

# 4) Permissions limitées du rôle applicatif : données seulement (aucun DDL).
sudo -u postgres psql -v ON_ERROR_STOP=1 -d "$DB_NAME" <<SQL
REVOKE ALL ON DATABASE ${DB_NAME} FROM PUBLIC;
GRANT CONNECT ON DATABASE ${DB_NAME} TO ${DB_OWNER};
GRANT CONNECT, TEMPORARY ON DATABASE ${DB_NAME} TO ${DB_APP};
GRANT USAGE ON SCHEMA public TO ${DB_APP};
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${DB_APP};
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${DB_APP};
ALTER DEFAULT PRIVILEGES FOR ROLE ${DB_OWNER} IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${DB_APP};
ALTER DEFAULT PRIVILEGES FOR ROLE ${DB_OWNER} IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO ${DB_APP};
SQL

echo "✓ PostgreSQL prêt : base ${DB_NAME} sur localhost uniquement (5432 fermé sur Internet)."
echo "  Rôles : ${DB_OWNER} (propriétaire — migrations depuis le VPS) · ${DB_APP} (applicatif limité — via PgBouncer)."
