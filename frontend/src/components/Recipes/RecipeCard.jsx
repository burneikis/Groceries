import { useState } from 'react'
import { Link } from 'react-router-dom'
import useStore from '../../store/useStore'
import { lastCookedLabel } from '../MealPlan/mealPlanUtils'
import { CloseIcon, StarIcon } from '../Icons'
import { Spinner } from '../LoadingSpinner'

/**
 * One recipe on the Recipes screen: star it as a regular, open it, or put its
 * ingredients on the list (and take them off again).
 */
export default function RecipeCard({ recipe, index = 0 }) {
  const { addRecipeToList, removeRecipeFromList, toggleRecipeRegular, items } = useStore()
  const [busy, setBusy] = useState(false)
  const [added, setAdded] = useState(false)

  const isOnList = items.some((i) => i.recipe_id === recipe.id)
  const isRegular = Boolean(recipe.is_regular)

  const stop = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleAddToList = async (e) => {
    stop(e)
    setBusy(true)
    try {
      await addRecipeToList(recipe.id)
      setAdded(true)
      setTimeout(() => setAdded(false), 2000)
    } catch (err) {
      console.error('Failed to add recipe to list:', err)
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveFromList = async (e) => {
    stop(e)
    setBusy(true)
    try {
      await removeRecipeFromList(recipe.id)
    } catch (err) {
      console.error('Failed to remove recipe from list:', err)
    } finally {
      setBusy(false)
    }
  }

  const handleToggleRegular = async (e) => {
    stop(e)
    try {
      await toggleRecipeRegular(recipe.id, !recipe.is_regular)
    } catch (err) {
      console.error('Failed to update regular flag:', err)
    }
  }

  return (
    <Link
      to={`/recipes/${recipe.id}`}
      className="flex items-center gap-1 min-h-[66px] border-b border-line animate-rise"
      style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
    >
      <button
        onClick={handleToggleRegular}
        aria-label={isRegular ? 'Unmark as regular dinner' : 'Mark as regular dinner'}
        aria-pressed={isRegular}
        className={`w-11 h-11 -ml-3 flex items-center justify-center flex-none ${
          isRegular ? 'text-star' : 'text-mute hover:text-ink'
        }`}
      >
        <span key={isRegular ? 'on' : 'off'} className={isRegular ? 'animate-pop' : ''}>
          <StarIcon filled={isRegular} />
        </span>
      </button>

      <div className="flex-1 min-w-0 py-2.5">
        <h3 className="text-[17px] font-semibold truncate">{recipe.name}</h3>
        <p className="text-[13px] text-mute mt-px truncate">
          {isRegular ? 'Regular · ' : ''}
          {lastCookedLabel(recipe.last_planned_at)}
        </p>
      </div>

      {isOnList ? (
        <button
          onClick={handleRemoveFromList}
          disabled={busy}
          className="h-9 px-3 rounded-full bg-soft text-[13px] font-semibold flex items-center gap-1.5 flex-none animate-fade-in disabled:opacity-50"
        >
          {busy ? <Spinner size={12} /> : added ? 'Added!' : 'On list'}
          <CloseIcon size={12} strokeWidth={2.4} />
          <span className="sr-only">, remove</span>
        </button>
      ) : (
        <button
          onClick={handleAddToList}
          disabled={busy}
          className="relative h-9 min-w-16 px-3.5 rounded-full bg-ink text-bg text-[13px] font-semibold flex-none disabled:opacity-60"
        >
          <span className={busy ? 'invisible' : ''}>{added ? 'Added!' : 'Add'}</span>
          {busy && (
            <span className="absolute inset-0 flex items-center justify-center">
              <Spinner size={12} />
            </span>
          )}
        </button>
      )}
    </Link>
  )
}
