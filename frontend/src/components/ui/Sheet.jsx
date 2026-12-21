import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

/**
 * A bottom sheet over a dimmed screen. Closes on the scrim, on Escape, or
 * through the buttons inside it.
 */
export default function Sheet({ label, onClose, children }) {
  const panelRef = useRef(null)
  const closeRef = useRef(onClose)

  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') closeRef.current()
    }
    document.addEventListener('keydown', onKey)
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [])

  return createPortal(
    <div className="fixed inset-0 z-[60]">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 bg-scrim animate-fade-in !transform-none"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 max-w-lg mx-auto max-h-[92dvh] overflow-y-auto px-5 pt-2.5 pb-[calc(env(safe-area-inset-bottom,0px)+28px)] rounded-t-3xl bg-bg outline-none animate-sheet-up"
      >
        <div aria-hidden className="w-10 h-[5px] rounded-full bg-line mx-auto mb-3.5" />
        {children}
      </div>
    </div>,
    document.body
  )
}
