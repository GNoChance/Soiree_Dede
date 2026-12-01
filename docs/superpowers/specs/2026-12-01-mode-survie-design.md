# « ⚔️ Mode Survie » : double élimination sur toute la soirée

Date : 2026-12-01 · Taille : M (SQL + front) · Suite de [la soirée à thème](2026-12-01-soiree-programme-vote-design.md) (réutilise son vote).

## Pourquoi
Donner un fil rouge compétitif à la soirée : tout le monde s'affronte en face-à-face sur plusieurs jeux, on a droit à une défaite, et la bande vit chaque match (vote du jeu, paris, tableau en direct) jusqu'au sacre d'un champion.

## Objectifs / non-objectifs / anti-objectifs
- **Objectifs** : l'hôte lance une Survie (3 à 10 joueurs) ; chaque match = partie normale à 2 joueurs, jeu voté par tous parmi 3, les autres en spectateurs (paris compris) ; 2 défaites = éliminé ; grande finale ; sacre ; double tableau en direct dans le salon.
- **Non-objectifs (v1)** : remise à zéro de la grande finale (bracket reset), XP ou tenue spéciale pour le champion, historique des Survies passées, matchs en équipes.
- **Anti-objectifs** : ne modifier le code d'aucun jeu ; la Survie ne doit jamais bloquer la soirée (hôte peut arrêter à tout moment, la roue et le reste restent utilisables après arrêt) ; pas de règle en plus pour les invités.

## Approches considérées
- **A. Tableau porté par la soirée (retenue)** : nouvelle table serveur, chaque match = partie normale lancée pour 2 via `start_match` (`player_ids`), résultat lu à la fin de la partie. Marche avec tous les jeux, survit au rechargement de l'hôte.
- B. Mode « double élimination » dans le socle duel : limité aux 4 jeux de plateau. Écartée.
- C. Tableau tenu par le téléphone de l'hôte : perdu au rechargement, mal partagé. Écartée.

## Décisions de l'utilisateur
- Matchs en **face-à-face 1 contre 1**, les autres **spectateurs** (et parieurs).
- **Tout le monde vote** le jeu de chaque match parmi 3 (réutilise `soiree_votes`).
- Déroulé validé : affiche de combat avant chaque match, perdant du tableau des gagnants → tableau des perdants, 2e défaite = éliminé (chibi « pleurs » grisé), égalité → revanche puis tirage au sort, grande finale en une manche, sacre (couronne, confettis), double tableau en direct, l'hôte peut arrêter.

## Jeux éligibles (champ `survie: true` dans `GameDefinition`)
morpion, quatre-a-la-suite, bataille-navale, bombe-a-mots, le-plus-proche, cerveau-en-fete, petit-bac, mini-golf, bowling, dede-kart, pas-de-bol, qui-suis-je, menteur.
Exclus : echecs, tour-des-potes, dede-party (trop longs) et tout jeu dont `minPlayers > 2`. À vérifier par le constructeur : chaque jeu éligible accepte bien 2 joueurs ; sinon le retirer de la liste et le signaler.

## Comportement
1. **Lancement** : panneau hôte, bouton **« ⚔️ Mode Survie »** (à côté de « 🎩 La soirée de … », même règle `busy`). Écran de choix des participants : présents cochés par défaut, 3 à 10. Lancer une Survie arrête la soirée à thème en cours (`stop_game_votes`) ; pendant la Survie, le bouton de la soirée à thème et la roue sont masqués chez l'hôte.
2. **Appariement (choix de Claude)** : pas d'arbre fixe tiré à l'avance, mais des **tours** qui alternent tableau des gagnants (joueurs à 0 défaite) et tableau des perdants (joueurs à 1 défaite). Dans chaque tour, les joueurs du tableau sont appariés au hasard ; nombre impair → un qualifié d'office, de préférence quelqu'un qui ne l'a pas encore été. Plus simple qu'un arbre à byes pour 3 à 10 joueurs, et la règle « 2 défaites = éliminé » est respectée. Ordre : on joue le tour des gagnants, puis celui des perdants, et ainsi de suite ; un tableau à 1 joueur (ou 0) ne joue pas de tour.
3. **Grande finale** : quand il reste exactement 1 joueur à 0 défaite et 1 à 1 défaite. Une seule manche ; le vainqueur est champion. Cas limite : plus personne à 1 défaite et 1 seul à 0 → champion directement.
4. **Chaque match** : affiche de combat plein écran chez tous (réutiliser `DuelTransition` : « Kéké ⚔️ Mika — Tableau des gagnants, tour 1 »), puis vote du jeu parmi 3 jeux éligibles (de préférence pas encore joués dans cette Survie), avec les règles du vote existant (30 s, égalité → l'hôte tranche). Puis le jeu gagnant se lance via le flux existant (`pendingWinner` → « Lancer ▶ » → `HostPanel`, pronos, `LaunchCountdown`) avec **les 2 combattants seulement** ; les autres sont spectateurs.
5. **Résultat** (lu côté serveur à la fin de la partie, dans `match_players`) : vainqueur = `won = true`, sinon meilleur `placement` ; même placement (ou personne gagnant) = **égalité** → **revanche sur le même jeu** sans nouveau vote ; 2e égalité → tirage au sort, affiché « 🎲 Tirage au sort ». Partie annulée par l'hôte (`abort`, pas de résultats) → le même match est rejoué, avec un nouveau vote.
6. **Départ d'un joueur** (quitte le salon) : il perd par **forfait** son match en cours ou suivant (l'adversaire passe, affiché « forfait »).
7. **Entre deux matchs** : carte Survie dans le salon chez tous : double tableau (tours en colonnes, têtes de chibi, vainqueur en gras, perdant barré, éliminés en chibi « pleurs » grisé), « Prochain match : A ⚔️ B ». L'hôte a **« Match suivant ▶ »** (déclenche affiche + vote) et **« Arrêter la Survie »** (confirmation).
8. **Sacre** : écran plein écran pour tous, chibi « champion » avec couronne + confettis (réutiliser `ChampionCrowning`). Classement final : 1 champion, 2 finaliste, 3 perdant de la dernière manche du tableau des perdants, puis par ordre d'élimination inverse. Après le sacre (ou un arrêt), la carte reste consultable (« Voir le tableau ») jusqu'à la Survie suivante ; la roue et la soirée à thème redeviennent disponibles. Arrêt en cours : pas de champion, tableau figé.

