-- =====================================================================
-- Mode Survie : double élimination sur la soirée (état serveur).
-- Table soiree_survies (lecture membres de la soirée, Realtime) + RPC security definer.
-- Codes d'erreur : not_host, soiree_not_found, soiree_ended, invalid_players,
--   player_not_in_soiree, survie_in_progress, match_in_progress, survie_not_found.
-- Idempotent.
-- =====================================================================
create table if not exists public.soiree_survies (
  id          bigint generated always as identity primary key,
  soiree_id   uuid not null references public.soirees(id) on delete cascade,
  created_by  uuid not null references public.profiles(id) on delete cascade,
  player_ids  uuid[] not null,
  status      text not null default 'running' check (status in ('running', 'done', 'stopped')),
  losses      jsonb not null default '{}'::jsonb,   -- {profile_id: 0|1|2}
  byes        jsonb not null default '{}'::jsonb,   -- {profile_id: n}
  rounds      jsonb not null default '[]'::jsonb,   -- [{side, n, bye, matches:[match]}]
  cur         jsonb,                                -- {r, m} | null
  out         uuid[] not null default '{}',         -- ordre d'élimination
  champion    uuid,
  ranking     uuid[] not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists soiree_survies_soiree_idx on public.soiree_survies(soiree_id, id);

alter table public.soiree_survies enable row level security;
drop policy if exists soiree_survies_select on public.soiree_survies;
create policy soiree_survies_select on public.soiree_survies for select to authenticated
  using (public.is_soiree_member(soiree_id));
revoke all on table public.soiree_survies from anon, authenticated;
grant select on table public.soiree_survies to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'soiree_survies') then
    alter publication supabase_realtime add table public.soiree_survies;
  end if;
end $$;

create or replace function public._survie_json(p public.soiree_survies)
returns jsonb language sql immutable
set search_path = public, extensions
as $$ select to_jsonb(p); $$;

-- Construit le tour suivant (ou termine la Survie). Appelant : verrou déjà posé.
create or replace function public._survie_next_round(p_id bigint)
returns void language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v        public.soiree_survies%rowtype;
  v_pid    uuid;
  v_w      uuid[];
  v_l      uuid[];
  v_last   jsonb;
  v_side   text;
  v_pool   uuid[];
  v_bye    uuid;
  v_n      int;
  v_ms     jsonb := '[]'::jsonb;
  v_champ  uuid;
  v_done   boolean := false;
  i        int;
