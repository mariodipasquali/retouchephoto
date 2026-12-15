# PhotoStudio — retouchephoto

Éditeur de retouche photo en ligne, inspiré des logiciels type PaintShop Pro,
entièrement côté navigateur (HTML5 Canvas, aucune dépendance externe, aucun
tracker). Les images ne quittent jamais le poste de l'utilisateur.

## Fonctionnalités

- **Calques** : ajout, duplication, suppression, réorganisation, fusion,
  opacité, modes de fusion (produit, superposition, incrustation…), visibilité.
- **Outils** : déplacement de calque, navigation (pan), pinceau, gomme,
  pot de peinture (tolérance réglable), pipette, texte, lignes, rectangles,
  ellipses, recadrage.
- **Ajustements** (avec prévisualisation en direct) : luminosité, contraste,
  saturation, teinte, flou, netteté (convolution), noir & blanc, sépia, négatif.
- **Filtres rapides** : Vif, Doux, Mono, Vintage, Froid, Chaud, Délavé.
- **Historique** : annuler/rétablir (Ctrl+Z / Ctrl+Y, jusqu'à 40 états).
- **Import** : boîte de dialogue, glisser-déposer, copier-coller (Ctrl+V),
  import comme calque.
- **Enregistrement** : Enregistrer (Ctrl+S) et Enregistrer sous… (Ctrl+Maj+S) en
  PNG, JPEG (qualité réglable) ou projet natif `.pproj` (calques, positions,
  opacités et modes de fusion conservés, réouvrable via Ouvrir).
- **Export rapide** : boutons PNG (transparence) / JPEG (fond blanc).
- **Boîte à outils** : dock à gauche (icônes + raccourcis) avec, sous les outils,
  le panneau d'options de l'outil actif (taille, opacité, dureté, couleurs…).
- **Outils de retouche** : pinceau, crayon (trait dur), gomme, pot de peinture,
  tampon de clonage (Alt+clic pour la source), dégradé (linéaire ou radial,
  vers transparent/blanc/noir), pipette, texte (posé par défaut sur un calque
  dédié, repositionnable avec l'outil Déplacer), formes, recadrage.
- **Sélections** : rectangulaire ou lasso ; elles limitent pinceau, gomme, pot,
  tampon et dégradé ; Suppr efface la zone, Ctrl+D désélectionne.
- **Zoom** : boutons, molette (ancre sous le curseur), ajustement à la fenêtre.

## Structure

```
public/            Site statique livré par le serveur web
  index.html
  css/style.css
  js/app.js        État du projet, calques, historique, UI
  js/tools.js      Outils pointeur (pinceau, formes, recadrage…)
  js/filters.js    Filtres, netteté (convolution), pot de peinture
deploy/            Installation sur le VPS (nginx existant + DuckDNS)
  install.sh       Script idempotent (site dans /opt/retouche/html)
  nginx-retouche.conf
Dockerfile         Image Nginx servant le site (serveur vierge)
nginx.conf         Configuration Nginx (gzip, cache, en-têtes)
docker-compose.yml Lancement Docker (port local 8080)
DEPLOY.md          Guide de déploiement sur VPS Infomaniak
```

## Lancement rapide (local)

```bash
python3 -m http.server -d public 8080
# puis http://localhost:8080
```

Ou avec Docker : `docker compose up -d --build`.

## Déploiement sur VPS

Voir [DEPLOY.md](DEPLOY.md) : installation Docker, reverse proxy Nginx hôte,
HTTPS Let's Encrypt et pare-feu.

## Raccourcis clavier

| Raccourci | Action |
|---|---|
| V / H / B / N / E / S / G / U / I / T / L / R / O / M / F / C | Outils (déplacer, main, pinceau, crayon, gomme, tampon, pot, dégradé, pipette, texte, ligne, rectangle, ellipse, sélection rect., lasso, recadrer) |
| Ctrl+Z / Ctrl+Shift+Z ou Ctrl+Y | Annuler / rétablir |
| Ctrl+S | Enregistrer (même nom et format qu'à l'enregistrement précédent) |
| Ctrl+Maj+S | Enregistrer sous… (nom, format, qualité JPEG) |
| Ctrl+V | Coller une image comme calque |
| Entrée / Échap (outil recadrage) | Valider / annuler le recadrage |
| Molette (ou Ctrl+molette) | Zoom avant/arrière, ancré sous le curseur |
| Suppr (sélection active) | Effacer le contenu de la sélection |
| Ctrl+D | Désélectionner |
