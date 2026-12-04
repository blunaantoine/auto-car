#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 2 : PgBouncer — porte TLS de la base, port 6432 ───
#
# Vercel se connecte ICI (chiffré, authentifié SCRAM) ; PgBouncer relaie vers
# PostgreSQL en localhost. 5432 n'est JAMAIS exposé (PostgreSQL n'écoute que
# sur 127.0.0.1) et le pare-feu existant n'est pas modifié (voir étape 6) :
# le script n'active jamais UFW pour ne pas couper les services déjà présents.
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
CERT_EMAIL="${CERT_EMAIL:-admin@${DB_DOMAIN#*.}}"

export DEBIAN_FRONTEND=noninteractive
apt update -qq
apt install -y -qq nginx certbot python3-certbot-nginx pgbouncer curl

# 1) Vhost HTTP minimal pour le sous-domaine de la base : certbot --nginx a
#    besoin d'un bloc serveur correspondant. Sans effet sur les autres sites.
make_vhost() {
  cat > "$1" <<VHOST
# INTERGLOBE — sous-domaine de la base : validation Let's Encrypt uniquement.
server {
    listen 80;
    listen [::]:80;
    server_name ${DB_DOMAIN};
    location / { return 404; }
}
VHOST
  if [ "$1" = "/etc/nginx/sites-available/interglobe-db.conf" ]; then
    ln -sf "$1" /etc/nginx/sites-enabled/interglobe-db.conf
  fi
  nginx -t && systemctl reload nginx
}

vhost_ok() {
  [ "$(curl -s -o /dev/null -w '%{http_code}' -H "Host: ${DB_DOMAIN}" http://127.0.0.1/)" = "404" ]
}

if ! vhost_ok; then
  echo "→ Ajout d'un vhost HTTP minimal pour ${DB_DOMAIN} (validation Let's Encrypt)…"
  make_vhost /etc/nginx/conf.d/interglobe-db.conf || true
  vhost_ok || make_vhost /etc/nginx/sites-available/interglobe-db.conf
  vhost_ok || { echo "✗ Vhost non actif : configuration nginx non standard — collez-moi la sortie."; exit 1; }
fi

# 2) Certificat TLS Let's Encrypt pour le sous-domaine de la base
#    (validation HTTP — le DNS doit déjà pointer vers l'IP du VPS).
certbot certonly --nginx -d "$DB_DOMAIN" --non-interactive --agree-tos \
  -m "$CERT_EMAIL" --keep-until-expiring

# 3) Certificats copiés avec les droits pour PgBouncer (lancé en tant que « postgres »).
install -o postgres -g postgres -m 640 \
  "/etc/letsencrypt/live/${DB_DOMAIN}/fullchain.pem" /etc/pgbouncer/fullchain.pem
install -o postgres -g postgres -m 640 \
  "/etc/letsencrypt/live/${DB_DOMAIN}/privkey.pem" /etc/pgbouncer/privkey.pem

# 4) Fichier d'authentification : secret SCRAM extrait du serveur PostgreSQL
#    (aucun mot de passe en clair sur le disque).
sudo -u postgres psql -Atc \
  "SELECT rolname || ' ' || rolpassword FROM pg_authid WHERE rolname = '${DB_APP}';" \
  > /etc/pgbouncer/userlist.txt
chown postgres:postgres /etc/pgbouncer/userlist.txt
chmod 600 /etc/pgbouncer/userlist.txt

# 5) Configuration de PgBouncer.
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

# 6) Pare-feu — NON intrusif : ce VPS héberge déjà d'autres services (messagerie
#    Postfix/Dovecot, DNS BIND, FTP, MariaDB du panneau…). On n'active JAMAIS
#    UFW ici : l'activer avec une liste restreinte couperait ces services.
#    - UFW déjà actif  → on ajoute seulement la règle 6432 (rien d'autre ne change).
#    - UFW inactif     → on ne touche à rien ; 5432 est de toute façon injoignable
#      depuis Internet car PostgreSQL n'écoute que sur 127.0.0.1.
if command -v ufw > /dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
  ufw allow 6432/tcp > /dev/null || true
  echo "→ UFW déjà actif : règle 6432/tcp ajoutée — aucune autre règle modifiée."
else
  echo "→ UFW inactif : pare-feu laissé inchangé (volontaire — on ne coupe ni la"
  echo "  messagerie, ni le DNS, ni le FTP déjà en écoute sur ce serveur)."
  echo "  5432 reste injoignable depuis Internet : PostgreSQL n'écoute que sur 127.0.0.1."
fi

# 7) Démarrage automatique + rechargement au renouvellement du certificat.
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
