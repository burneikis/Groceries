import useStore from '../../store/useStore'
import { syncStatusLabel } from '../../utils/syncStatus'

/**
 * The connection's state, at the top of the list where the date used to be.
 * Shown only when it matters: offline with changes waiting, or a brief
 * "Syncing" while catching up. When everything is in sync it is not there.
 *
 * It sits in the header's top padding rather than in the flow: every tick is
 * a change waiting to be sent, so a line that took up room would push the
 * whole list down and back up again each time.
 */
export default function SyncStatus() {
  const isOnline = useStore((s) => s.isOnline)
  const pendingSyncs = useStore((s) => s.pendingSyncs)
  const syncing = useStore((s) => s.syncing)
  const syncBlocked = useStore((s) => s.syncBlocked)

  const shown = syncStatusLabel({ isOnline, pendingSyncs, syncing, syncBlocked })

  if (!shown) return null

  return (
    <p
      role="status"
      className={`absolute inset-x-5 top-[calc(env(safe-area-inset-top,0px)+1px)] flex items-center gap-1.5 text-[13px] leading-5 font-medium animate-screen-in ${
        shown.kind === 'offline' ? 'text-ink' : 'text-mute'
      }`}
      // A save usually takes a moment; only say so when it takes longer.
      style={shown.kind === 'syncing' && !syncing ? { animationDelay: '600ms' } : undefined}
    >
      <span
        aria-hidden="true"
        className={`w-1.5 h-1.5 rounded-full ${
          shown.kind === 'offline' ? 'bg-current' : 'bg-current animate-pulse'
        }`}
      />
      {shown.text}
    </p>
  )
}
