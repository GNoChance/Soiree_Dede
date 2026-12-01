# Mode Survie — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** double élimination sur toute la soirée (matchs 1 contre 1, jeu voté par tous, autres spectateurs), tableau tenu par le serveur.

**Architecture :** nouvelle brique `supabase/features/soiree-survie.sql` : table `soiree_survies` (tableau en jsonb), RPC hôte `start_survie` / `stop_survie`, et des **triggers** qui lient une partie lancée pour les 2 combattants au match courant, lisent le résultat dans `match_players` à la fin de la partie et appliquent les forfaits au départ d'un joueur. Côté front, `src/features/soiree/survie/` (hook Realtime, carte double tableau, choix des participants, sacre) branché dans `SoireePage` ; le vote du jeu réutilise `soiree_votes` avec le style `survie`, et le lancement réutilise `launchReq` → `HostPanel` avec un sous-ensemble de joueurs.

**Tech Stack :** Postgres plpgsql (Supabase, tests PGlite), React 19 + TS + Tailwind 4 + framer-motion.

**Spec :** [docs/superpowers/specs/2026-12-01-mode-survie-design.md](../specs/2026-12-01-mode-survie-design.md)

## Global Constraints
- Ne modifier le code d'aucun jeu (`supabase/games/*`, moteurs) ni `start_match` / `finish_match` / `game_action` de `schema.sql`.
- RPC `security definer` + `set search_path = public, extensions` ; fichier SQL idempotent (`create or replace`, `if not exists`, `drop policy if exists`), `revoke`/`grant` en fin ; internes `_survie_*` révoqués pour `public, anon, authenticated`.
- 3 à 10 participants. Une Survie `running` au plus par soirée. Purge : garder les 5 dernières Survies par soirée.
- Le vote du jeu réutilise `open_game_vote` avec le style `'survie'` ; tout le monde vote (combattants compris), règles du vote inchangées.
- Jeux éligibles (`survie: true`) : morpion, quatre-a-la-suite, bataille-navale, bombe-a-mots, le-plus-proche, cerveau-en-fete, petit-bac, mini-golf, bowling, dede-kart, pas-de-bol, qui-suis-je, menteur.
- Résultat d'un match : vainqueur = `won = true` ; sinon meilleur (plus petit) `placement` ; sinon plus de `points` ; tout égal → égalité. 1re égalité → revanche sur le même jeu sans vote ; 2e → tirage au sort (`how = 'random'`). Partie annulée (aucune ligne `match_players`) → même match rejoué, nouveau vote.
- Grande finale en une manche, pas de remise à zéro. Classement final = `[champion] + out inversé`.
- Libellés : « ⚔️ Mode Survie », « Match suivant ▶ », « Arrêter la Survie », « Tableau des gagnants, tour N », « Tableau des perdants, tour N », « Grande finale », « forfait », « 🎲 Tirage au sort », « Voir le tableau ».
- Front : mobile, gros boutons, style « sticker book » (contours épais, `box-shadow: 4px 4px 0 <ink>`), thème clair et sombre. Nouveaux codes d'erreur dans `src/features/soiree/errors.ts`.
- Ne jamais lire `supabase/install.sql`, `install-parts/*`, `tenues-art.generated.ts`. Après une modif SQL : `npm run sql`. Commits directement sur `main`, pas de push.

