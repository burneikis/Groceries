/**
 * Line icons used across the app. All are decorative (aria-hidden): the
 * button or link around them carries the accessible name.
 */
const base = {
  'aria-hidden': true,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

export function PlusIcon({ size = 18, strokeWidth = 2.2, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={strokeWidth} {...base} {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export function CloseIcon({ size = 16, strokeWidth = 2, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={strokeWidth} {...base} {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

export function CheckIcon({ size = 12, strokeWidth = 3.4, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={strokeWidth} {...base} {...props}>
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  )
}

export function ChevronIcon({ size = 14, strokeWidth = 2, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={strokeWidth} {...base} {...props}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  )
}

export function BackIcon({ size = 20, strokeWidth = 2, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={strokeWidth} {...base} {...props}>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  )
}

export function ArrowIcon({ size = 20, strokeWidth = 2, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={strokeWidth} {...base} {...props}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

export function BinIcon({ size = 16, strokeWidth = 1.8, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={strokeWidth} {...base} {...props}>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </svg>
  )
}

export function StarIcon({ size = 18, filled = false, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={1.75} {...base} fill={filled ? 'currentColor' : 'none'} {...props}>
      <path d="M12 3.5l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.6-4.1 6.1-.6z" />
    </svg>
  )
}

/** Six dots: the handle you drag a row by. */
export function GripIcon({ size = 16, ...props }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
      <circle cx="9" cy="6" r="1.6" />
      <circle cx="15" cy="6" r="1.6" />
      <circle cx="9" cy="12" r="1.6" />
      <circle cx="15" cy="12" r="1.6" />
      <circle cx="9" cy="18" r="1.6" />
      <circle cx="15" cy="18" r="1.6" />
    </svg>
  )
}

/** Tab bar: a short checklist. */
export function ListTabIcon({ size = 22, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={1.75} {...base} {...props}>
      <path d="M3.5 6.5l1.5 1.5 3-3M3.5 16.5l1.5 1.5 3-3M11.5 7h9M11.5 17h9" />
    </svg>
  )
}

/** Tab bar: an open book. */
export function RecipesTabIcon({ size = 22, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={1.75} {...base} {...props}>
      <path d="M12 6.5C10.5 5 8.5 4.5 3.5 4.5v14c5 0 7 .5 8.5 2 1.5-1.5 3.5-2 8.5-2v-14c-5 0-7 .5-8.5 2zM12 6.5v14" />
    </svg>
  )
}

/** Tab bar: two sliders. */
export function SettingsTabIcon({ size = 22, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={1.75} {...base} {...props}>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  )
}

export function OfflineIcon({ size = 14, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={2.2} {...base} {...props}>
      <path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.7M19 13a10 10 0 0 0-2-1.6M2 9.5a15 15 0 0 1 4.2-2.6M22 9.5A15 15 0 0 0 11 5.1M12 20h.01" />
    </svg>
  )
}

export function UpDownIcon({ size = 12, ...props }) {
  return (
    <svg width={size} height={size} strokeWidth={2.2} {...base} {...props}>
      <path d="M7 10l5-5 5 5M7 14l5 5 5-5" />
    </svg>
  )
}
