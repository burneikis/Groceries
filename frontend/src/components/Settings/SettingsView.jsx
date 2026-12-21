import { useEffect } from 'react'
import useStore from '../../store/useStore'
import CategoryManager from './CategoryManager'
import RecurringManager from './RecurringManager'
import ThemeSelector from './ThemeSelector'

export const SECTION_HEADING = 'text-xs font-semibold tracking-[0.08em] uppercase text-mute'

export default function SettingsView() {
  const fetchCategories = useStore((s) => s.fetchCategories)
  const fetchRecurringItems = useStore((s) => s.fetchRecurringItems)
  const fetchItems = useStore((s) => s.fetchItems)

  useEffect(() => {
    fetchCategories()
    fetchRecurringItems()
    // Item counts per category.
    fetchItems()
  }, [fetchCategories, fetchRecurringItems, fetchItems])

  return (
    <div className="max-w-lg mx-auto px-5 pt-[calc(env(safe-area-inset-top,0px)+14px)]">
      <div className="h-11" />
      <h1 className="font-display text-[44px] leading-none font-semibold tracking-[-0.04em]">Settings</h1>

      <section>
        <h2 className={`mt-[26px] mb-2 ${SECTION_HEADING}`}>Appearance</h2>
        <ThemeSelector />
      </section>

      <section>
        <h2 className={`mt-[26px] ${SECTION_HEADING}`}>Recurring items</h2>
        <p className="mt-0.5 mb-2 text-[13px] leading-snug text-mute">
          Offered in the dinner planner, so you can add them in one go.
        </p>
        <RecurringManager />
      </section>

      <section>
        <h2 className={`mt-7 mb-2 ${SECTION_HEADING}`}>Categories</h2>
        <CategoryManager />
      </section>
    </div>
  )
}
