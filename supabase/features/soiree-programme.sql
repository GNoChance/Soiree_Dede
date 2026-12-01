-- =====================================================================
-- La soirée de <hôte> : l'hôte choisit un style, la bande vote le prochain jeu.
-- Table soiree_votes (lecture membres de la soirée, Realtime) + RPC security definer.
-- Codes d'erreur : not_host, soiree_not_found, soiree_ended, match_in_progress,
--   vote_in_progress, invalid_style, invalid_vote, vote_not_found, not_in_soiree, vote_closed.
-- Idempotent.
-- =====================================================================
create table if not exists public.soiree_votes (
  id         bigint generated always as identity primary key,
  soiree_id  uuid not null references public.soirees(id) on delete cascade,
  host_id    uuid not null references public.profiles(id) on delete cascade,
  style      text not null,                       -- style de soirée choisi par l'hôte
  game_ids   text[] not null,                     -- les 2 à 3 jeux proposés
  votes      jsonb not null default '{}'::jsonb,  -- {profile_id: game_id}
  deadline   timestamptz not null,
  winner     text,                                -- jeu retenu (∈ game_ids) une fois closed
  status     text not null check (status in ('open', 'tie', 'closed')),
  stopped_at timestamptz,                         -- posé par stop_game_votes (fin de la soirée à thème)
  created_at timestamptz not null default now()
);
create index if not exists soiree_votes_soiree_idx on public.soiree_votes(soiree_id, id);

alter table public.soiree_votes enable row level security;
drop policy if exists soiree_votes_select on public.soiree_votes;
create policy soiree_votes_select on public.soiree_votes for select to authenticated
  using (public.is_soiree_member(soiree_id));
revoke all on table public.soiree_votes from anon, authenticated;
grant select on table public.soiree_votes to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'soiree_votes') then
    alter publication supabase_realtime add table public.soiree_votes;
  end if;
end $$;

-- Représentation JSON d'un vote (ce que renvoient toutes les RPC).
create or replace function public._game_vote_json(p public.soiree_votes)
returns jsonb language sql immutable
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'id', p.id, 'soiree_id', p.soiree_id, 'style', p.style, 'game_ids', to_jsonb(p.game_ids),
    'votes', p.votes, 'deadline', p.deadline, 'winner', p.winner, 'status', p.status,
    'stopped_at', p.stopped_at, 'created_at', p.created_at);
$$;

-- Jeux en tête du décompte (voix des joueurs encore présents seulement) ; '{}' si aucune voix.
create or replace function public._game_vote_tops(p_id bigint)
returns text[] language sql stable security definer
set search_path = public, extensions
as $$
  with t as (
    select e.value as game, count(*) as n
      from public.soiree_votes v
      join lateral jsonb_each_text(v.votes) e on true
      join public.soiree_players sp on sp.soiree_id = v.soiree_id and sp.profile_id::text = e.key
     where v.id = p_id and e.value = any (v.game_ids)
     group by e.value)
  select coalesce(array(select game from t where n = (select max(n) from t) order by game), '{}'::text[]);
$$;

