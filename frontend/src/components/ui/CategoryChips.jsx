import { useId } from 'react'
import { aisleHue, NO_AISLE_LABEL } from '../../utils/aisles'

/**
 * Pick one aisle (category) from a row of coloured chips (radio buttons underneath,
 * so they work with a keyboard and screen readers).
 *
 * @param {object} props
 * @param {{id: number, name: string}[]} props.categories
 * @param {number|''|null} props.value - selected id, or ''/null for none
 * @param {(id: number|'') => void} props.onChange
 * @param {string} [props.label] - accessible name of the group
 * @param {string} [props.noneLabel] - text of the "no aisle" chip
 */
export default function CategoryChips({
  categories,
  value,
  onChange,
  label = 'Aisle',
  noneLabel = NO_AISLE_LABEL,
}) {
  const name = useId()
  const options = [...categories.map((c) => ({ id: c.id, name: c.name })), { id: '', name: noneLabel }]

  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((opt) => {
        const active = (value || '') === opt.id
        const hue = opt.id === '' ? 'var(--mute)' : aisleHue(opt.id)
        return (
          <label
            key={opt.id || 'none'}
            className={`relative h-[34px] px-3 rounded-full flex items-center gap-1.5 text-[13px] font-semibold cursor-pointer select-none transition-colors duration-250 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink ${
              active ? 'text-white' : 'text-ink'
            }`}
            style={{
              background: active ? hue : 'transparent',
              boxShadow: `inset 0 0 0 1px ${active ? hue : 'var(--line)'}`,
            }}
          >
            <input
              type="radio"
              name={name}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer m-0"
              checked={active}
              onChange={() => onChange(opt.id)}
            />
            {!active && opt.id !== '' && (
              <span aria-hidden className="w-2 h-2 rounded-full" style={{ background: hue }} />
            )}
            {opt.name}
          </label>
        )
      })}
    </div>
  )
}
