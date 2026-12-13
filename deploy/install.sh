#!/bin/bash
# =============================================================================
# Installation de l'application "Retouche photo" sur un VPS Debian/Ubuntu
# disposant deja de nginx (cas du serveur avec "Compte bancaire", "Mots de
# passe" et "Rappel de taches"). L'application est un site statique : aucun
# service, aucun port local, aucun traitement serveur (les images ne quittent
# jamais le navigateur). nginx sert simplement les fichiers en HTTPS sur le
# port 443, distinguee des autres applications par le nom de domaine DuckDNS
# (SNI).
#
#   - dossier unique /opt/retouche/html (fichiers du site)
#   - nginx : HTTPS sur le port 443 pour <sous-domaine>.duckdns.org
#   - certificat : Let's Encrypt via DuckDNS (recommande) ou auto-signe
#
# Prerequis : un sous-domaine DuckDNS (ex: retouchexyz.duckdns.org) pointant
# vers l'IP du VPS. DuckDNS permet d'en creer plusieurs gratuitement
# (jusqu'a 5 par compte) : creez-en un dedie a cette application.
#
# Usage :  sudo bash install.sh
#
# Le script est idempotent : relancez-le apres un "git pull" pour mettre a
# jour les fichiers du site (certificat et configuration nginx conserves).
# =============================================================================
set -euo pipefail

APPLI_DIR=/opt/retouche
CERT_DIR=/etc/nginx/ssl
CERTBOT_VENV=/opt/certbot-duckdns
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

[ "$(id -u)" -eq 0 ] || { echo "A lancer en root : sudo bash install.sh"; exit 1; }
[ -f "$SRC_DIR/public/index.html" ] || { echo "Introuvable : $SRC_DIR/public/index.html (lancez le script depuis deploy/ du depot complet)"; exit 1; }

echo "== 1/5  Paquets =="
apt-get update -qq
apt-get install -y -qq nginx openssl python3 python3-venv > /dev/null

echo "== 2/5  Question =="
read -rp "Sous-domaine DuckDNS complet (ex: retouchexyz.duckdns.org) : " DOMAINE
[ -n "$DOMAINE" ] || { echo "!! domaine requis"; exit 1; }

echo "== 3/5  Fichiers du site dans $APPLI_DIR =="
mkdir -p "$APPLI_DIR"
rm -rf "$APPLI_DIR/html"
cp -r "$SRC_DIR/public" "$APPLI_DIR/html"
chmod -R a+rX "$APPLI_DIR"

echo "== 4/5  Certificat =="
CRT="$CERT_DIR/retouche.crt"
KEY="$CERT_DIR/retouche.key"
if [ -f "/etc/letsencrypt/live/$DOMAINE/fullchain.pem" ]; then
    echo "   certificat Let's Encrypt existant reutilise"
    CRT="/etc/letsencrypt/live/$DOMAINE/fullchain.pem"
    KEY="/etc/letsencrypt/live/$DOMAINE/privkey.pem"
else
    read -rp "Obtenir un certificat Let's Encrypt via DuckDNS (recommande) ? (O/n) " REP
    if [ "${REP:-O}" != "n" ] && [ "${REP:-O}" != "N" ]; then
        read -rsp "Token DuckDNS (duckdns.org, onglet account) : " DUCK_TOKEN
        echo
        [ -n "$DUCK_TOKEN" ] || { echo "!! token requis"; exit 1; }
        python3 -m venv "$CERTBOT_VENV"
        "$CERTBOT_VENV/bin/pip" install -q certbot certbot-dns-duckdns
        printf 'dns_duckdns_token = %s\n' "$DUCK_TOKEN" > /root/duckdns.ini
        chmod 600 /root/duckdns.ini
        if "$CERTBOT_VENV/bin/certbot" certonly --authenticator dns-duckdns \
                --dns-duckdns-credentials /root/duckdns.ini \
                -d "$DOMAINE" --non-interactive --agree-tos --register-unsafely-without-email; then
            CRT="/etc/letsencrypt/live/$DOMAINE/fullchain.pem"
            KEY="/etc/letsencrypt/live/$DOMAINE/privkey.pem"
            cat > /etc/cron.d/certbot-duckdns <<'CRON'
0 3 * * * root /opt/certbot-duckdns/bin/certbot renew --quiet --deploy-hook "systemctl reload nginx"
CRON
            echo "   certificat Let's Encrypt obtenu (renouvellement auto a 3h du matin)"
        else
            echo "!! echec de Let's Encrypt : un certificat auto-signe sera genere en secours."
            echo "   Verifiez le token DuckDNS, puis relancez install.sh pour reessayer."
        fi
    fi
fi
if [ ! -f "$CRT" ]; then
    mkdir -p "$CERT_DIR"
    openssl req -x509 -nodes -newkey rsa:2048 -days 1825 \
        -keyout "$KEY" -out "$CRT" \
        -subj "/CN=$DOMAINE" > /dev/null 2>&1
    echo "   certificat auto-signe genere (avertissement navigateur a la 1re visite)"
fi

echo "== 5/5  nginx (port 443, distingue par le nom de domaine) =="
sed -e "s|__DOMAINE__|$DOMAINE|g" -e "s|__CRT__|$CRT|g" -e "s|__KEY__|$KEY|g" -e "s|__APPLI_DIR__|$APPLI_DIR|g" \
    "$SRC_DIR/deploy/nginx-retouche.conf" > /etc/nginx/sites-available/retouche
ln -sf /etc/nginx/sites-available/retouche /etc/nginx/sites-enabled/retouche
nginx -t
systemctl reload nginx

echo
echo "============================================================"
echo " Installation terminee."
echo "   Application : https://$DOMAINE/"
echo "   Site statique : aucun service, rien a redemarrer,"
echo "   les mises a jour se font en relançant install.sh."
echo "   Fichiers      : $APPLI_DIR/html"
echo "   Aucune donnee n'est stockee sur le serveur (les images"
echo "   restent dans le navigateur de l'utilisateur)."
echo "============================================================"