-- Dépouille un vote (déjà verrouillé par l'appelant).
-- 0 voix → hasard parmi game_ids ; un seul maximum → gagnant ; sinon égalité (15 s pour trancher).
create or replace function public._resolve_game_vote(p_id bigint)
returns void language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_v    public.soiree_votes%rowtype;
  v_tops text[] := public._game_vote_tops(p_id);
begin
  select * into v_v from public.soiree_votes where id = p_id;
  if not found then return; end if;
  if coalesce(array_length(v_tops, 1), 0) = 0 then
    update public.soiree_votes
       set winner = v_v.game_ids[1 + floor(random() * array_length(v_v.game_ids, 1))::int], status = 'closed'
     where id = p_id;
  elsif array_length(v_tops, 1) = 1 then
    update public.soiree_votes set winner = v_tops[1], status = 'closed' where id = p_id;
  else
    update public.soiree_votes
       set status = 'tie', winner = null, deadline = now() + interval '15 seconds'
     where id = p_id;
  end if;
end $$;

-- Ouvre un tour de vote (hôte seul). 2 à 3 jeux distincts, 30 s pour voter.
create or replace function public.open_game_vote(p_soiree_id uuid, p_style text, p_game_ids text[])
returns jsonb language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_me  uuid := public._require_profile();
  v_s   public.soirees%rowtype;
  v_ids text[];
  v_row public.soiree_votes%rowtype;
begin
  select * into v_s from public.soirees where id = p_soiree_id for update;
  if not found then raise exception 'soiree_not_found'; end if;
  if v_s.host_id <> v_me then raise exception 'not_host'; end if;
  if v_s.status = 'ended' then raise exception 'soiree_ended'; end if;
  if exists (select 1 from public.matches m
              where m.soiree_id = p_soiree_id and m.status in ('lobby', 'playing')) then
    raise exception 'match_in_progress';
  end if;
  if exists (select 1 from public.soiree_votes v
              where v.soiree_id = p_soiree_id and v.status in ('open', 'tie') and v.stopped_at is null) then
    raise exception 'vote_in_progress';
  end if;
  if p_style is null or p_style not in ('culture', 'famille', 'bluff', 'duels', 'tout', 'survie') then
    raise exception 'invalid_style';
  end if;
  v_ids := array(select x from (select x, min(o) as o from unnest(coalesce(p_game_ids, '{}')) with ordinality t(x, o)
                        where x ~ '^[a-z0-9_-]{1,40}$' group by x) d order by o);
  if coalesce(array_length(v_ids, 1), 0) not between 2 and 3
     or coalesce(array_length(p_game_ids, 1), 0) <> array_length(v_ids, 1) then
    raise exception 'invalid_vote';
  end if;
  insert into public.soiree_votes(soiree_id, host_id, style, game_ids, deadline, status)
    values (p_soiree_id, v_me, p_style, v_ids, now() + interval '30 seconds', 'open')
    returning * into v_row;
  -- purge : on garde les 20 derniers votes de CETTE soirée (l'identité est globale)
  delete from public.soiree_votes
   where id in (select id from public.soiree_votes where soiree_id = p_soiree_id
                 order by id desc offset 20);
  return public._game_vote_json(v_row);
end $$;

-- Vote (ou re-vote) d'un joueur de la soirée ; résolution immédiate quand tout le monde a voté.
create or replace function public.cast_game_vote(p_vote_id bigint, p_game_id text)
returns jsonb language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_me uuid := public._require_profile();
  v_v  public.soiree_votes%rowtype;
begin
  select * into v_v from public.soiree_votes where id = p_vote_id for update;
  if not found then raise exception 'vote_not_found'; end if;
  if not exists (select 1 from public.soiree_players where soiree_id = v_v.soiree_id and profile_id = v_me) then
    raise exception 'not_in_soiree';
  end if;
  if v_v.status <> 'open' or now() >= v_v.deadline then raise exception 'vote_closed'; end if;
  if p_game_id is null or not (p_game_id = any (v_v.game_ids)) then raise exception 'invalid_vote'; end if;
  v_v.votes := v_v.votes || jsonb_build_object(v_me::text, p_game_id);
  update public.soiree_votes set votes = v_v.votes where id = p_vote_id;
  if not exists (select 1 from public.soiree_players sp
                  where sp.soiree_id = v_v.soiree_id and not (v_v.votes ? sp.profile_id::text)) then
    perform public._resolve_game_vote(p_vote_id);
  end if;
  select * into v_v from public.soiree_votes where id = p_vote_id;
  return public._game_vote_json(v_v);
end $$;

-- Clôture idempotente (type « tick »), appelable par tout membre.
create or replace function public.close_game_vote(p_vote_id bigint)
returns jsonb language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_me   uuid := public._require_profile();
  v_v    public.soiree_votes%rowtype;
  v_tops text[];
begin
  select * into v_v from public.soiree_votes where id = p_vote_id for update;
  if not found then raise exception 'vote_not_found'; end if;
  if not exists (select 1 from public.soiree_players where soiree_id = v_v.soiree_id and profile_id = v_me) then
    raise exception 'not_in_soiree';
  end if;
  if v_v.status = 'open'
     and (now() >= v_v.deadline
          or not exists (select 1 from public.soiree_players sp
                          where sp.soiree_id = v_v.soiree_id and not (v_v.votes ? sp.profile_id::text))) then
    perform public._resolve_game_vote(p_vote_id);
  elsif v_v.status = 'tie' and now() >= v_v.deadline then
    v_tops := public._game_vote_tops(p_vote_id);
    -- tous les ex aequo sont partis : hasard parmi les jeux proposés
    if coalesce(array_length(v_tops, 1), 0) = 0 then v_tops := v_v.game_ids; end if;
    update public.soiree_votes
       set winner = v_tops[1 + floor(random() * array_length(v_tops, 1))::int], status = 'closed'
     where id = p_vote_id;
  end if;
  select * into v_v from public.soiree_votes where id = p_vote_id;
  return public._game_vote_json(v_v);
end $$;

-- L'hôte tranche une égalité.
create or replace function public.decide_game_vote(p_vote_id bigint, p_game_id text)
returns jsonb language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_me uuid := public._require_profile();
  v_v  public.soiree_votes%rowtype;
  v_tops text[];
begin
  select * into v_v from public.soiree_votes where id = p_vote_id for update;
  if not found then raise exception 'vote_not_found'; end if;
  if not exists (select 1 from public.soirees where id = v_v.soiree_id and host_id = v_me) then
    raise exception 'not_host';
  end if;
  if v_v.status <> 'tie' then raise exception 'vote_closed'; end if;
  v_tops := public._game_vote_tops(p_vote_id);
  -- plus aucun votant présent : l'hôte peut choisir parmi tous les jeux proposés
  if coalesce(array_length(v_tops, 1), 0) = 0 then v_tops := v_v.game_ids; end if;
  if p_game_id is null or not (p_game_id = any (v_tops)) then
    raise exception 'invalid_vote';
  end if;
  update public.soiree_votes set winner = p_game_id, status = 'closed' where id = p_vote_id;
  select * into v_v from public.soiree_votes where id = p_vote_id;
  return public._game_vote_json(v_v);
end $$;

-- Arrête la soirée à thème : ferme les votes en cours et marque le dernier (stopped_at).
create or replace function public.stop_game_votes(p_soiree_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_me  uuid := public._require_profile();
  v_s   public.soirees%rowtype;
  v_row public.soiree_votes%rowtype;
begin
  select * into v_s from public.soirees where id = p_soiree_id;
  if not found then raise exception 'soiree_not_found'; end if;
  if v_s.host_id <> v_me then raise exception 'not_host'; end if;
  update public.soiree_votes set status = 'closed', winner = null
   where soiree_id = p_soiree_id and status in ('open', 'tie');
  select * into v_row from public.soiree_votes where soiree_id = p_soiree_id order by id desc limit 1;
  if not found then return null; end if;
  update public.soiree_votes set stopped_at = now() where id = v_row.id returning * into v_row;
  return public._game_vote_json(v_row);
end $$;

revoke all on function public._game_vote_json(public.soiree_votes) from public, anon, authenticated;
revoke all on function public._game_vote_tops(bigint) from public, anon, authenticated;
revoke all on function public._resolve_game_vote(bigint) from public, anon, authenticated;
revoke all on function public.open_game_vote(uuid, text, text[]) from public, anon;
revoke all on function public.cast_game_vote(bigint, text) from public, anon;
revoke all on function public.close_game_vote(bigint) from public, anon;
revoke all on function public.decide_game_vote(bigint, text) from public, anon;
revoke all on function public.stop_game_votes(uuid) from public, anon;
grant execute on function public.open_game_vote(uuid, text, text[]) to authenticated;
grant execute on function public.cast_game_vote(bigint, text) to authenticated;
grant execute on function public.close_game_vote(bigint) to authenticated;
grant execute on function public.decide_game_vote(bigint, text) to authenticated;
grant execute on function public.stop_game_votes(uuid) to authenticated;
