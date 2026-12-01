import { useCallback, useEffect, useRef, useState } from 'react'
import { GAMES } from '@/games/registry'
import { toastError } from '@/features/soiree/errors'
import { openGameVote, type GameVote } from '@/features/soiree/programme/api'
import { startSurvie, stopSurvie, useSurvie, type Survie } from './api'
import { currentMatch, pickSurvieCandidates, playedInSurvie, survieGames } from './logic'

const CROWNED_KEY = 'survie-crowned'

const readCrowned = (): string[] => {
  try {
    return JSON.parse(sessionStorage.getItem(CROWNED_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}

/** Logique Survie du salon : Survie en direct, démarrage / arrêt / match suivant, sacre vu en direct. */
export function useSurvieSalon(soireeId: string | null, keepVote: (v: GameVote) => void) {
  const { survie, keep } = useSurvie(soireeId)
  const [busy, setBusy] = useState(false)
  const [crowning, setCrowning] = useState<number | null>(null)
  const prev = useRef<{ id: number; status: Survie['status'] } | null>(null)

  // Sacre : seulement si on voit la Survie passer de `running` à `done` (pas une vieille Survie au rechargement), une fois par Survie.
  const sId = survie?.id
  const sStatus = survie?.status
  useEffect(() => {
    if (sId == null || !sStatus) return
    const p = prev.current
    prev.current = { id: sId, status: sStatus }
    if (!p || p.id !== sId || p.status !== 'running' || sStatus !== 'done') return
    const done = readCrowned()
    if (done.includes(String(sId))) return
    try {
      sessionStorage.setItem(CROWNED_KEY, JSON.stringify([...done.slice(-19), String(sId)]))
    } catch {
      /* ignoré */
    }
    setCrowning(sId)
  }, [sId, sStatus])

  const guard = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }, [])

  const start = (ids: string[]) =>
    guard(async () => {
      if (!soireeId) return
      const { survie: s, error } = await startSurvie(soireeId, ids)
      if (s) keep(s)
      if (error) toastError(error)
    })
  const stop = () =>
    guard(async () => {
      if (!survie) return
      const { survie: s, error } = await stopSurvie(survie.id)
      if (s) keep(s)
      if (error) toastError(error)
    })
  /** « Match suivant ▶ » : ouvre le vote du jeu parmi 3 candidats. */
  const next = () =>
    guard(async () => {
      if (!soireeId || !survie) return
      const ids = pickSurvieCandidates(survieGames(GAMES), playedInSurvie(survie))
      const { vote, error } = await openGameVote(soireeId, 'survie', ids)
      if (vote) keepVote(vote)
      if (error) toastError(error)
    })

  const running = survie?.status === 'running'
  return {
    survie,
    running,
    cur: survie && running ? currentMatch(survie) : null,
    busy,
    start,
    stop,
    next,
    crowningOpen: crowning != null && crowning === survie?.id,
    closeCrowning: () => setCrowning(null),
  }
}
