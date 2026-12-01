import { useCallback, useEffect, useState } from 'react'
import { serverNow } from '@/features/soiree/useServerClock'
import { GAMES } from '@/games/registry'
import { toastError } from '@/features/soiree/errors'
import { openGameVote, type GameVote } from '@/features/soiree/programme/api'
import { startSurvie, stopSurvie, useSurvie } from './api'
import { currentMatch, pickSurvieCandidates, playedInSurvie, survieGames } from './logic'

const CROWNED_KEY = 'survie-crowned'
const CROWN_MAX_AGE_MS = 15 * 60 * 1000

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

  // Sacre : Survie terminée avec un champion, récente (la fin arrive souvent pendant que les joueurs sont dans la partie,
  // donc on sacre aussi à l'arrivée dans le salon), une seule fois par Survie ; jamais une vieille Survie.
  const sId = survie?.id
  const sStatus = survie?.status
  const sChampion = survie?.champion
  const sUpdated = survie?.updated_at
  useEffect(() => {
    if (sId == null || sStatus !== 'done' || !sChampion || !sUpdated) return
    if (serverNow() - Date.parse(sUpdated) > CROWN_MAX_AGE_MS) return
    const done = readCrowned()
    if (done.includes(String(sId))) return
    try {
      sessionStorage.setItem(CROWNED_KEY, JSON.stringify([...done.slice(-19), String(sId)]))
    } catch {
      /* ignoré */
    }
    setCrowning(sId)
  }, [sId, sStatus, sChampion, sUpdated])

  const guard = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }, [])

  /** Renvoie true si la Survie a démarré. */
  const start = async (ids: string[]): Promise<boolean> => {
    let ok = false
    await guard(async () => {
      if (!soireeId) return
      const { survie: s, error } = await startSurvie(soireeId, ids)
      if (s) keep(s)
      if (error) toastError(error)
      ok = Boolean(s) && !error
    })
    return ok
  }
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
