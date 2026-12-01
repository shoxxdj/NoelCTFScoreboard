#!/usr/bin/env bash

set -Eeuo pipefail

#############################################
# CONFIGURATION
#############################################

# Cloudflare
CF_API_TOKEN=""
CF_ZONE_ID=""

# IP publique du serveur
PUBLIC_IP=""

# Activer le proxy Cloudflare (orange cloud)
CF_PROXIED=true

# Nginx
SITES_AVAILABLE="/etc/nginx/sites-available"
SITES_ENABLED="/etc/nginx/sites-enabled"

#############################################
# ARGUMENTS
#############################################

if [[ $# -ne 2 ]]; then
    echo "Usage: $0 <port> <domain>"
    exit 1
fi

PORT="$1"
DOMAIN="$2"

if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
    echo "[!] Port invalide"
    exit 1
fi

if ! [[ "$DOMAIN" =~ ^[a-zA-Z0-9.-]+$ ]]; then
    echo "[!] Nom de domaine invalide"
    exit 1
fi

if [[ $EUID -ne 0 ]]; then
    echo "[!] Exécute ce script avec sudo"
    exit 1
fi

if [[ "$CF_API_TOKEN" == "YOUR_CLOUDFLARE_API_TOKEN" ]] ||
   [[ "$CF_ZONE_ID" == "YOUR_CLOUDFLARE_ZONE_ID" ]]; then
    echo "[!] Configure les identifiants Cloudflare en haut du script"
    exit 1
fi

if ! [[ "$CF_PROXIED" == "true" || "$CF_PROXIED" == "false" ]]; then
    echo "[!] CF_PROXIED doit être true ou false"
    exit 1
fi

for cmd in curl jq nginx; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "[!] Dépendance manquante : $cmd"
        exit 1
    fi
done

CONFIG="$SITES_AVAILABLE/$DOMAIN"
LINK="$SITES_ENABLED/$DOMAIN"

#############################################
# CLOUDFLARE API
#############################################

CF_API="https://api.cloudflare.com/client/v4"

cf_request() {
    curl -fsS "$@" \
        -H "Authorization: Bearer $CF_API_TOKEN" \
        -H "Content-Type: application/json"
}

echo "[+] Cloudflare : recherche du DNS $DOMAIN"

RESPONSE=$(cf_request \
    "$CF_API/zones/$CF_ZONE_ID/dns_records?type=A&name=$DOMAIN")

if ! echo "$RESPONSE" | jq -e '.success == true' >/dev/null; then
    echo "[!] Erreur API Cloudflare :"
    echo "$RESPONSE" | jq '.errors'
    exit 1
fi

RECORD_ID=$(echo "$RESPONSE" | jq -r '.result[0].id // empty')

#############################################
# DNS CREATE / UPDATE
#############################################

PAYLOAD=$(jq -n \
    --arg type "A" \
    --arg name "$DOMAIN" \
    --arg content "$PUBLIC_IP" \
    --argjson proxied "$CF_PROXIED" \
    '{
        type: $type,
        name: $name,
        content: $content,
        ttl: 1,
        proxied: $proxied
    }')

if [[ -n "$RECORD_ID" ]]; then

    echo "[+] Entrée DNS existante : mise à jour"

    DNS_RESPONSE=$(cf_request -X PUT \
        "$CF_API/zones/$CF_ZONE_ID/dns_records/$RECORD_ID" \
        --data "$PAYLOAD")

else

    echo "[+] Création de l'entrée DNS"

    DNS_RESPONSE=$(cf_request -X POST \
        "$CF_API/zones/$CF_ZONE_ID/dns_records" \
        --data "$PAYLOAD")

fi

if ! echo "$DNS_RESPONSE" | jq -e '.success == true' >/dev/null; then
    echo "[!] Erreur lors de la modification DNS :"
    echo "$DNS_RESPONSE" | jq '.errors'
    exit 1
fi

echo "[+] DNS configuré : $DOMAIN -> $PUBLIC_IP"

#############################################
# NGINX
#############################################

if [[ -e "$CONFIG" || -e "$LINK" ]]; then
    echo "[!] Une configuration existe déjà pour $DOMAIN"
    exit 1
fi

echo "[+] Génération de la configuration Nginx"

TMP_CONFIG=$(mktemp "$SITES_AVAILABLE/.vhost.XXXXXX")

cleanup() {
    rm -f "${TMP_CONFIG:-}"
}
trap cleanup EXIT

cat > "$TMP_CONFIG" <<EOF
server {
    listen 80;
    listen [::]:80;

    server_name $DOMAIN;

    location / {
        proxy_pass http://127.0.0.1:$PORT;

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

mv "$TMP_CONFIG" "$CONFIG"
ln -s "$CONFIG" "$LINK"

#############################################
# NGINX VALIDATION
#############################################

echo "[+] Test de la configuration Nginx"

if nginx -t; then
    systemctl reload nginx
    echo "[+] Nginx rechargé"
else
    echo "[!] Configuration Nginx invalide"
    rm -f "$LINK" "$CONFIG"
    exit 1
fi

#############################################
# DONE
#############################################

echo ""
echo "=================================="
echo "[+] Reverse proxy créé !"
echo "=================================="
echo "Domaine : $DOMAIN"
echo "Port    : $PORT"
echo "IP      : $PUBLIC_IP"
echo "Proxy   : $CF_PROXIED"
echo "URL     : http://$DOMAIN"
echo "=================================="

