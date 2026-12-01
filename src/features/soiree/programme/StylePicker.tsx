import { Modal } from '@/components/ui/Modal'
import { cn } from '@/lib/cn'
import { PROGRAMME_STYLES, type ProgrammeStyle } from './styles'

/** Choix du style de la soirée : 5 grosses tuiles (désactivées s'il manque des jeux). */
export function StylePicker({ open, onClose, onPick, disabledReason }: { open: boolean; onClose: () => void; onPick: (style: ProgrammeStyle) => void; disabledReason?: (style: ProgrammeStyle) => string | null }) {
  return (
    <Modal open={open} onClose={onClose} title="Quel style de soirée ?">
      <div className="flex flex-col gap-3">
        {PROGRAMME_STYLES.map((s) => {
          const reason = disabledReason?.(s.id) ?? null
          return (
            <button
              key={s.id}
              type="button"
              disabled={Boolean(reason)}
              onClick={() => onPick(s.id)}
              className={cn(
                'flex min-h-16 items-center gap-3 rounded-bubble border-[3px] border-ink bg-surface px-4 py-3 text-left text-text shadow-sticker-sm',
                'active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none',
              )}
            >
              <span className="text-3xl" aria-hidden>
                {s.emoji}
              </span>
              <span className="flex flex-col">
                <span className="text-xl font-extrabold leading-tight">{s.label}</span>
                {reason && <span className="text-sm font-semibold opacity-80">{reason}</span>}
              </span>
            </button>
          )
        })}
      </div>
    </Modal>
  )
}
