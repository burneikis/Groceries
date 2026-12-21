import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import useStore from '../../store/useStore'
import useScrolledPast from '../../hooks/useScrolledPast'
import { aisleHue, NO_AISLE_LABEL } from '../../utils/aisles'
import AddItemForm from './AddItemForm'
import AisleBar from './AisleBar'
import CategorySection from './CategorySection'
import ClearCheckedButton from './ClearCheckedButton'
import { markSeen } from './freshItems'

const SKELETON_WIDTHS = ['58%', '42%', '66%', '36%', '52%']

const todayLabel = () =>
  new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

export default function GroceryListView() {
  const { items, categories, loading, fetchItems, fetchCategories } = useStore()
  const [dateLabel] = useState(todayLabel)
  const scrolled = useScrolledPast(96)

  useEffect(() => {
    fetchItems()
    fetchCategories()
  }, [fetchItems, fetchCategories])

  const isInitialLoad = (loading.items || loading.categories) && items.length === 0

  useEffect(() => {
    if (!isInitialLoad) markSeen(items.map((i) => i.id))
  }, [isInitialLoad, items])

  const total = items.length
  const checkedCount = items.filter((i) => i.checked).length
  const left = total - checkedCount

  // Items with no category (or one that no longer exists) come first.
  const known = new Set(categories.map((c) => c.id))
  const uncategorized = items.filter(
    (i) => !i.category_id || (categories.length > 0 && !known.has(i.category_id))
  )

  // Group all items by category (checked items stay in their category).
  const grouped = categories
    .map((cat) => ({
      category: cat,
      items: items.filter((i) => i.category_id === cat.id),
    }))
    .filter((g) => g.items.length > 0)

  const sections = [
    ...(uncategorized.length > 0
      ? [{ category: { id: null, name: NO_AISLE_LABEL }, items: uncategorized }]
      : []),
    ...grouped,
  ]

  const segments = sections.map(({ category, items: its }) => ({
    key: category.id ?? 'none',
    color: aisleHue(category.id),
    total: its.length,
    done: its.filter((i) => i.checked).length,
  }))

  return (
    <div className="max-w-lg mx-auto">
      <header className="px-5 pt-[calc(env(safe-area-inset-top,0px)+22px)]">
        <p className="text-[13px] font-medium text-mute">{dateLabel}</p>
        <p className="mt-2.5 font-display text-[32px] leading-[1.1] font-medium tracking-[-0.03em]">
          {left} {left === 1 ? 'thing' : 'things'} to get,{' '}
          <span className="text-mute">{checkedCount} in the trolley.</span>
        </p>
      </header>

      <AisleBar segments={segments} left={left} docked={scrolled} />

      <AddItemForm />

      {isInitialLoad && (
        <div className="px-5 pt-[18px]" role="status" aria-label="Loading your list">
          {SKELETON_WIDTHS.map((w) => (
            <div key={w} className="flex items-center gap-3 h-[50px] animate-shimmer">
              <span className="w-[22px] h-[22px] rounded-full bg-soft" />
              <span className="h-3.5 rounded-full bg-soft" style={{ width: w }} />
            </div>
          ))}
        </div>
      )}

      {!isInitialLoad && total === 0 && (
        <div className="px-5 pt-12 text-center animate-screen-in">
          <h2 className="font-display text-[28px] font-semibold tracking-[-0.02em]">Nothing to get</h2>
          <p className="mt-2 mx-auto max-w-[270px] text-[15px] leading-relaxed text-mute">
            Your list is empty. Add something above, or plan this week&apos;s dinners and fill the
            list in one go.
          </p>
          <Link
            to="/dinner"
            className="press inline-flex items-center mt-[18px] h-11 px-[18px] rounded-full bg-ink text-bg text-[15px] font-semibold"
          >
            Plan dinners
          </Link>
        </div>
      )}

      <div className="px-5">
        {sections.map(({ category, items: its }) => (
          <CategorySection key={category.id ?? 'none'} category={category} items={its} />
        ))}

        {checkedCount > 0 && <ClearCheckedButton count={checkedCount} />}
      </div>
    </div>
  )
}
