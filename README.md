# Sisme

Les annonces de bourse et de crypto qui comptent, sur PC et GSM. L'app tourne sur GitHub, sans PC allumé et sans abonnement à une IA.

## Installation (environ 15 minutes, une seule fois)

### 1. Créer le projet
1. Connecte-toi sur github.com, puis **New repository**.
2. Nom : `sisme`. Visibilité : **Public**. Ne coche rien d'autre. **Create repository**.

### 2. Régler la page avant l'envoi
**Settings > Pages > Source : GitHub Actions**.

### 3. Ajouter les deux clés gratuites (conseillé)
Sans elles, l'app marche avec Yahoo seul, donc sans comparaison de dates.
1. Demande une clé gratuite sur finnhub.io et une sur alphavantage.co.
2. Dans ton projet : **Settings > Secrets and variables > Actions > New repository secret**.
3. Crée `FINNHUB_KEY`, puis `ALPHAVANTAGE_KEY`. Ne mets jamais ces clés dans un fichier.

### 4. Envoyer les fichiers
1. Décompresse le zip et ouvre le dossier `sisme`.
2. Sur la page du projet : **uploading an existing file**.
3. Glisse **tout le contenu** du dossier, y compris `.github`. Sur Mac, affiche les fichiers cachés avec Cmd + Maj + point.
4. **Commit changes**. La première collecte démarre seule.

### 5. Ouvrir l'app
1. Onglet **Actions** : attends la coche verte.
2. Ouvre `https://TON-COMPTE.github.io/sisme/`.
3. GSM Android, dans Chrome : menu > **Ajouter à l'écran d'accueil**. PC : icône d'installation dans la barre d'adresse.

### 6. Connecter chaque appareil (pour le bouton +)
1. Sur GitHub : photo de profil > **Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token**.
2. **Repository access : Only select repositories**, puis `sisme`.
3. Permissions : **Contents : Read and write** et **Actions : Read and write**. Rien d'autre.
4. Copie la clé dans Sisme > **Réglages**.

Fais une clé par appareil : si tu perds ton GSM, supprime seulement la sienne. Ne connecte jamais un appareil partagé.

## Utilisation
- **Actualiser** : récupère la dernière collecte. **Appui long** : lance une collecte complète (quelques minutes).
- **+** : suit une action, un ETF, un indice ou une crypto. Un code absent de la liste s'ajoute avec son code Yahoo Finance.
- **Tracé de sismographe** : plus il est ample, plus l'annonce est importante (1 à 5).

## Résumés de l'IA
Après chaque collecte programmée, `.github/workflows/ia.yml` fait tourner un petit modèle (Qwen3.5 4B) sur les serveurs de GitHub. Rien à installer, aucune clé. Le programme est `ia/sisme_ia.py`.

Les phrases qui contiennent un chiffre absent des sources ou un conseil d'achat sont retirées automatiquement. Pour couper l'IA : onglet **Actions > Sisme IA > ... > Disable workflow**.

Le même programme peut tourner sur un PC avec LM Studio et Qwen3.5 4B : `ia/Lancer Sisme IA.bat`, avec une clé GitHub limitée à `sisme` (**Contents : Read and write**).

## Lexique
`ia/lexique.py` complète les fiches après chaque passage de l'IA. Les notions et les noms de départ sont dans `config/lexique.json`, que tu peux modifier. Les autres noms sont repérés dans l'actualité, puis décrits d'après Wikipédia (textes sous licence CC BY-SA).

## Radar
`ia/radar.py` choisit 5 entreprises par semaine, uniquement par calcul, et compare chacune au World en euros. Les critères (taille, croissance, dettes, alertes) sont en haut du fichier et dans `study`. L'IA écrit seulement la présentation de l'entreprise.

## Ce qui est public
Le projet est public : les noms que tu suis sont visibles. N'écris jamais de montants ni de positions dedans.

## Entretien
| Quoi | Où |
|---|---|
| Valeurs suivies | `config/watchlist.json`, ou le bouton + |
| Grandes entreprises affichées d'office et leur magnitude | `config/majors.json` |
| Dates de la Fed, de la BCE et du BLS | `config/calendar.json`, **à compléter chaque fin d'année** |
| Flux de presse | `NEWS_FEEDS` dans `collector/collect.py` |
| Heures de collecte | `cron` dans `.github/workflows/sisme.yml` |

Si une source tombe, l'app garde les anciennes données et l'indique dans Réglages. Le cas le plus probable est Yahoo, dont l'accès n'est pas officiel : passe à une version plus récente de `yfinance` dans `collector/requirements.txt`.

Pour faire modifier le projet par une IA, donne-lui ce fichier, le fichier concerné et le message d'erreur de l'onglet **Actions**.

### Fonctionnement
`collect.py` interroge chaque source séparément, compare les dates et écrit des fichiers JSON dans `site/data`. Statuts : `officielle` (Fed, BCE, BLS), `concordant` (au moins deux sources d'accord), `estimee` (une seule), `desaccord`. GitHub publie ensuite le dossier `site`. La page n'a aucune dépendance.

## Limites
- Les cours sont ceux de la dernière collecte, pas du temps réel.
- GitHub peut décaler une collecte programmée.
- Sisme informe et ne conseille ni achat ni vente.
