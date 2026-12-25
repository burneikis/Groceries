import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RecipesView from './RecipesView'
import useStore from '../../store/useStore'

const entry = {
  id: 9,
  name: 'Chicken Laksa',
  draft: {
    name: 'Chicken Laksa',
    source_url: 'https://www.example.com/laksa',
    servings: 4,
    ingredients: [{ name: 'Garlic', amount: '3 cloves', description: 'chopped', category_id: 1 }],
    left_out: [],
  },
  duplicate: null,
  same_name: null,
}

let discardRecipeImport

const renderView = () => render(
  <MemoryRouter initialEntries={['/recipes']}>
    <Routes>
      <Route path="/recipes" element={<RecipesView />} />
      <Route path="/recipes/new" element={<p>Editor</p>} />
    </Routes>
  </MemoryRouter>
)

beforeEach(() => {
  sessionStorage.clear()
  discardRecipeImport = vi.fn()
  useStore.setState({
    recipes: [],
    items: [],
    loading: { recipes: false },
    fetchRecipes: vi.fn(),
    fetchItems: vi.fn(),
    fetchRecipeImports: vi.fn(),
    discardRecipeImport,
    recipeImports: [entry],
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
})

describe('recipes waiting for review', () => {
  it('lists them and opens one in the editor', async () => {
    const user = userEvent.setup()
    renderView()
    expect(screen.getByText('1 recipe to review')).toBeInTheDocument()
    expect(screen.getByText('from example.com')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Review' }))
    expect(await screen.findByText('Editor')).toBeInTheDocument()
    const draft = JSON.parse(sessionStorage.getItem('recipe_draft_new'))
    expect(draft).toMatchObject({ name: 'Chicken Laksa', import_id: 9, servings: 4 })
    expect(draft.ingredients[0]).toMatchObject({ name: 'Garlic', description: 'chopped' })
  })

  it('throws one away after asking', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const user = userEvent.setup()
    renderView()
    await user.click(screen.getByRole('button', { name: 'Throw away Chicken Laksa' }))
    expect(discardRecipeImport).toHaveBeenCalledWith(9)
  })

  it('shows nothing when none are waiting', () => {
    useStore.setState({ recipeImports: [] })
    renderView()
    expect(screen.queryByText(/to review/)).not.toBeInTheDocument()
  })
})
