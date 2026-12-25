import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import useStore from '../../store/useStore'
import { Spinner } from '../LoadingSpinner'
import { CheckIcon, CloseIcon } from '../Icons'
import { sortRecurring } from '../../utils/recurring'
import { normalizeName } from '../../utils/names'
import { AISLE_HUES, NO_AISLE_LABEL, aisleHue } from '../../utils/aisles'
import {
  DRAFT_KEY,
  buildReviewList,
  lastCookedLabel,
  nextFromPool,
  onListChecker,
  rejectRecipe,
  reviewSources,
} from './mealPlanUtils'

const COUNT_OPTIONS = [3, 4, 5]

/** @returns {Set} a copy of `set` with `value` added or removed */
const toggleInSet = (set, value) => {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

const readDraft = () => {
  try {
    return JSON.parse(sessionStorage.getItem(DRAFT_KEY)) ?? null
  } catch {
    return null
  }
}

export default function MealPlanWizard() {
  const navigate = useNavigate()
  const {
    items,
    categories,
    recurringItems,
    mealPlan,
    isOnline,
    fetchMealPlanSuggestions,
    fetchRecurringItems,
    fetchItems,
    fetchCategories,
    confirmMealPlan,
  } = useStore()

  const draft = readDraft()
  const [step, setStep] = useState(draft?.step ?? 'intro')
  const [count, setCount] = useState(draft?.count ?? 4)
  const [selected, setSelected] = useState(draft?.selected ?? [])
  const [pool, setPool] = useState(draft?.pool ?? [])
  const [skipped, setSkipped] = useState(() => new Set(draft?.skipped ?? []))
  const [rejected, setRejected] = useState(() => new Set(draft?.rejected ?? []))
  const [pickedRecurring, setPickedRecurring] = useState(() => new Set(draft?.pickedRecurring ?? []))
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  useEffect(() => {
    fetchRecurringItems()
    // The planner marks what is already on the list and groups by category.
    fetchItems()
    fetchCategories()
  }, [fetchRecurringItems, fetchItems, fetchCategories])

  // Persist enough to resume mid-wizard after a refresh.
  useEffect(() => {
    if (step === 'done') {
      sessionStorage.removeItem(DRAFT_KEY)
      return
    }
    sessionStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        step,
        count,
        selected,
        pool,
        skipped: [...skipped],
        rejected: [...rejected],
        pickedRecurring: [...pickedRecurring],
      })
    )
  }, [step, count, selected, pool, skipped, rejected, pickedRecurring])

  const load = async (wanted) => {
    setBusy(true)
    try {
      const { suggestions, pool: fresh } = await fetchMealPlanSuggestions(wanted)
      setSelected(suggestions)
      setPool(fresh)
      setSkipped(new Set())
      setRejected(new Set())
      setPickedRecurring(new Set())
      setStep('suggestions')
    } catch {
      // The error message lives in the store and is rendered below.
    } finally {
      setBusy(false)
    }
  }

  const swap = (recipeId) => {
    const replacement = nextFromPool(pool, selected, rejected)
    if (!replacement) return
    setSelected(selected.map((r) => (r.id === recipeId ? replacement : r)))
    setRejected((prev) => rejectRecipe(prev, recipeId))
  }

  const remove = (recipeId) => {
    setSelected(selected.filter((r) => r.id !== recipeId))
    setRejected((prev) => rejectRecipe(prev, recipeId))
  }

  const addAnother = () => {
    const extra = nextFromPool(pool, selected, rejected)
    if (extra) setSelected([...selected, extra])
  }

  const recurringOptions = sortRecurring(recurringItems, categories)
  const hasRecurring = recurringOptions.length > 0
  const isOnList = onListChecker(items)
  const picked = recurringOptions.filter((r) => pickedRecurring.has(r.id))

  const review = buildReviewList(selected, items, picked)
  const included = review.filter((entry) => !skipped.has(entry.key))

  const toggleIngredient = (key) => setSkipped((prev) => toggleInSet(prev, key))
  const toggleRecurring = (id) => setPickedRecurring((prev) => toggleInSet(prev, id))

  const confirm = async () => {
    setBusy(true)
    try {
      const excluded = review
        .filter((entry) => skipped.has(entry.key))
        .flatMap((entry) => entry.ingredientIds)
      const recurringIds = included.flatMap((entry) => entry.recurringIds)
      const res = await confirmMealPlan(selected.map((r) => r.id), excluded, recurringIds)
      setResult(res)
      setStep('done')
    } catch (err) {
      console.error('Failed to confirm meal plan:', err)
    } finally {
      setBusy(false)
    }
  }

  const cancel = () => {
    sessionStorage.removeItem(DRAFT_KEY)
    navigate('/recipes')
  }

  const stepNumbers = hasRecurring
    ? { intro: 1, suggestions: 2, recurring: 3, review: 4, done: 4 }
    : { intro: 1, suggestions: 2, review: 3, done: 3 }
  const stepCount = hasRecurring ? 4 : 3
  const stepNo = stepNumbers[step] ?? 1

  // Group the review by aisle, like the list.
  const categoryOf = new Map()
  selected.forEach((recipe) =>
    (recipe.ingredients ?? []).forEach((ing) => {
      const key = normalizeName(ing.name)
      if (ing.category_id && !categoryOf.has(key)) categoryOf.set(key, ing.category_id)
    })
  )
  picked.forEach((r) => {
    const key = normalizeName(r.name)
    if (r.category_id && !categoryOf.has(key)) categoryOf.set(key, r.category_id)
  })
  const reviewGroups = [
    ...categories.map((c) => ({ id: c.id, name: c.name })),
    { id: null, name: NO_AISLE_LABEL },
  ]
    .map((group) => ({
      ...group,
      entries: review.filter((entry) => {
        const cat = categoryOf.get(entry.key) ?? null
        return group.id === null ? !categories.some((c) => c.id === cat) : cat === group.id
      }),
    }))
    .filter((group) => group.entries.length > 0)

  const noRegulars = pool.length === 0 && selected.length === 0

  return (
    <div className="max-w-lg mx-auto px-5 pt-[calc(env(safe-area-inset-top,0px)+14px)]">
      <header className="flex items-center justify-between h-11">
        <span className="text-[13px] font-medium text-mute">
          {step === 'done' ? 'All done' : `Step ${stepNo} of ${stepCount}`}
        </span>
        <button onClick={cancel} className="h-11 -mr-1 px-1 text-[15px] font-semibold">
          {step === 'done' ? 'Close' : 'Cancel'}
        </button>
      </header>
      <div
        aria-hidden
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${stepCount}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: stepCount }, (_, i) => (
          <div
            key={i}
            className="h-[3px] rounded-full transition-colors duration-400"
            style={{ background: i < stepNo ? 'var(--ink)' : 'var(--line)' }}
          />
        ))}
      </div>

      {mealPlan.error && step !== 'done' && (
        <p
          role="alert"
          className="mt-4 flex items-center gap-2.5 rounded-[14px] px-3.5 py-3 text-sm font-medium bg-soft"
        >
          <span aria-hidden className="w-2 h-2 rounded-full bg-danger flex-none" />
          {mealPlan.error}
        </p>
      )}

      {step === 'intro' && (
        <div key="intro" className="animate-screen-in">
          <h1 className="mt-[22px] font-display text-[40px] leading-[1.02] font-semibold tracking-[-0.04em]">
            What&apos;s for dinner?
          </h1>
          <p className="mt-2.5 text-base leading-relaxed text-mute">
            Plan this week&apos;s dinners from your regular recipes, then add every ingredient to
            the list in one go.
          </p>
          <h2 className="mt-[30px] mb-2.5 text-xs font-semibold tracking-[0.08em] uppercase text-mute">
            How many dinners?
          </h2>
          <div className="grid grid-cols-3 gap-2">
            {COUNT_OPTIONS.map((option) => (
              <button
                key={option}
                onClick={() => setCount(option)}
                aria-pressed={count === option}
                className={`h-[72px] rounded-2xl font-display text-[32px] font-semibold ${
                  count === option ? 'bg-ink text-bg' : 'bg-soft text-ink'
                }`}
              >
                {option}
              </button>
            ))}
          </div>
          <button
            onClick={() => load(count)}
            disabled={!isOnline || busy}
            className="w-full h-[52px] mt-6 rounded-2xl bg-ink text-bg text-base font-semibold flex items-center justify-center gap-2.5 disabled:opacity-40"
          >
            {busy && <Spinner size={16} />}
            Suggest dinners
          </button>
          {!isOnline && (
            <p className="mt-3 text-center text-sm text-mute">Suggestions need a connection.</p>
          )}
        </div>
      )}

      {step === 'suggestions' && (
        <div key="suggestions" className="animate-screen-in">
          <h1 className="mt-[22px] font-display text-[32px] leading-[1.05] font-semibold tracking-[-0.03em]">
            This week&apos;s dinners
          </h1>

          {busy ? (
            <div className="flex flex-col gap-2 mt-4" role="status" aria-label="Loading">
              {Array.from({ length: Math.max(selected.length, count) }, (_, i) => (
                <div key={i} className="flex flex-col justify-center gap-2 h-[62px] px-3.5 rounded-2xl bg-soft animate-shimmer">
                  <span className="h-3.5 w-1/2 rounded-full bg-line" />
                  <span className="h-2.5 w-1/3 rounded-full bg-line" />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2 mt-4">
              {noRegulars && (
                <p className="py-6 text-center text-sm text-mute">
                  No regular recipes yet. Mark a few recipes as regulars first.
                </p>
              )}
              {!noRegulars && selected.length === 0 && (
                <p className="py-6 text-center text-sm text-mute">
                  No dinners picked. Add one, or reshuffle.
                </p>
              )}
              {selected.map((recipe, index) => (
                <div
                  key={recipe.id}
                  className="flex items-center gap-3 py-2.5 pl-3.5 pr-1 rounded-2xl bg-soft animate-rise"
                  style={{ animationDelay: `${index * 60}ms` }}
                >
                  <span
                    aria-hidden
                    className="w-2 h-8 rounded-full flex-none"
                    style={{ background: AISLE_HUES[(recipe.id + 2) % AISLE_HUES.length] }}
                  />
                  <div className="flex-1 min-w-0">
                    <h3 className="text-base font-semibold truncate">{recipe.name}</h3>
                    <p className="text-xs text-mute mt-px">
                      {(recipe.ingredients ?? []).length} ingredients ·{' '}
                      {lastCookedLabel(recipe.last_planned_at)}
                    </p>
                  </div>
                  <button
                    onClick={() => swap(recipe.id)}
                    aria-label={`Swap ${recipe.name}`}
                    className="h-11 px-2 text-[13px] font-semibold"
                  >
                    Swap
                  </button>
                  <button
                    onClick={() => remove(recipe.id)}
                    aria-label={`Remove ${recipe.name}`}
                    className="w-10 h-11 flex items-center justify-center text-mute hover:text-ink"
                  >
                    <CloseIcon />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 mt-2.5">
            <button
              onClick={addAnother}
              disabled={busy || !nextFromPool(pool, selected, rejected)}
              className="h-11 rounded-[14px] shadow-[inset_0_0_0_1px_var(--line)] text-sm font-semibold disabled:opacity-40"
            >
              Add another
            </button>
            <button
              onClick={() => load(count)}
              disabled={busy}
              className="h-11 rounded-[14px] shadow-[inset_0_0_0_1px_var(--line)] text-sm font-semibold disabled:opacity-40"
            >
              Reshuffle all
            </button>
          </div>

          <button
            onClick={() => setStep(hasRecurring ? 'recurring' : 'review')}
            disabled={busy || selected.length === 0}
            className="w-full h-[52px] mt-5 rounded-2xl bg-ink text-bg text-base font-semibold disabled:opacity-40"
          >
            {hasRecurring ? 'Next' : 'Review ingredients'}
          </button>
        </div>
      )}

      {step === 'recurring' && (
        <div key="recurring" className="animate-screen-in">
          <h1 className="mt-[22px] font-display text-[32px] leading-[1.05] font-semibold tracking-[-0.03em]">
            Recurring items
          </h1>

          <div className="mt-3">
            {recurringOptions.map((recurring) => (
              <TickRow
                key={recurring.id}
                checked={pickedRecurring.has(recurring.id)}
                onChange={() => toggleRecurring(recurring.id)}
                hue={aisleHue(recurring.category_id)}
                name={recurring.name}
                amount={recurring.amount && `(${recurring.amount})`}
                aside={isOnList(recurring.name) ? 'already on the list' : null}
              />
            ))}
          </div>

          <div className="grid grid-cols-[1fr_2fr] gap-2 mt-5">
            <button
              onClick={() => setStep('suggestions')}
              className="h-[52px] rounded-2xl shadow-[inset_0_0_0_1px_var(--line)] text-[15px] font-semibold"
            >
              Back
            </button>
            <button
              onClick={() => setStep('review')}
              className="h-[52px] rounded-2xl bg-ink text-bg text-[15px] font-semibold"
            >
              Review ingredients
            </button>
          </div>
        </div>
      )}

      {step === 'review' && (
        <div key="review" className="animate-screen-in">
          <h1 className="mt-[22px] font-display text-[32px] leading-[1.05] font-semibold tracking-[-0.03em]">
            Review ingredients
          </h1>
          <p className="mt-1.5 text-sm text-mute">Untick anything you already have.</p>

          {reviewGroups.map((group) => (
            <div key={group.id ?? 'none'} className="mt-4">
              <h2
                className={`flex items-center gap-2 h-[26px] text-xs font-semibold text-mute ${
                  group.id === null ? 'tracking-normal' : 'tracking-[0.08em] uppercase'
                }`}
              >
                <span aria-hidden className="w-2 h-2 rounded-full" style={{ background: aisleHue(group.id) }} />
                {group.name}
              </h2>
              {group.entries.map((entry) => (
                <TickRow
                  key={entry.key}
                  checked={!skipped.has(entry.key)}
                  onChange={() => toggleIngredient(entry.key)}
                  hue={aisleHue(group.id)}
                  name={entry.name}
                  amount={entry.amounts.length > 0 && `(${entry.amounts.join(' + ')})`}
                  sub={`${reviewSources(entry)}${entry.onList ? ' · already on the list' : ''}`}
                  square
                />
              ))}
            </div>
          ))}

          <div className="grid grid-cols-[1fr_2fr] gap-2 mt-5">
            <button
              onClick={() => setStep(hasRecurring ? 'recurring' : 'suggestions')}
              disabled={busy}
              className="h-[52px] rounded-2xl shadow-[inset_0_0_0_1px_var(--line)] text-[15px] font-semibold"
            >
              Back
            </button>
            <button
              onClick={confirm}
              disabled={busy || included.length === 0}
              className="h-[52px] rounded-2xl bg-ink text-bg text-[15px] font-semibold flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {busy && <Spinner size={14} />}
              Add {included.length} to the list
            </button>
          </div>
        </div>
      )}

      {step === 'done' && (
        <div key="done" className="animate-screen-in pt-12">
          {result?.queued ? (
            <p className="text-xl leading-snug font-medium">
              <span className="block font-display text-[64px] leading-none font-semibold tracking-[-0.05em] mb-3 animate-count-up">
                Saved.
              </span>
              Your dinners will be added once you are back online.
            </p>
          ) : (
            <p className="text-xl font-medium">
              <span className="block font-display text-[120px] leading-[0.85] font-semibold tracking-[-0.06em] mb-3 animate-count-up">
                {result?.itemsAdded ?? 0}
              </span>{' '}
              items added to your list.
            </p>
          )}
          <Link
            to="/"
            className="press w-full h-[52px] mt-[30px] rounded-2xl bg-ink text-bg text-base font-semibold flex items-center justify-center"
          >
            Go to the list
          </Link>
        </div>
      )}
    </div>
  )
}

/**
 * A full-width row with a coloured tick box. A real checkbox sits underneath,
 * so it reads and works like one.
 */
function TickRow({ checked, onChange, hue, name, amount, sub, aside, square = false }) {
  return (
    <label className="relative w-full flex items-center gap-3 min-h-[54px] py-1.5 border-b border-line cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink">
      <input type="checkbox" checked={checked} onChange={onChange} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer m-0" />
      <span
        aria-hidden
        className={`w-[22px] h-[22px] flex-none border-2 flex items-center justify-center transition-colors duration-250 ${
          square ? 'rounded-md' : 'rounded-[7px]'
        } ${checked ? 'animate-pop' : ''}`}
        style={{ borderColor: hue, background: checked ? hue : 'transparent' }}
      >
        <CheckIcon
          size={12}
          className="text-white transition-transform duration-350"
          style={{
            transform: `scale(${checked ? 1 : 0})`,
            transitionTimingFunction: 'cubic-bezier(.3,1.6,.5,1)',
          }}
        />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-base font-medium">
          {name}
          {amount && <span className="text-mute font-normal"> {amount}</span>}
        </span>
        {sub && <span className="block text-xs text-mute">{sub}</span>}
      </span>
      {aside && <span className="text-xs text-mute text-right">{aside}</span>}
    </label>
  )
}
