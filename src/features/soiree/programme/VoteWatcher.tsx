import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useSurvie } from '@/features/soiree/survie/api'
import { SurviePoster } from '@/features/soiree/survie/SurviePoster'
import { useLocation, useNavigate } from 'react-router'
import { serverNow } from '@/features/soiree/useServerClock'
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
  const { vote, keep } = useLatestGameVote(soiree.id)
  const navigate = useNavigate()
  const { byId } = usePlayers()
  // Dans le salon de cette soirée, SoireePage affiche déjà la carte (comme WheelWatcher).
  const inSalon = useActiveSoireesStore((s) => s.viewing?.soireeId === soiree.id && s.viewing.kind === 'salon')
  if (inSalon) return null
  const isHost = soiree.host_id === meId
  return <VoteLayer vote={vote} intro={vote?.style === 'survie' && !vote.stopped_at ? <LiveSurviePoster soireeId={soiree.id} byId={byId} voteCreatedAt={vote.created_at} /> : undefined} onVote={keep} onGoSalon={isHost ? () => navigate(`/soiree/${soiree.id}`) : undefined} meId={meId} isHost={isHost} hostName={soiree.host?.nickname ?? 'L’hôte'} playerIds={soiree.player_ids} players={byId} />
}

/** Carte de vote d'une soirée (ouverte, ou annonce d'un vote vu ouvert puis clos) ; masquée une fois fermée par l'utilisateur. */
/** Affiche du match Survie (lit la Survie en direct) : seulement monté pour un vote de style 'survie'. */
function LiveSurviePoster({ soireeId, byId, voteCreatedAt }: { soireeId: string; byId: Record<string, PlayerInfo>; voteCreatedAt: string }) {
  const { survie } = useSurvie(soireeId)
  // Le vote doit appartenir à la Survie en cours (pas à une précédente).
  return survie && Date.parse(voteCreatedAt) >= Date.parse(survie.created_at) ? <SurviePoster survie={survie} byId={byId} /> : null
}

export function VoteLayer({ vote, launched, ...rest }: { vote: GameVote | null; launched?: boolean; intro?: ReactNode; onVote?: (v: GameVote) => void; onGoSalon?: () => void; meId: string; isHost: boolean; hostName: string; playerIds: string[]; players: Record<string, PlayerInfo> }) {
  // Votes vus ouverts pendant cette session : seule leur clôture déclenche l'annonce (pas un vieux vote après rechargement).
  const seenOpen = useRef(new Set<number>())
  const [dismissed, setDismissed] = useState<number | null>(null)
  const onClose = useCallback(() => setDismissed(vote?.id ?? null), [vote?.id])
  if (!vote || vote.stopped_at || dismissed === vote.id) return null
  // Un vote déjà échu quand on le voit pour la 1re fois (rechargement) n'est pas « vu ouvert ».
  if (vote.status !== 'closed') {
    if (new Date(vote.deadline).getTime() > serverNow()) seenOpen.current.add(vote.id)
  } else if (!seenOpen.current.has(vote.id) || !vote.winner || launched) return null
  return <VoteOverlay vote={vote} onClose={onClose} {...rest} />
}
