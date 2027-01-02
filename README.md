# Grocery List PWA

A full-stack Progressive Web App for managing shared grocery lists with offline support, recipe management, and smart auto-categorization.

## Features

- **Shared Grocery Lists**: Manage items across devices with real-time sync
- **Smart Categorization**: Learns from your usage to auto-categorize items
- **Shop Order**: Learns the order you tick things off in the shop and adds new items in that order
- **Recipe Management**: Store recipes and add ingredients to your list in one tap
- **Recipe Import**: Paste a recipe link (or the ingredient text) and the editor opens filled in: names, amounts, notes, servings and guessed aisles, ready to review before saving. On iPhone, a Shortcut adds it to Safari's share sheet ([setup](docs/recipe-import-shortcut.md))
- **"What's for dinner?" Wizard**: Weekly dinner plan drawn from your regular recipes, favouring ones you have not cooked recently
- **Recurring Items**: Configure regulars like milk and bread in Settings; the dinner wizard offers them as a tick list and marks them "recurring" on the list
- **Offline First**: Works without internet connection using IndexedDB
- **PWA**: Install on mobile and desktop devices
- **Drag & Drop**: Reorder categories and items
- **Custom Themes**: Multiple color themes to choose from

## Tech Stack

### Frontend
- React 19 with React Router
- Vite for build tooling
- Tailwind CSS for styling
- Zustand for state management
- Workbox for service worker & offline support
- IndexedDB (via idb) for local storage
- dnd-kit for drag and drop

### Backend
- Node.js + Express
- SQLite with better-sqlite3
- RESTful API
- CORS enabled

## Quick Start

### Prerequisites
- Node.js 18 or higher
- npm

### Development

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd Groceries
   ```

2. **Start the backend**
   ```bash
   cd backend
   npm install
   npm run dev
   ```
   Backend will run on http://localhost:3000

3. **Start the frontend** (in a new terminal)
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Frontend will run on http://localhost:5173

4. **Open your browser**
   Navigate to http://localhost:5173

### Production Deployment

Use the included deployment script:

```bash
./deploy.sh
```

This will:
1. Install backend dependencies (production only)
2. Install frontend dependencies
3. Build the frontend
4. Copy the build to `backend/public/`

Then start the server:

```bash
cd backend
NODE_ENV=production npm start
```

Or with PM2:

```bash
cd backend
pm2 start ecosystem.config.cjs
```

The app will be available at http://localhost:3000

## Command Line (for people and AI agents)

`groceries` is a small command-line tool for everything the app does: the list,
recipes, the dinner plan and recurring items. It calls the running server's API,
so changes show up live in every open app. It never touches the database file.

```bash
# Inside the Docker container (talks to localhost:3000)
docker exec groceries groceries list
docker exec groceries groceries add milk "sourdough bread" --category bakery

