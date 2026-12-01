import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/features/soiree/components'
import { playerOrPlaceholder } from '@/features/soiree/players'
import { getGame } from '@/games/registry'
import type { PlayerInfo } from '@/games/types'
import type { Survie } from './api'
import { currentMatch, roundLabel } from './logic'
import { SurvieBracket } from './SurvieBracket'

export interface SurvieCardProps {
  survie: Survie
  byId: Record<string, PlayerInfo>
  meId: string
  isHost: boolean
  onNext: () => void
  onStop: () => void
  /** Revanche sur le même jeu (match nul). */
  onRelaunch: () => void
  /** Id du jeu voté, prêt à être lancé. */
  pendingWinner?: string | null
  onLaunchWinner: () => void
  busy?: boolean
}

const gameLabel = (id: string) => {
  const g = getGame(id)
  return g ? `${g.emoji} ${g.name}` : id
}

/** Carte de la Survie dans le salon : tableau, prochain match, actions de l'hôte. */
export function SurvieCard({ survie, byId, meId, isHost, onNext, onStop, onRelaunch, pendingWinner, onLaunchWinner, busy }: SurvieCardProps) {
  const [confirm, setConfirm] = useState(false)
  const [open, setOpen] = useState(false)
  const name = (id: string) => (id === meId ? 'Toi' : playerOrPlaceholder(byId, id).nickname)

  if (survie.status !== 'running') {
    return (
      <div className="sticker flex flex-col gap-2 bg-surface p-3">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-12 items-center justify-between gap-2 text-left font-display text-lg font-extrabold">
          <span>
            ⚔️ Mode Survie {survie.status === 'stopped' ? '(arrêtée)' : survie.champion ? `— ${name(survie.champion)} gagne` : ''}
          </span>
          <span className="rounded-full border-2 border-ink bg-sun px-3 py-0.5 text-sm text-[#1f1b2e]">{open ? 'Replier' : 'Voir le tableau'}</span>
        </button>
        {open && <SurvieBracket survie={survie} byId={byId} meId={meId} />}
      </div>
    )
  }

  const m = currentMatch(survie)
  const round = survie.cur ? survie.rounds[survie.cur.r] : null
  const waiting = !!m && !m.match_id
  return (
    <div className="sticker flex flex-col gap-3 bg-surface p-3">
      <h3 className="font-display text-xl font-extrabold">⚔️ Mode Survie — {survie.player_ids.length} joueurs</h3>
      <SurvieBracket survie={survie} byId={byId} meId={meId} />
      {m && round && (
        <p className="rounded-card border-[3px] border-ink bg-sun/30 px-3 py-2 text-center font-display font-extrabold">
          Prochain match : {name(m.a)} ⚔️ {name(m.b)}
          <span className="block text-sm font-bold text-muted">{roundLabel(round)}</span>
          {!waiting && <span className="block text-sm font-bold text-tangerine">Partie en cours…</span>}
        </p>
      )}
      {isHost && (
        <div className="flex flex-col gap-2">
          {waiting &&
            (m.replay_game ? (
              <Button size="lg" fullWidth disabled={busy} onClick={onRelaunch}>
                Revanche : {gameLabel(m.replay_game)} ▶
              </Button>
            ) : pendingWinner ? (
              <Button size="lg" fullWidth disabled={busy} onClick={onLaunchWinner}>
                🎉 {gameLabel(pendingWinner)} — Lancer ▶
              </Button>
            ) : (
              <Button size="lg" fullWidth disabled={busy} onClick={onNext}>
                Match suivant ▶
              </Button>
            ))}
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => setConfirm(true)}>
            Arrêter la Survie
          </Button>
        </div>
      )}
      <ConfirmModal
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false)
          onStop()
        }}
        title="Arrêter la Survie ?"
        confirmLabel="Arrêter"
        danger
      >
        Le tableau sera clos, plus de match.
      </ConfirmModal>
    </div>
  )
}
