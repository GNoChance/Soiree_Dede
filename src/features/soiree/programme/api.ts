import { useCallback, useEffect, useState } from 'react'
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
  const keep = useCallback((v: GameVote) => setVote((cur) => (cur && cur.id > v.id ? cur : v)), [])

  const refetch = useCallback(async () => {
    if (!soireeId) return
    const { data, error } = await loose.from('soiree_votes').select('*').eq('soiree_id', soireeId)
    if (error || !Array.isArray(data) || !data.length) return
    keep((data as GameVote[]).reduce((m, v) => (v.id > m.id ? v : m)))
  }, [soireeId, keep])

  useEffect(() => {
    setVote(null)
    if (!soireeId) return
    void refetch()
    const ch = loose
      .channel(`soiree-votes:${soireeId}:${Date.now().toString(36)}:${++seq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'soiree_votes', filter: `soiree_id=eq.${soireeId}` }, (p) => {
        const r = p.new as Partial<GameVote>
        if (typeof r.id === 'number' && Array.isArray(r.game_ids)) keep(r as GameVote)
      })
    ch.subscribe()
    return () => {
      void loose.removeChannel(ch)
    }
  }, [soireeId, refetch, keep])

  useResync(() => void refetch())
  return vote
}
