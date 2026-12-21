import { useEffect } from 'react'
import useStore from '../store/useStore'
import { CloseIcon } from './Icons'

export default function ErrorToast() {
  const error = useStore((s) => s.error)
  const clearError = useStore((s) => s.clearError)

  useEffect(() => {
    if (error) {
      const timer = setTimeout(clearError, 5000)
      return () => clearTimeout(timer)
    }
  }, [error, clearError])

  if (!error) return null

  return (
    <div className="fixed top-[calc(env(safe-area-inset-top,0px)+54px)] inset-x-0 z-50 px-5 flex justify-center">
      <div
        role="alert"
        className="animate-drop w-full max-w-[350px] flex items-center gap-2.5 py-3 pl-3.5 pr-2 rounded-[14px] bg-bg ring-1 ring-line shadow-[var(--shadow-pop)]"
      >
        <span aria-hidden className="w-2 h-2 rounded-full bg-danger flex-none" />
        <p className="flex-1 text-sm leading-snug font-medium">{error}</p>
        <button
          onClick={clearError}
          aria-label="Dismiss error"
          className="w-9 h-9 flex items-center justify-center rounded-full text-mute hover:text-ink"
        >
          <CloseIcon />
        </button>
      </div>
    </div>
  )
}
