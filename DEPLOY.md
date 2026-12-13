# Déploiement sur VPS Lite Infomaniak

L'application est un site statique (HTML/CSS/JavaScript, aucune base de données,
aucun traitement serveur des images : tout se passe dans le navigateur).
Le conteneur Docker sert simplement les fichiers avec Nginx.

> **Important** : la retouche se fait 100 % côté client. Aucune image ne quitte
> le navigateur de vos visiteurs, ce qui est idéal côté confidentialité.

## 1. Prérequis sur le VPS

Connectez-vous en SSH à votre VPS Lite Infomaniak :

```bash
ssh <votre-utilisateur>@<ip-du-vps>
```

Installez Docker et le plugin compose (Debian/Ubuntu) :

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-v2
sudo systemctl enable --now docker
```

## 2. Récupérer le code

```bash
sudo apt install -y git
git clone https://github.com/mariodipasquali/retouchephoto.git
cd retouchephoto
```

## 3. Lancer l'application

```bash
sudo docker compose up -d --build
```

L'application écoute alors en local sur le port 8080 du VPS
(le port n'est **pas** exposé directement sur Internet, c'est voulu).

Test rapide :

```bash
curl -I http://127.0.0.1:8080
```

## 4. Exposer l'application avec un nom de domaine et HTTPS

Le plus propre sur un VPS Infomaniak est un Nginx hôte en frontal avec un
certificat Let's Encrypt.

### 4.1 Nginx hôte + reverse proxy

```bash
sudo apt install -y nginx
sudo nano /etc/nginx/sites-available/retouche.conf
```

Contenu (remplacez `retouche.exemple.ch` par votre domaine, pointant en A vers
l'IP du VPS) :

```nginx
server {
    listen 80;
    server_name retouche.exemple.ch;

    client_max_body_size 64m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Activez le site puis rechargez :

```bash
sudo ln -s /etc/nginx/sites-available/retouche.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

### 4.2 HTTPS avec Let's Encrypt

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d retouche.exemple.ch
```

Certbot renouvelle automatiquement le certificat.

### 4.3 Pare-feu (optionnel mais recommandé)

```bash
sudo apt install -y ufw
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

## 5. Mise à jour

```bash
cd retouchephoto
git pull
sudo docker compose up -d --build
```

## 6. Alternative sans Docker

Le dossier `public/` est autonome : il peut aussi être copié tel quel dans le
répertoire racine d'un serveur web (par ex. `/var/www/html`) — Docker et Nginx
du conteneur ne sont qu'un moyen pratique de l'empaqueter.

## Dépannage

- `sudo docker compose logs -f` : logs de l'application.
- `sudo ss -tlnp | grep 8080` : vérifier que le conteneur écoute.
- Erreur 502 : le conteneur est arrêté → `sudo docker compose up -d`.