## Modèle de données (partagé par toutes les tâches)
Table `public.soiree_survies` :
`id bigint identity pk`, `soiree_id uuid → soirees on delete cascade`, `created_by uuid → profiles`, `player_ids uuid[]`, `status text check in ('running','done','stopped')`, `losses jsonb {pid: 0|1|2}`, `byes jsonb {pid: n}`, `rounds jsonb []`, `cur jsonb {r, m} | null` (indices dans `rounds` / `matches`), `out uuid[]` (ordre d'élimination), `champion uuid null`, `ranking uuid[]`, `created_at`, `updated_at`.

Un tour : `{side: 'W'|'L'|'F', n: int (numéro dans son tableau, à partir de 1), bye: pid|null, matches: [match]}`.
Un match : `{a, b, winner: pid|null, loser: pid|null, how: null|'win'|'random'|'forfeit', draws: int, game_id: text|null, match_id: uuid|null, replay_game: text|null}`.
Un match est **joué** quand `how` n'est pas null. Phase dérivée : `running` + match courant avec `match_id` → partie en cours ; sans `match_id` → en attente (vote / lancement).

Type front (Task 3) :
```ts
export interface SurvieMatch { a: string; b: string; winner: string | null; loser: string | null; how: 'win' | 'random' | 'forfeit' | null; draws: number; game_id: string | null; match_id: string | null; replay_game: string | null }
export interface SurvieRound { side: 'W' | 'L' | 'F'; n: number; bye: string | null; matches: SurvieMatch[] }
export interface Survie { id: number; soiree_id: string; created_by: string; player_ids: string[]; status: 'running' | 'done' | 'stopped'; losses: Record<string, number>; byes: Record<string, number>; rounds: SurvieRound[]; cur: { r: number; m: number } | null; out: string[]; champion: string | null; ranking: string[]; created_at: string; updated_at: string }
```

## Algorithme du tour suivant (`_survie_next_round`)
```
présents = participants encore dans soiree_players
absents non éliminés → losses = 2, ajoutés à out (forfait)
W = présents à 0 défaite ; L = présents à 1 défaite ; last = side du dernier tour (null au début)
si dernier tour = 'F' joué → done (champion = vainqueur de F)
sinon si |W| = 1 et |L| = 1 → tour 'F' (a = W, b = L)
sinon si |W| + |L| <= 1 → done, champion = le restant ; aucun restant → status 'stopped'
sinon side = (last = 'W' et |L| >= 2) ? 'L' : (|W| >= 2 ? 'W' : 'L')
  pool mélangé ; impair → bye = un tiré au hasard parmi ceux qui ont le moins de byes ; byes[bye]++
  paires consécutives → matches ; cur = {r: nouveau tour, m: 0}
done → ranking = [champion] + reverse(out)
```

## Review Focus
1. Joueur qui quitte le salon pendant l'attente du match → forfait immédiat, la Survie avance (Task 2, test « départ »).
2. Partie annulée par l'hôte au milieu d'un match → le match reste à jouer, `match_id` remis à null, rien n'est compté (Task 2, test « abort »).
3. Partie lancée avec d'autres joueurs que les 2 combattants (ex. l'hôte lance un autre jeu pour tous) → non liée, ignorée par la Survie (Task 2, test « partie étrangère »).
4. Résultat compté deux fois (trigger rejoué, update de status répété) → idempotent (Task 2, test « double finish »).
5. Rechargement de la page chez l'hôte en pleine Survie → carte et bouton de lancement retrouvés depuis le serveur, pas de relance auto en double (Task 5 : la relance auto ne vaut que pour un vote vu s'ouvrir dans la session, comme aujourd'hui).

---

### Task 1 : SQL — table, création/arrêt, appariement, enregistrement d'un résultat

**Files :**
- Create : `supabase/features/soiree-survie.sql`
- Modify : `supabase/features/soiree-programme.sql:112` (ajouter `'survie'` aux styles valides)
- Test : `tools/sql-tests/survie.mjs` (modèle : `tools/sql-tests/programme.mjs`, même `bootDb`, `call`, `ok`, `has` ; 6 profils du seed)

