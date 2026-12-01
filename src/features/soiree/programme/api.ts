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
/** Dernier vote de la soirée, en direct (INSERT + UPDATE Realtime). */
export function useLatestGameVote(soireeId: string | null): GameVote | null {
  const [vote, setVote] = useState<GameVote | null>(null)
  const epoch = useRef(0) // change à chaque changement de soirée / démontage : invalide les fetchs en vol
  const live = useRef(0) // compte les événements Realtime reçus : un fetch démarré avant eux est périmé

  const keep = useCallback(
    (v: GameVote) => {
      if (v.soiree_id !== soireeId) return
      setVote((cur) => (cur && cur.id > v.id ? cur : v))
    },
    [soireeId],
  )

  const refetch = useCallback(async () => {
    if (!soireeId) return
    const e = epoch.current
    const l = live.current
    const { data, error } = await loose.from('soiree_votes').select('*').eq('soiree_id', soireeId)
    if (e !== epoch.current || l !== live.current) return
    if (error || !Array.isArray(data) || !data.length) return
    keep((data as GameVote[]).reduce((m, v) => (v.id > m.id ? v : m)))
  }, [soireeId, keep])

  useEffect(() => {
    epoch.current++
    setVote(null)
    if (!soireeId) return
    void refetch()
    const ch = loose
      .channel(`soiree-votes:${soireeId}:${Date.now().toString(36)}:${++seq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'soiree_votes', filter: `soiree_id=eq.${soireeId}` }, (p) => {
        const r = p.new as Partial<GameVote>
        if (typeof r.id === 'number' && Array.isArray(r.game_ids)) {
          live.current++
          keep(r as GameVote)
        }
      })
    ch.subscribe()
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- compteur, pas un nœud DOM
      epoch.current++
      void loose.removeChannel(ch)
    }
  }, [soireeId, refetch, keep])

  useResync(() => void refetch())
  return vote
}
