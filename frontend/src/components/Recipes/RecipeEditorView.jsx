import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import useStore from '../../store/useStore'
import { recipesApi, itemsApi, recipeImportsApi } from '../../services/api'
import { aisleHue } from '../../utils/aisles'
import { scaleAmount } from '../../utils/scaleAmount'
import { editorDraftFromPreview, looksLikeLink, shortDate, siteName } from '../../utils/recipeImport'
import { BackIcon, ChevronIcon, CloseIcon, PlusIcon } from '../Icons'
import { Spinner } from '../LoadingSpinner'
import ImportSheet from './ImportSheet'

let nextKey = 1
/** A stable key per ingredient row, so rows animate and keep focus properly. */
const withKey = (ing) => ({ ...ing, _key: ing._key ?? `ing-${nextKey++}` })

const readDraft = (key) => {
  const draft = sessionStorage.getItem(key)
  return draft ? JSON.parse(draft) : null
}

const emptyRow = () => ({
  name: '', amount: '', description: '', category_id: '', aisle_source: null, unsure: false, raw: '', base_amount: null,
})

/** Editor state from a saved draft or a loaded recipe. */
function stateFrom(source = {}) {
  return {
    name: source.name ?? '',
    isRegular: Boolean(source.is_regular),
    sourceUrl: source.source_url ?? null,
    servings: source.servings ?? null,
    baseServings: source.base_servings ?? source.servings ?? null,
    yieldText: source.yield_text ?? null,
    ingredients: (source.ingredients ?? []).map((ing) => withKey({ ...emptyRow(), ...ing })),
    leftOut: (source.left_out ?? []).map((ing) => withKey({ ...emptyRow(), ...ing })),
    duplicate: source.duplicate ?? null,
    sameName: source.same_name ?? null,
    importId: source.import_id ?? null,
  }
}

const INPUT = 'h-[34px] px-2.5 rounded-[10px] bg-bg outline-none text-sm focus:shadow-[inset_0_0_0_1.5px_var(--ink)]'
const ROUND = 'w-8 h-8 rounded-full shadow-[inset_0_0_0_1.5px_var(--box)] flex items-center justify-center text-lg leading-none disabled:opacity-30'

