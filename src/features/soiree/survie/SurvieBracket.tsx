import { Avatar } from '@/components/ui/Avatar'
import { mood, playerOrPlaceholder } from '@/features/soiree/players'
import { cn } from '@/lib/cn'
import type { PlayerInfo } from '@/games/types'
import type { Survie, SurvieMatch, SurvieRound } from './api'
import { isEliminated, roundLabel } from './logic'

export interface SurvieBracketProps {
  survie: Survie
  byId: Record<string, PlayerInfo>
  meId: string
}

function Head({ p, out, size = 28 }: { p: PlayerInfo; out?: boolean; size?: number }) {
  return (
    <span className={cn('shrink-0', out && 'grayscale')}>
      <Avatar slug={p.slug} expression={out ? (p.isGuest ? p.equipped : mood(p, 'sad')) : p.equipped} tenue={p.equippedTenue} size={size} />
    </span>
  )
}

function MatchBox({ m, current, byId, meId, survie }: { m: SurvieMatch; current: boolean; byId: Record<string, PlayerInfo>; meId: string; survie: Survie }) {
  const played = m.how !== null
  const row = (id: string) => {
    const p = playerOrPlaceholder(byId, id)
    const won = played && m.winner === id
    const lost = played && m.loser === id
    return (
      <div key={id} className={cn('flex items-center gap-1.5', lost && 'opacity-60')}>
        <Head p={p} out={isEliminated(survie, id)} />
        <span className={cn('min-w-0 flex-1 truncate font-display text-sm', won ? 'font-extrabold' : 'font-bold', lost && 'line-through')}>
          {id === meId ? 'Toi' : p.nickname}
        </span>
        {won && m.how === 'forfeit' && <span className="text-[10px] font-extrabold text-muted uppercase">forfait</span>}
        {won && m.how === 'random' && <span title="Tirage au sort">🎲</span>}
        {won && <span aria-hidden>✔️</span>}
      </div>
    )
  }
  return (
    <div
      data-focus={current ? '1' : undefined}
      className={cn('flex w-40 flex-col gap-1 rounded-card border-[3px] border-ink bg-surface p-1.5 shadow-sticker-sm', current && 'bg-sun/40 ring-4 ring-sun')}
    >
      {row(m.a)}
      {row(m.b)}
      {m.draws > 0 && !played && <span className="text-center text-[10px] font-extrabold text-tangerine">🔁 revanche</span>}
    </div>
  )
}

function RoundCol({ round, r, survie, byId, meId }: { round: SurvieRound; r: number; survie: Survie; byId: Record<string, PlayerInfo>; meId: string }) {
  const live = survie.status === 'running'
  return (
    <div className="flex flex-col gap-2">
      <span className="text-center font-display text-xs font-extrabold">{roundLabel(round)}</span>
      {round.matches.map((m, i) => (
        <MatchBox key={i} m={m} current={live && survie.cur?.r === r && survie.cur.m === i} byId={byId} meId={meId} survie={survie} />
      ))}
      {round.bye && (
        <div className="flex w-40 items-center gap-1.5 rounded-card border-[3px] border-dashed border-ink/50 p-1.5">
          <Head p={playerOrPlaceholder(byId, round.bye)} />
          <span className="min-w-0 flex-1 truncate font-display text-sm font-bold">{round.bye === meId ? 'Toi' : playerOrPlaceholder(byId, round.bye).nickname}</span>
          <span className="text-[10px] font-extrabold text-muted">qualifié d’office</span>
        </div>
      )}
    </div>
  )
}

function Band({ title, color, children }: { title: string; color: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h4 className="w-fit rounded-full border-2 border-ink px-3 font-display text-sm font-extrabold text-[#1f1b2e] uppercase shadow-sticker-sm" style={{ background: color }}>
        {title}
      </h4>
      <div className="-mx-3 overflow-x-auto px-3 pt-1 pb-2 [scrollbar-width:thin]">
        <div className="flex w-max gap-3">{children}</div>
      </div>
    </section>
  )
}

/** Tableau de la Survie : bande des gagnants, bande des perdants, grande finale, éliminés. */
export function SurvieBracket({ survie, byId, meId }: SurvieBracketProps) {
  const idx = survie.rounds.map((round, r) => ({ round, r }))
  const sides = (s: 'W' | 'L' | 'F') => idx.filter((x) => x.round.side === s)
  const W = sides('W')
  const L = sides('L')
  const F = sides('F')
  const render = (x: { round: SurvieRound; r: number }) => <RoundCol key={x.r} round={x.round} r={x.r} survie={survie} byId={byId} meId={meId} />
  return (
    <div className="flex flex-col gap-2">
      <Band title="Gagnants" color="#06D6A0">
        {W.length ? W.map(render) : <span className="text-sm font-bold text-muted">…</span>}
      </Band>
      <Band title="Perdants" color="#FF9F1C">
        {L.length ? L.map(render) : <span className="text-sm font-bold text-muted">Personne pour l’instant</span>}
      </Band>
      {F.length > 0 && (
        <Band title="Grande finale" color="#FFB703">
          {F.map(render)}
        </Band>
      )}
      {survie.out.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-extrabold text-muted uppercase">Éliminés</span>
          {survie.out.map((id) => {
            const p = playerOrPlaceholder(byId, id)
            return (
              <span key={id} className="flex items-center gap-1 rounded-full border-2 border-ink/60 bg-surface py-0.5 pr-2 pl-0.5 text-xs font-bold opacity-80">
                <Head p={p} out size={24} />
                {id === meId ? 'Toi' : p.nickname}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}
