# Déploiement sur VPS Lite Infomaniak

L'application est un site statique (HTML/CSS/JavaScript, aucune base de
données, aucun traitement serveur : les images ne quittent jamais le
navigateur de l'utilisateur).

## Cas du serveur existant (recommandé)

Serveur hébergeant déjà « Compte bancaire » (HTTPS 443), « Mots de passe »
(HTTPS 8443) et « Rappel de tâches » (HTTPS 443 via DuckDNS) derrière nginx :
l'application s'intègre **sans aucun nouveau port et sans service** — nginx
sert simplement les fichiers du site sur le port 443 existant, distinguée des
autres applications par le nom de domaine DuckDNS (SNI).

Prérequis : un sous-domaine DuckDNS dédié (DuckDNS permet d'en créer
plusieurs gratuitement, jusqu'à 5 par compte) pointant vers l'IP du VPS.

```bash
git clone https://github.com/mariodipasquali/retouchephoto.git
cd retouchephoto
sudo bash deploy/install.sh
```

Le script demande le sous-domaine DuckDNS, copie les fichiers du site dans
`/opt/retouche/html`, obtient un **certificat Let's Encrypt via le challenge
DNS de DuckDNS** (aucun port supplémentaire, renouvellement automatique
quotidien — même mécanisme que « Rappel de tâches ») et configure nginx.
Il est **idempotent** : après un `git pull`, relancez-le pour mettre à jour
le site (certificat et configuration conservés).

> Ne lancez pas `docker compose up` sur ce serveur : les applications y sont
> servies par le nginx hôte, qui occupe déjà les ports 80 et 443.

## Cas d'un serveur vierge : Docker

Sur un serveur sans nginx en place, un conteneur tout-en-un fait l'affaire :

```bash
sudo apt install -y docker.io docker-compose-v2 git
git clone https://github.com/mariodipasquali/retouchephoto.git
cd retouchephoto
sudo docker compose up -d --build
```

L'application écoute alors sur `127.0.0.1:8080` (jamais exposée
directement). Pour l'ouvrir à Internet, placez un reverse proxy avec HTTPS
devant (nginx + certbot, ou Caddy) — voir le `Caddyfile` du dépôt
`rappeldetaches` pour un exemple minimal avec HTTPS automatique.

## Mise à jour

- Serveur existant : `git pull && sudo bash deploy/install.sh`
- Docker : `git pull && sudo docker compose up -d --build`

## Alternative minimale

Le dossier `public/` est autonome : il peut être copié tel quel dans le
répertoire racine de n'importe quel serveur web (par ex. `/var/www/html`),
ou même ouvert en local (`python3 -m http.server -d public 8080`).

## Dépannage

- `sudo nginx -t && systemctl reload nginx` : vérifier la configuration.
- `ls /etc/letsencrypt/live/` : certificats Let's Encrypt présents.
- Certificat auto-signé (avertissement navigateur) : relancez
  `deploy/install.sh` et fournissez le token DuckDNS pour obtenir un
  certificat de confiance.
