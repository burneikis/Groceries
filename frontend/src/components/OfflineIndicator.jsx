import useStore from '../store/useStore'
import { OfflineIcon } from './Icons'
import { Spinner } from './LoadingSpinner'

const changes = (n) => `${n} change${n === 1 ? '' : 's'}`

/** A small pill at the top while offline or while queued changes sync. */
export default function OfflineIndicator() {
  const isOnline = useStore((s) => s.isOnline)
  const pendingSyncs = useStore((s) => s.pendingSyncs)

  if (isOnline && pendingSyncs === 0) return null

  return (
    <div className="fixed top-[calc(env(safe-area-inset-top,0px)+10px)] inset-x-0 z-50 flex justify-center pointer-events-none">
      <div
        role="status"
        className="animate-drop flex items-center gap-2 h-9 max-w-[340px] px-3.5 rounded-full bg-ink text-bg text-[13px] font-semibold shadow-lg"
      >
        {!isOnline ? (
          <>
            <OfflineIcon />
            <span>You are offline</span>
            {pendingSyncs > 0 && <span className="opacity-70">· {changes(pendingSyncs)} will sync</span>}
          </>
        ) : (
          <>
            <Spinner size={12} />
            <span>Syncing {pendingSyncs} pending change{pendingSyncs === 1 ? '' : 's'}...</span>
          </>
        )}
      </div>
    </div>
  )
}