**Interfaces :**
- Produces : `start_survie(p_soiree_id uuid, p_player_ids uuid[]) returns jsonb` ; `stop_survie(p_survie_id bigint) returns jsonb` ; internes `_survie_json(public.soiree_survies) returns jsonb` (= la ligne en jsonb), `_survie_next_round(p_id bigint) returns void`, `_survie_record(p_id bigint, p_winner uuid, p_how text) returns void` (enregistre le match courant : `p_winner` null = les deux perdent, pour le forfait double), `_survie_settle(p_id bigint) returns void` (tant que le match courant n'a pas de `match_id` et contient un absent : forfait ; les deux absents → les deux perdent).
- Codes d'erreur : `not_host`, `soiree_ended`, `invalid_players` (moins de 3, plus de 10, doublons), `player_not_in_soiree`, `survie_in_progress`, `match_in_progress`, `survie_not_found`.

- [ ] **Step 1 : tests qui échouent** dans `tools/sql-tests/survie.mjs` :
  - `start_survie` par un non-hôte → `not_host` ; 2 joueurs → `invalid_players` ; 11 ou doublon → `invalid_players` ; joueur hors salon → `player_not_in_soiree`.
  - Avec un vote `open` du programme : `start_survie` le clôt (`status = 'closed'`, `stopped_at` non null sur le dernier vote).
  - 5 joueurs : 1er tour `side = 'W'`, `n = 1`, 2 matchs, 1 `bye`, `cur = {r:0, m:0}` ; 2e `start_survie` → `survie_in_progress`.
  - `open_game_vote(sid, 'survie', ids)` accepté.
  - Simulation complète (via `_survie_record` appelé directement, superuser) à 3, 5, 8 et 10 joueurs en faisant toujours gagner `a`, puis à 6 joueurs avec vainqueurs au hasard : se termine en `done` ; nombre de matchs joués (`how` non null) = `2(N - 1) + losses[champion]` ; aucun joueur n'a joué un match après sa 2e défaite ; le dernier tour est `'F'` ; `ranking` contient les N joueurs une fois chacun, `ranking[0] = champion` ; `losses[champion] <= 1`.
  - `stop_survie` par non-hôte → `not_host` ; par l'hôte → `status = 'stopped'`, dernier vote `survie` ouvert clos avec `stopped_at` ; rappel idempotent sans erreur.
  - Purge : 7 Survies créées et arrêtées successivement → 5 lignes restantes pour la soirée.
- [ ] **Step 2 : lancer** `npm run sql && cd tools/sql-tests && node survie.mjs ../../supabase/install.sql` → ÉCHEC attendu.
- [ ] **Step 3 : implémenter** la table (RLS `select` via `public.is_soiree_member(soiree_id)`, grants et publication Realtime comme `soiree_votes`), les fonctions ci-dessus et l'algorithme de la section dédiée. `start_survie` : verrou `soirees ... for update`, refus si une partie non `finished` existe, clôt les votes comme `stop_game_votes` (même effet, pas besoin de l'appeler). `_survie_record` : met `winner/loser/how`, incrémente `losses` du perdant (des deux si `p_winner` null), ajoute à `out` à 2 défaites, passe au match non joué suivant du tour sinon `_survie_next_round`, puis `_survie_settle`. Toute écriture met `updated_at = now()`.
- [ ] **Step 4 : relancer les tests** → tous `OK`, et `node programme.mjs ../../supabase/install.sql` toujours vert.
- [ ] **Step 5 : commit** `git add supabase/features/soiree-survie.sql supabase/features/soiree-programme.sql tools/sql-tests/survie.mjs supabase/install.sql supabase/install-parts && git commit -m "Mode Survie : table, appariement et résultats (SQL)"`

### Task 2 : SQL — triggers (lien de partie, résultat, égalité, annulation, départ)

**Files :**
- Modify : `supabase/features/soiree-survie.sql`
- Test : `tools/sql-tests/survie.mjs` (section « triggers »)