begin
  select * into v from public.soiree_survies where id = p_id;
  if not found or v.status <> 'running' then return; end if;

  -- absents non éliminés : forfait
  for v_pid in
    select x from unnest(v.player_ids) x
     where coalesce((v.losses ->> x::text)::int, 0) < 2
       and not exists (select 1 from public.soiree_players sp
                        where sp.soiree_id = v.soiree_id and sp.profile_id = x)
  loop
    v.losses := v.losses || jsonb_build_object(v_pid::text, 2);
    v.out := v.out || v_pid;
  end loop;

  v_w := array(select x from unnest(v.player_ids) x
                where coalesce((v.losses ->> x::text)::int, 0) = 0);
  v_l := array(select x from unnest(v.player_ids) x
                where coalesce((v.losses ->> x::text)::int, 0) = 1);
  if jsonb_array_length(v.rounds) > 0 then v_last := v.rounds -> -1; end if;

  if v_last is not null and v_last ->> 'side' = 'F' and (v_last -> 'matches' -> 0) ->> 'how' is not null then
    v_champ := nullif((v_last -> 'matches' -> 0) ->> 'winner', '')::uuid;
    v_done := true;
  elsif coalesce(array_length(v_w, 1), 0) = 1 and coalesce(array_length(v_l, 1), 0) = 1 then
    v_side := 'F';
  elsif coalesce(array_length(v_w, 1), 0) + coalesce(array_length(v_l, 1), 0) <= 1 then
    v_champ := (v_w || v_l)[1];
    v_done := true;
  elsif v_last ->> 'side' = 'W' and coalesce(array_length(v_l, 1), 0) >= 2 then
    v_side := 'L';
  elsif coalesce(array_length(v_w, 1), 0) >= 2 then
    v_side := 'W';
  else
    v_side := 'L';
  end if;

  if v_done then
    update public.soiree_survies
       set losses = v.losses, out = v.out, cur = null, champion = v_champ,
           status = case when v_champ is null then 'stopped' else 'done' end,
           ranking = case when v_champ is null then '{}'::uuid[] else array[v_champ] end
                     || array(select x from unnest(v.out) with ordinality t(x, o) order by o desc),
           updated_at = now()
     where id = p_id;
    return;
  end if;

  select count(*) + 1 into v_n from jsonb_array_elements(v.rounds) r where r ->> 'side' = v_side;
  if v_side = 'F' then
    v_ms := jsonb_build_array(jsonb_build_object('a', v_w[1], 'b', v_l[1], 'winner', null, 'loser', null,
      'how', null, 'draws', 0, 'game_id', null, 'match_id', null, 'replay_game', null));
  else
    v_pool := array(select x from unnest(case when v_side = 'W' then v_w else v_l end) x order by random());
    if array_length(v_pool, 1) % 2 = 1 then
      select x into v_bye from unnest(v_pool) x
       order by coalesce((v.byes ->> x::text)::int, 0), random() limit 1;
      v_pool := array_remove(v_pool, v_bye);
      v.byes := v.byes || jsonb_build_object(v_bye::text, coalesce((v.byes ->> v_bye::text)::int, 0) + 1);
    end if;
    i := 1;
    while i < array_length(v_pool, 1) loop
      v_ms := v_ms || jsonb_build_object('a', v_pool[i], 'b', v_pool[i + 1], 'winner', null, 'loser', null,
        'how', null, 'draws', 0, 'game_id', null, 'match_id', null, 'replay_game', null);
      i := i + 2;
    end loop;
  end if;

  update public.soiree_survies
     set losses = v.losses, out = v.out, byes = v.byes,
         rounds = v.rounds || jsonb_build_object('side', v_side, 'n', v_n, 'bye', v_bye, 'matches', v_ms),
         cur = jsonb_build_object('r', jsonb_array_length(v.rounds), 'm', 0),
         updated_at = now()
   where id = p_id;
  perform public._survie_settle(p_id);
end $$;

-- Enregistre le résultat du match courant (p_winner null = les deux perdent). Idempotent.
create or replace function public._survie_record(p_id bigint, p_winner uuid, p_how text)
returns void language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v      public.soiree_survies%rowtype;
  v_r    int;
  v_m    int;
  v_mt   jsonb;
  v_loser uuid;
  v_pid  uuid;
  v_next int;
begin
  select * into v from public.soiree_survies where id = p_id for update;
  if not found or v.status <> 'running' or v.cur is null then return; end if;
  v_r := (v.cur ->> 'r')::int;
  v_m := (v.cur ->> 'm')::int;
  v_mt := v.rounds -> v_r -> 'matches' -> v_m;
  if v_mt is null or v_mt ->> 'how' is not null then return; end if;

  if p_winner is not null then
    if p_winner = (v_mt ->> 'a')::uuid then v_loser := (v_mt ->> 'b')::uuid;
    elsif p_winner = (v_mt ->> 'b')::uuid then v_loser := (v_mt ->> 'a')::uuid;
    else raise exception 'invalid_winner'; end if;
  end if;

  v_mt := v_mt || jsonb_build_object('winner', p_winner, 'loser', v_loser, 'how', p_how);
  v.rounds := jsonb_set(v.rounds, array[v_r::text, 'matches', v_m::text], v_mt);

  for v_pid in select x from unnest(case when p_winner is null
                                         then array[(v_mt ->> 'a')::uuid, (v_mt ->> 'b')::uuid]
                                         else array[v_loser] end) x
  loop
    v.losses := v.losses || jsonb_build_object(v_pid::text, coalesce((v.losses ->> v_pid::text)::int, 0) + 1);
    if ((v.losses ->> v_pid::text)::int >= 2 or v.rounds -> v_r ->> 'side' = 'F') and not (v_pid = any (v.out)) then
      v.out := v.out || v_pid;
    end if;
  end loop;

  select min(ord - 1)::int into v_next
    from jsonb_array_elements(v.rounds -> v_r -> 'matches') with ordinality t(m, ord)
   where m ->> 'how' is null;

  update public.soiree_survies
     set rounds = v.rounds, losses = v.losses, out = v.out,
         cur = case when v_next is null then cur else jsonb_build_object('r', v_r, 'm', v_next) end,
         updated_at = now()
   where id = p_id;
  if v_next is null then perform public._survie_next_round(p_id); end if;
  perform public._survie_settle(p_id);
