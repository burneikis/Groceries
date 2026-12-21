/** A small ring that spins; inherits the text colour. */
export function Spinner({ size = 16, className = '' }) {
  return (
    <span
      aria-hidden
      className={`inline-block rounded-full border-2 border-current border-t-transparent animate-spin ${className}`}
      style={{ width: size, height: size }}
    />
  )
}

export default function LoadingSpinner() {
  return (
    <div className="flex justify-center py-12 text-mute" role="status" aria-label="Loading">
      <Spinner size={24} />
    </div>
  )
}
