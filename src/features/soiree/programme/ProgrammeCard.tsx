import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { getGame } from '@/games/registry'
import { type GameVote } from './api'
import { styleMeta } from './styles'

/** Carte « programme » du salon : style courant, jeux déjà joués, actions de l'hôte. */
export function ProgrammeCard({ vote, isHost, hostName, busy, onNext, onChangeStyle, onStop, playedIds, pendingWinner, onLaunchWinner, pronosOpen }: { pronosOpen?: boolean; vote: GameVote; isHost: boolean; hostName?: string; busy: boolean; onNext: () => void; onChangeStyle: () => void; onStop: () => void; playedIds: string[]; pendingWinner?: string | null; onLaunchWinner?: () => void }) {
  const meta = styleMeta(vote.style)
  const open = vote.status !== 'closed'
  const winnerGame = pendingWinner ? getGame(pendingWinner) : undefined
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-2xl">
        {meta.emoji} Soirée {meta.label}
      </h2>
      {playedIds.length > 0 && (
        <p className="text-base font-semibold">
          Déjà joués ce soir : {playedIds.map((id) => { const g = getGame(id); return g ? `${g.emoji} ${g.name}` : id }).join(' · ')}
        </p>
      )}
      {winnerGame && !isHost && <p className="text-lg font-bold">{hostName ?? 'L’hôte'} va lancer {winnerGame.name}…</p>}
      {isHost ? (
        <div className="flex flex-col gap-2">
          {winnerGame && pronosOpen && <p className="text-center text-lg font-bold">🎉 {winnerGame.emoji} {winnerGame.name} — ⬇ Lance la partie en bas</p>}
          {winnerGame && !pronosOpen && (
            <Button size="lg" disabled={busy} onClick={onLaunchWinner}>
              🎉 {winnerGame.emoji} {winnerGame.name} a gagné — Lancer ▶
            </Button>
          )}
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
        !winnerGame && <p className="text-lg font-bold">{hostName ?? 'L’hôte'} lance le prochain vote…</p>
      )}
    </Card>
  )
}
