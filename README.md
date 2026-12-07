# Pronos Miss France 2027 : mise en route

Environ 15 minutes, à faire une fois. Ensuite tu as un lien à partager à tes invités.

Le dossier contient :
- `supabase.sql` : la base de données, à coller dans Supabase.
- `site/` : la page web (5 fichiers), à mettre sur GitHub.

## 1. Créer la base Supabase (5 min)

1. Va sur [supabase.com](https://supabase.com), connecte-toi, puis **New project**. Nom : `miss-france-2027`. Choisis un mot de passe de base (tu n'en auras pas besoin ensuite) et la région **Europe (Paris ou Frankfurt)**. Clique sur **Create new project** et attends une minute.
2. Dans le menu de gauche, ouvre **SQL Editor**, puis **New query**. Colle tout le contenu de `supabase.sql` et clique sur **Run**. Le message attendu est « Success. No rows returned ».
3. Ouvre **Project Settings → API** (ou **API Keys**). Note deux valeurs :
   - **Project URL**, du type `https://abcdxyz.supabase.co`
   - la clé publique : **Publishable key** (`sb_publishable_…`) ou, sur un ancien écran, **anon public**.
   N'utilise jamais la clé `secret` ou `service_role`.

## 2. Mettre la page sur GitHub (8 min)

1. Sur [github.com/new](https://github.com/new), crée un dépôt nommé `miss-france-2027`, en **Public**, puis **Create repository**.
2. Sur la page du dépôt vide, clique sur **uploading an existing file**. Glisse les 5 fichiers du dossier `site/` (`index.html`, `app.js`, `data.js`, `config.js`, `style.css`), puis **Commit changes**.
3. Ouvre `config.js` dans le dépôt, clique sur le crayon ✏️, remplace les deux valeurs par celles de l'étape 1.3, puis **Commit changes**.
4. Va dans **Settings → Pages**. Sous « Branch », choisis `main` et `/ (root)`, puis **Save**.
5. Une ou deux minutes plus tard, l'adresse apparaît en haut de cette page : `https://<ton-pseudo>.github.io/miss-france-2027/`.

## 3. Lancer la partie

1. Ouvre l'adresse sur ton téléphone. La page propose **Créer la partie** : ton prénom, ton code perso, et le code de partie que tu donneras aux invités. Tu deviens maître du jeu.
2. L'onglet 🎬 **Maître du jeu** affiche le lien et un QR code à montrer aux invités.
3. Partie test dans la semaine, puis **Remettre à zéro** dans le même onglet (coche « Effacer aussi les joueurs » pour repartir de zéro). Change aussi le code de partie si tu veux.

## Mise à jour du 7 décembre (2 min)

Dans Supabase, **SQL Editor → New query**, colle le contenu de `migration-correction-resultats.sql` puis **Run**. Elle permet au maître du jeu de corriger un Top 15 ou un Top 5 déjà validé (onglet 🎬 → « Une erreur de saisie ? »).

## Le soir du 12 décembre

- **Avant l'émission** : tout le monde valide son Top 15.
- **Quand l'annonce du Top 15 commence** : 🎬 → **Fermer les pronos**. Coche les 15 qualifiées annoncées → **Valider les résultats**. La manche Top 5 s'ouvre toute seule, chacun choisit parmi les 15.
- Même chose pour le Top 5, puis pour la Miss France.
- Une erreur de saisie (Top 15, Top 5 ou gagnante) se corrige après coup dans l'onglet 🎬. Avant de valider le Top 15 ou le Top 5, une fenêtre de confirmation récapitule ta sélection.
- 🏆 **Classement → Mode télé** pour l'afficher en grand sur un ordinateur branché à la télé.
- Si tu dois t'absenter : 🎬 → **Passer la main** à un autre joueur.

## Après la soirée

Supabase gratuit limite à 2 projets actifs : tu peux mettre en pause ou supprimer `miss-france-2027` (Project Settings → General) pour libérer la place.