**Interfaces :**
- Consumes : Task 1 (`_survie_record`, `_survie_settle`, modèle de données).
- Produces : triggers `soiree_survies_link` (AFTER INSERT on `matches`), `soiree_survies_result` (AFTER UPDATE OF status on `matches`, quand `new.status = 'finished' and old.status <> 'finished'`), `soiree_survies_leave` (AFTER DELETE on `soiree_players`). Fonctions trigger `_survie_on_match_insert()`, `_survie_on_match_finish()`, `_survie_on_leave()`.

Règles :
- **Lien** : Survie `running` de la soirée, match courant sans `match_id` ni `how`, et `new.state->'players'` (tableau ou objet, les deux existent) contient exactement `a` et `b` (2 éléments) → `match_id = new.id`, `game_id = new.game_id`. Sinon rien.
- **Résultat** : Survie dont le match courant a `match_id = new.id`. Lignes `match_players` de `a` et `b` (insérées par `finish_match` avant la mise à jour du statut). Aucune ligne → `match_id`, `game_id`, `replay_game` remis à null. Sinon règle du résultat (Global Constraints) ; égalité : `draws + 1` ; si `draws = 1` → `replay_game = game_id`, `match_id = null` ; si `draws >= 2` → vainqueur au hasard, `_survie_record(..., 'random')`. Sinon `_survie_record(..., 'win')`.
- **Départ** : pour la Survie `running` de la soirée, `_survie_settle` (ne touche pas un match dont la partie est en cours).

- [ ] **Step 1 : tests qui échouent** (les parties sont simulées par insertion directe, en superuser : `insert into matches(soiree_id, game_id, status, state) values (sid, 'morpion', 'playing', '{"players":[a,b]}')`, puis `insert into match_players(...)` et `update matches set status = 'finished', finished_at = now()`) :
  - « lien » : partie avec `a`,`b` → `match_id` posé ; « partie étrangère » : partie avec 3 joueurs ou d'autres joueurs → match courant inchangé.
  - « victoire » : `won` true pour `b` → `winner = b`, `how = 'win'`, `cur` avancé.
  - « placement » et « points » : sans `won`, placement 1 vs 2 → le 1 gagne ; placement égal, points 5 vs 3 → 5 gagne.
  - « égalité » : placement et points égaux → `draws = 1`, `replay_game = 'morpion'`, `match_id` null, `how` null ; 2e partie nulle → `how = 'random'`, vainqueur ∈ {a, b}.
  - « abort » : `update matches set status = 'finished'` sans lignes `match_players` → `match_id` null, `draws` inchangé, `how` null.
  - « double finish » : un 2e `update ... set finished_at = now()` sur la même partie ne change rien (`updated_at` identique, losses identiques).
  - « objet players » : `state = '{"players": {"<a>": {}, "<b>": {}}}'` lie aussi.
  - « départ » : `leave_soiree` d'un combattant du match courant en attente → forfait, adversaire vainqueur `how = 'forfeit'` ; départ pendant une partie liée → rien tant que la partie n'est pas finie.
- [ ] **Step 2 : lancer** les tests → ÉCHEC attendu.
- [ ] **Step 3 : implémenter** les trois fonctions trigger (`security definer`, `set search_path = public, extensions`) et les `create or replace trigger`. Verrouiller la ligne `soiree_survies` (`for update`) avant de la modifier.
- [ ] **Step 4 : relancer** `npm run sql && node survie.mjs …` et `node programme.mjs …`, `node pronos.mjs …`, `node spectateur.mjs …` → tous verts.
- [ ] **Step 5 : commit** « Mode Survie : triggers de partie, égalité, annulation, forfait (SQL) ».

### Task 3 : Front — données, jeux éligibles, vote `survie`

**Files :**
- Create : `src/features/soiree/survie/api.ts`, `src/features/soiree/survie/logic.ts`
- Modify : `src/games/types.ts` (champ `survie?: boolean` dans `GameDefinition`), les `index.ts` des 13 jeux éligibles (ou `makeDuelGame` pour ceux qui passent par lui), `src/features/soiree/programme/api.ts` (type du style de vote), `src/features/soiree/programme/styles.ts` (`styleMeta('survie')` → `{ emoji: '⚔️', label: 'Survie' }`), `src/features/soiree/errors.ts`

