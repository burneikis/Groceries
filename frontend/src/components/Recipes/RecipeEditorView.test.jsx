import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RecipeEditorView from './RecipeEditorView'
import useStore from '../../store/useStore'
import { ApiError, recipeImportsApi, recipesApi } from '../../services/api'

const categories = [
  { id: 1, name: 'Fruit & Vegetables', sort_order: 1 },
  { id: 4, name: 'Pantry', sort_order: 4 },
]

const preview = {
  draft: {
    name: 'Chicken Laksa',
    source_url: 'https://example.com/laksa',
    servings: 4,
    yield_text: '4 servings',
    ingredients: [
      { raw: '1/2 cup laksa paste', name: 'Laksa paste', amount: '½ cup', description: '', category_id: 4, aisle_source: 'guess', unsure: false },
      { raw: '3 garlic cloves, finely chopped', name: 'Garlic', amount: '3 cloves', description: 'finely chopped', category_id: 1, aisle_source: 'learned', unsure: false },
      { raw: 'noodles 2 3', name: 'Noodles 2 3', amount: '', description: '', category_id: null, aisle_source: null, unsure: true },
    ],
    left_out: [{ raw: 'Salt', name: 'Salt', amount: '1 tsp', description: '', category_id: 4, aisle_source: 'guess', unsure: false }],
  },
  choices: [],
  duplicate: null,
  same_name: null,
}

let createRecipe

const renderEditor = (path = '/recipes/new') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/recipes/new" element={<RecipeEditorView />} />
        <Route path="/recipes/:id" element={<RecipeEditorView />} />
        <Route path="/recipes" element={<p>Recipes list</p>} />
      </Routes>
    </MemoryRouter>
  )

const openImport = async (user) => {
  await user.click(screen.getByRole('button', { name: 'Import from a link' }))
  const sheet = screen.getByRole('dialog', { name: 'Import a recipe' })
  await user.type(within(sheet).getByLabelText('Recipe link'), 'https://example.com/laksa')
  await user.click(within(sheet).getByRole('button', { name: 'Read the recipe' }))
}

beforeEach(() => {
  sessionStorage.clear()
  createRecipe = vi.fn().mockResolvedValue({ id: 7 })
  useStore.setState({
    categories,
    fetchCategories: vi.fn(),
    createRecipe,
    updateRecipe: vi.fn(),
    deleteRecipe: vi.fn(),
  })
  vi.spyOn(recipesApi, 'previewImport').mockResolvedValue(preview)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
})

