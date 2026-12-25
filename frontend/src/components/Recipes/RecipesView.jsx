import { useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import useStore from '../../store/useStore'
import RecipeCard from './RecipeCard'
import { ArrowIcon, CloseIcon, PlusIcon } from '../Icons'
import { editorDraftFromPreview, siteName } from '../../utils/recipeImport'

const SKELETON_WIDTHS = ['62%', '48%', '70%', '54%']

export default function RecipesView() {
  const {
    recipes, loading, fetchRecipes, fetchItems, recipeImports, fetchRecipeImports, discardRecipeImport,
  } = useStore()
  const navigate = useNavigate()

  useEffect(() => {
    if (sessionStorage.getItem('recipe_draft_new')) {
      navigate('/recipes/new', { replace: true })
      return
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key?.startsWith('recipe_draft_') && key !== 'recipe_draft_new') {
        navigate(`/recipes/${key.replace('recipe_draft_', '')}`, { replace: true })
        return
      }
    }
  }, [navigate])

  useEffect(() => {
    fetchRecipes()
    // The list tells each card whether its recipe is already on it.
    fetchItems()
    fetchRecipeImports()
  }, [fetchRecipes, fetchItems, fetchRecipeImports])

  const review = (entry) => {
    sessionStorage.setItem('recipe_draft_new', JSON.stringify(editorDraftFromPreview(entry, { importId: entry.id })))
    navigate('/recipes/new')
  }

  const discard = (entry) => {
    if (!window.confirm(`Throw away "${entry.name}" without saving it?`)) return
    discardRecipeImport(entry.id)
  }

  const isInitialLoad = loading.recipes && recipes.length === 0

  return (
    <div className="max-w-lg mx-auto px-5 pt-[calc(env(safe-area-inset-top,0px)+22px)]">
      {/* Title and New share one line, starting where the list's header does. */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-[44px] leading-none font-semibold tracking-[-0.04em]">
          Recipes
        </h1>
        <Link
          to="/recipes/new"
          aria-label="New Recipe"
          className="press h-9 pl-2.5 pr-3.5 rounded-full bg-ink text-bg flex items-center gap-1.5 text-sm font-semibold"
        >
          <PlusIcon size={14} strokeWidth={2.6} />
          New
        </Link>
      </div>

      {recipeImports.length > 0 && (
        <section aria-label="Recipes to review" className="mt-4 p-3.5 rounded-[20px] bg-soft">
          <h2 className="text-xs font-semibold tracking-[0.08em] uppercase text-mute">
            {recipeImports.length === 1 ? '1 recipe to review' : `${recipeImports.length} recipes to review`}
          </h2>
          <div className="flex flex-col mt-1">
            {recipeImports.map((entry) => (
              <div key={entry.id} className="flex items-center gap-2 min-h-12">
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-semibold truncate">{entry.name}</span>
                  {entry.draft?.source_url && (
                    <span className="block text-xs text-mute truncate">from {siteName(entry.draft.source_url)}</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => review(entry)}
                  className="press h-9 px-4 rounded-full bg-ink text-bg text-sm font-semibold"
                >
                  Review
                </button>
                <button
                  type="button"
                  onClick={() => discard(entry)}
                  aria-label={`Throw away ${entry.name}`}
                  className="w-9 h-9 flex items-center justify-center text-mute hover:text-danger"
                >
                  <CloseIcon />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <Link
        to="/dinner"
        className="press group w-full mt-4 p-[18px] rounded-[20px] bg-ink text-bg flex items-center gap-3.5 text-left"
      >
        <span className="flex-1">
          <span className="block font-display text-2xl font-semibold tracking-[-0.02em]">
            What&apos;s for dinner?
          </span>
          <span className="block text-sm opacity-70 mt-0.5">Plan the week from your regulars</span>
        </span>
        <span className="w-11 h-11 rounded-full bg-bg text-ink flex items-center justify-center transition-transform duration-300 group-hover:translate-x-0.5">
          <ArrowIcon />
        </span>
      </Link>

      <ul className="mt-2.5">
        {recipes.map((recipe, index) => (
          <RecipeCard key={recipe.id} recipe={recipe} index={index} />
        ))}
      </ul>

      {isInitialLoad && (
        <div role="status" aria-label="Loading recipes">
          {SKELETON_WIDTHS.map((w) => (
            <div key={w} className="flex items-center gap-3 min-h-[66px] border-b border-line animate-shimmer">
              <span className="w-5 h-5 -ml-0.5 rounded-full bg-soft flex-none" />
              <span className="flex-1 flex flex-col gap-2">
                <span className="h-3.5 rounded-full bg-soft" style={{ width: w }} />
                <span className="h-2.5 w-24 rounded-full bg-soft" />
              </span>
              <span className="w-16 h-9 rounded-full bg-soft flex-none" />
            </div>
          ))}
        </div>
      )}

      {!isInitialLoad && recipes.length === 0 && (
        <div className="pt-12 text-center">
          <h2 className="font-display text-[28px] font-semibold tracking-[-0.02em]">Nothing cooking yet</h2>
          <p className="mt-2 mx-auto max-w-[270px] text-[15px] leading-relaxed text-mute">
            No recipes yet. Create one, then star the dinners you cook often.
          </p>
        </div>
      )}
    </div>
  )
}
