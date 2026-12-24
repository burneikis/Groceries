import { act, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App';
import useStore from './store/useStore';

vi.mock('./components/GroceryList/GroceryListView', () => ({
  default: () => <p className="row">List screen</p>,
}));
vi.mock('./components/Recipes/RecipesView', () => ({ default: () => <p>Recipes screen</p> }));
vi.mock('./components/Recipes/RecipeEditorView', () => ({ default: () => <p>Editor screen</p> }));
vi.mock('./components/Settings/SettingsView', () => ({ default: () => <p>Settings screen</p> }));
vi.mock('./components/MealPlan/MealPlanWizard', () => ({ default: () => <p>Dinner screen</p> }));

let router;

function open(path) {
  router = createMemoryRouter([{ path: '*', element: <App /> }], { initialEntries: [path] });
  return render(<RouterProvider router={router} />);
}

const go = (to) => act(() => router.navigate(to));
const tap = (name) => act(async () => fireEvent.click(screen.getByRole('link', { name })));
// jsdom has no AnimationEvent, so React listens for the prefixed name there.
const endAnimation = (el) => fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true }));
const pane = (text) => screen.getByText(text).parentElement;
const shown = () => [...document.querySelectorAll('main > *')].map((el) => el.textContent);

let reducedMotion;

beforeEach(() => {
  reducedMotion = false;
  vi.stubGlobal('matchMedia', () => ({
    matches: reducedMotion,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal('scrollTo', vi.fn());
  const noop = () => () => {};
  useStore.setState({ initOfflineSupport: noop, initTheme: noop, initLiveUpdates: noop });
});

describe('Switching tabs', () => {
  it('slides right to a later tab, with the old screen out of reach', async () => {
    open('/');
    const list = screen.getByText('List screen');
    await tap('Settings');

    expect(shown()).toEqual(['List screen', 'Settings screen']);
    // The same element, not a fresh copy.
    expect(screen.getByText('List screen')).toBe(list);
    expect(pane('List screen')).toHaveClass('animate-tab-out-right');
    expect(pane('List screen')).toHaveAttribute('inert');
    expect(pane('List screen')).toHaveAttribute('aria-hidden', 'true');
    expect(pane('Settings screen')).toHaveClass('animate-tab-in-right');
    expect(pane('Settings screen')).not.toHaveAttribute('inert');
    expect(pane('Settings screen')).not.toHaveAttribute('aria-hidden');
  });

  it('slides left to an earlier tab', async () => {
    open('/settings');
    await tap('Recipes');

    expect(pane('Settings screen')).toHaveClass('animate-tab-out-left');
    expect(pane('Recipes screen')).toHaveClass('animate-tab-in-left');
  });

  it('follows the tab order on back and forward', async () => {
    open('/');
    await tap('Recipes');
    endAnimation(pane('Recipes screen'));

    await go(-1);
    expect(pane('List screen')).toHaveClass('animate-tab-in-left');
    endAnimation(pane('List screen'));

    await go(1);
    expect(pane('Recipes screen')).toHaveClass('animate-tab-in-right');
  });

  it('keeps the old screen where it was scrolled to', async () => {
    open('/');
    vi.stubGlobal('scrollY', 240);
    await tap('Recipes');

    expect(pane('List screen').scrollTop).toBe(240);
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it('removes the old screen when the slide ends, not when something inside animates', async () => {
    open('/recipes');
    await tap('List');

    endAnimation(screen.getByText('List screen'));
    expect(shown()).toEqual(['Recipes screen', 'List screen']);

    endAnimation(pane('List screen'));
    expect(shown()).toEqual(['List screen']);
    // Unchanged, so no second animation starts.
    expect(pane('List screen')).toHaveClass('animate-tab-in-left');
  });

  it('goes straight to the latest tab on rapid taps', async () => {
    open('/');
    await tap('Recipes');
    await tap('Settings');
    expect(shown()).toEqual(['Recipes screen', 'Settings screen']);

    await tap('Recipes');
    expect(shown()).toEqual(['Settings screen', 'Recipes screen']);
    expect(pane('Recipes screen')).toHaveClass('animate-tab-in-left');

    endAnimation(pane('Recipes screen'));
    expect(shown()).toEqual(['Recipes screen']);
  });

  it('does not slide with reduced motion', async () => {
    reducedMotion = true;
    open('/');
    await tap('Settings');

    expect(shown()).toEqual(['Settings screen']);
    expect(pane('Settings screen')).toHaveClass('animate-screen-in');
  });
});

describe('Other screens', () => {
  it('rises in on first load', () => {
    open('/recipes');
    expect(pane('Recipes screen')).toHaveClass('animate-screen-in');
  });

  it.each([
    ['/recipes', '/recipes/new', 'Editor screen', 'animate-push-in'],
    ['/recipes/new', '/recipes', 'Recipes screen', 'animate-screen-in'],
    ['/recipes/3', '/settings', 'Settings screen', 'animate-screen-in'],
    ['/', '/dinner', 'Dinner screen', 'animate-screen-in'],
    ['/dinner', '/', 'List screen', 'animate-screen-in'],
  ])('%s to %s keeps its own animation', async (from, to, text, animation) => {
    open(from);
    await go(to);

    expect(shown()).toEqual([text]);
    expect(pane(text)).toHaveClass(animation);
  });

  it('drops the old tab when a deeper screen opens mid-slide', async () => {
    open('/');
    await tap('Recipes');
    await go('/recipes/new');

    expect(shown()).toEqual(['Editor screen']);
  });
});
