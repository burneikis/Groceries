import { useEffect, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import useStore from '../../store/useStore'
import { CheckIcon, GripIcon } from '../Icons'
import ItemEditSheet from './ItemEditSheet'
import { isFresh } from './freshItems'

/** How long the tick animation plays before the item moves to the bottom. */
const TICK_DELAY_MS = 420

/** One line on the list: tick circle, name (tap to edit), quantity, drag handle. */
export default function ItemRow({ item, hue, draggable = false }) {
  const toggleItemCheck = useStore((s) => s.toggleItemCheck)
  const [editing, setEditing] = useState(false)
  const [ticking, setTicking] = useState(false)
  const [fresh] = useState(() => isFresh(item.id))

  const isChecked = !!item.checked
  const showChecked = isChecked || ticking
  // Moving a row in the page restarts its CSS animations, so these are taken
  // off in the same render that moves it, or they would play a second time.
  const popping = ticking && !isChecked

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: item.id,
    // Ticked rows can't be dragged, and nothing can be dropped on them.
    disabled: { draggable: !draggable, droppable: !draggable },
  })

  const style = draggable
    ? {
        transform: CSS.Transform.toString(transform),
        transition: isDragging ? 'none' : transition,
        zIndex: isDragging ? 10 : undefined,
      }
    : {}

  // A fresh row is highlighted for a moment, then settles.
  const [highlight, setHighlight] = useState(fresh)
  useEffect(() => {
    if (!highlight) return
    const timer = setTimeout(() => setHighlight(false), 900)
    return () => clearTimeout(timer)
  }, [highlight])

  const handleCheck = () => {
    if (ticking) return
    if (!isChecked) {
      // Let the tick pop and the line draw across before the item moves.
      setTicking(true)
      setTimeout(() => {
        toggleItemCheck(item.id, true)
        setTicking(false)
      }, TICK_DELAY_MS)
    } else {
      toggleItemCheck(item.id, false)
    }
  }

  const sub = [
    item.description,
    item.recipe_name && `for ${item.recipe_name}`,
    item.is_recurring ? 'recurring' : null,
  ].filter(Boolean)

  const details = (
    <>
      <span className="flex-1 min-w-0">
        <span className="relative inline-block max-w-full text-[17px] font-medium tracking-[-0.01em] break-words">
          {item.name}
          <span
            aria-hidden
            className="absolute -left-0.5 top-[55%] h-[1.5px] bg-ink transition-[width] duration-400"
            style={{
              width: showChecked ? 'calc(100% + 4px)' : 0,
              transitionTimingFunction: 'cubic-bezier(.65,0,.25,1)',
            }}
          />
        </span>
        {sub.length > 0 && (
          <span className="block text-xs text-mute mt-px truncate">
            {sub.map((part, i) => (
              <span key={`${i}-${part}`}>
                {i > 0 && ' · '}
                <span>{part}</span>
              </span>
            ))}
          </span>
        )}
      </span>
      {item.amount && (
        <span className="text-sm text-mute tabular-nums flex-none max-w-[35%] truncate">{item.amount}</span>
      )}
    </>
  )

  return (
    <>
      <div
        ref={setNodeRef}
        data-item-id={item.id}
        style={style}
        className={`relative flex items-center gap-1 min-h-[52px] rounded-xl transition-[background-color,box-shadow] duration-700 ${
          highlight && !showChecked ? 'animate-row-in' : ''
        } ${highlight ? 'bg-soft' : 'bg-bg'} ${
          isDragging ? 'shadow-[0_10px_28px_rgba(0,0,0,.18)] scale-[1.02] !bg-bg' : ''
        }`}
      >
        <button
          onClick={handleCheck}
          aria-label={isChecked ? `Uncheck ${item.name}` : `Check ${item.name}`}
          aria-pressed={isChecked}
          className="w-10 h-11 -ml-[9px] flex items-center justify-center flex-none"
        >
          <span className="relative w-[22px] h-[22px]">
            {popping && (
              <span
                aria-hidden
                className="absolute inset-0 rounded-full animate-burst"
                style={{ background: hue }}
              />
            )}
            <span
              aria-hidden
              className={`absolute inset-0 rounded-full border-2 flex items-center justify-center transition-colors duration-250 ${
                popping ? 'animate-pop' : ''
              }`}
              style={{ borderColor: hue, background: showChecked ? hue : 'transparent' }}
            >
              <CheckIcon
                className="text-white transition-transform duration-350"
                style={{
                  transform: `scale(${showChecked ? 1 : 0})`,
                  transitionTimingFunction: 'cubic-bezier(.3,1.6,.5,1)',
                }}
              />
            </span>
          </span>
        </button>

        {/* Dims along with the tick, so the row already looks ticked when it moves. */}
        <div
          className={`flex-1 min-w-0 transition-opacity duration-400 ${showChecked ? 'opacity-[.42]' : ''}`}
        >
          {isChecked ? (
            <div className="flex items-center gap-2 min-h-[52px] py-[5px]">{details}</div>
          ) : (
            <button
              onClick={() => setEditing(true)}
              className="w-full flex items-center gap-2 min-h-[52px] py-[5px] text-left"
            >
              {details}
            </button>
          )}
        </div>

        {draggable && (
          <button
            {...attributes}
            {...listeners}
            aria-label={`Reorder ${item.name}`}
            className="w-9 h-11 -mr-2.5 flex items-center justify-center flex-none text-box hover:text-mute cursor-grab active:cursor-grabbing touch-none"
          >
            <GripIcon />
          </button>
        )}
      </div>

      {editing && <ItemEditSheet item={item} onClose={() => setEditing(false)} />}
    </>
  )
}
