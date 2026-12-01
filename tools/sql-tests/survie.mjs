// Tests SQL : Mode Survie (PGlite) : node survie.mjs ../../supabase/install.sql
import { bootDb } from './boot.mjs'
const file = process.argv[2]
if (!file) throw new Error('usage : node survie.mjs <install.sql>')
const db = await bootDb(file)
let failed = false
const ok = (n, c, x = '') => { console.log(`${c ? 'OK   ' : 'ÉCHEC'} ${n}${c ? '' : ' ' + x}`); if (!c) failed = true }
// 10 profils (le seed en a 9) + une session pour l'hôte et un membre
let prof = (await db.query(`select id from public.profiles order by sort_order`)).rows
for (let i = prof.length; i < 10; i++) {
  await db.query(`insert into public.profiles(slug, first_name, nickname) values ($1,$2,$2)`, [`extra${i}`, `Extra${i}`])
}
prof = (await db.query(`select id from public.profiles order by sort_order, slug`)).rows.slice(0, 10)
const P = prof.map((p) => p.id)
const U = [0, 1].map((i) => `aaaaaaaa-0000-0000-0000-00000000000${i}`)
for (let i = 0; i < 2; i++) await db.query(`insert into public.device_sessions(auth_uid, profile_id) values ($1, $2)`, [U[i], P[i]])
const call = async (i, q, p = []) => {
  await db.query(`select set_config('app.uid', $1, false)`, [U[i]])
  try { return { r: (await db.query(q, p)).rows[0]?.r } } catch (e) { return { err: e.message } }
}
const has = (res, code) => !!res.err && res.err.includes(code)
const s = await call(0, `select public.create_soiree($1) r`, [P.slice(1)])
ok('create_soiree 10 membres', !s.err, s.err)
const sid = s.r.id
const start = (i, ids) => call(i, `select public.start_survie($1,$2) r`, [sid, ids])
const stop = (i, id) => call(i, `select public.stop_survie($1) r`, [id])
const get = async (id) => (await db.query(`select to_jsonb(s) r from public.soiree_survies s where id = $1`, [id])).rows[0].r

// --- validations
ok('non-hôte : not_host', has(await start(1, P.slice(0, 5)), 'not_host'))
ok('2 joueurs : invalid_players', has(await start(0, P.slice(0, 2)), 'invalid_players'))
ok('11 joueurs : invalid_players', has(await start(0, [...P, P[0]]), 'invalid_players'))
ok('doublon : invalid_players', has(await start(0, [P[0], P[1], P[2], P[2]]), 'invalid_players'))
await db.query(`insert into public.profiles(slug, first_name, nickname) values ('horssalon','H','H')`)
const out = (await db.query(`select id from public.profiles where slug='horssalon'`)).rows[0].id
ok('hors salon : player_not_in_soiree', has(await start(0, [P[0], P[1], out]), 'player_not_in_soiree'))

// --- vote ouvert clos au lancement
const ov = await call(0, `select public.open_game_vote($1,'survie',$2) r`, [sid, ['morpion', 'menteur']])
ok("open_game_vote 'survie' accepté", !ov.err && ov.r.status === 'open', ov.err)
const s5 = await start(0, P.slice(0, 5))
ok('start 5 joueurs', !s5.err && s5.r.status === 'running', s5.err)
const vt = (await db.query(`select status, stopped_at from public.soiree_votes where soiree_id=$1 order by id desc limit 1`, [sid])).rows[0]
ok('vote clos + stopped_at', vt.status === 'closed' && vt.stopped_at !== null, JSON.stringify(vt))
const r0 = s5.r.rounds[0]
ok('1er tour W n=1, 2 matchs, 1 bye, cur 0/0',
  s5.r.rounds.length === 1 && r0.side === 'W' && r0.n === 1 && r0.matches.length === 2 && r0.bye !== null
  && s5.r.cur.r === 0 && s5.r.cur.m === 0 && s5.r.byes[r0.bye] === 1, JSON.stringify(s5.r))
ok('2e start : survie_in_progress', has(await start(0, P.slice(0, 5)), 'survie_in_progress'))

