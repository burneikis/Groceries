import { useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import useStore from '../../store/useStore'
import { aisleHue, NO_AISLE_LABEL } from '../../utils/aisles'
import { BinIcon, GripIcon } from '../Icons'
import { Spinner } from '../LoadingSpinner'

export default function CategoryRow({ category, count = 0 }) {
  const { updateCategory, deleteCategory } = useStore()
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState(category.name)
  const [deleting, setDeleting] = useState(false)

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: category.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 10 : undefined,
  }

  const handleSave = async () => {
    if (!editName.trim() || editName.trim() === category.name) {
      setEditName(category.name)
      setEditing(false)
      return
    }
    try {
      await updateCategory(category.id, editName.trim())
      setEditing(false)
    } catch (err) {
      console.error('Failed to update category:', err)
      setEditName(category.name)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm(`Delete the "${category.name}" aisle? Anything in it moves to "${NO_AISLE_LABEL}".`)) return
    setDeleting(true)
    try {
      await deleteCategory(category.id)
    } catch (err) {
      alert(err.message)
      setDeleting(false)
    }
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`relative flex items-center gap-1 min-h-[50px] bg-bg border-b border-line rounded-[10px] ${
        isDragging ? 'shadow-[0_10px_28px_rgba(0,0,0,.18)]' : ''
      }`}
    >
      <button
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${category.name}`}
        className="w-9 h-11 -ml-2.5 flex items-center justify-center text-box hover:text-mute cursor-grab active:cursor-grabbing touch-none flex-none"
      >
        <GripIcon />
      </button>
      <span
        aria-hidden
        className="w-2 h-2 rounded-full flex-none"
        style={{ background: aisleHue(category.id) }}
      />

      {editing ? (
        <input
          type="text"
          value={editName}
          onChange={(e) => setEditName(e.target.value)}
          onBlur={handleSave}
          aria-label="Aisle name"
          autoComplete="off"
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSave()
            if (e.key === 'Escape') {
              setEditName(category.name)
              setEditing(false)
            }
          }}
          className="flex-1 min-w-0 h-[38px] ml-1.5 px-2.5 rounded-[10px] bg-soft outline-none text-base shadow-[inset_0_0_0_1.5px_var(--ink)]"
          autoFocus
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="flex-1 min-w-0 min-h-12 pl-1.5 flex items-center gap-2 text-left"
        >
          <span className="flex-1 text-base font-medium truncate">{category.name}</span>
          {count > 0 && (
            <span className="text-xs text-mute">
              {count} {count === 1 ? 'item' : 'items'}
            </span>
          )}
        </button>
      )}

      <button
        onClick={handleDelete}
        disabled={deleting}
        aria-label={`Delete ${category.name}`}
        className="w-10 h-11 -mr-2.5 flex items-center justify-center text-mute hover:text-danger disabled:opacity-40 flex-none"
      >
        {deleting ? <Spinner size={14} /> : <BinIcon />}
      </button>
    </div>
  )
}
