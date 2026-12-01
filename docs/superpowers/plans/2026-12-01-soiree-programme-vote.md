# « La soirée de <hôte> » (soirée à thème + vote des jeux) — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** L'hôte choisit un style de soirée ; à chaque tour, 3 jeux du style sont soumis au vote de tous (30 s) et le gagnant se lance via le flux existant.

**Architecture:** Une brique SQL `soiree-programme.sql` (table `soiree_votes` + RPC `security definer`, Realtime INSERT/UPDATE) calquée sur la roue (`soiree_wheel_spins`). Côté front, un dossier `src/features/soiree/programme/` : styles + tirage des candidats (pur), API/hook Realtime, carte de vote plein écran (tous, y compris hors salon via un watcher comme `WheelWatcher`), carte programme du salon et boutons hôte branchés sur `launchReq` de `SoireePage`.

**Tech Stack:** Supabase (PL/pgSQL, RLS, Realtime), React 19 + TS, zustand, framer-motion, Tailwind 4. Tests SQL : PGlite (`tools/sql-tests`).

**Spec:** `docs/superpowers/specs/2026-12-01-soiree-programme-vote-design.md`

## Global Constraints
- Styles (ids fixes) : `culture` 🧠 Culture · `famille` 👨‍👩‍👧 Famille · `bluff` 🎭 Bluff & ambiance · `duels` ⚔️ Duels · `tout` 🎲 Un peu de tout.
- Répartition (champ `styles` des `definition`) — `tout` n'est jamais stocké, il est calculé (tous les jeux) :
  - culture : petit-bac, cerveau-en-fete, le-plus-proche, qui-suis-je, bombe-a-mots, nom-de-code, devine-en-equipe
  - famille : dede-party, pas-de-bol, dede-kart, bowling, mini-golf, dessine-devine, tu-preferes, qui-de-nous, tour-des-potes, kems
  - bluff : loup-garou, undercover, menteur, action-ou-verite, qui-de-nous
  - duels : morpion, quatre-a-la-suite, echecs, bataille-navale
- Bouton hôte : **« 🎩 La soirée de <pseudo de l'hôte> »**. Vote : **3** candidats (2 minimum), **30 s**. Égalité : l'hôte tranche ; sans décision, hasard **15 s** plus tard. Zéro voix : hasard parmi les candidats.
- Conventions : RPC `security definer` + `set search_path = public, extensions`, fichier idempotent terminé par les `revoke`/`grant` ; nouveaux codes d'erreur dans `src/features/soiree/errors.ts` ; minuteurs via `deadline` ISO + `useCountdown` (`@/features/soiree/useServerClock`) ; textes en français ; gros boutons, style sticker (contour épais, `shadow-sticker-sm`), thème clair et sombre.
- Ne pas lire `supabase/install.sql` ni `install-parts/*` (générés) ; les régénérer avec `npm run sql`.
- Commits directement sur `main`, message en français, terminé par `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` (adapter au modèle qui commite).

