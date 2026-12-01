// Tests SQL : vote des jeux de la soirée à thème (PGlite) : node programme.mjs ../../supabase/install.sql
import { bootDb } from './boot.mjs'
const file = process.argv[2]
if (!file) throw new Error('usage : node programme.mjs <install.sql>')
const db = await bootDb(file)
let failed = false
const ok = (n, c, x = '') => { console.log(`${c ? 'OK   ' : 'ÉCHEC'} ${n}${c ? '' : ' ' + x}`); if (!c) failed = true }
const U = [1, 2, 3, 4].map((i) => `aaaaaaaa-0000-0000-0000-00000000000${i}`)
const prof = (await db.query(`select id from public.profiles order by sort_order limit 4`)).rows
for (let i = 0; i < 4; i++) await db.query(`insert into public.device_sessions(auth_uid, profile_id) values ($1, $2)`, [U[i], prof[i].id])
const [A, B, C] = prof.map((p) => p.id)
const call = async (i, q, p = []) => {
  await db.query(`select set_config('app.uid', $1, false)`, [U[i]])
  try { return { r: (await db.query(q, p)).rows[0]?.r } } catch (e) { return { err: e.message } }
}
const has = (res, code) => !!res.err && res.err.includes(code)
const s = await call(0, `select public.create_soiree($1) r`, [[B, C]])
ok('create_soiree', !s.err, s.err)
const sid = s.r.id
const open = (i, style = 'culture', ids = ['x', 'y', 'z']) => call(i, `select public.open_game_vote($1,$2,$3) r`, [sid, style, ids])
const vote = (i, id, g) => call(i, `select public.cast_game_vote($1,$2) r`, [id, g])
const close = (i, id) => call(i, `select public.close_game_vote($1) r`, [id])
const expire = (id) => db.query(`update public.soiree_votes set deadline = now() - interval '1 s' where id = $1`, [id])

// --- validations d'ouverture
ok('open par B : not_host', has(await open(1), 'not_host'))
ok('style invalide', has(await open(0, 'xyz'), 'invalid_style'))
ok('1 seul id', has(await open(0, 'culture', ['x']), 'invalid_vote'))
ok('4 ids', has(await open(0, 'culture', ['a', 'b', 'c', 'd']), 'invalid_vote'))

// --- ouverture, vote, résolution immédiate
const o = await open(0)
ok('open OK', !o.err && o.r.status === 'open' && o.r.game_ids.length === 3, o.err)
const dl = new Date(o.r.deadline).getTime() - Date.now()
ok('deadline ~ +30 s', dl > 20000 && dl < 35000, String(dl))
const v1 = o.r.id
ok('2e open : vote_in_progress', has(await open(0), 'vote_in_progress'))
ok('vote hors liste', has(await vote(0, v1, 'q'), 'invalid_vote'))
ok('non-membre', has(await vote(3, v1, 'x'), 'not_in_soiree'))
await vote(0, v1, 'x')
await vote(1, v1, 'y')
const rv = await vote(1, v1, 'x')
ok('revote remplace', !rv.err && Object.keys(rv.r.votes).length === 2 && rv.r.votes[B] === 'x' && rv.r.status === 'open', JSON.stringify(rv))
const fin = await vote(2, v1, 'y')
ok('tous ont voté : closed, winner x', fin.r?.status === 'closed' && fin.r.winner === 'x', JSON.stringify(fin))

// --- égalité + décision
const t1 = (await open(0)).r.id
await vote(0, t1, 'x'); await vote(1, t1, 'y')
await expire(t1)
const tie = await close(0, t1)
ok('égalité : tie', tie.r?.status === 'tie' && tie.r.winner === null, JSON.stringify(tie))
ok('decide par B : not_host', has(await call(1, `select public.decide_game_vote($1,$2) r`, [t1, 'y']), 'not_host'))
ok('decide Z non ex aequo', has(await call(0, `select public.decide_game_vote($1,$2) r`, [t1, 'z']), 'invalid_vote'))
const dec = await call(0, `select public.decide_game_vote($1,$2) r`, [t1, 'y'])
ok('decide A->y : closed, winner y', dec.r?.status === 'closed' && dec.r.winner === 'y', JSON.stringify(dec))

