import useStore from '../../store/useStore'
import { sortRecurring } from '../../utils/recurring'
import RecurringForm from './RecurringForm'
import RecurringRow from './RecurringRow'

/**
 * Settings section for recurring items (milk, bread, ...). They are offered,
 * unticked, as a step in the "What's for dinner?" wizard.
 */
export default function RecurringManager() {
  const { categories, recurringItems, createRecurringItem } = useStore()
  const sorted = sortRecurring(recurringItems, categories)

  return (
    <div>
      <RecurringForm onSubmit={createRecurringItem} submitLabel="Add" resetOnSubmit />

      {sorted.length === 0 ? (
        <p className="mt-3 text-sm text-mute">
          No recurring items yet. They show up in the dinner planner so you can add them in one go.
        </p>
      ) : (
        <div className="mt-1.5">
          {sorted.map((recurring) => (
            <RecurringRow key={recurring.id} recurring={recurring} />
          ))}
        </div>
      )}
    </div>
  )
}
