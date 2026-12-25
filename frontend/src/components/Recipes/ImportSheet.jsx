import { useEffect, useRef, useState } from 'react'
import Sheet from '../ui/Sheet'
import { Spinner } from '../LoadingSpinner'
import { recipesApi, NetworkError } from '../../services/api'
import { IMPORT_PROBLEMS, PASTE_INSTEAD } from '../../utils/recipeImport'

const FIELD = 'w-full min-w-0 px-3 rounded-[12px] bg-soft outline-none text-[15px] focus:shadow-[inset_0_0_0_1.5px_var(--ink)]'
const PRIMARY = 'relative w-full h-12 mt-3 rounded-full bg-ink text-bg text-[15px] font-semibold disabled:opacity-30'
const QUIET_LINK = 'w-full h-11 mt-1 text-[15px] font-semibold'

const canPaste = () => typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function'

/** The problem code for a failed preview request. */
function problemOf(error) {
  if (error instanceof NetworkError) return error.reason === 'timeout' ? 'timeout' : 'offline'
  return error?.data?.code ?? 'fetch_failed'
}

/**
 * Bottom sheet for importing a recipe: a link, or pasted ingredient text.
 * Nothing is saved here; the result goes to the editor for review.
 *
 * @param {object} props
 * @param {string} [props.initialUrl] - start with this link and read it at once
 * @param {(preview: object) => void} props.onDraft
 * @param {() => void} props.onClose
 */
export default function ImportSheet({ initialUrl = '', onDraft, onClose }) {
  const [mode, setMode] = useState('link')
  const [url, setUrl] = useState(initialUrl)
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState(null)
  const [choices, setChoices] = useState([])
  const started = useRef(false)

  const read = async (body) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setProblem('offline')
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const preview = await recipesApi.previewImport(body)
      if (body.url && body.choice === undefined && preview.choices?.length > 1) {
        setChoices(preview.choices)
        setBusy(false)
        return
      }
      onDraft(preview)
    } catch (error) {
      const code = problemOf(error)
      setProblem(code)
      if (body.url && PASTE_INSTEAD.has(code)) {
        setMode('text')
        if (error?.data?.title) setName((current) => current || error.data.title)
      }
      setBusy(false)
    }
  }

  const readLink = () => {
    setChoices([])
    read({ url: url.trim() })
  }

  useEffect(() => {
    if (initialUrl && !started.current) {
      started.current = true
      read({ url: initialUrl.trim() })
    }
    // Runs once for a link handed over from the name field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const paste = async () => {
    try {
      const value = (await navigator.clipboard.readText()).trim()
      if (value) setUrl(value)
    } catch {
      // The person declined, or the browser has nothing to give.
    }
  }

  return (
    <Sheet label="Import a recipe" onClose={onClose}>
      <h2 className="font-display text-2xl font-semibold tracking-[-0.02em]">Import a recipe</h2>

      {problem && (
        <p role="alert" className="mt-2 text-sm text-mute">
          {IMPORT_PROBLEMS[problem] ?? IMPORT_PROBLEMS.fetch_failed}
        </p>
      )}

      {mode === 'link' ? (
        <>
          <div className="flex gap-2 mt-3">
            <input
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && url.trim()) readLink()
              }}
              placeholder="Recipe link"
              aria-label="Recipe link"
              autoComplete="off"
              autoCapitalize="off"
              className={`${FIELD} h-12 flex-1`}
            />
            {canPaste() && (
              <button
                type="button"
                onClick={paste}
                className="h-12 px-4 rounded-[12px] shadow-[inset_0_0_0_1.5px_var(--line)] text-[15px] font-semibold"
              >
                Paste
              </button>
            )}
          </div>

          {choices.length > 0 ? (
            <div className="mt-3">
              <p className="text-sm text-mute">This page has {choices.length} recipes. Which one?</p>
              <div className="flex flex-col gap-2 mt-2">
                {choices.map((choice) => (
                  <button
                    key={choice.index}
                    type="button"
                    disabled={busy}
                    onClick={() => read({ url: url.trim(), choice: choice.index })}
                    className="h-12 px-4 rounded-[14px] bg-soft text-left text-[15px] font-semibold disabled:opacity-50"
                  >
                    {choice.name}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <button type="button" onClick={readLink} disabled={busy || !url.trim()} className={PRIMARY}>
              <span className={busy ? 'invisible' : ''}>Read the recipe</span>
              {busy && (
                <span className="absolute inset-0 flex items-center justify-center" role="status" aria-label="Reading the recipe">
                  <Spinner size={16} />
                </span>
              )}
            </button>
          )}

          <button type="button" onClick={() => { setMode('text'); setProblem(null) }} className={QUIET_LINK}>
            or paste the ingredient list
          </button>
        </>
      ) : (
        <>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Recipe name"
            aria-label="Name for the pasted recipe"
            autoComplete="off"
            className={`${FIELD} h-12 mt-3`}
          />
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'Paste the ingredients, one per line\n2 tbsp olive oil\n1 onion, chopped'}
            aria-label="Ingredient list"
            rows={8}
            className={`${FIELD} mt-2 py-2.5 leading-snug resize-none`}
          />
          <button
            type="button"
            onClick={() => read({ text, name: name.trim(), url: url.trim() || undefined })}
            disabled={busy || !text.trim()}
            className={PRIMARY}
          >
            <span className={busy ? 'invisible' : ''}>Read the ingredients</span>
            {busy && (
              <span className="absolute inset-0 flex items-center justify-center" role="status" aria-label="Reading the ingredients">
                <Spinner size={16} />
              </span>
            )}
          </button>
          <button type="button" onClick={() => { setMode('link'); setProblem(null) }} className={QUIET_LINK}>
            or import from a link
          </button>
        </>
      )}

      <p className="mt-1 text-center text-xs text-mute">Nothing is saved until you press Save.</p>
    </Sheet>
  )
}
