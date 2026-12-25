import { useState } from 'react'
import useStore from '../../store/useStore'
import Sheet from '../ui/Sheet'
import CategoryChips from '../ui/CategoryChips'
import { Spinner } from '../LoadingSpinner'

const FIELD = 'w-full h-11 px-3 rounded-xl bg-soft outline-none text-base focus:shadow-[inset_0_0_0_1.5px_var(--ink)]'

/** Edit an item's name, quantity, note and aisle, or delete it. */
export default function ItemEditSheet({ item, onClose }) {
  const { updateItem, deleteItem, categories } = useStore()
  const [name, setName] = useState(item.name)
  const [amount, setAmount] = useState(item.amount || '')
  const [description, setDescription] = useState(item.description || '')
  const [categoryId, setCategoryId] = useState(item.category_id || '')
  const [saving, setSaving] = useState(false)
  // Delete asks again in the sheet itself, not in a second dialog on top.
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const handleSave = async (e) => {
    e?.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    try {
      await updateItem(item.id, {
        name: name.trim(),
        amount: amount.trim() || null,
        description: description.trim() || null,
        category_id: categoryId || null,
      })
      onClose()
    } catch (err) {
      console.error('Failed to update item:', err)
      setSaving(false)
    }
  }

  const handleDelete = () => {
    deleteItem(item.id)
    onClose()
  }

  return (
    <Sheet label="Edit item" onClose={onClose}>
      <form onSubmit={handleSave}>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Item name"
          autoComplete="off"
          className="w-full h-11 bg-transparent outline-none font-display text-[30px] font-semibold tracking-[-0.03em]"
        />

        <div className="flex gap-2 mt-2.5">
          <label className="w-24 block">
            <span className="block text-xs font-semibold text-mute mb-1">Quantity</span>
            <input
              type="text"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Qty"
              autoComplete="off"
              className={FIELD}
            />
          </label>
          <label className="flex-1 block">
            <span className="block text-xs font-semibold text-mute mb-1">Note</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. ripe ones"
              autoComplete="off"
              className={FIELD}
            />
          </label>
        </div>

        <p className="text-xs font-semibold text-mute mt-3.5 mb-1.5">Aisle</p>
        <CategoryChips categories={categories} value={categoryId} onChange={setCategoryId} />

        {confirmingDelete ? (
          <div className="flex items-center gap-2 mt-5 animate-fade-in">
            <p className="flex-1 min-w-0 text-[15px] font-semibold truncate">Delete {item.name}?</p>
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              className="h-12 px-3.5 text-[15px] font-semibold text-mute"
            >
              Keep
            </button>
            <button
              type="button"
              onClick={handleDelete}
              className="h-12 px-6 rounded-[14px] bg-danger text-bg text-[15px] font-semibold"
            >
              Delete
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 mt-5">
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              aria-label="Delete item"
              className="h-12 px-1.5 text-[15px] font-semibold text-danger"
            >
              Delete
            </button>
            <span className="flex-1" />
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="h-12 px-3.5 text-[15px] font-semibold text-mute disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="relative h-12 px-6 rounded-[14px] bg-ink text-bg text-[15px] font-semibold disabled:opacity-40"
            >
              <span className={saving ? 'invisible' : ''}>Save</span>
              {saving && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <Spinner size={14} />
                </span>
              )}
            </button>
          </div>
        )}
      </form>
    </Sheet>
  )
}
