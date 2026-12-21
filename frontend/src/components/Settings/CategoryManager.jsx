import { useState } from 'react'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import useStore from '../../store/useStore'
import CategoryRow from './CategoryRow'
import { Spinner } from '../LoadingSpinner'

export default function CategoryManager() {
  const { categories, items, createCategory, reorderCategories } = useStore()
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState(false)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleAdd = async (e) => {
    e.preventDefault()
    if (!newName.trim()) return
    setAdding(true)
    try {
      await createCategory(newName.trim())
      setNewName('')
    } catch (err) {
      console.error('Failed to create category:', err)
    } finally {
      setAdding(false)
    }
  }

  const handleDragEnd = (event) => {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const oldIndex = categories.findIndex((c) => c.id === active.id)
    const newIndex = categories.findIndex((c) => c.id === over.id)
    const reordered = arrayMove(categories, oldIndex, newIndex)
    reorderCategories(reordered)
  }

  return (
    <div>
      <form onSubmit={handleAdd} className="flex gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New category"
          aria-label="New category name"
          autoComplete="off"
          className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-soft outline-none text-base focus:shadow-[inset_0_0_0_1.5px_var(--ink)]"
        />
        <button
          type="submit"
          disabled={!newName.trim() || adding}
          className="relative h-11 px-4 rounded-xl bg-ink text-bg text-sm font-semibold disabled:opacity-40"
        >
          <span className={adding ? 'invisible' : ''}>Add</span>
          {adding && (
            <span className="absolute inset-0 flex items-center justify-center">
              <Spinner size={14} />
            </span>
          )}
        </button>
      </form>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={categories.map((c) => c.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="mt-1.5">
            {categories.map((category) => (
              <CategoryRow
                key={category.id}
                category={category}
                count={items.filter((i) => i.category_id === category.id).length}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  )
}