// --- stop
ok('stop non-hôte : not_host', has(await stop(1, s5.r.id), 'not_host'))
ok('stop inconnu : survie_not_found', has(await stop(0, 999999), 'survie_not_found'))
const ov2 = await call(0, `select public.open_game_vote($1,'survie',$2) r`, [sid, ['morpion', 'menteur']])
const st = await stop(0, s5.r.id)
ok('stop hôte : stopped', !st.err && st.r.status === 'stopped' && st.r.cur === null, st.err)
const vt2 = (await db.query(`select status, stopped_at from public.soiree_votes where id=$1`, [ov2.r.id])).rows[0]
ok('stop clôt le vote survie + stopped_at', vt2.status === 'closed' && vt2.stopped_at !== null)
ok('stop idempotent', !(await stop(0, s5.r.id)).err)

// --- simulations
const rec = (id, w, how = 'win') => db.query(`select public._survie_record($1,$2,$3)`, [id, w, how])
async function sim(n, pick, label) {
  const ids = P.slice(0, n)
  const st0 = await start(0, ids)
  if (st0.err) { ok(`${label} : start`, false, st0.err); return }
  const id = st0.r.id
  let g = 0, sv = await get(id)
  while (sv.status === 'running' && g++ < 300) {
    const m = sv.rounds[sv.cur.r].matches[sv.cur.m]
    await rec(id, pick(m), 'win')
    sv = await get(id)
  }
  const matches = sv.rounds.flatMap((r) => r.matches).filter((m) => m.how)
  const nPlayed = matches.length
  const lossesSeen = {}; let after2 = false
  for (const m of matches) {
    for (const p of [m.a, m.b]) if ((lossesSeen[p] ?? 0) >= 2) after2 = true
    if (m.loser) lossesSeen[m.loser] = (lossesSeen[m.loser] ?? 0) + 1
  }
  ok(`${label} : done`, sv.status === 'done', sv.status)
  // double élimination sans remise à zéro de la finale : toujours 2N-2 matchs
  ok(`${label} : nb matchs = 2N-2`, nPlayed === 2 * n - 2, `${nPlayed} vs ${2 * n - 2}`)
  ok(`${label} : personne après la 2e défaite`, !after2)
  ok(`${label} : dernier tour F`, sv.rounds.at(-1).side === 'F')
  ok(`${label} : ranking N uniques, champion en tête`,
    sv.ranking.length === n && new Set(sv.ranking).size === n && ids.every((p) => sv.ranking.includes(p)) && sv.ranking[0] === sv.champion)
  ok(`${label} : champion <= 1 défaite`, sv.losses[sv.champion] <= 1)
  ok(`${label} : cur null`, sv.cur === null)
}
for (const n of [3, 5, 8, 10]) await sim(n, (m) => m.a, `${n} joueurs, a gagne`)
for (let k = 0; k < 5; k++) await sim(6, (m) => (Math.random() < 0.5 ? m.a : m.b), `6 joueurs hasard #${k}`)

// --- forfait double (settle) : les deux perdent
{
  const st1 = await start(0, P.slice(0, 4))
  const id = st1.r.id
  const m = st1.r.rounds[0].matches[0]
  await rec(id, null, 'forfeit')
  const sv = await get(id)
  ok('double forfait : les deux à 1 défaite', sv.losses[m.a] === 1 && sv.losses[m.b] === 1 && sv.rounds[0].matches[0].winner === null)
  const before = await get(id)
  await db.query(`update public.soiree_survies set cur = '{"r":0,"m":0}' where id = $1`, [id])
  await rec(id, m.a, 'win')
  const after = await get(id)
  ok('rappel record sur match joué : sans effet', JSON.stringify(after.losses) === JSON.stringify(before.losses)
    && after.rounds[0].matches[0].how === 'forfeit' && after.rounds[0].matches[0].winner === null && after.updated_at === before.updated_at)
  await stop(0, id)
}

// --- purge : 5 dernières
for (let k = 0; k < 7; k++) { const x = await start(0, P.slice(0, 3)); await stop(0, x.r.id) }
const cnt = (await db.query(`select count(*)::int c from public.soiree_survies where soiree_id=$1`, [sid])).rows[0].c
ok('purge : 5 lignes', cnt === 5, String(cnt))

