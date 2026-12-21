import useStore from '../../store/useStore'
import { syncStatusLabel } from '../../utils/syncStatus'

/**
 * The connection's state, at the top of the list where the date used to be.
 * Shown only when it matters: offline with changes waiting, or a brief
 * "Syncing" while catching up. When everything is in sync it is not there.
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
      className={`mb-2.5 flex items-center gap-1.5 text-[13px] font-medium animate-screen-in ${
        shown.kind === 'offline' ? 'text-ink' : 'text-mute'
      }`}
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
