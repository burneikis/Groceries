import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import useStore from '../../store/useStore'
import { recipesApi, itemsApi } from '../../services/api'
import { aisleHue } from '../../utils/aisles'
import { BackIcon, CloseIcon, PlusIcon } from '../Icons'
import { Spinner } from '../LoadingSpinner'

let nextKey = 1
/** A stable key per ingredient row, so rows animate and keep focus properly. */
const withKey = (ing) => ({ ...ing, _key: ing._key ?? `ing-${nextKey++}` })

const readNewDraft = () => {
  const draft = sessionStorage.getItem('recipe_draft_new')
  return draft ? JSON.parse(draft) : null
}

const INPUT = 'h-[34px] px-2.5 rounded-[10px] bg-bg outline-none text-sm focus:shadow-[inset_0_0_0_1.5px_var(--ink)]'

export default function RecipeEditorView() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { categories, fetchCategories, createRecipe, updateRecipe, deleteRecipe } = useStore()
  const isNew = !id
  const draftKey = isNew ? 'recipe_draft_new' : `recipe_draft_${id}`

  const [name, setName] = useState(() => (isNew ? (readNewDraft()?.name ?? '') : ''))
  const [ingredients, setIngredients] = useState(() =>
    isNew ? (readNewDraft()?.ingredients ?? []).map(withKey) : []
  )
  const [isRegular, setIsRegular] = useState(() =>
    isNew ? Boolean(readNewDraft()?.is_regular) : false
  )
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [loading, setLoading] = useState(!isNew)
  // Rows added in this visit slide in; rows loaded with the recipe don't.
  const [freshKeys, setFreshKeys] = useState(() => new Set())

  useEffect(() => {
    fetchCategories()
  }, [fetchCategories])

  useEffect(() => {
    if (!isNew) {
      const draft = sessionStorage.getItem(draftKey)
      if (draft) {
        const { name: draftName, ingredients: draftIngredients, is_regular } = JSON.parse(draft)
        setName(draftName)
        setIngredients(draftIngredients.map(withKey))
        setIsRegular(Boolean(is_regular))
        setLoading(false)
      } else {
        recipesApi.getById(id).then((recipe) => {
          setName(recipe.name)
          setIsRegular(Boolean(recipe.is_regular))
          setIngredients(
            recipe.ingredients.map((ing) =>
              withKey({
                name: ing.name,
                amount: ing.amount || '',
                category_id: ing.category_id || '',
              })
            )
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
    const row = withKey({ name: '', amount: '', category_id: '' })
    setFreshKeys((prev) => new Set(prev).add(row._key))
    setIngredients([row, ...ingredients])
  }

  const updateIngredient = (index, field, value) => {
    setIngredients((current) =>
      current.map((ing, i) => (i === index ? { ...ing, [field]: value } : ing))
    )
  }

  const removeIngredient = (index) => {
    setIngredients(ingredients.filter((_, i) => i !== index))
  }

  const handleIngredientNameBlur = async (index, ingredientName) => {
    if (!ingredientName.trim()) return
    const ing = ingredients[index]
    if (ing.category_id) return // don't overwrite a manually chosen category
    try {
      const { category_id } = await itemsApi.suggestCategory(ingredientName.trim())
      if (category_id) {
        updateIngredient(index, 'category_id', category_id)
      }
    } catch {
      // silently ignore
    }
  }

  const leave = () => {
    sessionStorage.removeItem(draftKey)
    navigate('/recipes')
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
      leave()
    } catch (err) {
      console.error('Failed to save recipe:', err)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${name.trim() || 'this recipe'}"?`)) return
    setDeleting(true)
    try {
      await deleteRecipe(Number(id))
      leave()
    } catch (err) {
      console.error('Failed to delete recipe:', err)
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="max-w-lg mx-auto px-5 py-16 flex justify-center text-mute" role="status" aria-label="Loading">
        <Spinner size={22} />
      </div>
    )
  }

  return (
    <div className="max-w-lg mx-auto px-5 pt-[calc(env(safe-area-inset-top,0px)+14px)]">
      <header className="flex items-center justify-between h-11">
        <button
          onClick={leave}
          aria-label="Back to recipes"
          className="h-11 -ml-2 pr-2 flex items-center gap-0.5 text-[15px] font-semibold"
        >
          <BackIcon />
          Recipes
        </button>
        <h1 className="text-[13px] font-medium text-mute">{isNew ? 'New Recipe' : 'Edit Recipe'}</h1>
        <button
          onClick={handleSave}
          disabled={saving || !name.trim()}
          className="relative h-9 px-4 rounded-full bg-ink text-bg text-sm font-semibold disabled:opacity-30"
        >
          <span className={saving ? 'invisible' : ''}>Save</span>
          {saving && (
            <span className="absolute inset-0 flex items-center justify-center">
              <Spinner size={14} />
            </span>
          )}
        </button>
      </header>

      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Recipe name"
        aria-label="Recipe name"
        autoComplete="off"
        className="w-full h-[52px] mt-2 bg-transparent outline-none font-display text-4xl font-semibold tracking-[-0.03em]"
        autoFocus={isNew}
      />

      <label className="relative w-full flex items-center gap-3 min-h-14 mt-1.5 px-3.5 rounded-[14px] bg-soft cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink">
        <input
          type="checkbox"
          checked={isRegular}
          onChange={(e) => setIsRegular(e.target.checked)}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer m-0"
        />
        <span className="flex-1">
          <span className="block text-[15px] font-semibold">Regular dinner</span>
          <span className="block text-xs text-mute">Include in weekly suggestions</span>
        </span>
        <span
          aria-hidden
          className="relative w-11 h-6 rounded-full transition-colors duration-300"
          style={{ background: isRegular ? 'var(--ink)' : 'var(--box)' }}
        >
          <span
            className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full shadow-sm transition-[transform,background-color] duration-350"
            style={{
              background: isRegular ? 'var(--bg)' : '#ffffff',
              transform: isRegular ? 'translateX(20px)' : 'none',
              transitionTimingFunction: 'cubic-bezier(.3,1.4,.5,1)',
            }}
          />
        </span>
      </label>

      <div className="flex items-center justify-between mt-[22px] h-9">
        <h2 className="text-xs font-semibold tracking-[0.08em] uppercase text-mute">
          Ingredients · {ingredients.length}
        </h2>
        <button onClick={addIngredient} className="h-9 flex items-center gap-1 text-sm font-semibold">
          <PlusIcon size={14} strokeWidth={2.4} />
          Add ingredient
        </button>
      </div>

      {ingredients.length === 0 && (
        <button
          onClick={addIngredient}
          className="w-full h-16 mt-1.5 rounded-[14px] border-[1.5px] border-dashed border-box text-[15px] font-semibold text-mute hover:text-ink"
        >
          Add your first ingredient
        </button>
      )}

      <div className="flex flex-col gap-2 mt-1.5">
        {ingredients.map((ing, index) => (
          <div
            key={ing._key}
            className={`pt-1.5 pb-2 pl-3.5 pr-1.5 rounded-[14px] bg-soft ${freshKeys.has(ing._key) ? 'animate-row-in' : ''}`}
          >
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={ing.name}
                onChange={(e) => updateIngredient(index, 'name', e.target.value)}
                onBlur={(e) => handleIngredientNameBlur(index, e.target.value)}
                placeholder="Ingredient name"
                aria-label="Ingredient name"
                autoComplete="off"
                autoFocus={freshKeys.has(ing._key) && index === 0}
                className="flex-1 min-w-0 h-10 bg-transparent outline-none text-base font-medium"
              />
              <button
                onClick={() => removeIngredient(index)}
                aria-label="Remove ingredient"
                className="w-10 h-10 flex items-center justify-center text-mute hover:text-danger flex-none"
              >
                <CloseIcon />
              </button>
            </div>
            <div className="flex items-center gap-2 pr-2">
              <input
                type="text"
                value={ing.amount}
                onChange={(e) => updateIngredient(index, 'amount', e.target.value)}
                aria-label="Ingredient quantity"
                placeholder="Qty"
                autoComplete="off"
                className={`w-[76px] ${INPUT}`}
              />
              <span
                aria-hidden
                className="w-2 h-2 rounded-full flex-none transition-colors"
                style={{ background: ing.category_id ? aisleHue(ing.category_id) : 'var(--box)' }}
              />
              <select
                value={ing.category_id}
                aria-label="Ingredient category"
                onChange={(e) =>
                  updateIngredient(index, 'category_id', e.target.value ? Number(e.target.value) : '')
                }
                className={`flex-1 min-w-0 ${INPUT}`}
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

      {!isNew && (
        <button
          onClick={handleDelete}
          disabled={deleting}
          className="w-full h-12 mt-[22px] rounded-[14px] shadow-[inset_0_0_0_1px_var(--line)] text-[15px] font-semibold text-danger flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {deleting && <Spinner size={14} />}
          Delete recipe
        </button>
      )}
    </div>
  )
}
