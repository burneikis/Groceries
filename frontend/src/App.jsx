import { useEffect } from 'react'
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

/** Screens deeper than a tab slide in sideways; tabs rise in. */
const isPushed = (pathname) => /^\/recipes\/.+/.test(pathname)

export default function App() {
  const initOfflineSupport = useStore((s) => s.initOfflineSupport)
  const initTheme = useStore((s) => s.initTheme)
  const initLiveUpdates = useStore((s) => s.initLiveUpdates)
  const { pathname } = useLocation()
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

  // Each screen starts at the top.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  return (
    <div className="flex flex-col min-h-[100dvh]">
      {/* The list shows the same news in its header. */}
      {pathname !== '/' && <OfflineIndicator />}
      <ErrorToast />
      <main className={`flex-1 ${inWizard ? 'pb-10' : 'main-content-pb'}`}>
        <div key={pathname} className={isPushed(pathname) ? 'animate-push-in' : 'animate-screen-in'}>
          <Routes>
            <Route path="/" element={<GroceryListView />} />
            <Route path="/recipes" element={<RecipesView />} />
            <Route path="/recipes/new" element={<RecipeEditorView />} />
            <Route path="/recipes/:id" element={<RecipeEditorView />} />
            <Route path="/dinner" element={<MealPlanWizard />} />
            <Route path="/settings" element={<SettingsView />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
      {!inWizard && <Navigation />}
      <InstallPrompt />
    </div>
  )
}
