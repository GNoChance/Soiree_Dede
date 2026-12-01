# « La soirée de <hôte> » : soirée à thème, chaque jeu voté par la bande

Date : 2026-12-01 · Taille : M (front + SQL)

## Pourquoi
En soirée, on perd du temps sur « on joue à quoi ? », et la roue tire au hasard sans tenir compte des envies de la bande. L'hôte choisit un style de soirée, et la bande vote le jeu suivant : tout le monde participe d'un seul tap, joueurs peu technophiles compris.

## Objectifs / non-objectifs / anti-objectifs
- **Objectifs** : bouton chez l'hôte → choix d'un style → à chaque tour, 3 jeux du style proposés à tous → vote en 30 s → le gagnant se lance via le flux de lancement existant. Tours en nombre illimité ; style modifiable à tout moment.
- **Non-objectifs (v1)** : classement cumulé, durée estimée des jeux, mode Survie / tableaux gagnants-perdants (projet suivant, qui réutilisera le vote).
- **Anti-objectifs** : la roue ne disparaît pas ; pas de règle en plus pour les invités ; le vote ne doit jamais bloquer la soirée (hôte absent, joueur qui ne vote pas).

## Approches considérées
- **A. Le programme se vote (retenue)** : chaque tour = vote parmi 3 jeux. Tout le monde participe ; coût : 30 s avant chaque jeu.
- B. Programme composé par l'hôte + vote séparé : deux outils concurrents, plus de boutons. Écartée.
- Première version à 4 étapes d'ambiance (échauffement / ça crie / finale) : **remplacée à la demande de l'utilisateur** par des styles de soirée portant sur tous les jeux.

## Décisions de l'utilisateur
- Approche A, avec **styles de soirée** et **tous les jeux** (y compris les duels), pas d'étapes fixes.
- Bouton au nom de l'hôte : **« 🎩 La soirée de <pseudo> »**.
- Égalité : **l'hôte tranche** parmi les ex aequo.
- Répartition des styles ci-dessous (validée).

## Styles (champ `styles` dans `GameDefinition`, un jeu peut en avoir plusieurs)
- 🧠 **Culture** : petit-bac, cerveau-en-fete, le-plus-proche, qui-suis-je, bombe-a-mots, nom-de-code, devine-en-equipe
- 👨‍👩‍👧 **Famille** : dede-party, pas-de-bol, dede-kart, bowling, mini-golf, dessine-devine, tu-preferes, qui-de-nous, tour-des-potes, kems
- 🎭 **Bluff & ambiance** : loup-garou, undercover, menteur, action-ou-verite, qui-de-nous
- ⚔️ **Duels** : morpion, quatre-a-la-suite, echecs, bataille-navale
- 🎲 **Un peu de tout** : tous les jeux (pas de champ, calculé)

## Comportement
1. Salon, panneau hôte (à côté de « Faire tourner la roue ») : bouton **« 🎩 La soirée de Kevin »** → choix du style (5 grosses tuiles). Désactivé pendant une partie (même règle `busy` que la roue).
2. Ouverture d'un tour (par l'hôte) : 3 jeux tirés dans le style, compatibles avec le nombre de joueurs présents (`minPlayers`/`maxPlayers`), de préférence pas encore joués dans la soirée. Moins de 3 disponibles : compléter avec des jeux déjà joués du style, puis avec « Un peu de tout ».
3. Tous les membres du salon (invités compris) voient une carte plein écran de vote, comme la roue (y compris hors salon, à la manière de `WheelWatcher`) : 3 gros boutons jeu (emoji + nom + couleur), voix par jeu, `VoterStrip` (« 4/6 ont voté »), compte à rebours 30 s. Vote modifiable tant que c'est ouvert.
4. Clôture : à l'échéance ou dès que tous les joueurs ont voté. Gagnant = le plus de voix ; zéro voix = hasard parmi les 3 ; égalité → l'hôte choisit parmi les ex aequo (les autres voient « Kevin tranche… ») ; hôte absent pendant une égalité → hasard 15 s plus tard.
5. Annonce du gagnant à tous (petite célébration), puis chez l'hôte lancement via le flux existant (`setLaunchReq` → `HostPanel`, écran d'options compris) → `LaunchCountdown` pour tous.
6. Retour au salon après la partie : une carte « Soirée Culture 🧠 » chez tous (style + jeux déjà gagnés ce soir) ; l'hôte a **« Voter pour le jeu suivant ▶ »**, **« Changer de style »** et **« Arrêter »** (la roue reste disponible).

```
🧠 Soirée Culture — Qu'est-ce qu'on joue ?
 [ 📝 Petit bac          ●●○ ]
 [ 🧠 Cerveau en fête    ●○○ ]
 [ 💣 Bombe à mots       ○○○ ]
 4/6 ont voté · ⏱ 0:18
```

## Contraintes techniques (conventions du projet)
- État serveur autoritaire, RPC SQL `security definer`, pas d'Edge Functions ; nouvelle brique `supabase/features/soiree-programme.sql` (idempotente, `revoke` en fin), puis `npm run sql` et collage des morceaux dans Supabase.
- S'inspirer de la roue (`spin_game_wheel` dans `supabase/features/soiree-hote.sql`, `useWheelSpins` dans `src/features/soiree/hostTools.ts`) : table lisible par les joueurs du salon (RLS) + Realtime pour diffuser ouverture, votes et clôture.
- Modèle de données suggéré : table `soiree_votes` (id, soiree_id, style, game_ids text[], votes jsonb {profile_id: game_id}, deadline, winner, status open|tie|closed, created_at). Le style courant = celui du dernier vote. RPC : ouvrir un tour (hôte seul, 2 à 3 ids distincts), voter (joueur du salon, jeu ∈ game_ids, vote ouvert), clôturer (idempotente, type `tick`, appelable par tous après l'échéance ou quand tous ont voté), trancher (hôte seul, statut `tie`), arrêter.
- Tirage des candidats côté hôte (registre et styles côté front) ; le serveur vérifie seulement les ids.
- Échéance : `deadline` ISO + `useCountdown` (`@/features/soiree/useServerClock`).
- Nouveaux codes d'erreur → `src/features/soiree/errors.ts`.
- Mobile, gros boutons, style « sticker book » (contours épais, ombre décalée), thème clair et sombre.

## Laissé au constructeur
- Noms des composants, emplacement exact de la carte (réutiliser `GameWheel` / `WheelWatcher` / `VoterStrip` au maximum).
- Détection « déjà joué dans la soirée » (matches du salon).
- Animation d'annonce du gagnant.
