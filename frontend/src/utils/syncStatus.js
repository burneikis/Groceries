const changes = (n) => `${n} change${n === 1 ? '' : 's'}`

/**
 * What to say about the connection, or null when all is in sync.
 * @returns {{ kind: 'offline' | 'syncing', text: string } | null}
 */
export function syncStatusLabel({ isOnline, pendingSyncs, syncing, syncBlocked }) {
  // On one bar of signal the phone can say it is online while nothing gets
  // through, so a failed try counts as offline too.
  if (!isOnline || (syncBlocked && pendingSyncs > 0)) {
    return {
      kind: 'offline',
      text: pendingSyncs > 0 ? `Offline, ${changes(pendingSyncs)} waiting` : 'Offline',
    }
  }
  if (syncing || pendingSyncs > 0) return { kind: 'syncing', text: 'Syncing' }
  return null
}
