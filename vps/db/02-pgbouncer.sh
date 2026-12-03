#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 2 : PgBouncer — porte TLS de la base, port 6432 ───
#
# Vercel se connecte ICI (chiffré, authentifié SCRAM) ; PgBouncer relaie vers
# PostgreSQL en localhost. Le port 5432 reste fermé : seule cette porte 6432
# est ouverte dans le pare-feu, avec TLS obligatoire.
#
# Prérequis :
#   - étape 1 exécutée (01-postgresql.sh) ;
#   - enregistrement DNS : sous-domaine de la base → IP du VPS (ex. db.mondomaine.fr).
# Exécution (root sur le VPS) :
#   DB_PASS_APP='...' DB_DOMAIN='db.ton-domaine.fr' CERT_EMAIL='vous@ton-domaine.fr' bash 02-pgbouncer.sh
set -euo pipefail

DB_NAME="${DB_NAME:-interglobe}"
DB_APP="${DB_APP:-interglobe_app}"
DB_DOMAIN="${DB_DOMAIN:?Définissez le sous-domaine de la base : DB_DOMAIN='db.ton-domaine.fr' bash 02-pgbouncer.sh}"
CERT_EMAIL="${CERT_EMAIL:-admin@${DB_DOMAIN%%.*}}"

export DEBIAN_FRONTEND=noninteractive
apt update -qq
apt install -y -qq nginx certbot python3-certbot-nginx pgbouncer

# 1) Certificat TLS Let's Encrypt pour le sous-domaine de la base
#    (validation HTTP — le DNS doit déjà pointer vers l'IP du VPS).
certbot certonly --nginx -d "$DB_DOMAIN" --non-interactive --agree-tos \
  -m "$CERT_EMAIL" --keep-until-expiring

# 2) Certificats copiés avec les droits pour PgBouncer (lancé en tant que « postgres »).
install -o postgres -g postgres -m 640 \
  "/etc/letsencrypt/live/${DB_DOMAIN}/fullchain.pem" /etc/pgbouncer/fullchain.pem
install -o postgres -g postgres -m 640 \
  "/etc/letsencrypt/live/${DB_DOMAIN}/privkey.pem" /etc/pgbouncer/privkey.pem

# 3) Fichier d'authentification : secret SCRAM extrait du serveur PostgreSQL
#    (aucun mot de passe en clair sur le disque).
sudo -u postgres psql -Atc \
  "SELECT rolname || ' ' || rolpassword FROM pg_authid WHERE rolname = '${DB_APP}';" \
  > /etc/pgbouncer/userlist.txt
chown postgres:postgres /etc/pgbouncer/userlist.txt
chmod 600 /etc/pgbouncer/userlist.txt

# 4) Configuration de PgBouncer.
cat > /etc/pgbouncer/pgbouncer.ini <<EOF
;; INTERGLOBE — porte TLS de la base : les clients Vercel se connectent ici.
[databases]
${DB_NAME} = host=127.0.0.1 port=5432 dbname=${DB_NAME}

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt

;; Regroupement de connexions en mode transaction : compatible avec les
;; fonctions serverless de Vercel (connexions courtes et nombreuses).
pool_mode = transaction
max_client_conn = 200
default_pool_size = 15
reserve_pool_size = 5
max_db_connections = 40
ignore_startup_parameters = extra_float_digits

;; TLS côté clients (Vercel) : certificat Let's Encrypt du sous-domaine.
client_tls_sslmode = require
client_tls_cert_file = /etc/pgbouncer/fullchain.pem
client_tls_key_file = /etc/pgbouncer/privkey.pem

;; TLS côté PostgreSQL (127.0.0.1) : défense en profondeur.
server_tls_sslmode = require

logfile = /var/log/postgresql/pgbouncer.log
pidfile = /var/run/postgresql/pgbouncer.pid
EOF
chown postgres:postgres /etc/pgbouncer/pgbouncer.ini
chmod 640 /etc/pgbouncer/pgbouncer.ini

# 5) Pare-feu : SSH + web + porte 6432 uniquement. 5432 reste fermé.
if command -v ufw > /dev/null; then
  ufw allow 22/tcp  > /dev/null || true
  ufw allow 80/tcp  > /dev/null || true
  ufw allow 443/tcp > /dev/null || true
  ufw allow 6432/tcp > /dev/null || true
  ufw --force enable > /dev/null 2>&1 || true
  echo "→ UFW actif : 22, 80, 443, 6432 ouverts — 5432 fermé."
fi

# 6) Démarrage automatique + rechargement au renouvellement du certificat.
systemctl enable --now pgbouncer > /dev/null 2>&1 || true
systemctl restart pgbouncer
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/letsencrypt/renewal-hooks/deploy/interglobe-pgbouncer.sh <<'EOF'
#!/usr/bin/env bash
# Copie le certificat renouvelé avec les bons droits puis recharge PgBouncer.
install -o postgres -g postgres -m 640 "$RENEWED_LINEAGE/fullchain.pem" /etc/pgbouncer/fullchain.pem
install -o postgres -g postgres -m 640 "$RENEWED_LINEAGE/privkey.pem"   /etc/pgbouncer/privkey.pem
systemctl restart pgbouncer
EOF
chmod +x /etc/letsencrypt/renewal-hooks/deploy/interglobe-pgbouncer.sh

echo "→ Ports en écoute :"
ss -tlnp | grep -E ':(5432|6432)\s' || true
echo "✓ PgBouncer écoute sur le port 6432 (TLS obligatoire, SCRAM, pool transaction)."
echo "  Test depuis votre poste (pas depuis le VPS) : voir vps/db/04-tests.sh"