export default function RecipeEditorView() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { categories, fetchCategories, createRecipe, updateRecipe, deleteRecipe } = useStore()
  const isNew = !id
  const draftKey = isNew ? 'recipe_draft_new' : `recipe_draft_${id}`

  const [form, setForm] = useState(() => stateFrom(isNew ? readDraft('recipe_draft_new') ?? {} : {}))
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [loading, setLoading] = useState(!isNew)
  const [importing, setImporting] = useState(null) // null, or { url } while the sheet is open
  // Rows added in this visit slide in; rows loaded with the recipe don't.
  const [freshKeys, setFreshKeys] = useState(() => new Set())

  const { name, isRegular, sourceUrl, servings, baseServings, ingredients, leftOut, duplicate, sameName } = form
  const patch = (changes) => setForm((current) => ({ ...current, ...changes }))

  useEffect(() => {
    fetchCategories()
  }, [fetchCategories])

  useEffect(() => {
    if (!isNew) {
      const draft = readDraft(draftKey)
      if (draft) {
        setForm(stateFrom(draft))
        setLoading(false)
      } else {
        recipesApi.getById(id).then((recipe) => {
          setForm(stateFrom({
            ...recipe,
            ingredients: recipe.ingredients.map((ing) => ({
              name: ing.name,
              amount: ing.amount || '',
              description: ing.description || '',
              category_id: ing.category_id || '',
              base_amount: ing.amount || '',
            })),
          }))
          setLoading(false)
        }).catch(() => {
          navigate('/recipes', { replace: true })
        })
      }
    }
  }, [id, isNew, navigate, draftKey])

  useEffect(() => {
    if (loading) return
    sessionStorage.setItem(draftKey, JSON.stringify({
      name,
      is_regular: isRegular,
      source_url: sourceUrl,
      servings,
      base_servings: baseServings,
      yield_text: form.yieldText,
      ingredients,
      left_out: leftOut,
      duplicate,
      same_name: sameName,
      import_id: form.importId,
    }))
  }, [form, name, isRegular, sourceUrl, servings, baseServings, ingredients, leftOut, duplicate, sameName, draftKey, loading])

  const takeImport = (preview) => {
    const next = stateFrom(editorDraftFromPreview(preview, { importId: form.importId }))
    setForm({ ...next, isRegular })
    setFreshKeys(new Set(next.ingredients.map((ing) => ing._key)))
    setImporting(null)
  }

  const addIngredient = () => {
    const row = withKey(emptyRow())
    setFreshKeys((prev) => new Set(prev).add(row._key))
    patch({ ingredients: [row, ...ingredients] })
  }

  const updateIngredient = (index, field, value) => {
    setForm((current) => ({
      ...current,
      ingredients: current.ingredients.map((ing, i) => {
        if (i !== index) return ing
        const next = { ...ing, [field]: value }
        if (field === 'name' || field === 'amount') next.unsure = false
        if (field === 'category_id') next.aisle_source = 'picked'
        // A typed amount is the new starting point for rescaling.
        if (field === 'amount') {
          next.base_amount = current.servings && current.baseServings
            ? scaleAmount(value, current.baseServings / current.servings)
            : value
        }
        return next
      }),
    }))
  }

  const removeIngredient = (index) => {
    patch({ ingredients: ingredients.filter((_, i) => i !== index) })
  }

  const addBack = (index) => {
    const row = leftOut[index]
    const factor = servings && baseServings ? servings / baseServings : 1
    const restored = { ...row, amount: scaleAmount(row.base_amount ?? row.amount, factor) }
    setFreshKeys((prev) => new Set(prev).add(row._key))
    patch({ ingredients: [...ingredients, restored], leftOut: leftOut.filter((_, i) => i !== index) })
  }

  const changeServings = (next) => {
    if (!baseServings || next < 1 || next > 200) return
    const factor = next / baseServings
    patch({
      servings: next,
      ingredients: ingredients.map((ing) => (
        ing.base_amount != null && ing.base_amount !== '' ? { ...ing, amount: scaleAmount(ing.base_amount, factor) } : ing
      )),
    })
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

  const leave = (to = '/recipes') => {
    sessionStorage.removeItem(draftKey)
    navigate(to)
  }

  const handleSave = async () => {
    if (!name.trim()) return
    setSaving(true)

    const recipe = {
      name: name.trim(),
      is_regular: isRegular,
      source_url: sourceUrl || null,
      servings: servings || null,
      ingredients: ingredients
        .filter((ing) => ing.name.trim())
        .map((ing, i) => ({
          name: ing.name.trim(),
          amount: ing.amount.trim() || null,
          description: (ing.description ?? '').trim() || null,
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
      if (form.importId) {
        // The share-sheet copy has been reviewed; a failure here only leaves it waiting.
        recipeImportsApi.remove(form.importId).catch(() => {})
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
      <div
        className="max-w-lg mx-auto px-5 pt-[calc(env(safe-area-inset-top,0px)+14px)] animate-shimmer"
        role="status"
        aria-label="Loading"
      >
        <div className="h-11" />
        <div className="h-[52px] mt-2 flex items-center">
          <span className="h-7 w-3/5 rounded-full bg-soft" />
        </div>
        <div className="min-h-14 mt-1.5 rounded-[14px] bg-soft" />
        <div className="h-9 mt-[22px]" />
        {[0, 1].map((i) => (
          <div key={i} className="h-[124px] mt-2 rounded-[14px] bg-soft" />
        ))}
      </div>
    )
  }

  const blank = isNew && !name.trim() && ingredients.length === 0 && !sourceUrl
  const nameIsLink = isNew && looksLikeLink(name)
  const makes = /^makes\b/i.test(form.yieldText ?? '')

  return (
    <div className="max-w-lg mx-auto px-5 pt-[calc(env(safe-area-inset-top,0px)+14px)]">
      <header className="flex items-center justify-between h-11">
        <button
          onClick={() => leave()}
          aria-label="Back to recipes"
          className="h-11 -ml-2 pr-2 flex items-center gap-0.5 text-[15px] font-semibold"
        >
          <BackIcon />
          Recipes
        </button>
        <h1 className="text-[13px] font-medium text-mute">{isNew ? 'New Recipe' : 'Edit Recipe'}</h1>
        <button
          onClick={handleSave}
          disabled={saving || !name.trim() || nameIsLink}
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

      {duplicate && (
        <div role="status" className="mt-2 p-3.5 rounded-[14px] bg-soft text-sm">
          <p>
            You imported this{duplicate.created_at ? ` on ${shortDate(duplicate.created_at)}` : ''} as{' '}
            <span className="font-semibold">{duplicate.name}</span>.
          </p>
          <div className="flex gap-4 mt-1.5 font-semibold">
            <button type="button" onClick={() => leave(`/recipes/${duplicate.id}`)}>Open it</button>
            <button type="button" onClick={() => patch({ duplicate: null })}>Import again</button>
          </div>
        </div>
      )}

      <input
        type="text"
        value={name}
        onChange={(e) => patch({ name: e.target.value })}
        placeholder="Recipe name"
        aria-label="Recipe name"
        autoComplete="off"
        className="w-full h-[52px] mt-2 bg-transparent outline-none font-display text-4xl font-semibold tracking-[-0.03em]"
        autoFocus={isNew && !name}
      />

      {nameIsLink && (
        <button
          type="button"
          onClick={() => {
            const url = name.trim()
            patch({ name: '' })
            setImporting({ url })
          }}
          className="press w-full h-12 mt-1.5 rounded-full bg-ink text-bg text-[15px] font-semibold"
        >
          Import the recipe from this link
        </button>
      )}

      {sourceUrl && (
        <p className="mt-0.5 text-[13px] text-mute">
          from {siteName(sourceUrl)}
          {' · '}
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink">
            Open
          </a>
        </p>
      )}

      {sameName && !duplicate && (
        <p role="status" className="mt-1 text-[13px] text-mute">
          You already have a recipe called {sameName.name}.
        </p>
      )}

      {blank && (
        <button
          type="button"
          onClick={() => setImporting({ url: '' })}
          className="press w-full flex items-center justify-between min-h-12 mt-1.5 px-3.5 rounded-[14px] bg-soft text-[15px] font-semibold"
        >
          Import from a link
          <ChevronIcon className="text-mute -rotate-90" />
        </button>
      )}

      {servings != null && (
        <div className="w-full flex items-center gap-3 min-h-14 mt-1.5 px-3.5 rounded-[14px] bg-soft">
          <span className="flex-1 text-[15px] font-semibold" aria-live="polite">
            {makes ? 'Makes' : 'Serves'} {servings}
          </span>
          <button
            type="button"
            aria-label="Fewer servings"
            disabled={servings <= 1 || !baseServings}
            onClick={() => changeServings(servings - 1)}
            className={ROUND}
          >
            −
          </button>
          <button
            type="button"
            aria-label="More servings"
            disabled={!baseServings}
            onClick={() => changeServings(servings + 1)}
            className={ROUND}
          >
            +
          </button>
        </div>
      )}

      <label className="relative w-full flex items-center gap-3 min-h-14 mt-1.5 px-3.5 rounded-[14px] bg-soft cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink">
        <input
          type="checkbox"
          checked={isRegular}
          onChange={(e) => patch({ isRegular: e.target.checked })}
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
        {ingredients.map((ing, index) => {
          const hue = ing.category_id ? aisleHue(ing.category_id) : 'var(--box)'
          const guessed = ing.aisle_source === 'guess'
          return (
            <div
              key={ing._key}
              data-testid="ingredient-row"
              className={`pt-1.5 pb-2 pl-3.5 pr-1.5 rounded-[14px] bg-soft ${freshKeys.has(ing._key) ? 'animate-row-in' : ''}`}
            >
              <div className="flex items-center gap-1.5">
                {ing.unsure && (
                  <span
                    role="img"
                    aria-label="Check this line"
                    title="Check this line"
                    className="w-2 h-2 rounded-full flex-none bg-[var(--star)]"
                  />
                )}
                <input
                  type="text"
                  value={ing.name}
                  onChange={(e) => updateIngredient(index, 'name', e.target.value)}
                  onBlur={(e) => handleIngredientNameBlur(index, e.target.value)}
                  placeholder="Ingredient name"
                  aria-label="Ingredient name"
                  autoComplete="off"
                  autoFocus={freshKeys.has(ing._key) && index === 0 && !ing.name}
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
              {ing.unsure && ing.raw && (
                <p className="-mt-1 mb-1 pr-2 text-xs text-mute">From the page: {ing.raw}</p>
              )}
              <div className="flex items-center gap-2 pr-2">
                <input
                  type="text"
                  value={ing.amount}
                  onChange={(e) => updateIngredient(index, 'amount', e.target.value)}
                  aria-label="Ingredient quantity"
                  placeholder="Qty"
                  autoComplete="off"
                  className={`w-[128px] ${INPUT}`}
                />
                <span
                  aria-hidden
                  className="w-2 h-2 rounded-full flex-none transition-colors box-border"
                  style={guessed
                    ? { boxShadow: `inset 0 0 0 1.5px ${hue}` }
                    : { background: hue }}
                />
                <select
                  value={ing.category_id}
                  aria-label="Ingredient aisle"
                  title={guessed ? 'Aisle guessed from the ingredient name' : undefined}
                  onChange={(e) =>
                    updateIngredient(index, 'category_id', e.target.value ? Number(e.target.value) : '')
                  }
                  className={`flex-1 min-w-0 ${INPUT}`}
                >
                  <option value="">Aisle</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={ing.description ?? ''}
                onChange={(e) => updateIngredient(index, 'description', e.target.value)}
                aria-label="Ingredient note"
                placeholder="Note"
                autoComplete="off"
                className="w-full h-8 mt-1 pr-2 bg-transparent outline-none text-[13px] text-mute placeholder:text-box"
              />
            </div>
          )
        })}
      </div>

      {leftOut.length > 0 && (
        <div className="mt-2 px-3.5 py-3 rounded-[14px] shadow-[inset_0_0_0_1.5px_var(--line)]">
          <p className="text-[13px] text-mute">Left out, since most kitchens have them. Tap to add back:</p>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {leftOut.map((ing, index) => (
              <button
                key={ing._key}
                type="button"
                onClick={() => addBack(index)}
                aria-label={`Add back ${ing.name}`}
                className="h-8 pl-2 pr-3 rounded-full bg-soft flex items-center gap-1 text-sm font-semibold"
              >
                <PlusIcon size={12} strokeWidth={2.6} />
                {ing.name}
              </button>
            ))}
          </div>
        </div>
      )}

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

      {importing && (
        <ImportSheet
          initialUrl={importing.url}
          onDraft={takeImport}
          onClose={() => setImporting(null)}
        />
      )}
    </div>
  )
}
