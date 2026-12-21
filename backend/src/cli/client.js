import { randomUUID } from 'node:crypto';

/** The server answered with an error status. */
export class CliApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'CliApiError';
    this.status = status;
  }
}

/**
 * Minimal client for the Groceries REST API.
 *
 * Every change goes through the running server, never the database file,
 * because the server is what broadcasts changes to open apps over SSE.
 *
 * @param {string} baseUrl - e.g. http://localhost:3000
 * @param {typeof fetch} [fetchImpl]
 */
export function createClient(baseUrl, fetchImpl = fetch) {
  const root = baseUrl.replace(/\/+$/, '');
  // One prefix per CLI run, so server logs can tell the CLI's changes apart.
  // Each write still needs its own id: the server treats a repeated changeId
  // as a retry of the same write and answers it without writing again.
  const changeId = `cli-${randomUUID()}`;
  let writes = 0;

  async function request(method, path, body) {
    let res;
    try {
      res = await fetchImpl(`${root}/api${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify({ ...body, changeId: `${changeId}-${++writes}` }) : undefined,
      });
    } catch (error) {
      throw new Error(`Could not reach the Groceries server at ${root} (${error.cause?.code ?? error.message})`);
    }

    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new CliApiError(res.status, data?.error ?? `Request failed with status ${res.status}`);
    }
    return data;
  }

  return {
    changeId,
    get: (path) => request('GET', path),
    post: (path, body = {}) => request('POST', path, body),
    put: (path, body = {}) => request('PUT', path, body),
    patch: (path, body = {}) => request('PATCH', path, body),
    delete: (path, body = {}) => request('DELETE', path, body),
  };
}
