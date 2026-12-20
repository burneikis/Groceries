import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import useStore from '../../store/useStore'
import { recipesApi, itemsApi } from '../../services/api'

export default function RecipeEditorView() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { categories, fetchCategories, createRecipe, updateRecipe } = useStore()
  const isNew = !id
  const draftKey = isNew ? 'recipe_draft_new' : `recipe_draft_${id}`

  const [name, setName] = useState(() => {
    if (isNew) {
      const draft = sessionStorage.getItem('recipe_draft_new')
      return draft ? JSON.parse(draft).name : ''
    }
    return ''
  })
  const [ingredients, setIngredients] = useState(() => {
    if (isNew) {
      const draft = sessionStorage.getItem('recipe_draft_new')
      return draft ? JSON.parse(draft).ingredients : []
    }
    return []
  })
  const [isRegular, setIsRegular] = useState(() => {
    if (isNew) {
      const draft = sessionStorage.getItem('recipe_draft_new')
      return draft ? Boolean(JSON.parse(draft).is_regular) : false
    }
    return false
  })
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(!isNew)

  useEffect(() => {
    fetchCategories()
  }, [fetchCategories])

  useEffect(() => {
    if (!isNew) {
      const draft = sessionStorage.getItem(draftKey)
      if (draft) {
        const { name: draftName, ingredients: draftIngredients, is_regular } = JSON.parse(draft)
        setName(draftName)
        setIngredients(draftIngredients)
        setIsRegular(Boolean(is_regular))
        setLoading(false)
      } else {
        recipesApi.getById(id).then((recipe) => {
          setName(recipe.name)
          setIsRegular(Boolean(recipe.is_regular))
          setIngredients(
            recipe.ingredients.map((ing) => ({
              name: ing.name,
              amount: ing.amount || '',
              category_id: ing.category_id || '',
            }))
          )
          setLoading(false)
        }).catch(() => {
          navigate('/recipes', { replace: true })
        })
      }
    }
  }, [id, isNew, navigate, draftKey])

  useEffect(() => {
    if (loading) return
    sessionStorage.setItem(draftKey, JSON.stringify({ name, ingredients, is_regular: isRegular }))
  }, [name, ingredients, isRegular, draftKey, loading])

  const addIngredient = () => {
    setIngredients([{ name: '', amount: '', category_id: '' }, ...ingredients])
  }

  const updateIngredient = (index, field, value) => {
    setIngredients(
      ingredients.map((ing, i) =>
        i === index ? { ...ing, [field]: value } : ing
      )
    )
  }

  const removeIngredient = (index) => {
    setIngredients(ingredients.filter((_, i) => i !== index))
  }

  const handleIngredientNameBlur = async (index, name) => {
    if (!name.trim()) return
    const ing = ingredients[index]
    if (ing.category_id) return // don't overwrite a manually chosen category
    try {
      const { category_id } = await itemsApi.suggestCategory(name.trim())
      if (category_id) {
        updateIngredient(index, 'category_id', category_id)
      }
    } catch {
      // silently ignore
    }
  }

  const handleSave = async () => {
    if (!name.trim()) return
    setSaving(true)

    const recipe = {
      name: name.trim(),
      is_regular: isRegular,
      ingredients: ingredients
        .filter((ing) => ing.name.trim())
        .map((ing, i) => ({
          name: ing.name.trim(),
          amount: ing.amount.trim() || null,
          category_id: ing.category_id || null,
          position: i,
        })),
    }

    try {
      if (isNew) {
        await createRecipe(recipe)
      } else {
        await updateRecipe(Number(id), recipe)
      }
      sessionStorage.removeItem(draftKey)
      navigate('/recipes')
    } catch (err) {
      console.error('Failed to save recipe:', err)
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="max-w-lg mx-auto px-4 py-8 text-center text-gray-400 dark:text-slate-500">
        Loading...
      </div>
    )
  }

  return (
    <div className="max-w-lg mx-auto px-4">
      <header className="py-4 grid grid-cols-3 items-center">
        <div className="flex justify-start">
          <button
            onClick={() => { sessionStorage.removeItem(draftKey); navigate('/recipes') }}
            aria-label="Back to recipes"
            className="text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
            </svg>
          </button>
        </div>
        <h1 className="text-lg font-bold text-gray-900 dark:text-slate-100 text-center">
          {isNew ? 'New Recipe' : 'Edit Recipe'}
        </h1>
        <div className="flex justify-end">
          <button
            onClick={handleSave}
            disabled={saving || !name.trim()}
            className="relative px-4 py-1.5 rounded-lg bg-amber-500 dark:bg-amber-600 text-white text-sm font-semibold hover:bg-amber-600 dark:hover:bg-amber-700 disabled:opacity-40 transition-colors"
          >
            <span className={saving ? 'invisible' : ''}>Save</span>
            {saving && <span className="absolute inset-0 flex items-center justify-center">Saving...</span>}
          </button>
        </div>
      </header>

      <div className="space-y-4">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Recipe name"
          aria-label="Recipe name"
          className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 text-lg font-medium focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-transparent"
          autoFocus={isNew}
        />

        <label className="flex items-center gap-3 bg-white dark:bg-slate-800 rounded-xl border border-gray-100 dark:border-slate-700 p-3">
          <input
            type="checkbox"
            checked={isRegular}
            onChange={(e) => setIsRegular(e.target.checked)}
            className="w-4 h-4 accent-amber-500"
          />
          <span className="text-sm text-gray-700 dark:text-slate-300">
            Regular dinner - include in weekly suggestions
          </span>
        </label>

        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-gray-700 dark:text-slate-300">Ingredients</h2>
            <button
              onClick={addIngredient}
              className="text-sm text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-500 font-medium"
            >
              + Add Ingredient
            </button>
          </div>

          <div className="space-y-2">
            {ingredients.map((ing, index) => (
              <div key={index} className="bg-white dark:bg-slate-800 rounded-xl border border-gray-100 dark:border-slate-700 p-3 space-y-2">
                <div className="flex gap-2 items-center">
                  <input
                    type="text"
                    value={ing.name}
                    onChange={(e) => updateIngredient(index, 'name', e.target.value)}
                    onBlur={(e) => handleIngredientNameBlur(index, e.target.value)}
                    placeholder="Ingredient name"
                    aria-label="Ingredient name"
                    className="flex-1 min-w-0 px-2 py-1.5 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 text-base focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                  <button
                    onClick={() => removeIngredient(index)}
                    aria-label="Remove ingredient"
                    className="p-1 text-gray-300 dark:text-slate-600 hover:text-red-400 dark:hover:text-red-400 active:text-red-400 transition-colors flex-shrink-0"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={ing.amount}
                    onChange={(e) => updateIngredient(index, 'amount', e.target.value)}
                    aria-label="Ingredient quantity"
                    placeholder="Qty"
                    className="w-20 px-2 py-1.5 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 text-base text-center focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                  <select
                    value={ing.category_id}
                    aria-label="Ingredient category"
                    onChange={(e) =>
                      updateIngredient(index, 'category_id', e.target.value ? Number(e.target.value) : '')
                    }
                    className="flex-1 min-w-0 px-2 py-1.5 rounded-lg border border-gray-200 dark:border-slate-700 text-base bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-400"
                  >
                    <option value="">Category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </div>

          {ingredients.length === 0 && (
            <button
              onClick={addIngredient}
              className="w-full py-8 rounded-xl border-2 border-dashed border-gray-200 dark:border-slate-700 text-gray-400 dark:text-slate-500 hover:border-amber-300 dark:hover:border-amber-600 hover:text-amber-500 dark:hover:text-amber-400 transition-colors"
            >
              Add your first ingredient
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
