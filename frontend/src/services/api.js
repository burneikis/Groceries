const API_BASE = '/api';

/**
 * Give up on a request after this long. On one bar of signal a request can
 * hang for a minute or more before the phone reports a failure; treating a
 * slow request as "offline" keeps the app responsive and lets the change go
 * through the sync queue instead. Writes carry a changeId, so if the slow
 * request did reach the server, the retry is answered without writing twice.
 */
export const REQUEST_TIMEOUT_MS = 10000;

/**
 * Statuses that say "the server could not be reached right now" rather than
 * "this change is wrong": a proxy with the app restarting behind it (502,
 * 503, 504), a timeout (408) or rate limiting (429). Retrying later is right.
 */
const TRANSIENT_STATUSES = new Set([408, 425, 429, 502, 503, 504]);

/**
 * The request did not get a usable answer from our server: offline, DNS,
 * connection dropped, too slow, a shop Wi-Fi login page, or a proxy saying
 * the server is down. The change may or may not have reached the server.
 */
export class NetworkError extends Error {
  constructor(cause, reason = 'network') {
    super('Network request failed');
    this.name = 'NetworkError';
    this.cause = cause;
    this.reason = reason;
  }
}

/** The server responded, but with an error status. */
export class ApiError extends Error {
  constructor(status, message, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    /** The error body, e.g. `{ code }` from a recipe import. */
    this.data = data;
  }

  /** 4xx responses will never succeed on replay, so queued entries can be dropped. */
  get isPermanent() {
    return this.status >= 400 && this.status < 500 && !TRANSIENT_STATUSES.has(this.status);
  }
}

const isJson = (res) => /\bjson\b/i.test(res.headers.get('content-type') ?? '');

async function request(path, { headers, timeout = REQUEST_TIMEOUT_MS, ...options } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);

  let res;
  let data = null;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      // Our own IndexedDB copy is the offline cache; never let the browser
      // answer from an old HTTP cache entry and pass it off as fresh.
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...headers },
    });

    if (TRANSIENT_STATUSES.has(res.status)) {
      throw new NetworkError(new Error(`HTTP ${res.status}`), 'unavailable');
    }

    if (res.status === 204) return null;

    if (!isJson(res)) {
      // A captive portal or a proxy error page, not our API. Treat it as
      // unreachable so the change is queued instead of taken as a success.
      throw new NetworkError(new Error(`Unexpected ${res.headers.get('content-type') || 'response'}`), 'not-our-server');
    }

    // Reading the body can also stall or break on a bad connection.
    data = await res.json().catch((error) => {
      if (res.ok) throw new NetworkError(error, 'body');
      return null;
    });
  } catch (error) {
    if (error instanceof NetworkError) throw error;
    throw new NetworkError(error, timedOut ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `Request failed: ${res.status}`, data);
  }

  return data;
}

// Categories
export const categoriesApi = {
  getAll: () => request('/categories'),
  create: (name, changeId) => request('/categories', {
    method: 'POST',
    body: JSON.stringify({ name, changeId }),
  }),
  update: (id, name, changeId) => request(`/categories/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ name, changeId }),
  }),
  delete: (id, changeId) => request(`/categories/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ changeId }),
  }),
  reorder: (categories, changeId) => request('/categories/reorder', {
    method: 'PUT',
    body: JSON.stringify({ categories, changeId }),
  }),
};

// Items
export const itemsApi = {
  getAll: () => request('/items'),
  suggestCategory: (name) => request(`/items/suggest-category?name=${encodeURIComponent(name)}`),
  create: (item, changeId) => request('/items', {
    method: 'POST',
    body: JSON.stringify({ ...item, changeId }),
  }),
  /**
   * @param {object} [base] - the item as it was before this edit, so the
   *   server keeps other phones' newer changes to fields this edit left alone
   */
  update: (id, item, changeId, base) => request(`/items/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ ...item, ...(base ? { base } : {}), changeId }),
  }),
  /** @param {number} at - when it was ticked (ms); the server learns the shop order from it */
  toggleCheck: (id, checked, changeId, at) => request(`/items/${id}/check`, {
    method: 'PATCH',
    body: JSON.stringify({ checked, at, changeId }),
  }),
  delete: (id, changeId) => request(`/items/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ changeId }),
  }),
  deleteChecked: (ids, changeId, at) => request('/items/checked', {
    method: 'DELETE',
    body: JSON.stringify({ ids, at, changeId }),
  }),
  reorder: (items, changeId) => request('/items/reorder', {
    method: 'PUT',
    body: JSON.stringify({ items, changeId }),
  }),
};

// Recipes
export const recipesApi = {
  getAll: () => request('/recipes'),
  getById: (id) => request(`/recipes/${id}`),
  create: (recipe, changeId) => request('/recipes', {
    method: 'POST',
    body: JSON.stringify({ ...recipe, changeId }),
  }),
  update: (id, recipe, changeId) => request(`/recipes/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ ...recipe, changeId }),
  }),
  delete: (id, changeId) => request(`/recipes/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ changeId }),
  }),
  addToList: (id, changeId) => request(`/recipes/${id}/add-to-list`, {
    method: 'POST',
    body: JSON.stringify({ changeId }),
  }),
  removeFromList: (id, changeId) => request(`/recipes/${id}/remove-from-list`, {
    method: 'DELETE',
    body: JSON.stringify({ changeId }),
  }),
  setRegular: (id, isRegular, changeId) => request(`/recipes/${id}/regular`, {
    method: 'PATCH',
    body: JSON.stringify({ is_regular: isRegular, changeId }),
  }),
  /**
   * Read a recipe from a link (`{ url }`) or pasted text (`{ text, name }`)
   * without saving it. The server fetches the page, so this waits longer
   * than other requests.
   */
  previewImport: (body) => request('/recipes/import/preview', {
    method: 'POST',
    body: JSON.stringify(body),
    timeout: 25000,
  }),
};

// Recipes sent from the iPhone share sheet, waiting to be reviewed
export const recipeImportsApi = {
  getAll: () => request('/recipe-imports'),
  remove: (id, changeId) => request(`/recipe-imports/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ changeId }),
  }),
};

// Recurring items (offered in the dinner wizard)
export const recurringApi = {
  getAll: () => request('/recurring'),
  create: (recurring, changeId) => request('/recurring', {
    method: 'POST',
    body: JSON.stringify({ ...recurring, changeId }),
  }),
  update: (id, recurring, changeId) => request(`/recurring/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ ...recurring, changeId }),
  }),
  delete: (id, changeId) => request(`/recurring/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ changeId }),
  }),
};

// Weekly dinner plan
export const mealPlanApi = {
  getSuggestions: (count) => request(`/mealplan/suggestions?count=${count}`),
  confirm: (recipeIds, excludedIngredientIds, recurringItemIds, changeId) => request('/mealplan/confirm', {
    method: 'POST',
    body: JSON.stringify({ recipeIds, excludedIngredientIds, recurringItemIds, changeId }),
  }),
};