## Review Focus
1. **Joueur qui rejoint ou quitte pendant un vote** : « tout le monde a voté » se calcule sur les `soiree_players` actuels ; un départ ne bloque pas la clôture, la voix d'un joueur parti ne compte plus.
2. **Gagnant lancé deux fois** (UPDATE Realtime reçu deux fois, rechargement de l'hôte, hôte sur deux appareils) : le lancement chez l'hôte est gardé par l'id du vote (mémorisé en `sessionStorage`), et `launchReq` ne part qu'une fois.
3. **Rechargement / arrivée en plein vote** : la carte de vote se reconstruit depuis le dernier vote serveur (fetch initial), pas seulement depuis les événements Realtime.
4. **Peu de jeux compatibles** (2 joueurs en style Bluff : loup-garou, undercover, action-ou-verite demandent 3+) : compléter jusqu'à 3 avec le style `tout` ; si moins de 2 jeux compatibles au total, bouton désactivé avec explication.
5. **Vote envoyé après l'échéance** (horloge du téléphone décalée) : le serveur refuse (`vote_closed`) et le front affiche le résultat au lieu d'une erreur rouge.

---

### Task 1 : brique SQL `soiree-programme.sql` + tests PGlite

**Files:**
- Create: `supabase/features/soiree-programme.sql`
- Create: `tools/sql-tests/programme.mjs`
- Regenerate: `supabase/install.sql`, `supabase/install-parts/*` (via `npm run sql`)

**Interfaces:**
- Produces (SQL, toutes renvoient `jsonb` = la ligne du vote via `public._game_vote_json(public.soiree_votes)`) :
  - table `public.soiree_votes(id bigint identity pk, soiree_id uuid → soirees on delete cascade, host_id uuid → profiles, style text, game_ids text[], votes jsonb default '{}' /* {profile_id: game_id} */, deadline timestamptz, winner text null, status text check (status in ('open','tie','closed')), stopped_at timestamptz null, created_at timestamptz default now())` ; index `(soiree_id, id)` ; RLS select `using (public.is_soiree_member(soiree_id))` ; `grant select` à `authenticated` ; ajout idempotent à la publication `supabase_realtime` (même bloc `do $$` que `soiree_wheel_spins`).
  - JSON renvoyé : `{id, soiree_id, style, game_ids, votes, deadline, winner, status, stopped_at, created_at}`.
  - `open_game_vote(p_soiree_id uuid, p_style text, p_game_ids text[]) returns jsonb` — hôte seul (`not_host`), soirée trouvée (`soiree_not_found`) et non terminée (`soiree_ended`), pas de match `lobby|playing` (`match_in_progress`), pas de vote `open|tie` non arrêté dans la soirée (`vote_in_progress`), style ∈ les 5 ids (`invalid_style`), 2 à 3 ids distincts au format `^[a-z0-9_-]{1,40}$` (`invalid_vote`). `deadline = now() + 30 s`. Purge : garder les 20 derniers votes de la soirée.
  - `cast_game_vote(p_vote_id bigint, p_game_id text) returns jsonb` — vote existant (`vote_not_found`), appelant membre (`not_in_soiree`), `status = 'open'` et `now() < deadline` (`vote_closed`), jeu ∈ `game_ids` (`invalid_vote`). Écrit `votes[profile] = game` (re-vote = remplace), puis si tous les `soiree_players` actuels ont voté → résolution immédiate.
  - `close_game_vote(p_vote_id bigint) returns jsonb` — membre ; idempotente. `open` et (échéance passée ou tous ont voté) → résolution. `tie` et échéance passée → hasard parmi les ex aequo → `closed`. Sinon renvoie la ligne inchangée.
  - Résolution (fonction interne `_resolve_game_vote(p_id bigint)`, non exposée) : décompte des voix **des joueurs encore présents** ; 0 voix → hasard parmi `game_ids` ; un seul max → `winner`, `closed` ; plusieurs max → `status = 'tie'`, `deadline = now() + 15 s`, `winner` null.
  - `decide_game_vote(p_vote_id bigint, p_game_id text) returns jsonb` — hôte seul, `status = 'tie'` (`vote_closed` sinon), jeu parmi les ex aequo (`invalid_vote`) → `closed`.
  - `stop_game_votes(p_soiree_id uuid) returns jsonb` — hôte seul ; passe les votes `open|tie` en `closed` (winner null) et pose `stopped_at = now()` sur le dernier vote ; renvoie ce dernier vote (ou `null` s'il n'y en a pas).
  - `revoke all … from public, anon` + `grant execute … to authenticated` sur les 5 RPC ; `revoke all` total sur `_resolve_game_vote` et `_game_vote_json`.

- [ ] **Step 1 : écrire le test `tools/sql-tests/programme.mjs`** (même squelette que `invites.mjs` : `bootDb`, `ok`, `call(i, q, p)`, 3 profils A=hôte, B, C ; `create_soiree` par A avec [B, C]). Assertions :
  - `open par B` → erreur contient `not_host` ; `style 'xyz'` → `invalid_style` ; `1 seul id` et `4 ids` → `invalid_vote`.
  - `open OK` → `status='open'`, `game_ids.length===3`, deadline ≈ now+30 s.
  - `2e open pendant un vote` → `vote_in_progress`.
  - `vote hors liste` → `invalid_vote` ; `vote d'un non-membre` (4e profil) → `not_in_soiree`.
  - `A vote X, B vote Y, B revote X` → `votes` a 2 entrées, B = X ; statut encore `open`.
  - `C vote Y` → tous ont voté → `status='closed'`, `winner=X`.
  - Égalité : nouveau vote, A→X, B→Y, puis forcer l'échéance (`update soiree_votes set deadline = now() - interval '1 s'`) + `close_game_vote` → `status='tie'` ; `decide` par B → `not_host` ; `decide` par A avec Z (non ex aequo) → `invalid_vote` ; `decide` A→Y → `closed`, `winner=Y`.
  - Égalité sans décision : forcer échéance du `tie` + `close_game_vote` → `closed`, `winner ∈ {X,Y}`.
  - Zéro voix : nouveau vote, forcer échéance, `close` → `closed`, `winner ∈ game_ids`.
  - Vote après échéance → `vote_closed`.
  - Départ : nouveau vote, A et B votent, C quitte (`leave_soiree`), `close_game_vote` → `closed` (tous les présents ont voté).
  - `close_game_vote` appelé 2 fois sur un vote fermé → `winner` inchangé.
  - `stop_game_votes` par A pendant un vote ouvert → ce vote `closed`, `stopped_at` non null ; `open` suivant de nouveau autorisé.
  - `open` pendant un match `playing` (insert direct dans `matches`) → `match_in_progress`.

- [ ] **Step 2 : lancer le test, vérifier qu'il échoue**
  Run : `cd tools/sql-tests && npm ci && node programme.mjs ../../supabase/install.sql`
  Attendu : échec (fonction `open_game_vote` inconnue).

- [ ] **Step 3 : écrire `supabase/features/soiree-programme.sql`** selon les interfaces ci-dessus (calqué sur la section roue de `supabase/features/soiree-hote.sql:85-141` ; verrouiller le vote avec `select … for update` dans `cast`/`close`/`decide`). En-tête de commentaire listant les codes d'erreur.

- [ ] **Step 4 : régénérer et relancer**
  Run : `npm run sql && cd tools/sql-tests && node programme.mjs ../../supabase/install.sql`
  Attendu : que des `OK`, code de sortie 0 (boot vérifie aussi l'idempotence).

- [ ] **Step 5 : non-régression** — Run : `cd tools/sql-tests && node invites.mjs ../../supabase/install.sql && node pronos.mjs ../../supabase/install.sql` → que des `OK`.

- [ ] **Step 6 : commit** — `git add supabase/features/soiree-programme.sql supabase/install.sql supabase/install-parts tools/sql-tests/programme.mjs` ; message « Soirée à thème : brique SQL du vote des jeux (soiree_votes + RPC) et tests PGlite ».

### Task 2 : styles des jeux + tirage des candidats + API front

**Files:**
- Modify: `src/games/types.ts` (ajout du champ dans `GameDefinition`)
- Modify: `src/games/<id>/index.ts` pour les 25 jeux listés dans Global Constraints (ajouter `styles: [...]` ; les jeux sans style n'en ont pas)
- Create: `src/features/soiree/programme/styles.ts`
- Create: `src/features/soiree/programme/api.ts`
- Modify: `src/features/soiree/errors.ts`

**Interfaces:**
- Consumes : RPC de la Task 1.
- Produces :
  - `types.ts` : `export type GameStyle = 'culture' | 'famille' | 'bluff' | 'duels'` ; `GameDefinition.styles?: GameStyle[]`.
  - `styles.ts` : `export type ProgrammeStyle = GameStyle | 'tout'` ; `export const PROGRAMME_STYLES: { id: ProgrammeStyle; emoji: string; label: string }[]` (ordre : culture, famille, bluff, duels, tout ; libellés exacts de Global Constraints) ; `export function styleMeta(id: string)` ; `export function pickCandidates(games: GameDefinition[], style: ProgrammeStyle, playerCount: number, playedIds: Set<string>, rnd = Math.random): string[]` — compatibles (`minPlayers ≤ n ≤ maxPlayers`) du style, non joués d'abord (mélangés), puis joués du style, puis complétés avec n'importe quel jeu compatible ; renvoie au plus 3 ids distincts (tableau de longueur < 2 ⇒ le front désactive).
  - `api.ts` : `export interface GameVote { id: number; soiree_id: string; style: ProgrammeStyle; game_ids: string[]; votes: Record<string, string>; deadline: string; winner: string | null; status: 'open' | 'tie' | 'closed'; stopped_at: string | null; created_at: string }` ; wrappers `openGameVote(soireeId, style, gameIds)`, `castGameVote(voteId, gameId)`, `closeGameVote(voteId)`, `decideGameVote(voteId, gameId)`, `stopGameVotes(soireeId)` → `{ vote: GameVote | null; error }` (même style que `spinWheel` dans `hostTools.ts`, client `loose`) ; `export function useLatestGameVote(soireeId: string | null): GameVote | null` — fetch initial du dernier vote de la soirée puis abonnement Realtime `postgres_changes` INSERT + UPDATE sur `soiree_votes` filtré `soiree_id=eq.<id>` (canal unique par soirée ; garder le plus grand `id`, et pour un même `id` la version reçue en dernier) ; refetch sur `useResync` si disponible dans le projet.
  - `errors.ts` : `vote_in_progress: 'Un vote est déjà en cours !'`, `invalid_vote: 'Ce jeu ne fait pas partie du vote.'`, `invalid_style: 'Style de soirée inconnu.'`, `vote_closed: 'Trop tard, le vote est terminé !'`, `vote_not_found: 'Ce vote n’existe plus.'`.

- [ ] **Step 1 : ajouter le type et les `styles` aux 25 jeux** (répartition exacte de Global Constraints ; qui-de-nous a `['famille', 'bluff']`).
- [ ] **Step 2 : écrire `styles.ts` et `api.ts`, ajouter les codes d'erreur.**
- [ ] **Step 3 : vérifier** — Run : `npm run build 2>&1 | tail -20 && npx eslint src/features/soiree/programme src/games` → build OK, 0 erreur lint.
- [ ] **Step 4 : contrôle de la répartition** — Run : `grep -l "styles:" src/games/*/index.ts | wc -l` → `25`.
- [ ] **Step 5 : commit** — « Soirée à thème : styles des jeux, tirage des candidats et API du vote ».

### Task 3 : carte de vote plein écran (tous les joueurs)

**Files:**
- Create: `src/features/soiree/programme/VoteOverlay.tsx`
- Create: `src/features/soiree/programme/VoteWatcher.tsx`
- Modify: `src/components/layout/Layouts.tsx` (monter `<VoteWatcher />` à côté de `<WheelWatcher />`, ligne ~52)

**Interfaces:**
- Consumes : `GameVote`, `useLatestGameVote`, `castGameVote`, `closeGameVote`, `decideGameVote`, `styleMeta` (Task 2) ; `getGame` (`@/games/registry`) ; `VoterStrip` (`@/features/soiree/components`) ; `useCountdown` ; `useActiveSoireesStore` (`./activeSoirees`) ; `usePlayers` comme dans `SoireePage`.
- Produces : `export function VoteOverlay(props: { vote: GameVote; meId: string; isHost: boolean; hostName: string; playerIds: string[]; players: Record<string, PlayerInfo>; onClose: () => void })` ; `export function VoteWatcher()` (affiche `VoteOverlay` pour chaque soirée active dont le dernier vote est `open|tie`, ou `closed` depuis moins de 4 s pour l'annonce du gagnant, et non `stopped_at`).

Comportement exigé (spec § Comportement 3-5) :
- Portal plein écran `z-[60]` comme `GameWheel` ; titre « <emoji> Soirée <label> — Qu'est-ce qu'on joue ? » ; 3 gros boutons (emoji + nom + couleur du jeu), mon choix surligné, nombre de voix par jeu ; `VoterStrip ids={playerIds} voters={Object.keys(vote.votes)}` ; compte à rebours.
- Tap → `castGameVote` ; erreur `vote_closed` ignorée (Review Focus 5).
- À l'échéance (compte à rebours à 0), chaque téléphone appelle `closeGameVote` une fois (idempotent).
- `tie` : l'hôte voit seulement les ex aequo et choisit (`decideGameVote`) ; les autres voient « <hôte> tranche… » ; compte à rebours de 15 s.
- `closed` avec `winner` : annonce « 🎉 <jeu> ! » (confetti `burst` comme la roue) pendant ~3 s puis fermeture.
- Pas de carte pendant une partie (`/partie/…`) : vérifier `matches` comme le fait la roue, ou masquer si `pathname` commence par `/partie`.

- [ ] **Step 1 : écrire `VoteOverlay.tsx` et `VoteWatcher.tsx`, monter le watcher.**
- [ ] **Step 2 : vérifier** — `npm run build 2>&1 | tail -20 && npx eslint src/features/soiree/programme src/components/layout/Layouts.tsx` → OK.
- [ ] **Step 3 : commit** — « Soirée à thème : carte de vote plein écran pour toute la bande ».

### Task 4 : salon — bouton hôte, choix du style, carte programme, lancement du gagnant

**Files:**
- Create: `src/features/soiree/programme/StylePicker.tsx`
- Create: `src/features/soiree/programme/ProgrammeCard.tsx`
- Modify: `src/pages/SoireePage.tsx` (`HostPanel` ~l.541 : bouton à côté de la roue ; zone salon ~l.231-257 : `ProgrammeCard` ; lancement via `setLaunchReq` ~l.70)
- Modify: `src/features/soiree/programme/VoteWatcher.tsx` (ne rien afficher quand on regarde ce salon si `SoireePage` affiche déjà `VoteOverlay`, comme `WheelWatcher` avec `inSalon`)

**Interfaces:**
- Consumes : Tasks 2-3 ; `launchReq`/`setLaunchReq` de `SoireePage` ; `toastError`.
- Produces : `export function StylePicker(props: { open: boolean; onClose: () => void; onPick: (style: ProgrammeStyle) => void; disabledReason?: (style: ProgrammeStyle) => string | null })` (5 grosses tuiles, `Modal`/sheet existant) ; `export function ProgrammeCard(props: { vote: GameVote; isHost: boolean; busy: boolean; onNext: () => void; onChangeStyle: () => void; onStop: () => void; playedWinners: string[] })`.

Comportement exigé (spec § Comportement 1, 2, 5, 6) :
- `HostPanel` : bouton **« 🎩 La soirée de <pseudo hôte> »** (désactivé si `busy`) → `StylePicker` → `pickCandidates(jeux, style, playerIds.length, jouésCeSoir)` → `openGameVote`. Style sans 2 jeux compatibles : tuile désactivée avec « Pas assez de jeux pour <n> joueurs ».
- « Jeux déjà joués ce soir » : matches de la soirée (requête `matches` par `soiree_id`, ou donnée déjà disponible dans `SoireePage` si elle existe).
- Hôte : quand le dernier vote passe `closed` avec `winner` et que son id n'est pas déjà dans `sessionStorage['vote-launched']` → l'enregistrer puis `setLaunchReq({ id: winner, n: Date.now() })` (Review Focus 2).
- `ProgrammeCard` (tous, dès qu'un vote non arrêté existe et qu'aucune partie n'est en cours) : « <emoji> Soirée <label> », liste des jeux gagnés ce soir dans ce programme ; hôte : « Voter pour le jeu suivant ▶ » (`pickCandidates` avec le style courant + `openGameVote`), « Changer de style » (`StylePicker`), « Arrêter » (`stopGameVotes`). Non-hôte : « <hôte> lance le prochain vote… ».
- La roue reste inchangée.

- [ ] **Step 1 : écrire `StylePicker.tsx` et `ProgrammeCard.tsx`.**
- [ ] **Step 2 : brancher dans `SoireePage.tsx`** (bouton hôte, carte, lancement gardé, `VoteOverlay` dans le salon).
- [ ] **Step 3 : vérifier** — `npm run build 2>&1 | tail -20 && npm run lint 2>&1 | tail -20` → OK.
- [ ] **Step 4 : test manuel guidé** (`npm run dev`, deux navigateurs : hôte + invité) : ouvrir un vote Culture, voter des deux côtés → lancement unique du gagnant ; recharger l'hôte en plein vote → la carte revient ; égalité → l'hôte tranche ; « Arrêter » → la carte programme disparaît, la roue marche toujours. Noter ce qui n'a pas pu être testé.
- [ ] **Step 5 : commit + push** — « Soirée à thème : bouton « La soirée de … », choix du style, carte programme et lancement du jeu voté » ; `git push origin main`. Rappeler à l'utilisateur de coller `supabase/install-parts/*.sql` dans l'ordre dans le SQL Editor Supabase **avant** d'utiliser la fonctionnalité.
