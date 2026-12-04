# Poubelles Nord Alsace

Appli gratuite et non officielle des jours de ramassage des 113 localités du SMICTOM Nord Alsace, en français et en allemand : https://sangtinell.github.io/Poubelles/

- Calendrier de chaque commune (jours fériés compris), « Où jeter ? », bornes et déchèteries.
- Notification la veille du ramassage, à l'heure choisie (Android et iPhone), sans compte.
- Calendriers comparés chaque nuit aux PDF officiels du SMICTOM et mis à jour automatiquement.

Mise en route : voir [GUIDE-MISE-EN-ROUTE.md](GUIDE-MISE-EN-ROUTE.md).

Fabriquer le site sur un ordinateur (Python 3 et Node.js) :

```
python3 outils/construire.py _site
```

Essais :

```
node tests/serveur.test.mjs _site/planning.json
python3 tests/appli_notifs.py _site
python3 tests/veille_test.py DOSSIER_DES_PDF_2027
```
