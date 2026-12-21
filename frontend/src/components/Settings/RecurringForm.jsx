import { useState } from 'react'
import useStore from '../../store/useStore'
import { itemsApi } from '../../services/api'
import { findRecurringClash } from '../../utils/recurring'
import CategoryChips from '../ui/CategoryChips'
import { Spinner } from '../LoadingSpinner'

const INPUT =
  'h-[42px] px-3 rounded-[10px] bg-bg outline-none text-base focus:shadow-[inset_0_0_0_1.5px_var(--ink)]'

/**
 * Name / quantity / category form shared by "add" and "edit" of a recurring item.
 * When adding, the category chips and buttons open up once a name is typed.
 *
 * @param {object} props
 * @param {object} [props.initial] - existing recurring item when editing
 * @param {(fields: object) => Promise<any>} props.onSubmit
 * @param {() => void} [props.onCancel] - shows a Cancel button when given
 * @param {string} props.submitLabel
 * @param {boolean} [props.resetOnSubmit] - clear the fields after a save (add mode)
 */
export default function RecurringForm({ initial, onSubmit, onCancel, submitLabel, resetOnSubmit = false }) {
  const { categories, recurringItems } = useStore()
  const [name, setName] = useState(initial?.name ?? '')
  const [amount, setAmount] = useState(initial?.amount ?? '')
  const [categoryId, setCategoryId] = useState(initial?.category_id ?? '')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const open = Boolean(initial) || name.trim() !== ''

  const suggestCategory = async () => {
    if (!name.trim() || categoryId) return // never overwrite a chosen category
    try {
      const { category_id } = await itemsApi.suggestCategory(name.trim())
      if (category_id) setCategoryId(category_id)
    } catch {
      // A suggestion is a nicety; offline or failing is fine.
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return

    const clash = findRecurringClash(recurringItems, trimmed, initial?.id ?? null)
    if (clash) {
      setError(`"${clash.name}" is already a recurring item`)
      return
    }

    setSaving(true)
    setError(null)
    try {
      await onSubmit({
        name: trimmed,
        amount: amount.trim() || null,
        category_id: categoryId || null,
      })
      if (resetOnSubmit) {
        setName('')
        setAmount('')
        setCategoryId('')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="p-3 rounded-2xl bg-soft">
      <div className="flex gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
          onBlur={suggestCategory}
          placeholder={initial ? 'Name' : 'Add a recurring item, e.g. Milk'}
          aria-label="Recurring item name"
          autoComplete="off"
          className={`flex-1 min-w-0 ${INPUT}`}
          autoFocus={Boolean(initial)}
        />
        <input
          type="text"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Qty"
          aria-label="Quantity"
          autoComplete="off"
          className={`w-[72px] ${INPUT}`}
        />
      </div>

      <div className="expander" data-collapsed={!open} aria-hidden={!open} inert={!open}>
        <div>
          <div className="pt-2.5">
            <CategoryChips categories={categories} value={categoryId} onChange={setCategoryId} />
          </div>

          {error && (
            <p role="alert" className="mt-2.5 text-[13px] font-semibold text-danger">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 mt-3">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                disabled={saving}
                className="h-10 px-3.5 text-sm font-semibold text-mute hover:text-ink disabled:opacity-40"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={!name.trim() || saving}
              className="relative h-10 px-[18px] rounded-xl bg-ink text-bg text-sm font-semibold disabled:opacity-40"
            >
              <span className={saving ? 'invisible' : ''}>{submitLabel}</span>
              {saving && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <Spinner size={14} />
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
    </form>
  )
}
