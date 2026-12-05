#!/usr/bin/env bash
# ─── INTERGLOBE · Étape 6 : Nginx + certificat HTTPS pour l'application ────
#
# Crée le vhost Nginx qui relaie https://<DOMAIN> → 127.0.0.1:3011, obtient
# le certificat Let's Encrypt (plugin nginx) et active la redirection
# HTTP → HTTPS.
#
# Idempotent et non destructif : n'ajoute QUE le fichier
# /etc/nginx/sites-available/interglobe-app — aucun autre site n'est modifié.
#
# Exécution (root) :  bash 06-nginx-https.sh
# Autre domaine :     DOMAIN=interglobe-app.duckdns.org bash 06-nginx-https.sh
set -euo pipefail

DOMAIN="${DOMAIN:-interglobe.duckdns.org}"
PORT="${PORT:-3011}"
VHOST="/etc/nginx/sites-available/interglobe-app"

[ "$(id -u)" -eq 0 ] || { echo "✗ À exécuter en root (sudo -i)."; exit 1; }
command -v nginx >/dev/null 2>&1 || { echo "✗ Nginx absent."; exit 1; }
command -v certbot >/dev/null 2>&1 || apt install -y -qq certbot python3-certbot-nginx

echo "── 1/4 · DNS : ${DOMAIN} doit pointer vers l'IP publique de ce serveur"
SRV_IP="$(curl -s --max-time 10 https://api.ipify.org || curl -s --max-time 10 https://ifconfig.me || true)"
DNS_IP="$(getent hosts "$DOMAIN" | awk '{print $1; exit}')"
echo "   IP serveur : ${SRV_IP:-inconnue} · IP DNS : ${DNS_IP:-absente}"
if [ -z "$DNS_IP" ] || [ "$DNS_IP" != "$SRV_IP" ]; then
  echo "✗ DNS incorrect. Faites « update ip » sur DuckDNS pour ${DOMAIN}, puis relancez."
  exit 1
fi

echo "── 2/4 · vhost Nginx (relais vers 127.0.0.1:${PORT})"
cat > "$VHOST" <<EOF
# INTERGLOBE — application Next.js (pm2, 127.0.0.1:${PORT})
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};
    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
EOF
ln -sfn "$VHOST" /etc/nginx/sites-enabled/interglobe-app
nginx -t
systemctl reload nginx

echo "── 3/4 · certificat Let's Encrypt"
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect

echo "── 4/4 · vérification"
sleep 2
HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' "https://${DOMAIN}/" || true)"
echo "   https://${DOMAIN}/ → HTTP ${HTTP_CODE:-?}"
echo "✓ Terminé. Ouvrez https://${DOMAIN} dans le navigateur."