```
⚔️ Mode Survie — 6 joueurs
 GAGNANTS   T1            T2
            Kéké ✔ / Mika  Kéké / Nini
            Nini ✔ / Dédé
            Cycy (qualifié)
 PERDANTS   T1
            Mika / Dédé
 Prochain match : Kéké ⚔️ Nini  [Match suivant ▶]
```

## Contraintes techniques (conventions du projet)
- État serveur autoritaire, RPC SQL `security definer` + `set search_path = public, extensions`, pas d'Edge Functions. Nouvelle brique `supabase/features/soiree-survie.sql`, idempotente, `revoke` en fin, chargée après `soiree-programme.sql` ; puis `npm run sql` et rappel de coller les morceaux dans Supabase. Tests PGlite `tools/sql-tests/survie.mjs`.
- Une Survie active au plus par soirée. Table lisible par les joueurs du salon (RLS) + Realtime (comme `soiree_votes`). Purge : garder les 5 dernières par soirée.
- Lien partie ↔ match de Survie et lecture du résultat **côté serveur** (l'hôte peut être absent ou recharger) sans modifier les moteurs de jeu ni `start_match`/`finish_match` au-delà d'un ajout minimal (ex. trigger sur `matches`/`match_players`, ou RPC appelée par l'hôte juste après `start_match` en complément d'un garde-fou serveur). Le résultat ne doit être compté qu'une fois (idempotent).
- Le vote réutilise `open_game_vote` etc. avec un style dédié `survie` (à ajouter aux styles valides) ; la carte de la soirée à thème ignore les votes `survie`.
- RPC hôte seul : créer, match suivant, arrêter ; tout joueur peut déclencher les étapes « tick » idempotentes (forfait, tirage) comme pour le vote.
- Nouveaux codes d'erreur → `src/features/soiree/errors.ts`.
- Front : `src/features/soiree/survie/` ; réutiliser `Bracket`, `DuelTransition`, `ChampionCrowning`, `VoteOverlay`, chibis. Mobile, gros boutons, style « sticker book », thème clair et sombre.

## Précisions (choix de Claude après relecture)
- **Qui lance** : l'hôte, via le flux existant (comme toute partie : `start_match` est réservé à l'hôte). Hôte absent → la Survie attend, comme le reste de la soirée. Si l'hôte change (transfert existant), le nouvel hôte reprend la main.
- **Résultat** : vainqueur = `won = true` ; sinon meilleur `placement` ; sinon plus de `points` ; tout égal → égalité. Le constructeur vérifie pour chaque jeu éligible qu'une partie à 2 donne bien un vainqueur par cette règle ; sinon il retire le jeu de la liste et le signale.
- **Candidats du vote** : tirés côté hôte parmi les jeux éligibles compatibles à 2 joueurs, en priorité ceux pas encore joués dans cette Survie, puis complétés par des jeux déjà joués.
- **Votants** : règles du vote existant, inchangées ; les 2 combattants votent aussi (« tout le monde vote »).
- **Départs** : un joueur qui quitte le salon perd par forfait ses matchs restants ; s'il ne reste qu'un joueur non éliminé, il est sacré champion.
- **Paris** : le flux de lancement existant (pronos compris) est utilisé tel quel ; rien de plus.
- **Invités** : avatar habituel ; l'effet « éliminé » = avatar grisé.

## Laissé au constructeur
- Schéma exact de la table et du JSON du tableau, noms des RPC et composants.
- Mécanisme exact de liaison partie ↔ match (dans les contraintes ci-dessus).
- Mise en page du double tableau sur petit écran (défilement horizontal accepté).