// --- triggers : lien, résultat, égalité, annulation, départ
const cm = (sv) => sv.rounds[sv.cur.r].matches[sv.cur.m]
const mk = async (ids = [P[0], P[1], P[2], P[3]]) => {
  const run = (await db.query(`select id from public.soiree_survies where soiree_id=$1 and status='running'`, [sid])).rows[0]
  if (run) await stop(0, run.id)
  const r = await start(0, ids)
  if (r.err) throw new Error('mk : ' + r.err)
  return get(r.r.id)
}
const newMatch = async (players, game = 'morpion') =>
  (await db.query(`insert into public.matches(soiree_id, game_id, status, state) values ($1,$2,'playing',$3) returning id`, [sid, game, JSON.stringify({ players })])).rows[0].id
const rows = async (mid, list) => { for (const [p, placement, points, won] of list) await db.query(`insert into public.match_players(match_id, profile_id, game_id, placement, points, won) values ($1,$2,'morpion',$3,$4,$5)`, [mid, p, placement, points, !!won]) }
const fin = (mid) => db.query(`update public.matches set status='finished', finished_at=now() where id=$1`, [mid])
const back = (pid) => db.query(`insert into public.soiree_players(soiree_id, profile_id) values ($1,$2) on conflict do nothing`, [sid, pid])
const gone = (pid) => db.query(`delete from public.soiree_players where soiree_id=$1 and profile_id=$2`, [sid, pid])

