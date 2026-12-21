import useStore from '../../store/useStore'

const options = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

/** Light / Dark / System as a segmented control with a sliding highlight. */
export default function ThemeSelector() {
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)
  const active = Math.max(0, options.findIndex((o) => o.value === theme))

  return (
    <div className="relative grid grid-cols-3 gap-1 p-1 rounded-[14px] bg-soft">
      <div
        aria-hidden
        className="absolute top-1 bottom-1 left-1 rounded-[11px] bg-ink transition-transform duration-500"
        style={{
          width: 'calc((100% - 16px) / 3)',
          transform: `translateX(calc(${active} * (100% + 4px)))`,
          transitionTimingFunction: 'cubic-bezier(.3,1.3,.5,1)',
        }}
      />
      {options.map(({ value, label }) => (
        <button
          key={value}
          onClick={() => setTheme(value)}
          aria-pressed={theme === value}
          className={`relative h-10 rounded-[11px] text-sm font-semibold transition-colors duration-300 ${
            theme === value ? 'text-bg' : 'text-ink'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