end $$;

-- Tant que le match courant n'est pas lancé et contient un absent : forfait.
create or replace function public._survie_settle(p_id bigint)
returns void language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v    public.soiree_survies%rowtype;
  v_mt jsonb;
  v_a  uuid;
  v_b  uuid;
  v_ai boolean;
  v_bi boolean;
begin
  loop
    select * into v from public.soiree_survies where id = p_id;
    if not found or v.status <> 'running' or v.cur is null then return; end if;
    v_mt := v.rounds -> (v.cur ->> 'r')::int -> 'matches' -> (v.cur ->> 'm')::int;
    if v_mt is null or v_mt ->> 'how' is not null or v_mt ->> 'match_id' is not null then return; end if;
    v_a := (v_mt ->> 'a')::uuid;
    v_b := (v_mt ->> 'b')::uuid;
    v_ai := exists (select 1 from public.soiree_players where soiree_id = v.soiree_id and profile_id = v_a);
    v_bi := exists (select 1 from public.soiree_players where soiree_id = v.soiree_id and profile_id = v_b);
    if v_ai and v_bi then return; end if;
    perform public._survie_record(p_id, case when v_ai then v_a when v_bi then v_b else null end, 'forfeit');
  end loop;
end $$;

-- Lance une Survie (hôte seul), 3 à 10 joueurs de la soirée.
create or replace function public.start_survie(p_soiree_id uuid, p_player_ids uuid[])
returns jsonb language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_me  uuid := public._require_profile();
  v_s   public.soirees%rowtype;
  v_row public.soiree_survies%rowtype;
  v_n   int;
  v_vid bigint;
begin
  select * into v_s from public.soirees where id = p_soiree_id for update;
  if not found then raise exception 'soiree_not_found'; end if;
  if v_s.host_id <> v_me then raise exception 'not_host'; end if;
  if v_s.status = 'ended' then raise exception 'soiree_ended'; end if;
  v_n := coalesce(array_length(p_player_ids, 1), 0);
  if v_n not between 3 and 10
     or (select count(distinct x) from unnest(p_player_ids) x) <> v_n
     or exists (select 1 from unnest(p_player_ids) x where x is null) then
    raise exception 'invalid_players';
  end if;
  if exists (select 1 from unnest(p_player_ids) x
              where not exists (select 1 from public.soiree_players sp
                                 where sp.soiree_id = p_soiree_id and sp.profile_id = x)) then
    raise exception 'player_not_in_soiree';
  end if;
  if exists (select 1 from public.soiree_survies where soiree_id = p_soiree_id and status = 'running') then
    raise exception 'survie_in_progress';
  end if;
  if exists (select 1 from public.matches m
              where m.soiree_id = p_soiree_id and m.status in ('lobby', 'playing')) then
    raise exception 'match_in_progress';
  end if;

  -- clôt les votes du programme (même effet que stop_game_votes)
  update public.soiree_votes set status = 'closed', winner = null
   where soiree_id = p_soiree_id and status in ('open', 'tie');
  select id into v_vid from public.soiree_votes where soiree_id = p_soiree_id order by id desc limit 1;
  if v_vid is not null then
    update public.soiree_votes set stopped_at = now() where id = v_vid;
  end if;

  insert into public.soiree_survies(soiree_id, created_by, player_ids, losses, byes)
    values (p_soiree_id, v_me, p_player_ids,
            (select jsonb_object_agg(x::text, 0) from unnest(p_player_ids) x),
            (select jsonb_object_agg(x::text, 0) from unnest(p_player_ids) x))
    returning * into v_row;
  perform public._survie_next_round(v_row.id);

  delete from public.soiree_survies
   where id in (select id from public.soiree_survies where soiree_id = p_soiree_id
                 order by id desc offset 5);
  select * into v_row from public.soiree_survies where id = v_row.id;
  return public._survie_json(v_row);
end $$;

