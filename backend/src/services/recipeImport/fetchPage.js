import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { importError } from './errors.js';

export const FETCH_TIMEOUT_MS = 10000;
export const MAX_PAGE_BYTES = 5 * 1024 * 1024;
export const MAX_REDIRECTS = 5;

/** Sent with every request: the app says who it is and does not pose as a browser. */
export const USER_AGENT = 'GroceriesApp/1.0 (recipe import; self-hosted)';

/**
 * Statuses with which a site says "not for you". The import does not try to
 * get round them; the app offers the paste box instead.
 */
const BLOCK_STATUSES = new Set([401, 402, 403, 407, 429, 451]);

/**
 * @param {string} ip - an IPv4 address
 * @returns {boolean} true for loopback, private, link-local and similar ranges
 */
function isPrivateIPv4(ip) {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast and reserved
  );
}

/**
 * True when an address belongs to this machine or the local network, which a
 * pasted link must never make the server open (the router, other services).
 * @param {string} address
 * @returns {boolean}
 */
export function isPrivateAddress(address) {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(ip) === 4) return isPrivateIPv4(ip);
  if (isIP(ip) === 6) {
    if (ip === '::' || ip === '::1') return true;
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIPv4(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(ip);
  }
  return true; // not an address at all: refuse rather than guess
}

/**
 * Parse and check a link before anything is fetched.
 * @param {string} input
 * @returns {URL}
 */
export function parseLink(input) {
  let url;
  try {
    url = new URL(String(input ?? '').trim());
  } catch {
    throw importError('bad_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw importError('bad_url');
  if (url.username || url.password) throw importError('bad_url');
  return url;
}

/**
 * Resolve the link's host and refuse private addresses.
 * @param {URL} url
 * @param {object} options
 */
async function checkHost(url, { lookup, allowPrivate }) {
  if (allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw importError('private_address');
  }
  let addresses;
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await lookup(host, { all: true })).map((entry) => entry.address);
    } catch {
      throw importError('fetch_failed');
    }
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw importError('private_address');
  }
}

/**
 * Read a response body, stopping once it passes `maxBytes`.
 * @param {Response} res
 * @param {number} maxBytes
 * @returns {Promise<string>}
 */
async function readCapped(res, maxBytes) {
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) throw importError('too_big');
  if (!res.body) return '';

  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw importError('too_big');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

/** True when a page is a bot check rather than the page that was asked for. */
const looksLikeBotCheck = (html) =>
  /<title>\s*(just a moment|attention required|access denied|are you a robot)/i.test(html) ||
  /cf-browser-verification|challenge-platform\/h\/|captcha-delivery\.com/i.test(html);

/**
 * Fetch a recipe page for the import.
 *
 * Only http(s) to public addresses, checked again on every redirect; no
 * cookies; a time and size limit. A refusal from the site is reported as
 * `blocked` and never retried in another guise.
 *
 * @param {string} link
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {typeof dnsLookup} [options.lookup]
 * @param {boolean} [options.allowPrivate] - tests only
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxBytes]
 * @returns {Promise<{url: string, html: string}>}
 */
export async function fetchPage(link, {
  fetchImpl = fetch,
  lookup = dnsLookup,
  allowPrivate = process.env.RECIPE_IMPORT_ALLOW_PRIVATE === 'true',
  timeoutMs = FETCH_TIMEOUT_MS,
  maxBytes = MAX_PAGE_BYTES,
} = {}) {
  let url = parseLink(link);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (let hop = 0; ; hop++) {
      await checkHost(url, { lookup, allowPrivate });

      let res;
      try {
        res = await fetchImpl(url.href, {
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
            'Accept-Language': 'en',
          },
        });
      } catch (error) {
        if (controller.signal.aborted) throw importError('timeout');
        if (error?.name === 'ImportError') throw error;
        throw importError('fetch_failed');
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        if (hop >= MAX_REDIRECTS) throw importError('fetch_failed');
        try {
          url = parseLink(new URL(res.headers.get('location'), url).href);
        } catch {
          throw importError('fetch_failed');
        }
        continue;
      }

      if (BLOCK_STATUSES.has(res.status)) throw importError('blocked');
      if (!res.ok) throw importError('fetch_failed');

      const type = res.headers.get('content-type') ?? '';
      if (type && !/html|xml/i.test(type)) throw importError('not_html');

      const html = await readCapped(res, maxBytes);
      if (looksLikeBotCheck(html)) throw importError('blocked');
      return { url: url.href, html };
    }
  } catch (error) {
    if (error?.name === 'ImportError') throw error;
    if (controller.signal.aborted) throw importError('timeout');
    throw importError('fetch_failed');
  } finally {
    clearTimeout(timer);
  }
}
