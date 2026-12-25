import useStore from '../../store/useStore'
import { sortRecurring } from '../../utils/recurring'
import RecurringForm from './RecurringForm'
import RecurringRow from './RecurringRow'

/**
 * Settings section for recurring items (milk, bread, ...). They are offered,
 * unticked, as a step in the dinner planner.
 */
export default function RecurringManager() {
  const { categories, recurringItems, createRecurringItem } = useStore()
  const sorted = sortRecurring(recurringItems, categories)

  return (
    <div>
      <RecurringForm onSubmit={createRecurringItem} submitLabel="Add" resetOnSubmit />

      {/* The section's own line says what they are for, so no empty message. */}
      {sorted.length > 0 && (
        <div className="mt-1.5">
          {sorted.map((recurring) => (
            <RecurringRow key={recurring.id} recurring={recurring} />
          ))}
        </div>
      )}
    </div>
  )
}
