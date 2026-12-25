import { describe, expect, it, vi } from 'vitest';
import { fetchPage, isPrivateAddress, parseLink, USER_AGENT } from './fetchPage.js';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

/** A fetch stand-in answering from a table of url → Response. */
function fakeFetch(pages) {
  return vi.fn(async (url) => {
    const page = pages[url];
    if (!page) throw new TypeError('fetch failed');
    return typeof page === 'function' ? page() : page;
  });
}

const html = (body, init = {}) => new Response(body, {
  status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, ...init,
});

const codeOf = async (promise) => promise.then(() => 'ok', (error) => error.code);

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.9', '172.31.255.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '::1', 'fc00::1', 'fd12::3', 'fe80::1', '::ffff:192.168.0.1', 'not-an-ip'])('refuses %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });
  it.each(['93.184.216.34', '172.32.0.1', '8.8.8.8', '2606:4700::6810:84e5'])('allows %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('parseLink', () => {
  it.each(['ftp://example.com', 'javascript:alert(1)', 'not a link', '', 'https://user:pw@example.com/'])('refuses %j', (link) => {
    expect(() => parseLink(link)).toThrow(expect.objectContaining({ code: 'bad_url' }));
  });
});

describe('fetchPage', () => {
  it('fetches a public page with an honest user agent and no cookies', async () => {
    const fetchImpl = fakeFetch({ 'https://example.com/r': html('<p>hi</p>') });
    const page = await fetchPage('https://example.com/r', { fetchImpl, lookup: publicLookup, allowPrivate: false });
    expect(page).toEqual({ url: 'https://example.com/r', html: '<p>hi</p>' });
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers['User-Agent']).toBe(USER_AGENT);
    expect(init.headers.Cookie).toBeUndefined();
    expect(init.redirect).toBe('manual');
  });

  it('refuses a host that resolves to the local network', async () => {
    const fetchImpl = fakeFetch({});
    const lookup = async () => [{ address: '192.168.1.1', family: 4 }];
    expect(await codeOf(fetchPage('https://router.example/', { fetchImpl, lookup, allowPrivate: false }))).toBe('private_address');
    expect(await codeOf(fetchPage('http://127.0.0.1:3000/', { fetchImpl, lookup, allowPrivate: false }))).toBe('private_address');
    expect(await codeOf(fetchPage('http://localhost/', { fetchImpl, lookup, allowPrivate: false }))).toBe('private_address');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('checks every redirect again', async () => {
    const fetchImpl = fakeFetch({
      'https://example.com/r': new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/admin' } }),
    });
    const lookup = async (host) => [{ address: host === 'example.com' ? '93.184.216.34' : '10.0.0.1', family: 4 }];
    expect(await codeOf(fetchPage('https://example.com/r', { fetchImpl, lookup, allowPrivate: false }))).toBe('private_address');
  });

  it('follows a few redirects, then gives up', async () => {
    const hop = (n) => () => new Response(null, { status: 301, headers: { location: `https://example.com/${n + 1}` } });
    const pages = Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`https://example.com/${n}`, hop(n)]));
    pages['https://example.com/2'] = html('<p>landed</p>');
    expect((await fetchPage('https://example.com/0', { fetchImpl: fakeFetch(pages), lookup: publicLookup, allowPrivate: false })).url)
      .toBe('https://example.com/2');
    delete pages['https://example.com/2'];
    pages['https://example.com/2'] = hop(2);
    expect(await codeOf(fetchPage('https://example.com/0', { fetchImpl: fakeFetch(pages), lookup: publicLookup, allowPrivate: false })))
      .toBe('fetch_failed');
  });

  it.each([401, 403, 429, 451])('reports %i as blocked', async (status) => {
    const fetchImpl = fakeFetch({ 'https://example.com/r': html('no', { status }) });
    expect(await codeOf(fetchPage('https://example.com/r', { fetchImpl, lookup: publicLookup, allowPrivate: false }))).toBe('blocked');
  });

  it('reports a bot-check page as blocked', async () => {
    const fetchImpl = fakeFetch({ 'https://example.com/r': html('<title>Just a moment...</title>') });
    expect(await codeOf(fetchPage('https://example.com/r', { fetchImpl, lookup: publicLookup, allowPrivate: false }))).toBe('blocked');
  });

  it('refuses something that is not a web page', async () => {
    const fetchImpl = fakeFetch({ 'https://example.com/r.pdf': new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }) });
    expect(await codeOf(fetchPage('https://example.com/r.pdf', { fetchImpl, lookup: publicLookup, allowPrivate: false }))).toBe('not_html');
  });

  it('stops reading a page that is too big', async () => {
    const fetchImpl = fakeFetch({ 'https://example.com/r': () => html('x'.repeat(5000)) });
    expect(await codeOf(fetchPage('https://example.com/r', { fetchImpl, lookup: publicLookup, allowPrivate: false, maxBytes: 1000 })))
      .toBe('too_big');
  });

  it('gives up on a slow site', async () => {
    const fetchImpl = vi.fn((url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    expect(await codeOf(fetchPage('https://example.com/r', { fetchImpl, lookup: publicLookup, allowPrivate: false, timeoutMs: 20 })))
      .toBe('timeout');
  });

  it('reports a site that cannot be reached', async () => {
    const lookup = async () => { throw new Error('ENOTFOUND'); };
    expect(await codeOf(fetchPage('https://nope.example/', { fetchImpl: fakeFetch({}), lookup, allowPrivate: false }))).toBe('fetch_failed');
    expect(await codeOf(fetchPage('https://example.com/x', { fetchImpl: fakeFetch({}), lookup: publicLookup, allowPrivate: false }))).toBe('fetch_failed');
  });
});