-- Arrête la Survie (hôte seul) ; idempotent.
create or replace function public.stop_survie(p_survie_id bigint)
returns jsonb language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_me  uuid := public._require_profile();
  v_row public.soiree_survies%rowtype;
  v_vid bigint;
begin
  select * into v_row from public.soiree_survies where id = p_survie_id;
  if not found then raise exception 'survie_not_found'; end if;
  perform 1 from public.soirees where id = v_row.soiree_id for update;
  if not exists (select 1 from public.soirees where id = v_row.soiree_id and host_id = v_me) then
    raise exception 'not_host';
  end if;
  select * into v_row from public.soiree_survies where id = p_survie_id for update;
  if v_row.status = 'running' then
    update public.soiree_survies
       set status = 'stopped', cur = null,
           ranking = array(select x from unnest(out) with ordinality t(x, o) order by o desc),
           updated_at = now()
     where id = p_survie_id returning * into v_row;
  end if;
  if exists (select 1 from public.soiree_votes
              where soiree_id = v_row.soiree_id and style = 'survie' and status in ('open', 'tie')) then
    update public.soiree_votes set status = 'closed', winner = null
     where soiree_id = v_row.soiree_id and style = 'survie' and status in ('open', 'tie');
    select id into v_vid from public.soiree_votes
     where soiree_id = v_row.soiree_id and style = 'survie' order by id desc limit 1;
    update public.soiree_votes set stopped_at = now() where id = v_vid;
  end if;
  return public._survie_json(v_row);
end $$;

revoke all on function public._survie_json(public.soiree_survies) from public, anon, authenticated;
revoke all on function public._survie_next_round(bigint) from public, anon, authenticated;
revoke all on function public._survie_record(bigint, uuid, text) from public, anon, authenticated;
revoke all on function public._survie_settle(bigint) from public, anon, authenticated;
revoke all on function public.start_survie(uuid, uuid[]) from public, anon;
revoke all on function public.stop_survie(bigint) from public, anon;
grant execute on function public.start_survie(uuid, uuid[]) to authenticated;
grant execute on function public.stop_survie(bigint) to authenticated;

-- =====================================================================
-- Triggers : lien de partie, résultat, départ.
-- =====================================================================
create or replace function public._survie_state_players(p_state jsonb)
returns text[] language sql immutable
set search_path = public, extensions
as $$
  select case jsonb_typeof(p_state -> 'players')
    when 'array' then array(select jsonb_array_elements_text(p_state -> 'players'))
    when 'object' then array(select jsonb_object_keys(p_state -> 'players'))
    else '{}'::text[] end;
$$;

-- Une partie créée avec exactement les 2 combattants du match courant s'y lie.
create or replace function public._survie_on_match_insert()
returns trigger language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v    public.soiree_survies%rowtype;
  v_mt jsonb;
  v_pl text[];
begin
  select * into v from public.soiree_survies
   where soiree_id = new.soiree_id and status = 'running' and cur is not null for update;
  if not found then return new; end if;
  v_mt := v.rounds -> (v.cur ->> 'r')::int -> 'matches' -> (v.cur ->> 'm')::int;
  if v_mt is null or v_mt ->> 'match_id' is not null or v_mt ->> 'how' is not null then return new; end if;
  v_pl := public._survie_state_players(new.state);
  if coalesce(array_length(v_pl, 1), 0) <> 2
     or not (v_mt ->> 'a' = any (v_pl)) or not (v_mt ->> 'b' = any (v_pl)) then
    return new;
  end if;
  update public.soiree_survies
     set rounds = jsonb_set(rounds, array[v.cur ->> 'r', 'matches', v.cur ->> 'm'],
                            v_mt || jsonb_build_object('match_id', new.id, 'game_id', new.game_id)),
         updated_at = now()
   where id = v.id;
  return new;
end $$;

-- Fin de la partie liée : résultat, égalité (revanche puis hasard) ou annulation.
create or replace function public._survie_on_match_finish()
returns trigger language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v    public.soiree_survies%rowtype;
  v_id bigint;
  v_mt jsonb;
  v_a  uuid;
  v_b  uuid;
  ra   public.match_players%rowtype;
  rb   public.match_players%rowtype;
  v_ha boolean;
  v_hb boolean;
  v_w  uuid;
  v_draws int;
