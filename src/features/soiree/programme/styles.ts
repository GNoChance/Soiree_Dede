import type { GameDefinition, GameStyle } from '@/games/types'

export type ProgrammeStyle = GameStyle | 'tout'
/** Style d'un vote : un style de programme, ou 'survie' (Mode Survie). */
export type VoteStyle = ProgrammeStyle | 'survie'

export const PROGRAMME_STYLES: { id: ProgrammeStyle; emoji: string; label: string }[] = [
  { id: 'culture', emoji: '🧠', label: 'Culture' },
  { id: 'famille', emoji: '👨‍👩‍👧', label: 'Famille' },
  { id: 'bluff', emoji: '🎭', label: 'Bluff & ambiance' },
  { id: 'duels', emoji: '⚔️', label: 'Duels' },
  { id: 'tout', emoji: '🎲', label: 'Un peu de tout' },
]

const SURVIE_META = { id: 'survie' as const, emoji: '⚔️', label: 'Survie' }

export function styleMeta(id: string) {
  if (id === 'survie') return SURVIE_META
  return PROGRAMME_STYLES.find((s) => s.id === id) ?? PROGRAMME_STYLES[PROGRAMME_STYLES.length - 1]
}

function shuffle<T>(a: T[], rnd: () => number): T[] {
  const r = [...a]
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[r[i], r[j]] = [r[j], r[i]]
  }
  return r
}

/**
 * Jusqu'à 3 jeux à proposer au vote : compatibles avec le nombre de joueurs, du style choisi,
 * non joués d'abord, puis joués, puis (si trop peu) n'importe quel jeu compatible.
 * Moins de 2 ids renvoyés ⇒ le front désactive le vote.
 */
export function pickCandidates(
  games: GameDefinition[],
  style: ProgrammeStyle,
  playerCount: number,
  playedIds: Set<string>,
  rnd: () => number = Math.random,
): string[] {
  const ok = games.filter((g) => g.minPlayers <= playerCount && playerCount <= g.maxPlayers)
  const inStyle = style === 'tout' ? ok : ok.filter((g) => g.styles?.includes(style))
  const fresh = shuffle(inStyle.filter((g) => !playedIds.has(g.id)), rnd)
  const played = shuffle(inStyle.filter((g) => playedIds.has(g.id)), rnd)
  const rest = shuffle(ok.filter((g) => !inStyle.includes(g)), rnd)
  const ids = [...fresh, ...played, ...rest].map((g) => g.id)
  return ids.slice(0, 3)
}
