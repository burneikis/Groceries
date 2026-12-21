/**
 * The progress bar under the header: one slice per aisle on the list, sized
 * by how many items it has and filled in as they are ticked off. It sticks to
 * the top as you scroll, and then shows how many items are left.
 *
 * @param {{segments: {key: any, color: string, total: number, done: number}[], left: number, docked: boolean}} props
 */
export default function AisleBar({ segments, left, docked }) {
  if (segments.length === 0) return null

  return (
    <div
      aria-hidden
      className={`sticky top-0 z-20 flex items-center mt-2 px-5 py-2.5 bg-bg border-b transition-colors duration-300 ${
        docked ? 'border-line' : 'border-transparent'
      }`}
    >
      <div className="flex-1 flex gap-[3px]">
        {segments.map((s) => (
          <div
            key={s.key}
            className="h-1.5 rounded-full bg-soft overflow-hidden transition-[flex-grow] duration-500"
            style={{ flexGrow: s.total, flexBasis: 0 }}
          >
            <div
              className="h-full rounded-full transition-[width] duration-700"
              style={{
                width: `${(s.done / s.total) * 100}%`,
                background: s.color,
                transitionTimingFunction: 'cubic-bezier(.3,1.3,.5,1)',
              }}
            />
          </div>
        ))}
      </div>
      <span
        className="overflow-hidden whitespace-nowrap text-right text-[13px] font-semibold tabular-nums transition-all duration-400"
        style={{
          width: docked ? 64 : 0,
          opacity: docked ? 1 : 0,
          transitionTimingFunction: 'cubic-bezier(.2,.9,.3,1)',
        }}
      >
        {left} left
      </span>
    </div>
  )
}
