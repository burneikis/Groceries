import { NavLink, useLocation } from 'react-router-dom'
import { ListTabIcon, RecipesTabIcon, SettingsTabIcon } from './Icons'

const tabs = [
  { to: '/', label: 'List', icon: ListTabIcon, end: true },
  { to: '/recipes', label: 'Recipes', icon: RecipesTabIcon },
  { to: '/settings', label: 'Settings', icon: SettingsTabIcon },
]

/** Which tab a path belongs to, for the sliding pill. */
function tabIndex(pathname) {
  if (pathname.startsWith('/recipes')) return 1
  if (pathname.startsWith('/settings')) return 2
  return 0
}

export default function Navigation() {
  const { pathname } = useLocation()
  const active = tabIndex(pathname)

  return (
    <nav className="fixed bottom-0 inset-x-0 z-30 bg-bg/90 backdrop-blur-xl border-t border-line safe-area-pb transition-colors duration-500">
      <div className="max-w-lg mx-auto px-5 pt-2 pb-2">
        <div className="relative grid grid-cols-3 h-[54px]">
          <div
            aria-hidden
            className="absolute top-0 left-0 w-1/3 h-8 flex justify-center transition-transform duration-500"
            style={{
              transform: `translateX(${active * 100}%)`,
              transitionTimingFunction: 'cubic-bezier(.3,1.3,.5,1)',
            }}
          >
            <div className="w-[60px] h-8 rounded-2xl bg-soft" />
          </div>
          {tabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `press relative flex flex-col items-center gap-[3px] text-[11px] font-semibold transition-colors duration-300 ${
                  isActive ? 'text-ink' : 'text-mute hover:text-ink'
                }`
              }
            >
              <span className="h-8 flex items-center">
                <Icon />
              </span>
              {label}
            </NavLink>
          ))}
        </div>
      </div>
    </nav>
  )
}