# From anywhere that can reach the server, e.g. over Tailscale
cd backend && npm link            # or run ./backend/bin/groceries.js directly
export GROCERIES_URL=http://groceries.lan:3000
groceries tick milk
groceries dinners plan pancakes tacos --skip eggs --recurring milk
groceries recipe to-list pancakes --json
groceries recipe edit pancakes -i "flour=3 cups" -i "milk=300ml@dairy" --remove-ingredient sugar
groceries categories move bakery 1
groceries recipe import https://example.com/chicken-laksa        # shows what it read
groceries recipe import https://example.com/chicken-laksa --yes  # saves it
pbpaste | groceries recipe import - --name "Laksa" --yes        # from copied text
```

### Backup and restore

`groceries export` writes everything (list, categories, recipes, recurring items,
dinner history and learned categories) as one JSON file, and `groceries import`
puts it back. An agent can save the state before making changes and undo them:

```bash
groceries export before.json          # or: groceries export > before.json
# ... changes ...
groceries import before.json          # or: cat before.json | groceries import
groceries import before.json --dry-run  # only check the file
```

The restore runs on the server in one transaction (a bad file changes nothing)
and open apps update straight away. Before replacing anything, `import` saves the
current state to a temp file and prints its path, so an import can be undone too.
The same backup is available over HTTP: `GET /api/state` and `PUT /api/state`
(add `?dry_run=true` to only check it).

Items, recipes and categories can be named (case and plurals don't matter) or
given by id. Adding an item that is already on the list is skipped, so an agent
can safely retry. `--json` prints machine-readable output, and `groceries --help`
lists every command. Exit codes: 0 success, 1 server or network error, 2 usage
error or no match.

The API has no authentication, so keep the server reachable only on your own
network or tailnet.

## Database backups

Everything lives in one SQLite file (`data/grocery.db`), so the server keeps
copies of it by itself. No setup is needed.

- **When:** 5 seconds after the server starts, then every 24 hours. A backup is
  skipped if nothing has changed since the newest one, so the copies kept are
  always different versions.
- **Where:** `data/backups/` next to the database. With Docker that is
  `./data/backups/` on the host, because `./data` is mounted into the container.
- **How many:** the newest 14 are kept; older ones are deleted.
- **How:** SQLite's online backup, so each copy is consistent even while the app
  is writing. (Copying `grocery.db` with `cp` while the server runs can miss the
  latest changes, which may still be in `grocery.db-wal`.) Each copy is checked
  with `PRAGMA quick_check` and is one self-contained `.db` file you can open
  with `sqlite3`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `BACKUP_DIR` | `backups` next to the database | Where backups go |
| `BACKUP_INTERVAL_HOURS` | `24` | How often; `0` turns automatic backups off |
| `BACKUP_KEEP` | `14` | How many to keep |

A failed backup is logged (`Backup failed: ...`) and the app carries on.

### Restore while the app runs

```bash
docker exec groceries groceries backups                    # list them, newest first
docker exec groceries groceries backups restore latest --dry-run   # only check it
docker exec groceries groceries backups restore grocery-2026-12-24T03-00-00-000Z.db
docker exec groceries groceries backups now                # make one now
```

`restore` first saves the current database as a `...-before-restore.db` backup
(so a wrong restore can be undone by restoring that one), then replaces
everything in one transaction. Open apps update straight away. The same is
available over HTTP: `GET /api/backups`, `POST /api/backups`, and
`POST /api/backups/<name|latest>/restore[?dry_run=true]`.

### Restore by hand (server stopped)

If the server won't start, put a backup file back directly:

```bash
docker compose stop groceries
mv data/grocery.db data/grocery.db.broken
rm -f data/grocery.db-wal data/grocery.db-shm   # must go, or SQLite replays them onto the backup
cp data/backups/grocery-2026-12-24T03-00-00-000Z.db data/grocery.db
docker compose start groceries
```

### Keeping a copy somewhere else

`data/backups/` is on the same disk as the database. It protects against
mistakes (a cleared list, a bad import) and a damaged database file, but not
against losing the machine or its disk. For that, copy `data/backups/` to
another machine or a storage service.

## Project Structure

```
Groceries/
├── backend/                 # Express API server
│   ├── src/
│   │   ├── db/             # Database setup and schema
│   │   ├── routes/         # API endpoints
│   │   ├── services/       # Business logic
│   │   └── server.js       # Main server file
│   ├── data/               # SQLite database (created on first run)
│   └── public/             # Frontend build (after deploy)
├── frontend/               # React PWA
│   ├── src/
│   │   ├── components/     # React components
│   │   ├── services/       # API client and offline sync
│   │   ├── stores/         # Zustand state stores
│   │   └── App.jsx         # Main app component
│   └── public/             # Static assets and PWA manifests
└── deploy.sh               # Production deployment script
```

## API Endpoints

### Health Check
- `GET /health` - Server health status

### Categories
- `GET /api/categories` - Get all categories (ordered by sort_order)
- `POST /api/categories` - Create new category
- `PUT /api/categories/reorder` - Update sort_order for categories
- `PUT /api/categories/:id` - Update category name
- `DELETE /api/categories/:id` - Delete category (fails if category has items)

### Items
- `GET /api/items` - Get all items with category information
- `POST /api/items` - Create new item (with auto-categorization)
- `PUT /api/items/:id` - Update item
- `PATCH /api/items/:id/check` - Toggle checked status
- `DELETE /api/items/checked` - Delete all checked items
- `DELETE /api/items/:id` - Delete a single item

### Recipes
- `GET /api/recipes` - Get all recipes
- `GET /api/recipes/:id` - Get recipe with ingredients
- `POST /api/recipes` - Create recipe with ingredients
- `PUT /api/recipes/:id` - Update recipe and ingredients
- `DELETE /api/recipes/:id` - Delete recipe
- `PATCH /api/recipes/:id/regular` - Mark/unmark a recipe as a weekly regular
- `POST /api/recipes/:id/add-to-list` - Add all recipe ingredients to grocery list
- `DELETE /api/recipes/:id/remove-from-list` - Remove a recipe's items from the list
- `POST /api/recipes/import/preview` - Read a recipe from `{ url }` or `{ text, name }` and return a draft for review; saves nothing. Failures are 422 with a `code` (`blocked`, `no_recipe`, `timeout`, `private_address`, ...)

### Recipe imports waiting for review (iPhone share sheet)
- `GET /api/recipe-imports` - Imports sent by the Shortcut, oldest first
- `POST /api/recipe-imports` - `{ url, title?, ld_json?, text? }`; see [the Shortcut setup](docs/recipe-import-shortcut.md)
- `DELETE /api/recipe-imports/:id` - Remove one once it is saved or thrown away

### Meal plan
- `GET /api/mealplan/suggestions?count=4` - Suggested dinners plus the full pool of regulars
- `POST /api/mealplan/confirm` - Add the chosen dinners' ingredients (and any `recurringItemIds`) to the list and record the plan

### Backup
- `GET /api/backups` - Database backups the server has made, newest first
- `POST /api/backups` - Make a backup now
- `POST /api/backups/:name/restore` - Restore a backup (`latest` works as a name; `?dry_run=true` only checks it)
- `GET /api/state` - The whole database as one JSON backup
- `PUT /api/state` - Replace everything with a backup in one transaction (`?dry_run=true` only checks it)

### Recurring items
- `GET /api/recurring` - All recurring items, in category order then by name
- `POST /api/recurring` - Create a recurring item (name must be unique, ignoring case and plurals)
- `PUT /api/recurring/:id` - Update a recurring item
- `DELETE /api/recurring/:id` - Delete a recurring item

## Sync on a patchy connection

The app is built to be used in a shop where the signal comes and goes.

- **Every change is saved on the phone first.** It goes into a queue in IndexedDB before it is sent, and leaves the queue only once the server has answered. A change survives the app being closed, reloaded or suspended by iOS mid-request.
- **Changes go out in the order they were made.** While anything is waiting, new changes wait behind it.
- **Retries are safe.** Every write carries a `changeId`. The server keeps the answer to each `changeId` for 7 days (`processed_changes` table) and answers a repeat with the stored answer (header `Idempotent-Replay: true`) instead of writing again. So when a request reached the server but the answer was lost, the retry does not add a second item. Any client that writes must use a new `changeId` for each write.
- **Slow counts as offline.** Requests give up after 10 seconds. A shop Wi-Fi login page, or a 502/503/504 from the proxy, also counts as "not reached" and the change is retried.
- **The queue keeps retrying**, with growing waits up to 30 seconds, and at once when the phone comes online or the app comes back to the front.
- **The live stream is watched.** The server sends a `ping` event every 20 seconds. If none arrives for 45 seconds, or the app was in the background for more than 5 seconds, or the phone comes back online, the app opens a new stream and fetches everything, so changes made on other phones meanwhile show up.
- **Edits merge by field.** An item edit carries `base`, the item as it was before the edit. Fields the edit did not change keep the server's current value, so an old offline edit of the amount does not undo another phone's newer change of the aisle.
- The service worker caches only the app itself, never API answers.

## Environment Variables

### Backend (.env)
```
PORT=3000
DATABASE_PATH=./data/grocery.db
NODE_ENV=development
# Optional, see "Database backups"
BACKUP_DIR=./data/backups
BACKUP_INTERVAL_HOURS=24
BACKUP_KEEP=14
# Test only: lets recipe import fetch pages on this machine or network.
# Leave unset in real use, so a pasted link can't reach your router or other services.
# RECIPE_IMPORT_ALLOW_PRIVATE=true
```

### Frontend
Update `frontend/src/services/api.js` to point to your backend URL in production.

## Default Categories

The app comes pre-configured with:
1. Fruit & Vegetables
2. Meat & Seafood
3. Bakery
4. Pantry
5. Beverages
6. Snacks
7. Household Items
8. Dairy & Eggs
9. Frozen Foods
10. Other

## Smart Auto-Categorization

The system learns from your behavior to automatically categorize items:
- When you assign an item to a category, the mapping is stored
- Next time you add the same item, it's automatically assigned to the previously used category
- Usage count is tracked to prioritize frequently used mappings
- Works across all items to build your personal categorization preferences
- Picking an aisle for a recipe ingredient teaches it too
- Imported recipes use the same history, also for wordier names ("red onion" takes onion's aisle), then fall back to a built-in word list for the default aisle names; guesses show an outlined aisle dot until you confirm them

## Shop Order

New items (typed, from a recipe or from the dinner wizard) are slotted into their aisle in the order you usually pick things up:
- Every tick is logged with the time it was made, even if the phone was offline
- Only real shops count: at least 5 minutes long, with ticks at 5 or more separate moments. A trip ends at "Clear ticked" or after 30 minutes without a tick. Ticking everything off at home is ignored
- The newest shop wins for the items it included; other items keep their place
- An item never bought before goes after the most similar one ("baby cos lettuce" after "cos lettuce"), or last in its aisle
- Items already on the list never move, so you can still drag them

The rules are in `backend/src/services/shopOrder.js`.

## Database

The backend uses SQLite with the following tables:
- **categories** - Grocery categories with custom ordering
- **items** - Grocery list items with metadata
- **recipes** - Recipe names, regular-dinner flag and plan recency
- **recipe_ingredients** - Ingredients for each recipe
- **recipe_plan_history** - Log of dinners picked in the wizard
- **recurring_items** - Recurring items offered in the dinner wizard
- **item_category_mappings** - Learning table for auto-categorization
- **tick_log** - When items were ticked and cleared, for the shop order

The database is automatically initialized on first run with foreign key constraints enabled. All queries use prepared statements for SQL injection prevention.

## Testing the API

Test endpoints using curl:

```bash
# Health check
curl http://localhost:3000/health

# Get all categories
curl http://localhost:3000/api/categories

# Create a new item
curl -X POST http://localhost:3000/api/items \
  -H "Content-Type: application/json" \
  -d '{"name": "Milk", "amount": "2L", "category_id": 8}'

# Get all items
curl http://localhost:3000/api/items
```

## Important Notes

- Database is automatically initialized on first run
- Foreign key constraints are enabled
- All API responses are JSON
- CORS is enabled for all origins (configure for production)
- SQL injection prevention via prepared statements

## License

ISC
