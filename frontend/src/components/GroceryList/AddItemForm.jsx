import { useEffect, useRef, useState } from 'react'
import useStore from '../../store/useStore'
import { itemsApi } from '../../services/api'
import { namesMatch } from '../../utils/names'
import { aisleHue, NO_AISLE_LABEL } from '../../utils/aisles'
import { PlusIcon, UpDownIcon } from '../Icons'
import { Spinner } from '../LoadingSpinner'

/**
 * The add bar under the header. While you type it previews which category the
 * item will go in (tap the chip to pick another), and "Qty" opens a quantity
 * field.
 */
export default function AddItemForm() {
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [showAmount, setShowAmount] = useState(false)
  const [loading, setLoading] = useState(false)
  // The server's guess for a name: { name, id }.
  const [suggestion, setSuggestion] = useState({ name: '', id: undefined })
  // A category the person picked by hand; undefined = use the guess.
  const [chosen, setChosen] = useState(undefined)
  const nameRef = useRef(null)
  const { createItem, items, categories, isOnline } = useStore()

  const trimmed = name.trim()
  // An item with the same name already on the list decides where this one goes.
  const twin = trimmed ? items.find((i) => namesMatch(i.name, trimmed)) : undefined

  useEffect(() => {
    if (!trimmed || twin || !isOnline) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const { category_id } = await itemsApi.suggestCategory(trimmed)
        if (!cancelled) setSuggestion({ name: trimmed, id: category_id ?? null })
      } catch {
        // A preview is a nicety; the server still files the item.
      }
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [trimmed, twin, isOnline])

  const guess = twin
    ? (twin.category_id ?? null)
    : suggestion.name === trimmed
      ? suggestion.id
      : undefined
  const aisle = chosen !== undefined ? chosen : guess
  const aisleName =
    aisle === undefined
      ? 'Auto'
      : (categories.find((c) => c.id === aisle)?.name ?? NO_AISLE_LABEL)

  // What "automatic" would pick, for the first option of the picker.
  const guessName =
    guess === undefined
      ? 'best guess'
      : (categories.find((c) => c.id === guess)?.name ?? NO_AISLE_LABEL)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!trimmed) return

    const item = {
      name: trimmed,
      amount: amount.trim() || undefined,
      ...(chosen ? { category_id: chosen } : {}),
    }

    // The item shows on the list at once, so clear the field straight away
    // and let the next item be typed while this one is still being sent.
    setName('')
    setAmount('')
    setShowAmount(false)
    setChosen(undefined)
    nameRef.current?.focus()

    setLoading(true)
    try {
      await createItem(item)
    } catch (err) {
      console.error('Failed to add item:', err)
      // The server refused it: give the text back unless a new one is typed.
      setName((current) => current || item.name)
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mx-5 mt-2.5">
      <div className="flex items-center gap-1.5 h-12 pl-4 pr-1 rounded-[14px] bg-soft transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--ink)]">
        <input
          ref={nameRef}
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setChosen(undefined)
          }}
          placeholder="Add an item"
          aria-label="Item name"
          autoComplete="off"
          enterKeyHint="done"
          className="flex-1 min-w-0 h-11 bg-transparent outline-none text-base"
        />

        {showAmount ? (
          <input
            type="text"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Qty"
            aria-label="Quantity"
            autoComplete="off"
            autoFocus
            className="w-[68px] h-9 px-2.5 rounded-[10px] bg-bg outline-none text-[15px] animate-fade-in"
          />
        ) : (
          <button
            type="button"
            onClick={() => setShowAmount(true)}
            aria-label="Add quantity"
            title="Add quantity"
            className="h-9 px-2.5 rounded-[10px] text-[13px] font-semibold text-mute hover:text-ink"
          >
            Qty
          </button>
        )}

        <button
          type="submit"
          aria-label="Add"
          disabled={!trimmed}
          className="w-10 h-10 flex-none rounded-[11px] bg-ink text-bg flex items-center justify-center disabled:opacity-30"
        >
          {loading && !trimmed ? <Spinner size={16} /> : <PlusIcon />}
        </button>
      </div>

      {trimmed && (
        <div className="flex items-center gap-2 mt-2 text-[13px] text-mute animate-fade-in">
          <span className="font-semibold text-ink truncate max-w-[45%]">{trimmed}</span>
          {amount.trim() && <span>· {amount.trim()}</span>}
          <span>· goes in</span>
          {/* A native picker sits invisibly over the chip, so a tap opens the
              phone's own list of aisles. */}
          <label className="relative h-[30px] px-2.5 rounded-full flex items-center gap-1.5 shadow-[inset_0_0_0_1px_var(--line)] text-[13px] font-semibold text-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink">
            <span
              aria-hidden
              className="w-2 h-2 rounded-full"
              style={{ background: aisle === undefined ? 'var(--box)' : aisleHue(aisle) }}
            />
            <span aria-hidden>{aisleName}</span>
            <UpDownIcon aria-hidden />
            <select
              value={chosen ?? ''}
              onChange={(e) => setChosen(e.target.value ? Number(e.target.value) : undefined)}
              aria-label={`Aisle for ${trimmed}`}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-base appearance-none"
            >
              <option value="">Automatic ({guessName})</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </form>
  )
}
