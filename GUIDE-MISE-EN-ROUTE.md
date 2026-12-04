# Mise en route : notifications automatiques et mises à jour du SMICTOM

À faire une seule fois, sur ordinateur, en 30 à 45 minutes. Tout est gratuit.

Une fois en place :

- **Chaque nuit vers 3 h 40**, GitHub relit les calendriers PDF officiels du SMICTOM. S'ils ont changé et que tout se vérifie, l'appli et les notifications se mettent à jour seules. Tu reçois un mail « mis à jour automatiquement ».
- **Si quelque chose ne colle pas** (PDF illisible, changement trop gros, communes redistribuées), rien n'est modifié et tu reçois un mail « vérification nécessaire ». Envoie-moi son contenu.
- **La veille de chaque ramassage**, le serveur Cloudflare envoie la notification aux téléphones inscrits, à l'heure que chacun a choisie (n'importe quelle heure, à la minute près).

---

## Étape 1 : mettre les nouveaux fichiers sur GitHub

1. Décompresse le zip sur ton PC.
2. Va sur **github.com/Sangtinell/Poubelles**, puis **Add file → Upload files**.
3. Glisse dans la page les dossiers `appli`, `donnees`, `notifications`, `outils` et `tests`, ainsi que les fichiers `GUIDE-MISE-EN-ROUTE.md`, `LISEZ-MOI.md` et `.gitignore`. Clique sur **Commit changes**.
4. Crée le fichier qui lance tout chaque nuit :
   - **Add file → Create new file** ;
   - dans le nom, tape exactement `.github/workflows/site.yml` (chaque « / » crée un dossier) ;
   - ouvre le fichier `.github/workflows/site.yml` du zip avec le Bloc-notes, copie tout et colle-le dans la page ;
   - clique sur **Commit changes**.
5. **Settings → Pages**, puis dans « Build and deployment », choisis **Source : GitHub Actions**.
6. Va dans l'onglet **Actions**, ouvre **« Veille SMICTOM et publication »**, puis **Run workflow**. Attends la coche verte (2 à 4 minutes). L'appli est republiée par ce nouveau système. Pour l'instant, la seule différence visible est le pied de page.
7. Une fois la coche verte obtenue, supprime les anciens fichiers à la racine du dépôt :
   - les fichiers : `index.html`, `sw.js`, `manifest.webmanifest` et les 5 images `.png` ;
   - les dossiers `agenda` et `agenda-de` : ouvre le dossier, menu **…**, puis **Delete directory**.

   Ils sont désormais fabriqués automatiquement.

## Étape 2 : le serveur de notifications (Cloudflare, gratuit)

1. Crée un compte sur **dash.cloudflare.com/sign-up**. Une adresse mail et un mot de passe suffisent, pas de carte bancaire.
2. Crée la base de données : **Storage & databases → D1 SQL database → Create**. Nomme-la `poubelles`.
3. Crée le serveur : **Workers & Pages → Create → Create Worker** (ou « Start with Hello World »).
   - Nomme-le `poubelles`, puis **Deploy**.
   - Clique sur **Edit code**.
   - Efface tout le code, colle à la place le contenu de `notifications/worker.js`, puis **Deploy**.
4. Relie la base au serveur : dans le Worker, **Settings → Bindings → Add → D1 database**.
   - Nom de la variable : `DB` (en majuscules).
   - Base : `poubelles`.
   - Enregistre.
5. Lance le serveur chaque minute : dans le Worker, **Settings → Trigger events → Add → Cron Triggers**. Mets `* * * * *` (« toutes les minutes »), puis enregistre.
6. Note l'adresse du Worker, du type `https://poubelles.TON-NOM.workers.dev`. Ouvre-la dans le navigateur : tu dois voir `"service": "Notifications Poubelles Nord Alsace"` et `"abonnes": 0`.
7. Retourne sur GitHub : **Settings → Secrets and variables → Actions → onglet Variables → New repository variable**.
   - Name : `NOTIF_API`.
   - Value : l'adresse du Worker, sans « / » à la fin.
   - Clique sur **Add variable**.
8. **Actions → Veille SMICTOM et publication → Run workflow**. À la coche verte, le bouton « Activer les notifications » apparaît dans l'appli, dans l'écran Ramassage.

Les clés de sécurité des notifications sont créées toutes seules par le serveur. Tu n'as aucun mot de passe à gérer.

## Étape 3 : tester

- **Android (Chrome)** :
  1. Ouvre l'appli, choisis ta commune, puis **Activer les notifications** et autorise.
  2. Touche **Envoyer une notification d'essai** : elle arrive en quelques secondes.
- **iPhone** :
  1. Dans Safari, touche **Partager**, puis **Sur l'écran d'accueil**.
  2. Ouvre l'appli depuis sa nouvelle icône (il faut iOS 16.4 ou plus récent), puis active et teste comme sur Android.
- **Suivi** : l'adresse du Worker suivie de `/etat` affiche le nombre de téléphones inscrits, par heure, et les derniers rappels préparés. Aucune donnée personnelle n'y figure.

## Au quotidien

- **Tu n'as rien à faire.** Pour forcer une vérification : **Actions → Run workflow**.
- **Si tu reçois « vérification nécessaire »**, l'appli garde les anciennes données. Envoie-moi le mail, on corrige ensemble.
- **Quand je t'envoie un nouveau `worker.js`** : dans Cloudflare, ouvre le Worker `poubelles`, **Edit code**, efface tout, colle le nouveau code, puis **Deploy**. Fais-le avant de mettre les autres fichiers sur GitHub. La base de données se met à jour toute seule et les téléphones déjà inscrits gardent leurs réglages.
- **Quand le calendrier 2028 sera publié** (vers novembre 2027), il sera ajouté tout seul, à condition que les communes gardent les mêmes numéros de calendrier. Sinon, tu recevras un mail.
- **Limites de l'offre gratuite** : Cloudflare permet 100 000 requêtes par jour. Le serveur en utilise environ 1 500 pour lui-même, ce qui laisse de la marge pour des milliers d'habitants.

## Plus tard : le Play Store

1. Ouvre un compte développeur Google Play (25 $ une seule fois). Un nouveau compte personnel doit faire tester l'appli par 12 personnes pendant 14 jours avant de pouvoir la publier.
2. Sur **pwabuilder.com**, entre l'adresse de l'appli, puis **Package for stores → Android**. Tu obtiens le fichier à envoyer sur la Play Console et un fichier `assetlinks.json`.
3. Ce fichier doit être en ligne à `https://sangtinell.github.io/.well-known/assetlinks.json`. Je te préparerai ce dépôt quand tu en seras là.
4. La page de confidentialité demandée par Google existe déjà : `https://sangtinell.github.io/Poubelles/confidentialite.html`.

Sur iPhone, pas besoin de l'App Store (99 $ par an) : l'appli ajoutée à l'écran d'accueil reçoit les notifications.

## Contenu du dépôt

| Dossier | Rôle |
|---|---|
| `appli/` | l'appli : gabarit, logique, service worker, icônes, polices, page de confidentialité |
| `donnees/` | `base.json` (calendriers, mis à jour par la veille), `points.json` (bornes, déchèteries), `sources.json` (PDF officiels suivis et leurs empreintes) |
| `outils/` | `construire.py` (fabrique le site), `veille.py` (veille SMICTOM), `extraire.py` (lecture des PDF), traductions |
| `notifications/` | `worker.js`, le serveur Cloudflare |
| `tests/` | essais automatiques (serveur, appli, veille) |
| `.github/workflows/site.yml` | la tâche de chaque nuit et la publication |