{
  let sv = await mk(); const { a, b } = cm(sv)
  const c = P.find((p) => p !== a && p !== b)
  const f1 = await newMatch([a, b, c]); await fin(f1)
  const f2 = await newMatch([c, P[9]]); await fin(f2)
  sv = await get(sv.id)
  ok('partie étrangère : match courant inchangé', cm(sv).match_id === null && cm(sv).how === null)
  const m1 = await newMatch([a, b])
  sv = await get(sv.id)
  ok('lien : match_id + game_id posés', cm(sv).match_id === m1 && cm(sv).game_id === 'morpion')
  await rows(m1, [[a, 2, 0, false], [b, 1, 0, true]]); await fin(m1)
  sv = await get(sv.id)
  const m = sv.rounds[0].matches[0]
  ok('victoire : winner b, how win, cur avancé', m.winner === b && m.loser === a && m.how === 'win' && sv.cur.m === 1, JSON.stringify(m))
  await db.query(`update public.matches set finished_at = now() where id=$1`, [m1])
  await db.query(`update public.matches set status = 'finished' where id=$1`, [m1])
  const after = await get(sv.id)
  ok('double finish : rien ne change', after.updated_at === sv.updated_at && JSON.stringify(after.losses) === JSON.stringify(sv.losses))
  const n = cm(after)
  const m2 = await newMatch([n.b, n.a])
  await rows(m2, [[n.a, 1, 0, false], [n.b, 2, 9, false]]); await fin(m2)
  sv = await get(sv.id)
  ok('placement : le 1er gagne', sv.rounds[0].matches[1].winner === n.a && sv.rounds[0].matches[1].how === 'win')
}
{
  const sv0 = await mk(); const { a, b } = cm(sv0)
  const m1 = await newMatch([a, b])
  await rows(m1, [[a, 1, 3, false], [b, 1, 5, false]]); await fin(m1)
  const sv = await get(sv0.id)
  ok('points : 5 gagne', sv.rounds[0].matches[0].winner === b && sv.rounds[0].matches[0].how === 'win')
}
{
  const sv0 = await mk(); const { a, b } = cm(sv0)
  const m1 = await newMatch([a, b])
  await rows(m1, [[a, 1, 4, false], [b, 1, 4, false]]); await fin(m1)
  let sv = await get(sv0.id); let m = cm(sv)
  ok('égalité : draws 1, replay_game, match_id null, how null', m.draws === 1 && m.replay_game === 'morpion' && m.match_id === null && m.how === null, JSON.stringify(m))
  const m2 = await newMatch([b, a])
  sv = await get(sv0.id)
  ok('revanche : relié', cm(sv).match_id === m2)
  await rows(m2, [[a, 1, 4, false], [b, 1, 4, false]]); await fin(m2)
  sv = await get(sv0.id); m = sv.rounds[0].matches[0]
  ok('2e nulle : random', m.how === 'random' && [a, b].includes(m.winner) && m.draws === 2, JSON.stringify(m))
}
{
  const sv0 = await mk(); const { a, b } = cm(sv0)
  const m1 = await newMatch([a, b]); await fin(m1)
  const sv = await get(sv0.id); const m = cm(sv)
  ok('abort : match_id null, draws 0, how null', m.match_id === null && m.game_id === null && m.draws === 0 && m.how === null && sv.cur.m === 0)
}
{
  const sv0 = await mk(); const { a, b } = cm(sv0)
  const m1 = await newMatch({ [a]: {}, [b]: {} })
  let sv = await get(sv0.id)
  ok('objet players : lié', cm(sv).match_id === m1)
  const x = a === P[0] ? b : a
  await gone(x)
  sv = await get(sv0.id)
  ok('départ pendant partie liée : rien', cm(sv).match_id === m1 && cm(sv).how === null)
  await rows(m1, [[a, 1, 0, true], [b, 2, 0, false]]); await fin(m1)
  sv = await get(sv0.id)
  ok('partie liée finie malgré le départ : résultat compté', sv.rounds[0].matches[0].how === 'win')
  await back(x)
}
{
  const sv0 = await mk(); const { a, b } = cm(sv0)
  const x = a === P[0] ? b : a, o = x === a ? b : a
  await gone(x)
  const sv = await get(sv0.id)
  const m = sv.rounds[0].matches[0]
  ok('départ en attente : forfait, adversaire vainqueur', m.how === 'forfeit' && m.winner === o && m.loser === x, JSON.stringify(m))
  await back(x)
}
// départ pendant une partie liée, puis annulation / première nulle : forfait (pas de blocage)
for (const mode of ['abort', 'tie']) {
  const sv0 = await mk(); const { a, b } = cm(sv0)
  const m1 = await newMatch([a, b])
  const x = a === P[0] ? b : a, o = x === a ? b : a
  await gone(x)
  if (mode === 'tie') await rows(m1, [[a, 1, 4, false], [b, 1, 4, false]])
  await fin(m1)
  const m = (await get(sv0.id)).rounds[0].matches[0]
  ok(`départ en partie liée puis ${mode} : forfait, adversaire vainqueur`, m.how === 'forfeit' && m.winner === o && m.loser === x, JSON.stringify(m))
  await back(x)
}
// absent à la construction d'un tour : éliminé (forfait), jamais apparié
{
  const sv0 = await mk([P[0], P[1], P[2], P[3], P[4]])
  const absent = P[1]
  await gone(absent)
  let sv = await get(sv0.id)
  for (let g = 0; g < 6 && sv.status === 'running' && sv.rounds.length === 1; g++) {
    await rec(sv.id, cm(sv).a, 'win'); sv = await get(sv.id)
  }
  const paired = sv.rounds.slice(1).flatMap((r) => r.matches.flatMap((m) => [m.a, m.b]))
  ok('absent : 2 défaites, dans out', sv.losses[absent] === 2 && sv.out.includes(absent))
  ok('absent : jamais apparié dans un tour suivant', !paired.includes(absent) && sv.rounds.length >= 2)
  await back(absent)
}
// grande finale en double forfait : stopped
{
  const sv0 = await mk([P[0], P[1], P[2]])
  let sv = sv0, g = 0
  while (sv.status === 'running' && sv.rounds.at(-1).side !== 'F' && g++ < 50) { await rec(sv.id, cm(sv).a, 'win'); sv = await get(sv.id) }
  ok('on atteint la finale', sv.rounds.at(-1).side === 'F')
  await rec(sv.id, null, 'forfeit'); sv = await get(sv.id)
  ok('double forfait en finale : stopped, champion null', sv.status === 'stopped' && sv.champion === null && sv.ranking.length === 3, JSON.stringify([sv.status, sv.champion, sv.ranking.length]))
}

console.log(failed ? '\nÉCHEC' : '\nTout est OK')
process.exit(failed ? 1 : 0)
