import type { GameDefinition } from '@/games/types'
import type { Survie, SurvieMatch, SurvieRound } from './api'

/** Match courant (celui que pointe `cur`), null si la Survie est terminée. */
export function currentMatch(s: Survie): SurvieMatch | null {
  if (!s.cur) return null
  return s.rounds[s.cur.r]?.matches[s.cur.m] ?? null
}

export function roundLabel(r: SurvieRound): string {
  if (r.side === 'F') return 'Grande finale'
  return `${r.side === 'W' ? 'Tableau des gagnants' : 'Tableau des perdants'}, tour ${r.n}`
}

/** Jeux jouables en Survie : marqués `survie` et jouables à 2. */
export const survieGames = (games: GameDefinition[]): GameDefinition[] => games.filter((g) => g.survie && g.minPlayers <= 2 && g.maxPlayers >= 2)

/** 3 jeux au hasard : non joués d'abord, complétés par des joués. */
export function pickSurvieCandidates(games: GameDefinition[], played: Set<string>, rnd: () => number = Math.random): string[] {
  const shuffle = <T,>(a: T[]): T[] => {
    const r = [...a]
    for (let i = r.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[r[i], r[j]] = [r[j], r[i]]
    }
    return r
  }
  const ids = games.map((g) => g.id)
  return [...shuffle(ids.filter((id) => !played.has(id))), ...shuffle(ids.filter((id) => played.has(id)))].slice(0, 3)
}

/** `game_id` des matchs déjà joués dans cette Survie. */
export function playedInSurvie(s: Survie): Set<string> {
  const out = new Set<string>()
  for (const r of s.rounds) for (const m of r.matches) if (m.how !== null && m.game_id) out.add(m.game_id)
  return out
}

export const isEliminated = (s: Survie, pid: string): boolean => (s.losses[pid] ?? 0) >= 2 || s.out.includes(pid)
