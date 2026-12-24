# End-to-end tests

Browser tests for every user flow of the Groceries app, written with
[Playwright](https://playwright.dev). They are the safety net for the UI
redesign: the redesign is done when these still pass.

## Running

```bash
cd backend && npm install && cd ..
cd frontend && npm install && cd ..
cd e2e
npm install
npx playwright install chromium   # first time only
npm test                          # or: npm run test:ui to watch them run
```

Playwright starts its own backend on port 3199 with a throwaway database
(`e2e/.tmp/`) and a production build of the frontend on port 5199, so your
real list is never touched. Each test resets the database first, through a
reset endpoint that only exists when the backend runs with `E2E_RESET=true`.

Tests run at phone size (Pixel 7) in Chromium, one at a time.

## Keeping them working through a redesign

The tests find things the way a person (or a screen reader) would: by button
labels, form labels, headings and link names, never by CSS classes or layout.
A few icon-only buttons had no label, so they now have invisible
`aria-label`s. Keep these labels (and the `role="group"` with the aisle
name on each list section) in the new design and the tests will carry over:

The app calls categories "aisles" everywhere a person can see or hear; the
code, API and database still say `category`.

| Element | Accessible name |
| --- | --- |
| Tick button on an item | `Check <name>` / `Uncheck <name>` (with `aria-pressed`) |
| Delete in an item's edit sheet | `Delete item` |
| Drag handle on an item | `Reorder <name>` |
| List section for an aisle | group named `<aisle>`, header button with `aria-expanded` |
| Add item fields | `Item name`, `Quantity`, button `Add quantity` |
| Item edit sheet | `Item name`, `Quantity`, `Note`, aisle chips (radios named after each aisle, plus `idk` for no aisle) |
| Recipe editor delete | `Delete recipe` |
| Recipe editor | `Back to recipes`, `Recipe name`, `Ingredient name`, `Ingredient quantity`, `Ingredient aisle`, `Remove ingredient` |
| Settings aisles | `New aisle name`, `Aisle name`, `Reorder <name>`, `Delete <name>` |
| Theme buttons | `Light`, `Dark`, `System` with `aria-pressed` |
| Dinner count buttons | `3`, `4`, `5` with `aria-pressed` |
| Error toast close | `Dismiss error` |

Visible button text the tests also use: `Add`, `Save`, `Cancel`, `Clear N ticked`,
`New Recipe` (link label), `Add your first ingredient`, `Add ingredient`, `Added!`,
`On list` (takes a recipe off the list), `Suggest dinners`, `Swap <recipe>`,
`Remove <recipe>`, `Add another`, `Reshuffle all`, `Next`,
`Review ingredients`, `Back`, `Add N to the list`, `Go to the list`, and the nav
links `List`, `Recipes`, `Settings`. If the redesign renames one, update the
test in the same change.

## Flows covered

**Grocery list** (`list.spec.js`)
- Empty state
- Add an item with the button, with Enter, and with a quantity
- Unknown items go under idk (no aisle); learned items go to their aisle
- Sections follow the aisle order
- Tick off and untick; ticked items drop to the bottom of their section
- Edit an item's name, quantity and aisle; cancel an edit
- Delete an item (confirm and cancel)
- Clear all ticked items (confirm and cancel)
- Collapse and expand a section
- A repeated item lands next to the first one
- Drag to reorder items
- The list survives a reload

**Recipes** (`recipes.spec.js`)
- Empty state
- Create a recipe with ingredients (new ones go on top)
- Ingredient aisle suggested from what the app has learned
- Remove an ingredient
- Edit a recipe; leave with Back without saving
- An unsaved new recipe is kept when switching tabs
- Star a recipe as a regular dinner (card and editor)
- Add a recipe's ingredients to the list, then remove them
- Delete a recipe (confirm and cancel)

**What's for dinner? wizard** (`dinner.spec.js`)
- Open from Recipes, cancel back
- Full run: count, suggestions from regulars only, recurring step, review with
  merged ingredients and "already on the list", untick, add to list, done
  screen, items on the list with "for <recipe>" and "recurring"
- Swap, remove, add another (until none left), reshuffle
- No recurring items skips that step
- No regular recipes explains what to do
- Resume after a reload; Cancel throws progress away
- Recipes already on the list aren't suggested
- Start needs a connection

**Settings** (`settings.spec.js`)
- Light, dark and system themes; choice remembered
- Recurring items: empty hint, add with quantity and aisle, learned
  aisle, duplicate refused, edit, cancel edit, delete
- Aisles: default order, add, rename (list follows), Escape cancels,
  delete moves items to idk, drag to reorder (list follows)

**App** (`app.spec.js`)
- Bottom navigation, current tab marked, unknown address goes to the list
- Switching tabs slides the screens and leaves only the new one, at the top
- Two phones: an item added or ticked on one shows on the other live
- Offline: banner, add and tick offline, syncs to the server when back online
- A server error shows a message that can be dismissed
