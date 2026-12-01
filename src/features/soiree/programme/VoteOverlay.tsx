import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { Button } from '@/components/ui/Button'
import { burst } from '@/components/ui/confetti'
import { fx } from '@/lib/feedback'
import { getGame } from '@/games/registry'
import type { GameDefinition, PlayerInfo } from '@/games/types'
import { VoterStrip } from '@/features/soiree/components'
import { errorCode, toastError } from '@/features/soiree/errors'
import { useCountdown } from '@/features/soiree/useServerClock'
import { castGameVote, closeGameVote, decideGameVote, type GameVote } from './api'
import { styleMeta } from './styles'

/** Durée d'affichage de l'annonce du gagnant. */
export const ANNOUNCE_MS = 3200

/** Jeux ex aequo : maximum de voix parmi les joueurs encore présents (repli : tous les candidats). */
function tiedGames(vote: GameVote, playerIds: string[]): string[] {
  const present = new Set(playerIds)
  const counts: Record<string, number> = {}
  for (const [pid, gid] of Object.entries(vote.votes)) if (present.has(pid) && vote.game_ids.includes(gid)) counts[gid] = (counts[gid] ?? 0) + 1
  const max = Math.max(0, ...Object.values(counts))
  if (max === 0) return vote.game_ids
  const tied = vote.game_ids.filter((g) => counts[g] === max)
  return tied.length ? tied : vote.game_ids
}

/**
 * Carte de vote plein écran : la bande choisit le prochain jeu parmi les candidats.
 * Tout vient du serveur (`vote`) ; ici seulement l'affichage et les actions.
 */
