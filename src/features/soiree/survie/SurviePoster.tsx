import { motion, useReducedMotion } from 'framer-motion'
import { ChibiImage } from '@/components/ui/ChibiImage'
import { pickExpression, playerOrPlaceholder } from '@/features/soiree/players'
import type { PlayerInfo } from '@/games/types'
import type { Survie } from './api'
import { currentMatch, roundLabel } from './logic'

export interface SurviePosterProps {
  survie: Survie
  byId: Record<string, PlayerInfo>
}

/** Affiche « A ⚔️ B — tour » (têtes face à face), pour l'en-tête du vote. */
export function SurviePoster({ survie, byId }: SurviePosterProps) {
  const reduce = useReducedMotion()
  const m = currentMatch(survie)
  const round = survie.cur ? survie.rounds[survie.cur.r] : null
  if (!m || !round) return null
  const head = 84
  const side = (id: string, right: boolean) => {
    const p = playerOrPlaceholder(byId, id)
    return (
      <motion.div
        initial={reduce ? { opacity: 0 } : { x: right ? 120 : -120, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 14 }}
        className="flex min-w-0 flex-1 flex-col items-center gap-1"
      >
        <div className="overflow-hidden rounded-full border-4 border-ink shadow-sticker" style={{ background: p.color, width: head, height: head }}>
          <ChibiImage
            slug={p.slug}
            expression={right ? pickExpression(p, 'colere', 'determine', 'boude', 'joie') : pickExpression(p, 'determine', 'cool', 'clin_oeil', 'joie')}
            tenue={p.equippedTenue}
            size={head * 0.95}
            bare
            className={right ? 'mt-[6%] -scale-x-100' : 'mt-[6%]'}
          />
        </div>
        <span className="max-w-full truncate rounded-lg border-[3px] border-ink px-2 font-display text-base font-extrabold text-[#1f1b2e] shadow-sticker-sm" style={{ background: p.color }}>
          {p.nickname}
        </span>
      </motion.div>
    )
  }
  return (
    <div className="sticker relative flex flex-col items-center gap-1 overflow-hidden bg-surface px-3 pt-3 pb-3 text-center">
      <span className="rounded-full border-2 border-ink bg-sun px-3 font-display text-xs font-extrabold text-[#1f1b2e] uppercase">⚔️ Mode Survie</span>
      <div className="flex w-full items-start">
        {side(m.a, false)}
        <span className="shrink-0 self-center font-display text-3xl font-extrabold text-tomato" style={{ textShadow: '2px 2px 0 var(--ink)' }} aria-label="contre">
          ⚔️
        </span>
        {side(m.b, true)}
      </div>
      <p className="font-display text-sm font-extrabold">
        {playerOrPlaceholder(byId, m.a).nickname} ⚔️ {playerOrPlaceholder(byId, m.b).nickname} — {roundLabel(round)}
      </p>
    </div>
  )
}
