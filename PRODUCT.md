# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Lionel et une quinzaine d'invités, une soirée entre amis devant l'élection de Miss France 2027 (samedi 12 décembre 2026, TF1, en direct du Futuroscope). Chaque joueur fait ses pronostics sur son propre téléphone, dans un salon, en regardant l'émission. Le maître du jeu (Lionel par défaut, rôle transférable) ferme les manches et saisit les résultats à la main pendant le direct.

## Product Purpose
Faire des pronostics sur les 31 candidates et suivre un classement en direct pendant l'émission, avec une visualisation rapide de chaque Miss (photo, région, âge, métier, taille). Réussite : tout le monde joue sans explication, le maître du jeu suit le rythme du direct, et le classement anime la soirée jusqu'au couronnement.

## Positioning
Un jeu privé pour une seule soirée, calé sur le déroulé réel de l'émission (Top 15, Top 5, Miss France), sans compte ni installation : un lien ou un QR code, un prénom et un code à 4 chiffres.

## Operating Context
- Accès par lien d'invitation `?code=XXXX`, QR code ou partage, sur mobile.
- 3 manches : Top 15 (1 pt par qualifiée trouvée), Top 5 parmi les 15 (3 pts), gagnante parmi les 5 (10 pts). Égalité : gagnante, puis Top 5, puis ex æquo.
- Mode « Avant l'émission » facultatif : ⭐ Top 5 et 👑 Miss choisis d'avance, deuxième classement séparé, même barème.
- Pronostics cachés pendant une manche, visibles à sa fermeture. Les retardataires jouent les manches restantes.
- Classement « Mode télé » affiché en grand sur un ordinateur branché à la télévision.
- Partie test dans la semaine, puis remise à zéro par le maître du jeu.

## Capabilities and Constraints
- Site statique (HTML/CSS/JS sans framework) sur GitHub Pages, dépôt public `lionelgossec/miss-france-2027`.
- Données dans Supabase (offre gratuite), logique dans des fonctions RPC `mf_*`, tables fermées en accès anonyme, rafraîchissement toutes les 3 s.
- Une seule partie, protégée par un code de partie à 4 chiffres ; joueur = prénom + code perso (reconnexion sur un autre téléphone).
- Résultats saisis à la main : aucune source automatique fiable.
- Fichiers versionnés `?v=` contre le cache.
- Durée de vie : une soirée ; le projet Supabase est supprimé ensuite. Réutilisation pour Miss France 2028 non décidée.

## Brand Commitments
- Langue : français, tutoiement, ton complice entre amis (confirmé).
- Nom affiché : « Pronos Miss France 2027 ».
- Repères emoji déjà utilisés comme signalétique : 👑 couronne, ⭐ Top 5 d'avance, 🎯 Jouer, 🏆 Classement, 👀 Pronos, 🎬 Maître du jeu.

## Evidence on Hand
- Les 31 candidates réelles dans `data.js` (région, nom, âge, taille, ville, métier). Sources : Wikipédia, Orange Divertissements.
- Photos officielles chargées depuis static1.ozap.com, non copiées dans le dépôt ; repli sur les initiales si une photo ne charge pas. Deux métiers manquent (Champagne-Ardenne, Rhône-Alpes) : ne pas les inventer.
- Pas de logo officiel Miss France ni de marque TF1 : ne pas les reproduire.

## Product Principles
1. Le direct commande : chaque écran doit se lire et se valider en quelques secondes, sans quitter l'émission des yeux trop longtemps.
2. Zéro friction d'entrée : pas de compte, pas d'installation, un code suffit.
3. Le maître du jeu ne doit jamais être bloqué : actions réversibles, correction possible après coup, rôle transférable.
4. La fête d'abord : le suspense (pronos cachés) et la révélation (classement, confettis) font partie du jeu.
5. Les candidates sont présentées avec respect, à partir de faits publics uniquement.

## Accessibility & Inclusion
Aucun besoin particulier signalé. Le mode télé doit rester lisible de loin, et une quinzaine de joueurs doit tenir dans le classement.