describe('importing a recipe from a link', () => {
  it('fills the editor for review and saves only on Save', async () => {
    const user = userEvent.setup()
    renderEditor()
    await openImport(user)

    expect(recipesApi.previewImport).toHaveBeenCalledWith({ url: 'https://example.com/laksa' })
    expect(await screen.findByDisplayValue('Chicken Laksa')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('example.com', { exact: false })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', 'https://example.com/laksa')
    expect(screen.getByText('Serves 4')).toBeInTheDocument()
    expect(screen.getAllByTestId('ingredient-row')).toHaveLength(3)
    expect(screen.getByDisplayValue('finely chopped')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Check this line' })).toBeInTheDocument()
    expect(screen.getByText('From the page: noodles 2 3')).toBeInTheDocument()
    expect(createRecipe).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(createRecipe).toHaveBeenCalled())
    expect(createRecipe.mock.calls[0][0]).toEqual({
      name: 'Chicken Laksa',
      is_regular: false,
      source_url: 'https://example.com/laksa',
      servings: 4,
      ingredients: [
        { name: 'Laksa paste', amount: '½ cup', description: null, category_id: 4, position: 0 },
        { name: 'Garlic', amount: '3 cloves', description: 'finely chopped', category_id: 1, position: 1 },
        { name: 'Noodles 2 3', amount: null, description: null, category_id: null, position: 2 },
      ],
    })
    expect(await screen.findByText('Recipes list')).toBeInTheDocument()
  })

  it('rescales amounts with the serves stepper', async () => {
    const user = userEvent.setup()
    renderEditor()
    await openImport(user)
    await screen.findByDisplayValue('Chicken Laksa')

    await user.click(screen.getByRole('button', { name: 'More servings' }))
    await user.click(screen.getByRole('button', { name: 'More servings' }))
    await user.click(screen.getByRole('button', { name: 'More servings' }))
    await user.click(screen.getByRole('button', { name: 'More servings' }))
    expect(screen.getByText('Serves 8')).toBeInTheDocument()
    expect(screen.getByDisplayValue('1 cup')).toBeInTheDocument()
    expect(screen.getByDisplayValue('6 cloves')).toBeInTheDocument()
  })

  it('leaves staples out until added back', async () => {
    const user = userEvent.setup()
    renderEditor()
    await openImport(user)
    await screen.findByDisplayValue('Chicken Laksa')

    expect(screen.queryByDisplayValue('Salt')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add back Salt' }))
    expect(screen.getByDisplayValue('Salt')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add back Salt' })).not.toBeInTheDocument()
  })

  it('offers the paste box when the site refuses', async () => {
    recipesApi.previewImport
      .mockRejectedValueOnce(new ApiError(422, 'blocked', { code: 'blocked', error: 'blocked' }))
      .mockResolvedValueOnce({ ...preview, draft: { ...preview.draft, name: 'Pasted', servings: null } })
    const user = userEvent.setup()
    renderEditor()
    await openImport(user)

    const sheet = screen.getByRole('dialog', { name: 'Import a recipe' })
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('doesn’t let the app read it')
    await user.type(within(sheet).getByLabelText('Ingredient list'), '2 eggs')
    await user.click(within(sheet).getByRole('button', { name: 'Read the ingredients' }))
    expect(recipesApi.previewImport).toHaveBeenLastCalledWith({ text: '2 eggs', name: '', url: 'https://example.com/laksa' })
    expect(await screen.findByDisplayValue('Pasted')).toBeInTheDocument()
  })

  it('says when importing needs a connection', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const user = userEvent.setup()
    renderEditor()
    await openImport(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Importing needs a connection.')
    expect(recipesApi.previewImport).not.toHaveBeenCalled()
  })

  it('offers to import a link pasted into the name', async () => {
    const user = userEvent.setup()
    renderEditor()
    await user.type(screen.getByLabelText('Recipe name'), 'https://example.com/laksa')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Import the recipe from this link' }))
    expect(await screen.findByDisplayValue('Chicken Laksa')).toBeInTheDocument()
  })

  it('points out a link imported before', async () => {
    recipesApi.previewImport.mockResolvedValue({
      ...preview, duplicate: { id: 3, name: 'My laksa', created_at: '2026-12-03 10:00:00' },
    })
    const user = userEvent.setup()
    renderEditor()
    await openImport(user)
    expect(await screen.findByText(/You imported this on .* as/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Import again' }))
    expect(screen.queryByText(/You imported this/)).not.toBeInTheDocument()
  })

  it('removes a share-sheet import once it is saved', async () => {
    const remove = vi.spyOn(recipeImportsApi, 'remove').mockResolvedValue(null)
    sessionStorage.setItem('recipe_draft_new', JSON.stringify({ name: 'From Safari', import_id: 12, ingredients: [] }))
    const user = userEvent.setup()
    renderEditor()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith(12))
  })
})

describe('editing a recipe', () => {
  it('keeps ingredient notes, the link and servings', async () => {
    const updateRecipe = vi.fn().mockResolvedValue({})
    useStore.setState({ updateRecipe })
    vi.spyOn(recipesApi, 'getById').mockResolvedValue({
      id: 5,
      name: 'Soup',
      is_regular: 0,
      source_url: 'https://example.com/soup',
      servings: 2,
      ingredients: [{ id: 1, name: 'Onion', amount: '1', description: 'diced', category_id: 1 }],
    })
    const user = userEvent.setup()
    renderEditor('/recipes/5')
    expect(await screen.findByDisplayValue('diced')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(updateRecipe).toHaveBeenCalled())
    expect(updateRecipe.mock.calls[0][1]).toMatchObject({
      source_url: 'https://example.com/soup',
      servings: 2,
      ingredients: [{ name: 'Onion', amount: '1', description: 'diced', category_id: 1, position: 0 }],
    })
  })
})
