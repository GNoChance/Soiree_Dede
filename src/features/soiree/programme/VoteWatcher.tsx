import { useCallback, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { useSession } from '@/store/session'
import { usePlayers } from '@/features/soiree/players'
import { useActiveSoireesStore } from '@/features/soiree/activeSoirees'
import type { ActiveSoireeJson } from '@/types/db'
import type { PlayerInfo } from '@/games/types'
import { useLatestGameVote, type GameVote } from './api'
import { VoteOverlay } from './VoteOverlay'

/**
 * Carte de vote visible partout (comme la roue) : tous les joueurs d'une soirée où l'hôte
 * a lancé un vote la voient, quel que soit leur écran, sauf pendant une partie.
 */
export function VoteWatcher() {
  const meId = useSession((s) => s.profile?.id)
  const soirees = useActiveSoireesStore((s) => s.soirees)
  const { pathname } = useLocation()
  if (!meId || pathname.startsWith('/partie')) return null
  return (
    <>
      {soirees
        .filter((s) => s.status !== 'ended' && !s.current_match)
        .map((s) => (
          <SoireeVote key={s.id} soiree={s} meId={meId} />
        ))}
    </>
  )
}

function SoireeVote({ soiree, meId }: { soiree: ActiveSoireeJson; meId: string }) {
  const vote = useLatestGameVote(soiree.id)
  const { byId } = usePlayers()
  // Dans le salon de cette soirée, SoireePage affiche déjà la carte (comme WheelWatcher).
  const inSalon = useActiveSoireesStore((s) => s.viewing?.soireeId === soiree.id && s.viewing.kind === 'salon')
  if (inSalon) return null
  return <VoteLayer vote={vote} meId={meId} isHost={soiree.host_id === meId} hostName={soiree.host?.nickname ?? 'L’hôte'} playerIds={soiree.player_ids} players={byId} />
}

/** Carte de vote d'une soirée (ouverte, ou annonce d'un vote vu ouvert puis clos) ; masquée une fois fermée par l'utilisateur. */
export function VoteLayer({ vote, ...rest }: { vote: GameVote | null; meId: string; isHost: boolean; hostName: string; playerIds: string[]; players: Record<string, PlayerInfo> }) {
  // Votes vus ouverts pendant cette session : seule leur clôture déclenche l'annonce (pas un vieux vote après rechargement).
  const seenOpen = useRef(new Set<number>())
  const [dismissed, setDismissed] = useState<number | null>(null)
  const onClose = useCallback(() => setDismissed(vote?.id ?? null), [vote?.id])
  if (!vote || vote.stopped_at || dismissed === vote.id) return null
  if (vote.status !== 'closed') seenOpen.current.add(vote.id)
  else if (!seenOpen.current.has(vote.id) || !vote.winner) return null
  return <VoteOverlay vote={vote} onClose={onClose} {...rest} />
}
