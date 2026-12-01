import { useEffect } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Crown } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { ChibiImage } from '@/components/ui/ChibiImage'
import { victoryConfetti } from '@/components/ui/confetti'
import { pickExpression, playerOrPlaceholder } from '@/features/soiree/players'
import type { PlayerInfo } from '@/games/types'
import type { Survie } from './api'

export interface SurvieCrowningProps {
  survie: Survie
  byId: Record<string, PlayerInfo>
  meId: string
  onClose: () => void
}

const MEDALS = ['🥇', '🥈', '🥉']

/** Sacre du dernier debout : plein écran, couronne, confettis, classement final. */
export function SurvieCrowning({ survie, byId, meId, onClose }: SurvieCrowningProps) {
  const reduce = useReducedMotion()
  const champId = survie.champion ?? survie.ranking[0] ?? null
  const ranking = survie.ranking.length ? survie.ranking : champId ? [champId] : []
  useEffect(() => {
    if (champId) victoryConfetti()
  }, [champId])
  if (!champId) return null
  const p = playerOrPlaceholder(byId, champId)
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center gap-3 overflow-y-auto bg-grape px-4 py-6 text-center text-white" role="dialog" aria-label="Dernier debout">
      <motion.div
        className="pointer-events-none absolute top-[28%] left-1/2 aspect-square w-[190%] -translate-x-1/2 -translate-y-1/2 opacity-25"
        style={{ background: 'repeating-conic-gradient(#FFB703 0 8deg, transparent 8deg 20deg)' }}
        animate={reduce ? undefined : { rotate: 360 }}
        transition={{ repeat: Infinity, duration: 30, ease: 'linear' }}
        aria-hidden
      />
      <span className="relative rounded-full border-2 border-ink bg-sun px-3 text-xs font-extrabold text-[#1f1b2e] uppercase">⚔️ Mode Survie</span>
      <div className="relative mt-10">
        <motion.div
          initial={reduce ? { opacity: 0 } : { y: -180, rotate: -50, opacity: 0 }}
          animate={{ y: 0, rotate: -10, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 170, damping: 10, delay: 0.5 }}
          className="absolute -top-12 left-1/2 z-10 -translate-x-1/2 drop-shadow-[3px_3px_0_var(--ink)]"
          aria-hidden
        >
          <Crown className="size-16 fill-sun text-ink" strokeWidth={2} />
        </motion.div>
        <motion.div
          animate={reduce ? undefined : { y: [0, -8, 0], rotate: [-2, 2, -2] }}
          transition={{ repeat: Infinity, duration: 1.1, delay: 1 }}
          className="rounded-full border-4 border-ink shadow-sticker"
          style={{ background: p.color }}
        >
          <div className="size-40 overflow-hidden rounded-full">
            <ChibiImage slug={p.slug} expression={pickExpression(p, 'champion', 'gamer', 'cool', 'joie')} tenue={p.equippedTenue} size={150} bare className="mx-auto mt-[6%]" />
          </div>
        </motion.div>
      </div>
      <motion.p
        initial={reduce ? { opacity: 0 } : { scale: 2, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 14, delay: 0.8 }}
        className="relative font-display text-3xl leading-tight font-extrabold"
        style={{ textShadow: '3px 3px 0 #1f1b2e' }}
      >
        {champId === meId ? 'Tu es' : `${p.nickname} est`} le dernier debout !
      </motion.p>
      <ol className="relative flex w-full max-w-sm flex-col gap-1.5 text-text">
        {ranking.map((id, i) => {
          const q = playerOrPlaceholder(byId, id)
          return (
            <li key={id} className="flex items-center gap-2 rounded-card border-[3px] border-ink bg-surface px-2 py-1 shadow-sticker-sm">
              <span className="w-8 text-center font-display text-lg font-extrabold">{MEDALS[i] ?? i + 1}</span>
              <Avatar slug={q.slug} expression={i === 0 ? pickExpression(q, 'champion', 'joie') : i < 3 ? q.equipped : pickExpression(q, 'pleurs', 'boude', 'joie')} tenue={q.equippedTenue} size={36} />
              <span className="min-w-0 flex-1 truncate text-left font-display font-extrabold">{id === meId ? 'Toi' : q.nickname}</span>
            </li>
          )
        })}
      </ol>
      <Button size="lg" onClick={onClose} className="relative mt-2">
        Fermer
      </Button>
    </div>
  )
}
