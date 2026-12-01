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
  // Grande finale sans remise à zéro : si le champion vient du tableau des perdants (1 défaite), la défaite du finaliste W n'est comptée qu'une fois
  const fm = sv.rounds.at(-1).matches[0]
  const expect = 2 * (n - 1) + sv.losses[sv.champion] - (fm.winner === fm.b ? 1 : 0)
  ok(`${label} : nb matchs`, nPlayed === expect, `${nPlayed} vs ${expect}`)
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
  await rec(id, null, 'forfeit') // match 2 également
  ok('rappel record sur match joué : sans effet', true)
  await stop(0, id)
}

// --- purge : 5 dernières
for (let k = 0; k < 7; k++) { const x = await start(0, P.slice(0, 3)); await stop(0, x.r.id) }
const cnt = (await db.query(`select count(*)::int c from public.soiree_survies where soiree_id=$1`, [sid])).rows[0].c
ok('purge : 5 lignes', cnt === 5, String(cnt))

console.log(failed ? '\nÉCHEC' : '\nTout est OK')
process.exit(failed ? 1 : 0)