begin
  select s.id into v_id from public.soiree_survies s
   where s.soiree_id = new.soiree_id and s.status = 'running' and s.cur is not null
     and (s.rounds -> (s.cur ->> 'r')::int -> 'matches' -> (s.cur ->> 'm')::int) ->> 'match_id' = new.id::text;
  if v_id is null then return new; end if;
  select * into v from public.soiree_survies where id = v_id for update;
  v_mt := v.rounds -> (v.cur ->> 'r')::int -> 'matches' -> (v.cur ->> 'm')::int;
  if v_mt ->> 'match_id' is distinct from new.id::text or v_mt ->> 'how' is not null then return new; end if;
  v_a := (v_mt ->> 'a')::uuid;
  v_b := (v_mt ->> 'b')::uuid;
  select * into ra from public.match_players where match_id = new.id and profile_id = v_a;
  v_ha := found;
  select * into rb from public.match_players where match_id = new.id and profile_id = v_b;
  v_hb := found;

  if not v_ha and not v_hb then
    -- partie annulée : le match reste à jouer
    update public.soiree_survies
       set rounds = jsonb_set(rounds, array[v.cur ->> 'r', 'matches', v.cur ->> 'm'],
                              v_mt || jsonb_build_object('match_id', null, 'game_id', null, 'replay_game', null)),
           updated_at = now()
     where id = v.id;
    perform public._survie_settle(v.id);
    return new;
  end if;

  -- un seul combattant a une ligne de résultat : c'est lui qui gagne
  if v_ha and not v_hb then v_w := v_a;
  elsif v_hb and not v_ha then v_w := v_b;
  elsif ra.won and not rb.won then v_w := v_a;
  elsif rb.won and not ra.won then v_w := v_b;
  elsif ra.placement is distinct from rb.placement then
    v_w := case when coalesce(ra.placement, 2147483647) < coalesce(rb.placement, 2147483647) then v_a else v_b end;
  elsif ra.points is distinct from rb.points then
    v_w := case when coalesce(ra.points, 0) > coalesce(rb.points, 0) then v_a else v_b end;
  end if;

  if v_w is not null then
    perform public._survie_record(v.id, v_w, 'win');
    return new;
  end if;

  v_draws := coalesce((v_mt ->> 'draws')::int, 0) + 1;
  if v_draws >= 2 then
    update public.soiree_survies
       set rounds = jsonb_set(rounds, array[v.cur ->> 'r', 'matches', v.cur ->> 'm'],
                              v_mt || jsonb_build_object('draws', v_draws)),
           updated_at = now()
     where id = v.id;
    perform public._survie_record(v.id, case when random() < 0.5 then v_a else v_b end, 'random');
  else
    update public.soiree_survies
       set rounds = jsonb_set(rounds, array[v.cur ->> 'r', 'matches', v.cur ->> 'm'],
                              v_mt || jsonb_build_object('draws', v_draws, 'replay_game', v_mt ->> 'game_id', 'match_id', null)),
           updated_at = now()
     where id = v.id;
    perform public._survie_settle(v.id);
  end if;
  return new;
end $$;

-- Un joueur quitte le salon : forfait des matchs en attente qui le concernent.
create or replace function public._survie_on_leave()
returns trigger language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_id bigint;
begin
  select id into v_id from public.soiree_survies
   where soiree_id = old.soiree_id and status = 'running' for update;
  if v_id is not null then perform public._survie_settle(v_id); end if;
  return old;
end $$;

drop trigger if exists soiree_survies_link on public.matches;
create trigger soiree_survies_link after insert on public.matches
  for each row execute function public._survie_on_match_insert();
drop trigger if exists soiree_survies_result on public.matches;
create trigger soiree_survies_result after update of status on public.matches
  for each row when (new.status = 'finished' and old.status is distinct from 'finished')
  execute function public._survie_on_match_finish();
drop trigger if exists soiree_survies_leave on public.soiree_players;
create trigger soiree_survies_leave after delete on public.soiree_players
  for each row execute function public._survie_on_leave();

revoke all on function public._survie_state_players(jsonb) from public, anon, authenticated;
revoke all on function public._survie_on_match_insert() from public, anon, authenticated;
revoke all on function public._survie_on_match_finish() from public, anon, authenticated;
revoke all on function public._survie_on_leave() from public, anon, authenticated;