// --- égalité sans décision
const t2 = (await open(0)).r.id
await vote(0, t2, 'x'); await vote(1, t2, 'y')
await expire(t2); await close(0, t2)
await expire(t2)
const t2c = await close(0, t2)
ok('tie échu : closed, winner ∈ {x,y}', t2c.r?.status === 'closed' && ['x', 'y'].includes(t2c.r.winner), JSON.stringify(t2c))

// --- zéro voix
const z = (await open(0)).r.id
await expire(z)
const zc = await close(0, z)
ok('zéro voix : closed, winner ∈ game_ids', zc.r?.status === 'closed' && ['x', 'y', 'z'].includes(zc.r.winner), JSON.stringify(zc))

// --- vote après échéance
const late = (await open(0)).r.id
await expire(late)
ok('vote après échéance : vote_closed', has(await vote(0, late, 'x'), 'vote_closed'))
await close(0, late)

// --- départ d'un joueur
const d = (await open(0)).r.id
await vote(0, d, 'x'); await vote(1, d, 'x')
await call(2, `select public.leave_soiree($1)`, [sid])
const dc = await close(0, d)
ok('départ : closed (présents ont voté)', dc.r?.status === 'closed' && dc.r.winner === 'x', JSON.stringify(dc))

// --- close idempotent
const dc2 = await close(0, d)
ok('close x2 : winner inchangé', dc2.r?.winner === dc.r.winner && dc2.r.status === 'closed', JSON.stringify(dc2))

// --- stop
const st = (await open(0)).r.id
const sp = await call(0, `select public.stop_game_votes($1) r`, [sid])
ok('stop : closed + stopped_at', sp.r?.id === st && sp.r.status === 'closed' && sp.r.stopped_at && sp.r.winner === null, JSON.stringify(sp))
const again = await open(0)
ok('open après stop OK', !again.err, again.err)
await call(0, `select public.stop_game_votes($1) r`, [sid])

// --- purge : 20 derniers votes de la soirée, même entrelacés avec ceux d'une autre soirée
const s2 = await call(3, `select public.create_soiree($1) r`, [[]])
ok('2e soirée', !s2.err, s2.err)
for (let k = 0; k < 25; k++) {
  await db.query(`insert into public.soiree_votes(soiree_id, host_id, style, game_ids, deadline, status) values ($1,$2,'tout','{x,y}', now(), 'closed')`, [sid, A])
  await db.query(`insert into public.soiree_votes(soiree_id, host_id, style, game_ids, deadline, status) values ($1,$2,'tout','{x,y}', now(), 'closed')`, [s2.r.id, prof[3].id])
}
await open(0)
const cnt = async (id) => (await db.query(`select count(*)::int n from public.soiree_votes where soiree_id = $1`, [id])).rows[0].n
ok('purge : 20 votes gardés pour la soirée 1', (await cnt(sid)) === 20, String(await cnt(sid)))
ok('purge : autre soirée intacte', (await cnt(s2.r.id)) === 25)
await call(0, `select public.stop_game_votes($1) r`, [sid])

// --- ordre des jeux conservé + doublons retirés (item 4)
const ord = await open(0, 'culture', ['z', 'x', 'y'])
ok('ordre conservé', !ord.err && ord.r.game_ids.join() === 'z,x,y', JSON.stringify(ord))
await call(0, `select public.stop_game_votes($1) r`, [sid])

// --- égalité, plus aucun votant présent : n'importe quel jeu proposé (item 5)
const g1 = (await open(0)).r.id
await vote(0, g1, 'x'); await vote(1, g1, 'y') // tous les présents ont voté : égalité immédiate
await db.query(`delete from public.soiree_players where soiree_id = $1 and profile_id in ($2,$3)`, [sid, A, B])
const dz = await call(0, `select public.decide_game_vote($1,$2) r`, [g1, 'z'])
ok('tie sans présents : decide z accepté', dz.r?.status === 'closed' && dz.r.winner === 'z', JSON.stringify(dz))
await call(0, `select public.stop_game_votes($1) r`, [sid])

// --- match en cours
await db.query(`insert into public.matches(soiree_id, game_id, status) values ($1,'morpion','playing')`, [sid])
ok('open pendant match : match_in_progress', has(await open(0), 'match_in_progress'))
process.exit(failed ? 1 : 0)
