import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { getGame } from '@/games/registry'
import { type GameVote } from './api'
import { styleMeta } from './styles'

/** Carte « programme » du salon : style courant, jeux déjà joués, actions de l'hôte. */
export function ProgrammeCard({ vote, isHost, hostName, busy, onNext, onChangeStyle, onStop, playedWinners }: { vote: GameVote; isHost: boolean; hostName?: string; busy: boolean; onNext: () => void; onChangeStyle: () => void; onStop: () => void; playedWinners: string[] }) {
  const meta = styleMeta(vote.style)
  const open = vote.status !== 'closed'
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-2xl">
        {meta.emoji} Soirée {meta.label}
      </h2>
      {playedWinners.length > 0 && (
        <p className="text-base font-semibold">
          Déjà joués : {playedWinners.map((id) => { const g = getGame(id); return g ? `${g.emoji} ${g.name}` : id }).join(' · ')}
        </p>
      )}
      {isHost ? (
        <div className="flex flex-col gap-2">
          <Button size="lg" disabled={busy || open} onClick={onNext}>
            Voter pour le jeu suivant ▶
          </Button>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" disabled={busy || open} onClick={onChangeStyle}>
              Changer de style
            </Button>
            <Button variant="secondary" className="flex-1" onClick={onStop}>
              Arrêter
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-lg font-bold">{hostName ?? 'L’hôte'} lance le prochain vote…</p>
      )}
    </Card>
  )
}
