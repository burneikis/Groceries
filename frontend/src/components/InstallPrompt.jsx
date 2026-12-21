import { useState, useEffect } from 'react'
import { ListTabIcon } from './Icons'

export default function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    const handler = (e) => {
      e.preventDefault()
      setDeferredPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  if (!deferredPrompt || dismissed) return null

  const handleInstall = async () => {
    deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice
    if (outcome === 'accepted') {
      setDeferredPrompt(null)
    }
  }

  return (
    <div className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+96px)] inset-x-3 z-40 max-w-lg mx-auto animate-rise flex items-center gap-3 p-3 rounded-[18px] bg-bg ring-1 ring-line shadow-[var(--shadow-pop)]">
      <span className="w-11 h-11 rounded-xl bg-ink text-bg flex items-center justify-center flex-none">
        <ListTabIcon />
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-[15px] font-semibold">Install Groceries</p>
        <p className="text-xs text-mute">Add it to your home screen</p>
      </div>
      <button
        onClick={() => setDismissed(true)}
        className="h-9 px-2 text-sm font-semibold text-mute hover:text-ink"
      >
        Later
      </button>
      <button
        onClick={handleInstall}
        className="h-9 px-3.5 rounded-full bg-ink text-bg text-sm font-semibold"
      >
        Install
      </button>
    </div>
  )
}