export function VoteOverlay({ vote, meId, isHost, hostName, playerIds, players, onClose, onVote, onGoSalon, intro }: { intro?: ReactNode; onVote?: (v: GameVote) => void; onGoSalon?: () => void; vote: GameVote; meId: string; isHost: boolean; hostName: string; playerIds: string[]; players: Record<string, PlayerInfo>; onClose: () => void }) {
  const reduce = useReducedMotion()
  const meta = styleMeta(vote.style)
  const left = useCountdown(vote.status === 'closed' ? null : vote.deadline)
  const games = useMemo(() => vote.game_ids.map((id) => getGame(id)).filter((g): g is GameDefinition => Boolean(g)), [vote.game_ids])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    const present = new Set(playerIds)
    for (const [pid, gid] of Object.entries(vote.votes)) if (present.has(pid)) c[gid] = (c[gid] ?? 0) + 1
    return c
  }, [vote.votes, playerIds])
  const tied = useMemo(() => (vote.status === 'tie' ? tiedGames(vote, playerIds) : []), [vote, playerIds])
  const [pending, setPending] = useState<string | null>(null)
  const myChoice = pending ?? vote.votes[meId] ?? null

  // À l'échéance, chaque téléphone demande la clôture (idempotent côté serveur) ; on réessaie toutes les 2 s
  // tant que le vote n'est pas clos (petite avance de l'horloge locale sur le serveur).
  const open = vote.status !== 'closed'
  const expired = open && left <= 0
  useEffect(() => {
    if (!expired) return
    void closeGameVote(vote.id)
    const t = window.setInterval(() => void closeGameVote(vote.id), 2000)
    return () => clearInterval(t)
  }, [expired, vote.id, vote.status, vote.deadline])

  // Annonce du gagnant : confetti puis fermeture.
  const winner = vote.status === 'closed' && vote.winner ? getGame(vote.winner) : undefined
  const announced = useRef(false)
  useEffect(() => {
    if (!winner) return
    if (!announced.current) {
      announced.current = true
      fx.fanfare()
      burst({ x: 0.5, y: 0.5 }, 160)
    }
    const t = window.setTimeout(onClose, ANNOUNCE_MS)
    return () => clearTimeout(t)
  }, [winner, onClose])

  const cast = async (gameId: string) => {
    if (vote.status !== 'open' || left <= 0) return
    setPending(gameId)
    fx.tick()
    const { vote: nv, error } = await castGameVote(vote.id, gameId)
    if (nv) onVote?.(nv)
    setPending(null)
    // vote_closed : le résultat arrive par Realtime, pas d'erreur rouge.
    if (error && errorCode(error) !== 'vote_closed') toastError(error)
  }
  const decide = async (gameId: string) => {
    setPending(gameId)
    const { vote: nv, error } = await decideGameVote(vote.id, gameId)
    if (nv) onVote?.(nv)
    setPending(null)
    if (error && errorCode(error) !== 'vote_closed') toastError(error)
  }

  const secs = Math.ceil(left / 1000)
  const shown = vote.status === 'tie' ? games.filter((g) => tied.includes(g.id)) : games
  const canPick = vote.status === 'open' ? left > 0 : vote.status === 'tie' && isHost

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#07050f]/75 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Vote du prochain jeu">
      <div className="flex max-h-[96dvh] w-full max-w-sm flex-col items-stretch gap-3 overflow-y-auto py-2">
        {winner ? (
          <motion.div
            initial={{ scale: 0.4, rotate: -8, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 300, damping: 13 }}
            className="sticker flex flex-col items-center gap-2 p-5 text-center text-[#1f1b2e]"
            style={{ backgroundColor: winner.color }}
          >
            <span className="text-6xl">{winner.emoji}</span>
            <p className="font-display text-3xl leading-tight font-extrabold">🎉 {winner.name} !</p>
            <p className="text-sm leading-snug font-bold">{winner.tagline}</p>
            <p className="font-display font-extrabold">{isHost ? 'À toi de lancer la partie !' : `${hostName} va lancer la partie…`}</p>
            {isHost && onGoSalon && (
              <Button size="lg" fullWidth onClick={onGoSalon}>
                Aller au salon
              </Button>
            )}
          </motion.div>
        ) : (
          <>
            {intro}
            <h2 className="text-center font-display text-2xl leading-tight font-extrabold text-white drop-shadow-[3px_3px_0_var(--ink)]">
              {vote.style === 'survie' ? '⚔️ Mode Survie — Quel jeu pour ce match ?' : `${meta.emoji} Soirée ${meta.label} — Qu’est-ce qu’on joue ?`}
            </h2>
            {vote.status === 'tie' && (
              <p className="text-center font-display text-lg font-extrabold text-white drop-shadow-[2px_2px_0_var(--ink)]">{isHost ? 'Égalité ! À toi de trancher' : `Égalité ! ${hostName} tranche…`}</p>
            )}
            <div className="flex flex-col gap-2.5">
              {shown.map((g) => {
                const mine = myChoice === g.id
                const n = counts[g.id] ?? 0
                return (
                  <motion.button
                    key={g.id}
                    type="button"
                    disabled={!canPick}
                    onClick={() => (vote.status === 'tie' ? void decide(g.id) : void cast(g.id))}
                    whileTap={reduce || !canPick ? undefined : { scale: 0.96 }}
                    animate={mine ? { scale: 1.03 } : { scale: 1 }}
                    className={`sticker flex min-h-20 w-full items-center gap-3 border-[3px] p-3 text-left text-[#1f1b2e] ${mine ? 'border-ink ring-4 ring-white' : 'border-ink'} ${canPick ? 'cursor-pointer' : 'opacity-90'}`}
                    style={{ backgroundColor: g.color }}
                    aria-pressed={mine}
                  >
                    <span className="text-4xl">{g.emoji}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-display text-xl leading-tight font-extrabold">{g.name}</span>
                      {mine && <span className="block text-xs font-extrabold">✔ Ton choix</span>}
                    </span>
                    {vote.status === 'open' && (
                      <span className="rounded-full border-[3px] border-ink bg-white px-2.5 py-0.5 font-display text-lg font-extrabold" aria-label={`${n} voix`}>
                        {n}
                      </span>
                    )}
                  </motion.button>
                )
              })}
            </div>
            {vote.status === 'open' && <VoterStrip ids={playerIds} voters={Object.keys(vote.votes)} players={players} />}
            <p className="text-center font-display text-3xl font-extrabold text-white drop-shadow-[3px_3px_0_var(--ink)]" aria-live="off">
              ⏱ {secs} s
            </p>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