**Interfaces :**
- Produces (`api.ts`) : types `Survie`, `SurvieRound`, `SurvieMatch` (section Modèle) ; `startSurvie(soireeId: string, playerIds: string[]): Promise<{ survie: Survie | null; error: { message: string } | null }>` ; `stopSurvie(survieId: number)` (même forme) ; `useSurvie(soireeId: string | null): { survie: Survie | null; keep: (s: Survie) => void }` = dernière Survie de la soirée, Realtime INSERT + UPDATE, même garde-fous que `useLatestGameVote` (epoch, live, table absente silencieuse, `useResync`, ne jamais revenir à une version plus ancienne : comparer `id` puis `updated_at`).
- Produces (`logic.ts`) : `currentMatch(s: Survie): SurvieMatch | null` ; `roundLabel(r: SurvieRound): string` (libellés des Global Constraints, F → « Grande finale ») ; `survieGames(games: GameDefinition[]): GameDefinition[]` (`survie && minPlayers <= 2 && maxPlayers >= 2`) ; `pickSurvieCandidates(games: GameDefinition[], played: Set<string>): string[]` (3 au hasard, non joués d'abord, complétés par des joués) ; `playedInSurvie(s: Survie): Set<string>` (les `game_id` des matchs joués) ; `isEliminated(s: Survie, pid: string): boolean`.
- `GameVote['style']` devient `ProgrammeStyle | 'survie'` (exporter `VoteStyle`).
- Erreurs (`errors.ts`) : `invalid_players` « Il faut entre 3 et 10 joueurs. », `survie_in_progress` « Une Survie est déjà en cours. », `survie_not_found` « Cette Survie n'existe plus. » (plus `player_not_in_soiree` / `match_in_progress` si absents).

- [ ] **Step 1 : vérifier chaque jeu éligible à 2 joueurs** : dans `src/games/<id>/index.ts`, `minPlayers <= 2` ; dans `supabase/games/<id>.sql`, les résultats passés à `finish_match` distinguent 2 joueurs (`won`, `placement` ou `points`). Un jeu qui ne passe pas : ne pas le marquer, le noter dans le rapport.
- [ ] **Step 2 : implémenter** les fichiers ci-dessus.
- [ ] **Step 3 : vérifier** `npm run build` et `npm run lint` → sans erreur.
- [ ] **Step 4 : commit** « Mode Survie : données front, jeux éligibles, vote survie ».

### Task 4 : Front — composants Survie

**Files :**
- Create : `src/features/soiree/survie/SurvieStarter.tsx`, `SurvieBracket.tsx`, `SurvieCard.tsx`, `SurvieCrowning.tsx`, `SurviePoster.tsx`

**Interfaces :**
- Consumes : Task 3 (`Survie`, `currentMatch`, `roundLabel`, `isEliminated`), `PlayerInfo` / `byId` de `usePlayers`, composants existants (`Button`, `CheckableToken` de `SoireePage`/components, têtes de chibi utilisées par `Bracket` dans `src/features/duel/SessionBoard.tsx:215`, `ChampionCrowning` dans `src/features/duel/DuelSummary.tsx:151` — l'exporter ou s'en inspirer).
- Produces :
  - `SurvieStarter({ open, onClose, playerIds, byId, meId, onStart: (ids: string[]) => Promise<void> })` : présents cochés par défaut, bouton « ⚔️ Lancer la Survie » désactivé hors 3..10, message « Il faut entre 3 et 10 joueurs ».
  - `SurvieBracket({ survie, byId, meId })` : deux bandes « GAGNANTS » / « PERDANTS » + « Grande finale », tours en colonnes (défilement horizontal), vainqueur en gras, perdant barré, `how` affiché (« forfait », « 🎲 »), qualifié d'office, éliminés en chibi « pleurs » grisé (invité : avatar grisé).
  - `SurvieCard({ survie, byId, meId, isHost, onNext, onStop, onRelaunch, pendingWinner, onLaunchWinner, busy })` : titre « ⚔️ Mode Survie — N joueurs », `SurvieBracket`, « Prochain match : A ⚔️ B » + `roundLabel` ; chez l'hôte : `replay_game` présent → « Revanche : <jeu> ▶ » (`onRelaunch`) ; `pendingWinner` → « 🎉 <jeu> — Lancer ▶ » ; sinon « Match suivant ▶ » (`onNext`) ; « Arrêter la Survie » avec confirmation. Survie `done`/`stopped` : carte repliée « Voir le tableau ».
  - `SurviePoster({ survie, byId })` : affiche « A ⚔️ B — <roundLabel> », style `DuelTransition` (têtes face à face), pour l'en-tête du vote.
  - `SurvieCrowning({ survie, byId, meId, onClose })` : plein écran, chibi « champion » + couronne + confettis (`canvas-confetti`), classement final (1, 2, 3 puis le reste).
- [ ] **Step 1 : implémenter** les 5 composants (purs : données en props, aucun appel réseau).
- [ ] **Step 2 : vérifier** `npm run build` et `npm run lint`.
- [ ] **Step 3 : commit** « Mode Survie : composants (tableau, carte, choix, sacre) ».

### Task 5 : Front — intégration salon, vote et lancement

**Files :**
- Modify : `src/pages/SoireePage.tsx` (HostPanel `:659`, `launchReq` `:77`, `pendingWinner` `:127`, carte programme `:318`), `src/features/soiree/programme/VoteWatcher.tsx`, `src/features/soiree/programme/VoteOverlay.tsx`

**Interfaces :**
- Consumes : Tasks 3 et 4.
- `launchReq` devient `{ id: string; n: number; players?: string[] }` ; `HostPanel` : si `players` est fourni, `excluded` = présents hors `players` (les 2 combattants jouent, l'hôte anime s'il n'est pas combattant).

Comportement :
- Bouton hôte **« ⚔️ Mode Survie »** sous « 🎩 La soirée de … » (même `busy`) → `SurvieStarter` → `startSurvie` (+ `toastError`).
- Survie `running` : bouton de la soirée à thème, roue et `ProgrammeCard` masqués ; `SurvieCard` affichée chez tous.
- « Match suivant ▶ » : `openGameVote(soireeId, 'survie', pickSurvieCandidates(GAMES, playedInSurvie(survie)))`.
- Vote `style === 'survie'` : `VoteOverlay` affiche `SurviePoster` en tête (prop `intro?: ReactNode`, fournie par `VoteWatcher` qui lit `useSurvie`) ; `ProgrammeCard` ignore ce vote.
- Gagnant du vote `survie` : même logique `pendingWinner` / relance auto, mais `launchReq.players = [a, b]` du match courant.
- Revanche : `onRelaunch` → `setLaunchReq({ id: replay_game, n: Date.now(), players: [a, b] })`.
- Passage à `done` vu en direct → `SurvieCrowning` chez tous, une seule fois par Survie (clé sessionStorage `survie-crowned`).
- `stopSurvie` à l'arrêt ; ensuite roue et soirée à thème réapparaissent.

- [ ] **Step 1 : implémenter** l'intégration (garder `SoireePage` lisible : la logique Survie dans un hook `useSurvieSalon` de `src/features/soiree/survie/` si elle dépasse ~40 lignes).
- [ ] **Step 2 : vérifier** `npm run build`, `npm run lint`, et `node tools/sql-tests/survie.mjs supabase/install.sql` depuis `tools/sql-tests`.
- [ ] **Step 3 : commit** « Mode Survie : intégration au salon, vote et lancement ».
