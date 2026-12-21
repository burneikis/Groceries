import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError, REQUEST_TIMEOUT_MS, categoriesApi, itemsApi, recipesApi } from './api';

/** Stub fetch with a JSON response. */
const mockJson = (body, { status = 200 } = {}) => {
  global.fetch = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Content-Type': 'application/json; charset=utf-8' }),
    json: async () => body,
  });
};

const lastCall = () => global.fetch.mock.calls[0];
const lastBody = () => JSON.parse(lastCall()[1].body);

beforeEach(() => {
  global.fetch = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete global.fetch;
});

describe('error classification', () => {
  it('wraps a transport failure in NetworkError', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(itemsApi.getAll()).rejects.toBeInstanceOf(NetworkError);
  });

  it('preserves the original failure as the cause', async () => {
    const cause = new TypeError('Failed to fetch');
    global.fetch = vi.fn().mockRejectedValue(cause);

    await expect(itemsApi.getAll()).rejects.toMatchObject({ cause });
  });

  it('raises ApiError with the server message on an error status', async () => {
    mockJson({ error: 'Item not found' }, { status: 404 });

    await expect(itemsApi.getAll()).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      message: 'Item not found',
    });
  });

  it('falls back to a generic message when the body has no error field', async () => {
    mockJson(null, { status: 500 });

    await expect(itemsApi.getAll()).rejects.toThrow('Request failed: 500');
  });

  it('survives an error response with an unparseable body', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      headers: new Headers({ 'Content-Type': 'application/json' }),
      json: async () => { throw new SyntaxError('Unexpected token <'); },
    });

    await expect(itemsApi.getAll()).rejects.toBeInstanceOf(ApiError);
  });

  it('marks 4xx as permanent and 5xx as retryable', () => {
    expect(new ApiError(408, 'x').isPermanent).toBe(false);
    expect(new ApiError(429, 'x').isPermanent).toBe(false);
    expect(new ApiError(400, 'x').isPermanent).toBe(true);
    expect(new ApiError(404, 'x').isPermanent).toBe(true);
    expect(new ApiError(409, 'x').isPermanent).toBe(true);
    expect(new ApiError(500, 'x').isPermanent).toBe(false);
    expect(new ApiError(503, 'x').isPermanent).toBe(false);
  });

  it('does not classify a NetworkError as permanent', () => {
    expect(new NetworkError() instanceof ApiError).toBe(false);
  });
});

describe('patchy connections', () => {
  it('gives up on a request that hangs, as a NetworkError', async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn((url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }));

      const pending = itemsApi.create({ name: 'Milk' }, 'c1');
      const assertion = expect(pending).rejects.toMatchObject({ name: 'NetworkError', reason: 'timeout' });
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats a shop Wi-Fi login page as unreachable, not as a success', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Type': 'text/html' }),
      json: async () => { throw new SyntaxError('Unexpected token <'); },
    });

    await expect(itemsApi.create({ name: 'Milk' }, 'c1')).rejects.toMatchObject({
      name: 'NetworkError',
      reason: 'not-our-server',
    });
  });

  it.each([502, 503, 504, 408, 429])('treats HTTP %i as unreachable so the change is retried', async (status) => {
    mockJson({ error: 'Bad gateway' }, { status });
    await expect(itemsApi.toggleCheck(1, true, 'c1')).rejects.toBeInstanceOf(NetworkError);
  });

  it('treats a body cut off mid-download as a NetworkError', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Type': 'application/json' }),
      json: async () => { throw new TypeError('Load failed'); },
    });
    await expect(itemsApi.getAll()).rejects.toBeInstanceOf(NetworkError);
  });

  it('never answers from the browser\'s HTTP cache', async () => {
    mockJson([]);
    await itemsApi.getAll();
    expect(lastCall()[1].cache).toBe('no-store');
  });

  it('sends the pre-edit copy of an item with the edit', async () => {
    mockJson({ id: 1 });
    await itemsApi.update(1, { name: 'Milk', amount: '2' }, 'c1', { name: 'Milk', amount: '1' });
    expect(lastBody()).toEqual({ name: 'Milk', amount: '2', base: { name: 'Milk', amount: '1' }, changeId: 'c1' });
  });
});

