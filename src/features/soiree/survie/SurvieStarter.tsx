import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { CheckableToken } from '@/features/soiree/components'
import { playerOrPlaceholder } from '@/features/soiree/players'
import type { PlayerInfo } from '@/games/types'

export interface SurvieStarterProps {
  open: boolean
  onClose: () => void
  /** Joueurs présents dans le salon (cochés par défaut). */
  playerIds: string[]
  byId: Record<string, PlayerInfo>
  meId?: string
  onStart: (ids: string[]) => Promise<void>
}

/** Choix des participants avant de lancer le Mode Survie (3 à 10). */
export function SurvieStarter({ open, onClose, playerIds, byId, onStart }: SurvieStarterProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(playerIds))
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setSelected(new Set(playerIds))
    // réinitialise à l'ouverture seulement
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const n = selected.size
  const ok = n >= 3 && n <= 10
  const toggle = (id: string) =>
    setSelected((s) => {
      const c = new Set(s)
      if (c.has(id)) c.delete(id)
      else c.add(id)
      return c
    })
  const start = async () => {
    if (!ok || busy) return
    setBusy(true)
    try {
      await onStart(playerIds.filter((id) => selected.has(id)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="⚔️ Mode Survie">
      <p className="mb-3 text-base font-bold">Double élimination : il faut perdre 2 fois pour sortir. Qui sera le dernier debout ?</p>
      <div className="mb-3 flex flex-wrap justify-center gap-1">
        {playerIds.map((id) => (
          <CheckableToken key={id} player={playerOrPlaceholder(byId, id)} checked={selected.has(id)} onToggle={() => toggle(id)} size={52} />
        ))}
      </div>
      {!ok && <p className="mb-3 text-center font-extrabold text-tomato">Il faut entre 3 et 10 joueurs</p>}
      <Button size="lg" fullWidth disabled={!ok || busy} loading={busy} onClick={() => void start()}>
        ⚔️ Lancer la Survie
      </Button>
    </Modal>
  )
}
