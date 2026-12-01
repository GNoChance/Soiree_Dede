import { useCallback, useEffect, useRef, useState } from 'react'
import { useResync } from '@/features/soiree/hooks'
import { loose } from '@/features/soiree/hostTools'
import type { ProgrammeStyle } from './styles'

/** Vote du prochain jeu (supabase/features/soiree-votes.sql). */
export interface GameVote {
  id: number
  soiree_id: string
  style: ProgrammeStyle
  game_ids: string[]
  votes: Record<string, string>
  deadline: string
  winner: string | null
  status: 'open' | 'tie' | 'closed'
  stopped_at: string | null
  created_at: string
}

const wrap = (r: { data: unknown; error: unknown }) => ({ vote: r.error ? null : (r.data as GameVote | null), error: r.error as { message: string } | null })

export const openGameVote = async (soireeId: string, style: ProgrammeStyle, gameIds: string[]) =>
  wrap(await loose.rpc('open_game_vote', { p_soiree_id: soireeId, p_style: style, p_game_ids: gameIds }))
export const castGameVote = async (voteId: number, gameId: string) => wrap(await loose.rpc('cast_game_vote', { p_vote_id: voteId, p_game_id: gameId }))
export const closeGameVote = async (voteId: number) => wrap(await loose.rpc('close_game_vote', { p_vote_id: voteId }))
export const decideGameVote = async (voteId: number, gameId: string) => wrap(await loose.rpc('decide_game_vote', { p_vote_id: voteId, p_game_id: gameId }))
export const stopGameVotes = async (soireeId: string) => wrap(await loose.rpc('stop_game_votes', { p_soiree_id: soireeId }))

let seq = 0
/** Table pas encore créée (SQL non collé) : code Postgres 42P01 ou PostgREST PGRST205. */
const isMissingTable = (e: { code?: string } | null) => e?.code === '42P01' || e?.code === 'PGRST205'

const STATUS_RANK: Record<GameVote['status'], number> = { open: 0, tie: 1, closed: 2 }

/** Dernier vote de la soirée, en direct (INSERT + UPDATE Realtime) ; `keep` réinjecte un vote renvoyé par une RPC. */
export function useLatestGameVote(soireeId: string | null): { vote: GameVote | null; keep: (v: GameVote) => void } {
  const [vote, setVote] = useState<GameVote | null>(null)
  const epoch = useRef(0) // change à chaque changement de soirée / démontage : invalide les fetchs en vol
  const live = useRef(0) // compte les événements Realtime reçus : un fetch démarré avant eux est périmé

  const keep = useCallback(
    (v: GameVote) => {
      if (v.soiree_id !== soireeId) return
      setVote((cur) => {
        if (!cur || v.id > cur.id) return v
        if (v.id < cur.id) return cur
        // Même vote : une réponse RPC en retard ne doit jamais faire reculer l'état (closed → open, arrêté → actif).
        if (STATUS_RANK[v.status] < STATUS_RANK[cur.status] || (cur.stopped_at && !v.stopped_at)) return cur
        return v
      })
    },
    [soireeId],
  )

  const refetch = useCallback(async (): Promise<boolean> => {
    if (!soireeId) return false
    const e = epoch.current
    const l = live.current
    const { data, error } = await loose.from('soiree_votes').select('*').eq('soiree_id', soireeId)
    if (isMissingTable(error)) return false
    if (e !== epoch.current || l !== live.current) return true
    if (error || !Array.isArray(data) || !data.length) return true
    keep((data as GameVote[]).reduce((m, v) => (v.id > m.id ? v : m)))
    return true
  }, [soireeId, keep])

  useEffect(() => {
    epoch.current++
    setVote(null)
    if (!soireeId) return
    let ch: ReturnType<typeof loose.channel> | null = null
    let cancelled = false
    // Table absente : on reste silencieux et on ne s'abonne pas (l'appli fonctionne comme avant).
    void refetch().then((exists) => {
      if (cancelled || !exists) return
      ch = loose
      .channel(`soiree-votes:${soireeId}:${Date.now().toString(36)}:${++seq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'soiree_votes', filter: `soiree_id=eq.${soireeId}` }, (p) => {
        const r = p.new as Partial<GameVote>
        if (typeof r.id === 'number' && Array.isArray(r.game_ids)) {
          live.current++
          keep(r as GameVote)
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
  return { vote, keep }
}
