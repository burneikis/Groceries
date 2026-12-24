import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import Navigation from './components/Navigation'
import OfflineIndicator from './components/OfflineIndicator'
import ErrorToast from './components/ErrorToast'
import InstallPrompt from './components/InstallPrompt'
import GroceryListView from './components/GroceryList/GroceryListView'
import RecipesView from './components/Recipes/RecipesView'
import RecipeEditorView from './components/Recipes/RecipeEditorView'
import SettingsView from './components/Settings/SettingsView'
import MealPlanWizard from './components/MealPlan/MealPlanWizard'
import useStore from './store/useStore'
import { tabDirection } from './utils/tabs'

/** Screens deeper than a tab slide in sideways; other screens rise in. */
const enterAnimation = (pathname) =>
  /^\/recipes\/.+/.test(pathname) ? 'animate-push-in' : 'animate-screen-in'

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The screens to show after moving to `location`. */
function moveTo({ current }, location) {
  const { pathname } = location
  const id = current.id + 1
  const direction = tabDirection(current.location.pathname, pathname)
  if (!direction || prefersReducedMotion()) {
    return { current: { id, location, animation: enterAnimation(pathname) }, outgoing: null }
  }
  return {
    current: { id, location, animation: `animate-tab-in-${direction}` },
    outgoing: { ...current, animation: `animate-tab-out-${direction}`, scrollY: window.scrollY },
  }
}

/**
 * The current screen and, while switching tabs, the one sliding out.
 */
function useScreens(location) {
  const [screens, setScreens] = useState(() => ({
    current: { id: 0, location, animation: enterAnimation(location.pathname) },
    outgoing: null,
  }))
  // Updated while rendering, so the old screen never unmounts in between and
  // its scroll position is read before the page moves.
  if (screens.current.location.pathname !== location.pathname) {
    setScreens(moveTo(screens, location))
  }
  const endSlide = () => setScreens((s) => ({ ...s, outgoing: null }))
  return { ...screens, endSlide }
}

export default function App() {
  const initOfflineSupport = useStore((s) => s.initOfflineSupport)
  const initTheme = useStore((s) => s.initTheme)
  const initLiveUpdates = useStore((s) => s.initLiveUpdates)
  const location = useLocation()
  const { pathname } = location
  const { current, outgoing, endSlide } = useScreens(location)
  const outgoingRef = useRef(null)
  const inWizard = pathname === '/dinner'

  useEffect(() => {
    const cleanupOffline = initOfflineSupport()
    const cleanupTheme = initTheme()
    const cleanupLiveUpdates = initLiveUpdates()
    return () => {
      cleanupOffline()
      cleanupTheme()
      cleanupLiveUpdates()
    }
  }, [initOfflineSupport, initTheme, initLiveUpdates])

  // The old screen leaves as it was, scrolled to the same place.
  useLayoutEffect(() => {
    if (outgoing) outgoingRef.current.scrollTop = outgoing.scrollY
  }, [outgoing])

  // Each screen starts at the top. Before paint, so nothing jumps.
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  return (
    <div className="flex flex-col min-h-[100dvh]">
      {/* The list shows the same news in its header. */}
      {pathname !== '/' && <OfflineIndicator />}
      <ErrorToast />
      {/* `clip` rather than `hidden`, which would stop the aisle bar sticking. */}
      <main
        className={`flex-1 ${inWizard ? 'pb-10' : 'main-content-pb'} ${outgoing ? 'overflow-x-clip' : ''}`}
      >
        {[outgoing, current].filter(Boolean).map((screen) => {
          const leaving = screen === outgoing
          return (
            <div
              key={screen.id}
              ref={leaving ? outgoingRef : null}
              inert={leaving}
              aria-hidden={leaving || undefined}
              // Leaving, it becomes its own scroll box the size of the window.
              className={`${screen.animation} ${leaving ? 'fixed inset-0 overflow-hidden main-content-pb' : ''}`}
              onAnimationEnd={(e) => {
                // Animations inside the screen bubble up here too.
                if (!leaving && outgoing && e.target === e.currentTarget) endSlide()
              }}
            >
              <Routes location={leaving ? screen.location : location}>
                <Route path="/" element={<GroceryListView />} />
                <Route path="/recipes" element={<RecipesView />} />
                <Route path="/recipes/new" element={<RecipeEditorView />} />
                <Route path="/recipes/:id" element={<RecipeEditorView />} />
                <Route path="/dinner" element={<MealPlanWizard />} />
                <Route path="/settings" element={<SettingsView />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </div>
          )
        })}
      </main>
      {!inWizard && <Navigation />}
      <InstallPrompt />
    </div>
  )
}
