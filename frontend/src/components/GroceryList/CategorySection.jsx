import { useState } from 'react'
import {
  DndContext,
  closestCenter,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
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
import { aisleHue } from '../../utils/aisles'
import { ChevronIcon } from '../Icons'
import ItemRow from './ItemRow'
import SlidingRows from './SlidingRows'

export default function CategorySection({ category, items, defaultCollapsed = false }) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const [dragging, setDragging] = useState(false)
  const { reorderItems } = useStore()
  const hue = aisleHue(category.id)

  const uncheckedItems = items.filter((i) => !i.checked)
  const checkedItems = items.filter((i) => i.checked)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleDragEnd = (event) => {
    setDragging(false)
    const { active, over } = event
    if (!over || active.id === over.id) return

    const oldIndex = uncheckedItems.findIndex((i) => i.id === active.id)
    const newIndex = uncheckedItems.findIndex((i) => i.id === over.id)
    const reordered = arrayMove(uncheckedItems, oldIndex, newIndex)
    reorderItems(reordered)
  }

  return (
    <section role="group" aria-label={category.name} className="mt-[18px]">
      <button
        onClick={() => setCollapsed(!collapsed)}
        aria-expanded={!collapsed}
        className="w-full flex items-center gap-2.5 h-9 text-left"
      >
        <span aria-hidden className="w-2 h-2 rounded-full flex-none" style={{ background: hue }} />
        <span
          className={`flex-1 text-xs font-semibold text-mute ${
            category.id === null ? 'tracking-normal' : 'tracking-[0.08em] uppercase'
          }`}
        >
          {category.name}
        </span>
        <span className="text-xs font-semibold text-mute tabular-nums">{uncheckedItems.length}</span>
        <ChevronIcon
          className="text-mute transition-transform duration-400"
          style={{
            transform: collapsed ? 'rotate(-90deg)' : 'none',
            transitionTimingFunction: 'cubic-bezier(.3,1.4,.5,1)',
          }}
        />
      </button>

      <div className="expander" data-collapsed={collapsed} aria-hidden={collapsed} inert={collapsed}>
        <SlidingRows items={items} paused={dragging}>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={() => setDragging(true)}
            onDragCancel={() => setDragging(false)}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={uncheckedItems.map((i) => i.id)}
              strategy={verticalListSortingStrategy}
            >
              {/* One list, so a ticked item keeps its row and can slide down.
                  In two lists React would throw the row away and build a new one. */}
              {[...uncheckedItems, ...checkedItems].map((item) => (
                <ItemRow key={item.id} item={item} hue={hue} draggable={!item.checked} />
              ))}
            </SortableContext>
          </DndContext>
        </SlidingRows>
      </div>
    </section>
  )
}
