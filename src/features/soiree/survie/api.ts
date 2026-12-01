import { useCallback, useEffect, useRef, useState } from 'react'
import { useResync } from '@/features/soiree/hooks'
import { loose } from '@/features/soiree/hostTools'

/** Mode Survie : double élimination sur la soirée (supabase/features/soiree-survie.sql). */
export interface SurvieMatch {
  a: string
  b: string
  winner: string | null
  loser: string | null
  how: 'win' | 'random' | 'forfeit' | null
  draws: number
  game_id: string | null
  match_id: string | null
  replay_game: string | null
}
export interface SurvieRound {
  side: 'W' | 'L' | 'F'
  n: number
  bye: string | null
  matches: SurvieMatch[]
}
export interface Survie {
  id: number
  soiree_id: string
  created_by: string
  player_ids: string[]
  status: 'running' | 'done' | 'stopped'
  losses: Record<string, number>
  byes: Record<string, number>
  rounds: SurvieRound[]
  cur: { r: number; m: number } | null
  out: string[]
  champion: string | null
  ranking: string[]
  created_at: string
  updated_at: string
}

const wrap = (r: { data: unknown; error: unknown }) => ({ survie: r.error ? null : (r.data as Survie | null), error: r.error as { message: string } | null })

export const startSurvie = async (soireeId: string, playerIds: string[]) =>
  wrap(await loose.rpc('start_survie', { p_soiree_id: soireeId, p_player_ids: playerIds }))
export const stopSurvie = async (survieId: number) => wrap(await loose.rpc('stop_survie', { p_survie_id: survieId }))

let seq = 0
/** Table pas encore créée (SQL non collé) : code Postgres 42P01 ou PostgREST PGRST205. */
const isMissingTable = (e: { code?: string } | null) => e?.code === '42P01' || e?.code === 'PGRST205'

/** Dernière Survie de la soirée, en direct (INSERT + UPDATE Realtime) ; `keep` réinjecte une Survie renvoyée par une RPC. */
export function useSurvie(soireeId: string | null): { survie: Survie | null; keep: (s: Survie) => void } {
  const [survie, setSurvie] = useState<Survie | null>(null)
  const epoch = useRef(0) // change à chaque changement de soirée / démontage : invalide les fetchs en vol
  const live = useRef(0) // compte les événements Realtime reçus : un fetch démarré avant eux est périmé

  const keep = useCallback(
    (s: Survie) => {
      if (s.soiree_id !== soireeId) return
      setSurvie((cur) => {
        if (!cur || s.id > cur.id) return s
        if (s.id < cur.id) return cur
        // Même Survie : une réponse en retard ne doit jamais faire reculer l'état.
        return Date.parse(s.updated_at) >= Date.parse(cur.updated_at) ? s : cur
      })
    },
    [soireeId],
  )

  const refetch = useCallback(async (): Promise<boolean> => {
    if (!soireeId) return false
    const e = epoch.current
    const l = live.current
    const { data, error } = await loose.from('soiree_survies').select('*').eq('soiree_id', soireeId)
    if (isMissingTable(error)) return false
    if (e !== epoch.current || l !== live.current) return true
    if (error || !Array.isArray(data) || !data.length) return true
    keep((data as Survie[]).reduce((m, s) => (s.id > m.id ? s : m)))
    return true
  }, [soireeId, keep])

  useEffect(() => {
    epoch.current++
    setSurvie(null)
    if (!soireeId) return
    let ch: ReturnType<typeof loose.channel> | null = null
    let cancelled = false
    // Table absente : on reste silencieux et on ne s'abonne pas.
    void refetch().then((exists) => {
      if (cancelled || !exists) return
      ch = loose
        .channel(`soiree-survies:${soireeId}:${Date.now().toString(36)}:${++seq}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'soiree_survies', filter: `soiree_id=eq.${soireeId}` }, (p) => {
          const r = p.new as Partial<Survie>
          if (typeof r.id === 'number' && Array.isArray(r.rounds)) {
            live.current++
            keep(r as Survie)
          }
        })
      ch.subscribe()
    })
    return () => {
      cancelled = true
      // eslint-disable-next-line react-hooks/exhaustive-deps -- compteur, pas un nœud DOM
      epoch.current++
      if (ch) void loose.removeChannel(ch)
    }
  }, [soireeId, refetch, keep])

  useResync(() => void refetch())
  return { survie, keep }
}
