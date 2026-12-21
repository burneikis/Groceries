import { useState } from 'react'
import useStore from '../../store/useStore'
import { aisleHue, NO_AISLE_LABEL } from '../../utils/aisles'
import { BinIcon } from '../Icons'
import { Spinner } from '../LoadingSpinner'
import RecurringForm from './RecurringForm'

/** One recurring item in Settings: tap to edit inline, bin to delete. */
export default function RecurringRow({ recurring }) {
  const { categories, updateRecurringItem, deleteRecurringItem } = useStore()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const categoryName = categories.find((c) => c.id === recurring.category_id)?.name

  const handleSave = async (fields) => {
    await updateRecurringItem(recurring.id, fields)
    setEditing(false)
  }

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${recurring.name}"?`)) return
    setDeleting(true)
    try {
      await deleteRecurringItem(recurring.id)
    } catch (err) {
      alert(err.message)
      setDeleting(false)
    }
  }

  if (editing) {
    return (
      <div className="my-1.5 animate-screen-in">
        <RecurringForm
          initial={recurring}
          onSubmit={handleSave}
          onCancel={() => setEditing(false)}
          submitLabel="Save"
        />
      </div>
    )
  }

  return (
    <div className="flex items-center gap-1 min-h-[50px] border-b border-line">
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="flex-1 min-w-0 flex items-center gap-2.5 min-h-[50px] text-left"
      >
        <span
          aria-hidden
          className="w-2 h-2 rounded-full flex-none"
          style={{ background: aisleHue(recurring.category_id) }}
        />
        <span className="flex-1 min-w-0 text-base font-medium truncate">
          {recurring.name}
          {recurring.amount && <span className="ml-1.5 text-mute font-normal">{recurring.amount}</span>}
        </span>
        <span className="text-xs text-mute truncate max-w-[40%]">{categoryName ?? NO_AISLE_LABEL}</span>
      </button>

      <button
        type="button"
        onClick={handleDelete}
        disabled={deleting}
        aria-label={`Delete ${recurring.name}`}
        className="w-10 h-11 -mr-2.5 flex items-center justify-center text-mute hover:text-danger disabled:opacity-40"
      >
        {deleting ? <Spinner size={14} /> : <BinIcon />}
      </button>
    </div>
  )
}