describe('responses', () => {
  it('returns null for 204 without parsing a body', async () => {
    const json = vi.fn();
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 204, json });

    await expect(itemsApi.delete(1)).resolves.toBeNull();
    expect(json).not.toHaveBeenCalled();
  });

  it('returns the parsed body on success', async () => {
    mockJson([{ id: 1, name: 'Milk' }]);

    await expect(itemsApi.getAll()).resolves.toEqual([{ id: 1, name: 'Milk' }]);
  });
});

describe('request construction', () => {
  it('prefixes paths with /api and sends JSON content type', async () => {
    mockJson([]);
    await itemsApi.getAll();

    expect(lastCall()[0]).toBe('/api/items');
    expect(lastCall()[1].headers['Content-Type']).toBe('application/json');
  });

  it('url-encodes the suggest-category query', async () => {
    mockJson({ category_id: null });
    await itemsApi.suggestCategory('Ben & Jerry\'s');

    expect(lastCall()[0]).toBe("/api/items/suggest-category?name=Ben%20%26%20Jerry's");
  });

  it('threads changeId through every mutating call', async () => {
    const calls = [
      () => categoriesApi.create('n', 'cid'),
      () => categoriesApi.update(1, 'n', 'cid'),
      () => categoriesApi.delete(1, 'cid'),
      () => categoriesApi.reorder([], 'cid'),
      () => itemsApi.create({ name: 'n' }, 'cid'),
      () => itemsApi.update(1, { name: 'n' }, 'cid'),
      () => itemsApi.toggleCheck(1, true, 'cid'),
      () => itemsApi.delete(1, 'cid'),
      () => itemsApi.deleteChecked([1], 'cid'),
      () => itemsApi.reorder([], 'cid'),
      () => recipesApi.create({ name: 'n' }, 'cid'),
      () => recipesApi.update(1, { name: 'n' }, 'cid'),
      () => recipesApi.delete(1, 'cid'),
      () => recipesApi.addToList(1, 'cid'),
      () => recipesApi.removeFromList(1, 'cid'),
    ];

    for (const call of calls) {
      mockJson({});
      await call();
      expect(lastBody().changeId).toBe('cid');
      vi.restoreAllMocks();
    }
  });

  it('uses the HTTP verb each endpoint expects', async () => {
    const expectations = [
      [() => itemsApi.create({ name: 'n' }), 'POST', '/api/items'],
      [() => itemsApi.update(1, { name: 'n' }), 'PUT', '/api/items/1'],
      [() => itemsApi.toggleCheck(1, true), 'PATCH', '/api/items/1/check'],
      [() => itemsApi.delete(1), 'DELETE', '/api/items/1'],
      [() => itemsApi.deleteChecked([1]), 'DELETE', '/api/items/checked'],
      [() => itemsApi.reorder([]), 'PUT', '/api/items/reorder'],
      [() => categoriesApi.reorder([]), 'PUT', '/api/categories/reorder'],
      [() => recipesApi.addToList(3), 'POST', '/api/recipes/3/add-to-list'],
      [() => recipesApi.removeFromList(3), 'DELETE', '/api/recipes/3/remove-from-list'],
    ];

    for (const [call, method, path] of expectations) {
      mockJson({});
      await call();
      expect(lastCall()[0]).toBe(path);
      expect(lastCall()[1].method).toBe(method);
      vi.restoreAllMocks();
    }
  });

  it('spreads item fields into the body rather than nesting them', async () => {
    mockJson({});
    await itemsApi.create({ name: 'Milk', amount: '1L', category_id: 8 }, 'cid');

    expect(lastBody()).toEqual({ name: 'Milk', amount: '1L', category_id: 8, changeId: 'cid' });
  });

  it('sends the scoped id list for deleteChecked', async () => {
    mockJson({});
    await itemsApi.deleteChecked([1, 2, 3], 'cid');

    expect(lastBody()).toEqual({ ids: [1, 2, 3], changeId: 'cid' });
  });
});
